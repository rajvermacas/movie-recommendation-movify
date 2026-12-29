import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentEvent,
  ChatMessage,
  HealthResponse,
  HomeTitle,
  MediaType,
  MoodName,
  ReactionKind,
  ReactionUndoItem,
  ShownTitle,
  StageTitle,
  TasteEntry,
  TitleDetailsResponse,
  UIState,
} from './types';
import { titleKey } from './types';
import {
  ApiError,
  clearAllTaste,
  deleteTasteEntry,
  fetchHealth,
  fetchHome,
  fetchPerson,
  fetchTaste,
  fetchTitleDetails,
  postReaction,
  streamChat,
} from './api';
import { inferMoodFromGenres, moodController, resolveMoodName } from './moods';
import { StageCanvas } from './components/StageCanvas';
import { FallbackGrid } from './components/FallbackGrid';
import { TopBar } from './components/TopBar';
import { TitleCard } from './components/TitleCard';
import { ChatPanel } from './components/ChatPanel';
import { TastePanel } from './components/TastePanel';
import { PromptDock } from './components/PromptDock';

type PersonFrame = {
  id: number;
  name: string;
  role: string;
  titles: StageTitle[];
  originItem: StageTitle | null;
};

type SubsetMode =
  | { kind: 'none' }
  | { kind: 'chat'; label: string; titles: StageTitle[] }
  | { kind: 'person'; stack: PersonFrame[] };

function homeToStage(item: HomeTitle): StageTitle {
  return {
    key: titleKey(item.type, item.id),
    id: item.id,
    type: item.type,
    title: item.title,
    year: item.year,
    overview: item.overview,
    posterUrl: item.posterUrl,
    rating: item.rating,
    votes: item.votes,
    mood: item.mood ?? inferMoodFromGenres(item.genreIds),
    ignored: item.ignored,
  };
}

function shownToStage(item: ShownTitle): StageTitle {
  return {
    key: titleKey(item.type, item.id),
    id: item.id,
    type: item.type,
    title: item.title,
    year: item.year,
    overview: item.overview,
    posterUrl: item.posterUrl,
    rating: item.rating,
    votes: item.votes,
    mood: inferMoodFromGenres(item.genreIds),
    ignored: null,
    reason: item.reason,
  };
}

function makeConversationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `conv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isMobileWidth(): boolean {
  return typeof window !== 'undefined' && window.innerWidth <= 720;
}

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [homeLoading, setHomeLoading] = useState(true);
  const [galaxyTitles, setGalaxyTitles] = useState<StageTitle[]>([]);
  const [vaultTitles, setVaultTitles] = useState<StageTitle[]>([]);
  const [activeView, setActiveView] = useState<'galaxy' | 'vault'>('galaxy');
  const [subset, setSubset] = useState<SubsetMode>({ kind: 'none' });
  const [subsetFocusToken, setSubsetFocusToken] = useState(0);
  const [pulseToken, setPulseToken] = useState(0);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const [selectedItem, setSelectedItem] = useState<StageTitle | null>(null);
  const [selectedDetails, setSelectedDetails] = useState<TitleDetailsResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [activeMood, setActiveMood] = useState<MoodName>('daylight');
  const [highlightKey, setHighlightKey] = useState<string | null>(null);

  const [reactions, setReactions] = useState<Record<string, ReactionKind>>({});
  const [savingReaction, setSavingReaction] = useState(false);
  const [reactionError, setReactionError] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<ReactionUndoItem[]>([]);

  const [chatOpen, setChatOpen] = useState(false);
  const [chatDraft, setChatDraft] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const conversationIdRef = useRef<string>(makeConversationId());
  const chatAbortRef = useRef<AbortController | null>(null);

  const [tasteOpen, setTasteOpen] = useState(false);
  const [tasteEntries, setTasteEntries] = useState<TasteEntry[]>([]);
  const [tasteLoading, setTasteLoading] = useState(false);
  const [tasteError, setTasteError] = useState<string | null>(null);

  const [personLoading, setPersonLoading] = useState(false);
  const [personError, setPersonError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const detailScrollRef = useRef<HTMLDivElement | null>(null);
  const detailReqRef = useRef<AbortController | null>(null);

  const setMood = useCallback((next: MoodName) => {
    setActiveMood(next);
    moodController.setMood(next);
  }, []);

  useEffect(() => {
    moodController.init();
    return () => moodController.dispose();
  }, []);

  // Keep body class synced for mobile bottom dock visibility
  useEffect(() => {
    document.body.classList.toggle('detail-open', Boolean(selectedItem));
    return () => document.body.classList.remove('detail-open');
  }, [selectedItem]);

  // Load initial health, taste reactions, and home catalog
  const loadInitialData = useCallback(async () => {
    setHomeLoading(true);
    setServerError(null);

    const controller = new AbortController();
    try {
      const [healthRes, tasteRes] = await Promise.all([
        fetchHealth(controller.signal),
        fetchTaste(controller.signal).catch(() => ({ entries: [] as TasteEntry[] })),
      ]);
      setHealth(healthRes);

      const initialReactions: Record<string, ReactionKind> = {};
      for (const entry of tasteRes.entries) {
        if (
          entry.titleRef &&
          (entry.kind === 'loved' || entry.kind === 'not_for_me' || entry.kind === 'seen')
        ) {
          initialReactions[entry.titleRef] = entry.kind;
        }
      }
      setReactions(initialReactions);
      setTasteEntries(tasteRes.entries);

      if (!healthRes.configured.tmdb) {
        setServerError('TMDB_API_TOKEN is missing on the server. Add it to load movies and posters.');
        setHomeLoading(false);
        return;
      }

      try {
        const homeRes = await fetchHome(controller.signal);
        setGalaxyTitles(homeRes.galaxy.slice(0, 24).map(homeToStage));
        setVaultTitles(homeRes.vault.slice(0, 14).map(homeToStage));
      } catch (err) {
        // Only fall back to dev mock during local dev if /api/home does not exist yet (404)
        if (import.meta.env.DEV && err instanceof ApiError && err.status === 404) {
          const { DEV_MOCK_HOME } = await import('./mockHome');
          setGalaxyTitles(DEV_MOCK_HOME.galaxy.map(homeToStage));
          setVaultTitles(DEV_MOCK_HOME.vault.map(homeToStage));
          setServerError('Using temporary dev catalog because /api/home is not ready yet.');
        } else {
          setServerError(err instanceof Error ? err.message : 'Failed to load catalog.');
        }
      }
    } catch (err) {
      setServerError(
        err instanceof Error
          ? err.message
          : 'Cannot reach the Movify server. Start it on port 8788 and try again.',
      );
    } finally {
      setHomeLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  const loadTasteList = useCallback(async () => {
    setTasteLoading(true);
    setTasteError(null);
    try {
      const res = await fetchTaste();
      setTasteEntries(res.entries);
      const nextReactions: Record<string, ReactionKind> = {};
      for (const entry of res.entries) {
        if (
          entry.titleRef &&
          (entry.kind === 'loved' || entry.kind === 'not_for_me' || entry.kind === 'seen')
        ) {
          nextReactions[entry.titleRef] = entry.kind;
        }
      }
      setReactions(nextReactions);
    } catch (err) {
      setTasteError(err instanceof Error ? err.message : 'Could not load your saved taste.');
    } finally {
      setTasteLoading(false);
    }
  }, []);

  const openTastePanel = useCallback(() => {
    setTasteOpen(true);
    void loadTasteList();
  }, [loadTasteList]);

  const loadTitle = useCallback(
    async (item: StageTitle) => {
      detailReqRef.current?.abort();
      const ctrl = new AbortController();
      detailReqRef.current = ctrl;

      setSelectedItem(item);
      setSelectedDetails(null);
      setDetailLoading(true);
      setDetailError(null);
      setReactionError(null);
      setMood(item.mood);

      // On mobile, only one bottom sheet at a time
      if (isMobileWidth()) {
        setChatOpen(false);
      }

      if (detailScrollRef.current) {
        detailScrollRef.current.scrollTop = 0;
      }

      try {
        const details = await fetchTitleDetails(item.type, item.id, ctrl.signal);
        if (ctrl.signal.aborted) return;
        setSelectedDetails(details);
        const serverMood = details.mood ?? inferMoodFromGenres(details.genreIds);
        setMood(serverMood);
        setSelectedItem((prev) =>
          prev && prev.key === item.key
            ? {
                ...prev,
                title: details.title,
                year: details.year,
                overview: details.overview,
                posterUrl: details.posterUrl ?? prev.posterUrl,
                mood: serverMood,
              }
            : prev,
        );
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setDetailError(err instanceof Error ? err.message : 'Could not load title details.');
      } finally {
        if (!ctrl.signal.aborted) setDetailLoading(false);
      }
    },
    [setMood],
  );

  const closeDetail = useCallback(() => {
    detailReqRef.current?.abort();
    setSelectedItem(null);
    setSelectedDetails(null);
    setDetailError(null);
    setReactionError(null);
    setMood('daylight');
    canvasRef.current?.focus({ preventScroll: true });
  }, [setMood]);

  const handleSelectPerson = useCallback(
    async (id: number, name: string, role: string) => {
      const originItem = selectedItem;
      setPersonLoading(true);
      setPersonError(null);
      closeDetail();
      setMood('daylight');

      try {
        const person = await fetchPerson(id);
        const isLeadRole = role !== 'Cast';
        const sortedCredits = [...person.credits]
          .sort((a, b) => {
            const posterDiff = (b.posterUrl ? 1 : 0) - (a.posterUrl ? 1 : 0);
            if (posterDiff !== 0) return posterDiff;
            if (isLeadRole) {
              const aLead = a.role === 'Director' || a.role === 'Creator' || a.role === 'Writer' ? 1 : 0;
              const bLead = b.role === 'Director' || b.role === 'Creator' || b.role === 'Writer' ? 1 : 0;
              if (bLead !== aLead) return bLead - aLead;
            }
            return b.votes - a.votes;
          })
          .slice(0, 24);

        const titles: StageTitle[] = sortedCredits.map((c) => ({
          key: titleKey(c.type, c.id),
          id: c.id,
          type: c.type,
          title: c.title,
          year: c.year,
          overview: '',
          posterUrl: c.posterUrl,
          rating: c.rating,
          votes: c.votes,
          mood: 'daylight',
          ignored: null,
          role: c.role,
        }));

        const frame: PersonFrame = {
          id: person.id,
          name: person.name || name,
          role,
          titles,
          originItem,
        };

        setSubset((prev) =>
          prev.kind === 'person'
            ? { kind: 'person', stack: [...prev.stack, frame] }
            : { kind: 'person', stack: [frame] },
        );
        setSubsetFocusToken((n) => n + 1);
      } catch (err) {
        setPersonError(err instanceof Error ? err.message : `Could not load ${name}'s titles.`);
        if (originItem) void loadTitle(originItem);
      } finally {
        setPersonLoading(false);
      }
    },
    [closeDetail, loadTitle, selectedItem, setMood],
  );

  const handlePersonBack = useCallback(() => {
    if (selectedItem) {
      closeDetail();
      return;
    }
    if (subset.kind !== 'person' || subset.stack.length === 0) return;
    const stack = subset.stack.slice();
    const popped = stack.pop()!;
    if (stack.length > 0) {
      setSubset({ kind: 'person', stack });
    } else {
      setSubset({ kind: 'none' });
    }
    if (popped.originItem) {
      void loadTitle(popped.originItem);
    } else {
      setMood('daylight');
    }
  }, [closeDetail, loadTitle, selectedItem, setMood, subset]);

  const handleReact = useCallback(
    async (kind: ReactionKind) => {
      if (!selectedItem || savingReaction) return;
      const prevKind = reactions[selectedItem.key] ?? null;
      if (prevKind === kind) return;

      setSavingReaction(true);
      setReactionError(null);
      try {
        const change = await postReaction({
          type: selectedItem.type,
          id: selectedItem.id,
          title: selectedItem.title,
          reaction: kind,
        });
        setReactions((prev) => ({ ...prev, [selectedItem.key]: kind }));
        setUndoStack((prev) => [
          ...prev,
          {
            key: selectedItem.key,
            type: selectedItem.type,
            id: selectedItem.id,
            title: selectedItem.title,
            kind,
            prevKind,
            entryId: change.entry?.id ?? null,
          },
        ]);
        if (tasteOpen) void loadTasteList();
      } catch (err) {
        setReactionError(err instanceof Error ? err.message : 'Could not save reaction.');
      } finally {
        setSavingReaction(false);
      }
    },
    [loadTasteList, reactions, savingReaction, selectedItem, tasteOpen],
  );

  const handleUndoReaction = useCallback(async () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    setUndoStack((prev) => prev.slice(0, -1));
    try {
      if (last.prevKind) {
        await postReaction({
          type: last.type,
          id: last.id,
          title: last.title,
          reaction: last.prevKind,
        });
        setReactions((prev) => ({ ...prev, [last.key]: last.prevKind! }));
      } else {
        if (last.entryId) {
          await deleteTasteEntry(last.entryId).catch(() => undefined);
        }
        setReactions((prev) => {
          const next = { ...prev };
          delete next[last.key];
          return next;
        });
      }
      if (tasteOpen) void loadTasteList();
    } catch {
      // ignore undo error and resync
      void loadTasteList();
    }
  }, [loadTasteList, tasteOpen, undoStack]);

  const handleDeleteTasteOne = useCallback(async (id: string) => {
    try {
      await deleteTasteEntry(id);
      setTasteEntries((prev) => {
        const removed = prev.find((e) => e.id === id);
        if (removed?.titleRef) {
          setReactions((rPrev) => {
            const next = { ...rPrev };
            delete next[removed.titleRef!];
            return next;
          });
        }
        return prev.filter((e) => e.id !== id);
      });
    } catch (err) {
      setTasteError(err instanceof Error ? err.message : 'Could not remove that item.');
    }
  }, []);

  const handleForgetAllTaste = useCallback(async () => {
    try {
      await clearAllTaste();
      setTasteEntries([]);
      setReactions({});
      setUndoStack([]);
    } catch (err) {
      setTasteError(err instanceof Error ? err.message : 'Could not clear saved taste.');
    }
  }, []);

  const handleUndoMemoryChip = useCallback(async (messageId: string, entry: TasteEntry) => {
    try {
      await deleteTasteEntry(entry.id);
      setChatMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, undoneMemoryIds: { ...m.undoneMemoryIds, [entry.id]: true } }
            : m,
        ),
      );
      setTasteEntries((prev) => prev.filter((e) => e.id !== entry.id));
    } catch {
      // ignore
    }
  }, []);

  // Currently displayed titles on the 3D stage (and fallback grid)
  const stageTitles = useMemo<StageTitle[]>(() => {
    if (subset.kind === 'chat') return subset.titles;
    if (subset.kind === 'person' && subset.stack.length > 0) {
      return subset.stack[subset.stack.length - 1].titles;
    }
    return activeView === 'vault' ? vaultTitles : galaxyTitles;
  }, [activeView, galaxyTitles, subset, vaultTitles]);

  const sceneMode = useMemo<'galaxy' | 'vault' | 'subset'>(() => {
    if (subset.kind !== 'none') return 'subset';
    return activeView;
  }, [activeView, subset.kind]);

  // Strict allowlisted dispatcher for agent actions
  const dispatchAgentAction = useCallback(
    (name: string, args: Record<string, unknown>) => {
      switch (name) {
        case 'show_titles': {
          if (!Array.isArray(args.titles)) return;
          const valid: StageTitle[] = [];
          for (const raw of args.titles) {
            if (!raw || typeof raw !== 'object') continue;
            const r = raw as Partial<ShownTitle>;
            if (
              typeof r.id === 'number' &&
              Number.isInteger(r.id) &&
              r.id > 0 &&
              (r.type === 'movie' || r.type === 'tv') &&
              typeof r.title === 'string'
            ) {
              valid.push(
                shownToStage({
                  id: r.id,
                  type: r.type,
                  title: r.title,
                  year: typeof r.year === 'string' ? r.year : null,
                  overview: typeof r.overview === 'string' ? r.overview : '',
                  posterUrl: typeof r.posterUrl === 'string' ? r.posterUrl : null,
                  backdropUrl: typeof r.backdropUrl === 'string' ? r.backdropUrl : null,
                  rating: typeof r.rating === 'number' ? r.rating : null,
                  votes: typeof r.votes === 'number' ? r.votes : 0,
                  language: typeof r.language === 'string' ? r.language : null,
                  genreIds: Array.isArray(r.genreIds)
                    ? r.genreIds.filter((g): g is number => typeof g === 'number')
                    : [],
                  reason: typeof r.reason === 'string' ? r.reason : '',
                }),
              );
            }
          }
          if (valid.length > 0) {
            setSubset({ kind: 'chat', label: 'Movify picks', titles: valid.slice(0, 12) });
            setSubsetFocusToken((n) => n + 1);
            setPulseToken((n) => n + 1);
          }
          break;
        }
        case 'open_title': {
          const type = args.type;
          const id = args.id;
          if (
            (type === 'movie' || type === 'tv') &&
            typeof id === 'number' &&
            Number.isInteger(id) &&
            id > 0
          ) {
            const title = typeof args.title === 'string' ? args.title : 'Loading…';
            void loadTitle({
              key: titleKey(type, id),
              id,
              type,
              title,
              year: null,
              overview: '',
              posterUrl: null,
              rating: null,
              votes: 0,
              mood: 'daylight',
              ignored: null,
            });
          }
          break;
        }
        case 'show_person': {
          const id = args.id;
          const personName = args.name;
          if (
            typeof id === 'number' &&
            Number.isInteger(id) &&
            id > 0 &&
            typeof personName === 'string' &&
            personName.trim()
          ) {
            void handleSelectPerson(id, personName.trim(), 'Credit');
          }
          break;
        }
        case 'open_vault': {
          setSubset({ kind: 'none' });
          setActiveView('vault');
          closeDetail();
          setMood('daylight');
          break;
        }
        case 'set_mood': {
          if (typeof args.mood === 'string') {
            const resolved = resolveMoodName(args.mood);
            if (resolved) setMood(resolved);
          }
          break;
        }
        default:
          // Strictly ignore unknown actions
          break;
      }
    },
    [closeDetail, handleSelectPerson, loadTitle, setMood],
  );

  const sendChatMessage = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || chatBusy) return;

      // On mobile, only one bottom sheet at a time
      if (isMobileWidth()) {
        closeDetail();
      }
      setChatOpen(true);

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
          working: true,
        },
      ]);

      setChatBusy(true);
      setPulseToken((n) => n + 1);

      const ctrl = new AbortController();
      chatAbortRef.current = ctrl;

      const uiState: UIState = {
        view: selectedItem
          ? 'title'
          : subset.kind === 'person'
            ? 'person'
            : activeView === 'vault'
              ? 'vault'
              : 'stage',
        activeMood,
        ...(selectedItem
          ? {
              selectedTitleType: selectedItem.type as MediaType,
              selectedTitleId: selectedItem.id,
            }
          : {}),
        visibleTitleIds: stageTitles.slice(0, 20).map((t) => t.id),
      };

      const updateAssistant = (fn: (m: ChatMessage) => ChatMessage) => {
        setChatMessages((prev) => prev.map((m) => (m.id === assistantId ? fn(m) : m)));
      };

      let receivedTerminal = false;

      const handleEvent = (ev: AgentEvent) => {
        switch (ev.type) {
          case 'step':
            updateAssistant((m) => ({ ...m, steps: [...m.steps, ev.label] }));
            setPulseToken((n) => n + 1);
            break;
          case 'action':
            dispatchAgentAction(ev.name, ev.args);
            break;
          case 'memory':
            if (ev.change.entry && (ev.change.action === 'added' || ev.change.action === 'replaced')) {
              const entry = ev.change.entry;
              updateAssistant((m) => ({ ...m, memories: [...m.memories, entry] }));
              setTasteEntries((prev) => [entry, ...prev.filter((e) => e.id !== entry.id)]);
            }
            break;
          case 'message':
            receivedTerminal = true;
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
        if (!receivedTerminal) {
          updateAssistant((m) => ({
            ...m,
            working: false,
            ...(m.text ? {} : { error: 'Stream ended before completing.', retryText: text }),
          }));
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          updateAssistant((m) => ({
            ...m,
            working: false,
            stopped: true,
            text: "Stopped — ask me again when you're ready.",
          }));
        } else {
          updateAssistant((m) => ({
            ...m,
            working: false,
            error: err instanceof Error ? err.message : 'Something went wrong while chatting.',
            retryText: text,
          }));
        }
      } finally {
        if (chatAbortRef.current === ctrl) chatAbortRef.current = null;
        setChatBusy(false);
      }
    },
    [activeMood, activeView, chatBusy, closeDetail, dispatchAgentAction, selectedItem, stageTitles, subset.kind],
  );

  const handleStopChat = useCallback(() => {
    chatAbortRef.current?.abort();
  }, []);

  const handleNewChat = useCallback(() => {
    chatAbortRef.current?.abort();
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
      },
    ]);
    setChatOpen(true);
  }, []);

  // Global keyboard shortcuts (Escape + Cmd/Ctrl+Z undo)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (tasteOpen) {
          setTasteOpen(false);
        } else if (selectedItem) {
          closeDetail();
        } else if (subset.kind === 'person') {
          handlePersonBack();
        } else if (chatOpen) {
          setChatOpen(false);
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && undoStack.length > 0) {
        const active = document.activeElement;
        if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
        e.preventDefault();
        void handleUndoReaction();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [chatOpen, closeDetail, handlePersonBack, handleUndoReaction, selectedItem, subset.kind, tasteOpen, undoStack.length]);

  const currentPerson =
    subset.kind === 'person' && subset.stack.length > 0
      ? subset.stack[subset.stack.length - 1]
      : null;

  const statusPrefix = personLoading
    ? null
    : currentPerson
      ? currentPerson.role === 'Cast'
        ? 'Movies with '
        : 'Movies by '
      : subset.kind === 'chat'
        ? 'Showing: '
        : null;

  const statusLabel = personLoading
    ? 'Loading filmography…'
    : currentPerson
      ? currentPerson.name
      : subset.kind === 'chat'
        ? subset.label
        : null;

  const latestChatError = useMemo(() => {
    for (let i = chatMessages.length - 1; i >= 0; i--) {
      const m = chatMessages[i];
      if (m.role === 'assistant' && m.error) return m.error;
    }
    return null;
  }, [chatMessages]);

  const bannerError = serverError ?? personError;
  const showBanner = Boolean(
    bannerError && !(chatOpen && latestChatError && bannerError === latestChatError),
  );

  const lastUndo = undoStack[undoStack.length - 1] ?? null;

  return (
    <>
      {webglUnavailable ? (
        <FallbackGrid
          titles={stageTitles}
          isVault={activeView === 'vault' && subset.kind === 'none'}
          reactions={reactions}
          onSelectTitle={(item) => void loadTitle(item)}
        />
      ) : (
        <StageCanvas
          mode={sceneMode}
          titles={stageTitles}
          selectedKey={selectedItem?.key ?? null}
          highlightKey={highlightKey}
          chatOpen={chatOpen}
          reactions={reactions}
          subsetFocusToken={subsetFocusToken}
          pulseToken={pulseToken}
          canvasRef={canvasRef}
          getScrollContainer={() => detailScrollRef.current}
          onSelectTitle={(item) => void loadTitle(item)}
          onBackgroundClick={closeDetail}
          onWebGLUnavailable={() => setWebglUnavailable(true)}
        />
      )}

      <div id="ui">
        <TopBar
          activeView={activeView}
          inSubset={subset.kind !== 'none'}
          onLogoClick={() => {
            setSubset({ kind: 'none' });
            setActiveView('galaxy');
            setPersonError(null);
            closeDetail();
            setMood('daylight');
          }}
          onGalaxyClick={() => {
            setSubset({ kind: 'none' });
            setActiveView('galaxy');
            setPersonError(null);
            closeDetail();
            setMood('daylight');
          }}
          onVaultClick={() => {
            setSubset({ kind: 'none' });
            setActiveView('vault');
            setPersonError(null);
            closeDetail();
            setMood('daylight');
          }}
        />

        {showBanner && bannerError && (
          <div className="server-banner" role="alert">
            <span>{bannerError}</span>
            {serverError && (
              <button
                type="button"
                className="reset-btn"
                onClick={() => void loadInitialData()}
              >
                Retry
              </button>
            )}
            {!serverError && personError && (
              <button
                type="button"
                className="reset-btn"
                onClick={() => setPersonError(null)}
              >
                Dismiss
              </button>
            )}
          </div>
        )}

        {homeLoading && stageTitles.length === 0 && (
          <div className="home-loading" role="status" aria-live="polite">
            Loading your galaxy…
          </div>
        )}

        <ChatPanel
          open={chatOpen}
          messages={chatMessages}
          busy={chatBusy}
          draft={chatDraft}
          aiConfigured={health ? health.configured.ai : true}
          onDraftChange={setChatDraft}
          onSend={(t) => void sendChatMessage(t)}
          onStop={handleStopChat}
          onCollapse={() => setChatOpen(false)}
          onNewChat={handleNewChat}
          onOpenTaste={openTastePanel}
          onOpenTitle={(t) => void loadTitle(shownToStage(t))}
          onHighlightTitle={setHighlightKey}
          onUndoMemory={(mid, entry) => void handleUndoMemoryChip(mid, entry)}
          onRetry={(t) => void sendChatMessage(t)}
        />

        <PromptDock
          chatOpen={chatOpen}
          draft={chatDraft}
          busy={chatBusy}
          statusPrefix={statusPrefix}
          statusLabel={statusLabel}
          isPersonView={Boolean(currentPerson)}
          hasChatMessages={chatMessages.length > 0}
          fallbackMode={webglUnavailable}
          onDraftChange={setChatDraft}
          onSubmit={(t) => void sendChatMessage(t)}
          onOpenChat={() => {
            if (isMobileWidth()) closeDetail();
            setChatOpen(true);
          }}
          onReset={() => {
            setSubset({ kind: 'none' });
            setMood('daylight');
          }}
          onBack={handlePersonBack}
        />

        <TastePanel
          open={tasteOpen}
          entries={tasteEntries}
          loading={tasteLoading}
          error={tasteError}
          onClose={() => setTasteOpen(false)}
          onRetry={() => void loadTasteList()}
          onDeleteOne={(id) => void handleDeleteTasteOne(id)}
          onForgetAll={() => void handleForgetAllTaste()}
        />

        <div className="corner-notes">
          {lastUndo && (
            <button
              className="undo-btn"
              type="button"
              aria-label={`Undo ${lastUndo.kind.replace('_', ' ')} for ${lastUndo.title}`}
              onClick={() => void handleUndoReaction()}
            >
              Undo
            </button>
          )}
          <div className="disclaimer">
            This product uses the TMDB API but is not endorsed or certified by TMDB.
          </div>
        </div>

        <nav className="sr-titles" aria-label="All titles">
          <p>Jump to a title</p>
          <div>
            {stageTitles.map((item) => (
              <button
                key={item.key}
                type="button"
                aria-label={`Open details for ${item.title}${item.year ? `, ${item.year}` : ''}, ${item.type === 'movie' ? 'Film' : 'Series'}`}
                onClick={() => void loadTitle(item)}
              >
                {item.title}
                {item.year ? ` · ${item.year}` : ''}
              </button>
            ))}
          </div>
        </nav>
      </div>

      <TitleCard
        open={Boolean(selectedItem)}
        stageItem={selectedItem}
        details={selectedDetails}
        loading={detailLoading}
        error={detailError}
        mood={activeMood}
        reaction={selectedItem ? reactions[selectedItem.key] ?? null : null}
        savingReaction={savingReaction}
        reactionError={reactionError}
        scrollRef={detailScrollRef}
        onClose={closeDetail}
        onRetry={() => {
          if (selectedItem) void loadTitle(selectedItem);
        }}
        onSelectPerson={(id, name, role) => void handleSelectPerson(id, name, role)}
        onReact={(kind) => void handleReact(kind)}
      />
    </>
  );
}
