import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bumpTasteVersion, getAboutState, setAboutContext } from '../about';
import type {
  AgentEvent,
  ChatMessage,
  MediaType,
  MemoryChange,
  MoodName,
  StageTitle,
  TasteEntry,
  UIState,
} from '../types';
import { deleteTasteEntry, streamChat } from '../api';

function makeConversationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `conv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

type Params = {
  activeMood: MoodName;
  activeCategoryLabel?: string | null;
  activeView: 'galaxy' | 'vault';
  inPerson: boolean;
  selectedPersonId?: number | null;
  selectedPersonName?: string | null;
  selectedItem: StageTitle | null;
  stageTitles: StageTitle[];
  onAction: (name: string, args: Record<string, unknown>) => void;
  onMemoryChange: (change: MemoryChange) => void;
  onOpenChatPrep: () => void;
  onPulse: () => void;
};

export function useChat({
  activeMood,
  activeCategoryLabel = null,
  activeView,
  inPerson,
  selectedPersonId,
  selectedPersonName,
  selectedItem,
  stageTitles,
  onAction,
  onMemoryChange,
  onOpenChatPrep,
  onPulse,
}: Params) {
  const [chatOpen, setChatOpen] = useState(false);
  const [chatDraft, setChatDraft] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatBusy, setChatBusy] = useState(false);

  useEffect(() => {
    setAboutContext({
      title: selectedItem?.title ?? null,
      titleType: (selectedItem?.type as MediaType | undefined) ?? null,
      titleId: selectedItem?.id ?? null,
      ...(selectedPersonId !== undefined ? { personId: selectedPersonId } : {}),
      ...(selectedPersonName !== undefined ? { personName: selectedPersonName } : {}),
      view: selectedItem ? 'title' : inPerson ? 'person' : activeView === 'vault' ? 'vault' : 'stage',
      activeMood,
      activeView,
      inPerson,
    });
  }, [activeMood, activeView, inPerson, selectedItem, selectedPersonId, selectedPersonName]);

  const conversationIdRef = useRef<string>(makeConversationId());
  const chatAbortRef = useRef<AbortController | null>(null);
  const runGenRef = useRef(0);

  const sendChatMessage = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || chatBusy) return;

      onOpenChatPrep();
      setChatOpen(true);

      const gen = ++runGenRef.current;
      const userId = `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const assistantId = `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      setChatMessages((prev) => [
        ...prev,
        {
          id: userId,
          role: 'user',
          text,
          steps: [],
          titles: [],
          suggestions: [],
          memories: [],
          undoneMemoryIds: {},
          memoryErrors: {},
        },
        {
          id: assistantId,
          role: 'assistant',
          text: '',
          steps: [],
          titles: [],
          suggestions: [],
          memories: [],
          undoneMemoryIds: {},
          memoryErrors: {},
          working: true,
        },
      ]);

      setChatBusy(true);
      onPulse();

      const ctrl = new AbortController();
      chatAbortRef.current = ctrl;

      const aboutCleared = getAboutState().cleared;
      const uiState: UIState = {
        view: aboutCleared
          ? activeView === 'vault' ? 'vault' : 'stage'
          : selectedItem
            ? 'title'
            : inPerson
              ? 'person'
              : activeView === 'vault'
                ? 'vault'
                : 'stage',
        activeMood: activeCategoryLabel
          ? activeCategoryLabel.slice(0, 40)
          : activeMood,
        ...(!aboutCleared && selectedItem
          ? {
              selectedTitleType: selectedItem.type as MediaType,
              selectedTitleId: selectedItem.id,
            }
          : {}),
        ...(!aboutCleared && selectedPersonId ? { selectedPersonId } : {}),
        ...(!aboutCleared && !selectedPersonId && selectedPersonName ? { selectedPersonName } : {}),
        visibleTitleIds: stageTitles.slice(0, 20).map((t) => t.id),
      };

      const updateAssistant = (fn: (m: ChatMessage) => ChatMessage) => {
        if (gen !== runGenRef.current) return;
        setChatMessages((prev) => prev.map((m) => (m.id === assistantId ? fn(m) : m)));
      };

      let receivedTerminal = false;
      let hasAssistantText = false;

      const handleEvent = (ev: AgentEvent) => {
        if (gen !== runGenRef.current) return;
        switch (ev.type) {
          case 'step':
            updateAssistant((m) => ({ ...m, steps: [...m.steps, ev.label] }));
            onPulse();
            break;
          case 'action':
            onAction(ev.name, ev.args);
            break;
          case 'memory':
            bumpTasteVersion();
            onMemoryChange(ev.change);
            if (ev.change.entry && (ev.change.action === 'added' || ev.change.action === 'replaced')) {
              const entry = ev.change.entry;
              updateAssistant((m) => ({ ...m, memories: [...m.memories, entry] }));
            }
            break;
          case 'message':
            receivedTerminal = true;
            hasAssistantText = Boolean(ev.text);
            updateAssistant((m) => ({
              ...m,
              working: false,
              text: ev.text,
              titles: ev.titles ?? [],
              suggestions: ev.suggestions ?? [],
            }));
            break;
          case 'error':
            receivedTerminal = true;
            updateAssistant((m) => ({
              ...m,
              working: false,
              error: ev.message,
              retryText: text,
            }));
            break;
          case 'done':
            receivedTerminal = true;
            updateAssistant((m) => (m.working ? { ...m, working: false } : m));
            break;
        }
      };

      try {
        await streamChat({
          conversationId: conversationIdRef.current,
          message: text,
          state: uiState,
          signal: ctrl.signal,
          onEvent: handleEvent,
        });
        if (gen !== runGenRef.current) return;
        if (!receivedTerminal) {
          updateAssistant((m) => ({
            ...m,
            working: false,
            ...(m.text ? {} : { error: 'Stream ended before completing.', retryText: text }),
          }));
        }
      } catch (err) {
        if (gen !== runGenRef.current) return;
        if ((err as Error)?.name === 'AbortError') {
          // Never overwrite an already completed assistant reply (rweb.md #6)
          updateAssistant((m) => {
            if (hasAssistantText || m.text) {
              return { ...m, working: false };
            }
            return {
              ...m,
              working: false,
              stopped: true,
              text: "Stopped — ask me again when you're ready.",
            };
          });
        } else {
          updateAssistant((m) => ({
            ...m,
            working: false,
            error: err instanceof Error ? err.message : 'Something went wrong while chatting.',
            retryText: text,
          }));
        }
      } finally {
        if (gen === runGenRef.current) {
          if (chatAbortRef.current === ctrl) chatAbortRef.current = null;
          setChatBusy(false);
        }
      }
    },
    [
      activeCategoryLabel,
      activeMood,
      activeView,
      chatBusy,
      inPerson,
      onAction,
      onMemoryChange,
      onOpenChatPrep,
      onPulse,
      selectedItem,
      selectedPersonId,
      selectedPersonName,
      stageTitles,
    ],
  );

  const handleStopChat = useCallback(() => {
    chatAbortRef.current?.abort();
  }, []);

  const handleNewChat = useCallback(() => {
    runGenRef.current += 1;
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setChatBusy(false);
    conversationIdRef.current = makeConversationId();
    setChatMessages([
      {
        id: `a-welcome-${Date.now()}`,
        role: 'assistant',
        text: 'New chat started — your taste memory is kept. Tell me a mood, or a title you loved.',
        steps: [],
        titles: [],
        suggestions: [],
        memories: [],
        undoneMemoryIds: {},
        memoryErrors: {},
      },
    ]);
    setChatOpen(true);
  }, []);

  const handleUndoMemoryChip = useCallback(
    async (messageId: string, entry: TasteEntry) => {
      try {
        await deleteTasteEntry(entry.id);
        setChatMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? { ...m, undoneMemoryIds: { ...m.undoneMemoryIds, [entry.id]: true } }
              : m,
          ),
        );
        onMemoryChange({ action: 'forgot', entry, removedCount: 1 });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not undo saved memory.';
        setChatMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? { ...m, memoryErrors: { ...m.memoryErrors, [entry.id]: msg } }
              : m,
          ),
        );
      }
    },
    [onMemoryChange],
  );

  const latestChatError = useMemo(() => {
    for (let i = chatMessages.length - 1; i >= 0; i--) {
      const m = chatMessages[i];
      if (m.role === 'assistant' && m.error) return m.error;
    }
    return null;
  }, [chatMessages]);

  return {
    chatOpen,
    setChatOpen,
    chatDraft,
    setChatDraft,
    chatMessages,
    chatBusy,
    latestChatError,
    sendChatMessage,
    handleStopChat,
    handleNewChat,
    handleUndoMemoryChip,
  };
}
