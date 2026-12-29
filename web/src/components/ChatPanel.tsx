import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage, ShownTitle, TasteEntry, UIState } from '../types';
import { titleKey } from '../types';
import { plainMemory, renderInlineMarkdown } from '../format';
import { fetchSuggestions } from '../api';
import { clearAbout, useAbout } from '../about';

type Props = {
  open: boolean;
  focusInputToken: number;
  messages: ChatMessage[];
  busy: boolean;
  draft: string;
  aiConfigured: boolean;
  onDraftChange: (value: string) => void;
  onSend: (text: string) => void;
  onStop: () => void;
  onCollapse: () => void;
  onNewChat: () => void;
  onOpenTaste: () => void;
  onOpenTitle: (item: ShownTitle) => void;
  onPrefetchTitle?: (item: ShownTitle) => void;
  onHighlightTitle: (key: string | null) => void;
  onUndoMemory: (messageId: string, entry: TasteEntry) => void;
  onRetry: (text: string) => void;
};

/** One line by default: the current step while working, a count afterwards. Click for the full list. */
function StepsBlock({ steps, working = false }: { steps: string[]; working?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  if (steps.length === 0) return working ? <span className="steps-line">Thinking…</span> : null;

  const groups: { label: string; count: number }[] = [];
  for (const label of steps) {
    const last = groups[groups.length - 1];
    if (last?.label === label) last.count += 1;
    else groups.push({ label, count: 1 });
  }

  return (
    <div className="chat-steps">
      <button
        type="button"
        className={working ? 'steps-line' : 'steps-toggle'}
        aria-expanded={expanded}
        title={expanded ? 'Hide steps' : 'Show steps'}
        onClick={() => setExpanded((v) => !v)}
      >
        {working ? `${steps[steps.length - 1]}…` : `${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`}
      </button>
      {expanded && (
        <ul>
          {groups.map((g, idx) => (
            <li key={idx}>
              {g.label}
              {g.count > 1 && ` ×${g.count}`}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ChatPanel({
  open,
  focusInputToken,
  messages,
  busy,
  draft,
  aiConfigured,
  onDraftChange,
  onSend,
  onStop,
  onCollapse,
  onNewChat,
  onOpenTaste,
  onOpenTitle,
  onPrefetchTitle,
  onHighlightTitle,
  onUndoMemory,
  onRetry,
}: Props) {
  const logRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const about = useAbout();
  const aboutLabel = !about.cleared ? (about.title ?? about.personName) : null;
  const hasUserMessage = useMemo(() => messages.some((m) => m.role === 'user'), [messages]);
  const [openers, setOpeners] = useState<string[]>([]);
  const [openersKey, setOpenersKey] = useState('');
  const [openersLoading, setOpenersLoading] = useState(false);
  const openerCacheRef = useRef(new Map<string, string[]>());
  const openerAbortRef = useRef<AbortController | null>(null);
  const openerKey = useMemo(() => JSON.stringify({
    cleared: about.cleared, t: about.titleType, id: about.titleId, person: about.personId ?? about.personName,
    view: about.view, mood: about.activeMood, taste: about.tasteVersion,
  }), [about.cleared, about.titleType, about.titleId, about.personId, about.personName, about.view, about.activeMood, about.tasteVersion]);

  useEffect(() => {
    if (!open || hasUserMessage) return;
    const cached = openerCacheRef.current.get(openerKey);
    if (cached) { setOpeners(cached); setOpenersKey(openerKey); setOpenersLoading(false); return; }
    // Previous context's chips disappear at once; never show them for the
    // new title/person while its suggestions load.
    setOpeners([]);
    setOpenersKey(openerKey);
    setOpenersLoading(true);
    const timer = window.setTimeout(() => {
      openerAbortRef.current?.abort();
      const ctrl = new AbortController();
      openerAbortRef.current = ctrl;
      const state: UIState = {
        view: about.cleared ? (about.activeView === 'vault' ? 'vault' : 'stage') : about.title ? 'title' : about.inPerson ? 'person' : about.view,
        activeMood: about.activeMood,
        ...(!about.cleared && about.titleType && about.titleId ? { selectedTitleType: about.titleType, selectedTitleId: about.titleId } : {}),
        ...(!about.cleared && about.personId ? { selectedPersonId: about.personId } : {}),
        ...(!about.cleared && !about.personId && about.personName ? { selectedPersonName: about.personName } : {}),
      };
      fetchSuggestions(state, ctrl.signal)
        .then((res) => {
          if (ctrl.signal.aborted) return;
          const list = (res.suggestions ?? []).slice(0, 3);
          openerCacheRef.current.set(openerKey, list);
          setOpeners(list);
          setOpenersKey(openerKey);
        })
        .catch(() => { if (!ctrl.signal.aborted) setOpeners([]); })
        .finally(() => { if (!ctrl.signal.aborted) setOpenersLoading(false); });
    }, 700);
    return () => { window.clearTimeout(timer); openerAbortRef.current?.abort(); };
    // openerKey captures the context; about fields are read at fetch time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, hasUserMessage, openerKey]);
  const hoverTimerRef = useRef<number | null>(null);
  const startHoverPrefetch = (t: ShownTitle) => {
    if (!onPrefetchTitle) return;
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => onPrefetchTitle(t), 150);
  };
  const stopHoverPrefetch = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, open]);

  // Preserve keyboard focus when chat opens from the bottom prompt input (rweb.md #7)
  useEffect(() => {
    if (open && focusInputToken > 0) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [open, focusInputToken]);

  if (!open) return null;

  return (
    <section className="chat-dock" aria-label="Chat with Movify">
      <div className="chat-head">
        <span className="chat-title">Movify chat</span>
        <button type="button" onClick={onOpenTaste}>
          My taste
        </button>
        <button type="button" onClick={onNewChat}>
          New chat
        </button>
        <button
          type="button"
          aria-label="Close chat"
          aria-expanded={open}
          onClick={onCollapse}
        >
          Collapse
        </button>
      </div>

      {!aiConfigured && (
        <div className="chat-config-note" role="status">
          AI chat is not configured on the server yet. Add your AI key to enable live recommendations.
        </div>
      )}

      <div
        className="chat-log"
        ref={logRef}
        role="log"
        aria-live="polite"
        aria-label="Chat messages"
      >
        {messages.length === 0 ? (
          <div className="chat-empty">
            <p>Ask for a mood, a vibe, or something like a film you loved.</p>
          </div>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className={`bubble ${msg.role}`}>
              {msg.role === 'assistant' && msg.working && (
                <>
                  <div className="chat-working">
                    <StepsBlock steps={msg.steps} working />
                    <button type="button" className="chat-stop" onClick={onStop}>
                      Stop
                    </button>
                  </div>
                </>
              )}

              {msg.role === 'assistant' && !msg.working && (
                <>
                  <StepsBlock steps={msg.steps} />
                  {msg.text && <p>{renderInlineMarkdown(msg.text)}</p>}
                  {msg.error && (
                    <div className="chat-error" role="alert">
                      <span>{msg.error}</span>
                      {msg.retryText && (
                        <button
                          type="button"
                          className="reset-btn"
                          disabled={busy}
                          onClick={() => onRetry(msg.retryText!)}
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  )}
                  {msg.memories.map((entry) => {
                    if (msg.undoneMemoryIds[entry.id]) return null;
                    const label = plainMemory(entry);
                    const memErr = msg.memoryErrors?.[entry.id];
                    return (
                      <div key={entry.id}>
                        <span className="remember-chip">
                          <span>Remembered: {label}</span>
                          <button
                            type="button"
                            aria-label={`Undo remembering ${label}`}
                            onClick={() => onUndoMemory(msg.id, entry)}
                          >
                            Undo
                          </button>
                        </span>
                        {memErr && (
                          <div className="chat-error" role="alert">
                            <span>{memErr}</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {msg.titles.length > 0 && (
                    <div className="chat-chips">
                      {msg.titles.map((t) => {
                        const key = titleKey(t.type, t.id);
                        return (
                          <button
                            key={key}
                            type="button"
                            className="chip chat-chip"
                            onMouseEnter={() => {
                              onHighlightTitle(key);
                              startHoverPrefetch(t);
                            }}
                            onMouseLeave={() => {
                              onHighlightTitle(null);
                              stopHoverPrefetch();
                            }}
                            onFocus={() => onHighlightTitle(key)}
                            onBlur={() => onHighlightTitle(null)}
                            onClick={() => onOpenTitle(t)}
                          >
                            {t.title}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {msg.suggestions.length > 0 && (
                    <div className="chat-suggestions">
                      {msg.suggestions.map((s) => (
                        <button
                          key={s}
                          type="button"
                          className="suggest-btn"
                          disabled={busy}
                          onClick={() => onSend(s)}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}

              {msg.role === 'user' && <p>{msg.text}</p>}
            </div>
          ))
        )}
      </div>

      {!hasUserMessage && (openersLoading || (openersKey === openerKey && openers.length > 0)) && (
        <div className="chat-suggestions chat-openers" aria-label="Suggested starters">
          {openersLoading && (openersKey !== openerKey || openers.length === 0)
            ? [0, 1, 2].map((i) => (
                <span key={i} className="suggest-btn suggest-skeleton" aria-hidden="true">
                  &nbsp;
                </span>
              ))
            : openers.map((s) => (
                <button key={s} type="button" className="suggest-btn" disabled={busy} onClick={() => onSend(s)}>
                  {s}
                </button>
              ))}
        </div>
      )}

      {aboutLabel && (
        <div className="about-chip-row">
          <span className="about-chip">
            About: {aboutLabel}
            <button type="button" aria-label="Ask generally instead" title="Ask generally" onClick={clearAbout}>
              ×
            </button>
          </span>
        </div>
      )}

      <form
        className="prompt-pill chat-dock-pill"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = draft.trim();
          if (!trimmed || busy) return;
          onDraftChange('');
          onSend(trimmed);
        }}
      >
        <label htmlFor="chat-query" className="sr-only">
          Ask Movify
        </label>
        <input
          ref={inputRef}
          id="chat-query"
          type="text"
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          placeholder={aboutLabel ? `Ask about ${aboutLabel}` : 'Ask a follow-up or new mood'}
          maxLength={4000}
          spellCheck={false}
        />
        <button
          className="send-btn"
          type="submit"
          aria-label="Send message"
          disabled={busy || !draft.trim()}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 12h13M13 6l6 6-6 6" />
          </svg>
        </button>
      </form>

      <div className="chat-foot-note">
        Saved only on this computer. New chat clears this conversation, not your taste memory.
      </div>
    </section>
  );
}
