import { useEffect } from 'react';
import { SkeletonShell, useDelayedFlag } from './Skeleton';
import { clearAbout, setAboutContext, useAbout } from '../about';

type Props = {
  chatOpen: boolean;
  draft: string;
  busy: boolean;
  statusPrefix: string | null;
  statusLabel: string | null;
  personLoading?: boolean;
  isPersonView: boolean;
  browseOpen?: boolean;
  hasChatMessages: boolean;
  fallbackMode: boolean;
  personalised: boolean | null;
  showNewPicks?: boolean;
  newPicksDisabled?: boolean;
  showPreviousPicks?: boolean;
  onNewPicks?: () => void;
  onPreviousPicks?: () => void;
  onToggleBrowse?: () => void;
  onDraftChange: (value: string) => void;
  onSubmit: (text: string) => void;
  onOpenChat: () => void;
  onReset: () => void;
  onBack: () => void;
  undoNotice?: { title: string; label: string; busy: boolean; onUndo: () => void } | null;
};

export function PromptDock({
  chatOpen,
  draft,
  busy,
  statusPrefix,
  statusLabel,
  personLoading = false,
  isPersonView,
  browseOpen = false,
  hasChatMessages,
  fallbackMode,
  personalised,
  showNewPicks = false,
  newPicksDisabled = false,
  showPreviousPicks = false,
  onNewPicks,
  onPreviousPicks,
  onToggleBrowse,
  onDraftChange,
  onSubmit,
  onOpenChat,
  onReset,
  onBack,
  undoNotice = null,
}: Props) {
  const showPersonShimmer = useDelayedFlag(personLoading, 120);
  const about = useAbout();
  const aboutLabel = !about.cleared ? (about.title ?? about.personName) : null;
  useEffect(() => {
    setAboutContext({ personName: isPersonView && !personLoading && statusLabel ? statusLabel : null, inPerson: isPersonView });
  }, [isPersonView, personLoading, statusLabel]);
  return (
    <div className={`bottom-dock${chatOpen ? ' chat-docked' : ''}`}>
      {statusLabel && (
        <div
          className={`status show${isPersonView ? ' person-view' : ''}`}
          role="status"
          aria-live="polite"
        >
          {personLoading ? (
            <span className="status-text" aria-busy="true">
              <SkeletonShell shimmering={showPersonShimmer}>
                <span className="skel status-skel-bar" />
              </SkeletonShell>
              <span className="sr-only">Loading filmography…</span>
            </span>
          ) : (
            <span className="status-text">
              {statusPrefix && <span>{statusPrefix}</span>}
              <strong>{statusLabel}</strong>
            </span>
          )}
          {isPersonView ? (
            <span className="status-actions">
              {onToggleBrowse && (
                <button
                  className="reset-btn"
                  type="button"
                  aria-expanded={browseOpen}
                  onClick={onToggleBrowse}
                >
                  Browse
                </button>
              )}
              <button className="reset-btn" type="button" onClick={onBack}>
                Back
              </button>
            </span>
          ) : (
            <button className="reset-btn" type="button" onClick={onReset}>
              Reset
            </button>
          )}
        </div>
      )}

      {undoNotice && (
        <div className="undo-notice" role="status">
          <span>
            <strong>{undoNotice.title}</strong> · {undoNotice.label}
          </span>
          <button
            type="button"
            className="reset-btn"
            disabled={undoNotice.busy}
            aria-label={`Undo change for ${undoNotice.title}`}
            onClick={undoNotice.onUndo}
          >
            Undo
          </button>
        </div>
      )}

      {!chatOpen && aboutLabel && (
        <div className="about-chip-row">
          <span className="about-chip">
            About: {aboutLabel}
            <button type="button" aria-label="Ask generally instead" title="Ask generally" onClick={clearAbout}>
              ×
            </button>
          </span>
        </div>
      )}

      {!chatOpen && (
        <form
          className="prompt-pill"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = draft.trim();
            if (!trimmed || busy) return;
            onDraftChange('');
            onSubmit(trimmed);
          }}
        >
          <label htmlFor="query" className="sr-only">
            Describe what you feel like watching
          </label>
          <input
            id="query"
            name="query"
            type="text"
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            onFocus={() => {
              if (hasChatMessages) onOpenChat();
            }}
            placeholder={aboutLabel ? `Ask about ${aboutLabel}` : 'Describe what you feel like watching'}
            maxLength={4000}
            spellCheck={false}
          />
          <button
            className="send-btn"
            type="submit"
            aria-label="Find picks"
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
      )}

      <div className="hint">
        {fallbackMode
          ? 'Flat view · select any title'
          : 'Swipe to spin, pinch to zoom, click a poster'}
        {onToggleBrowse && !isPersonView && (
          <>
            {' · '}
            <button
              type="button"
              className="spin-hint-btn"
              aria-expanded={browseOpen}
              onClick={onToggleBrowse}
            >
              Browse
            </button>
          </>
        )}
        {showNewPicks && (
          <>
            {' · '}
            <button
              type="button"
              className="spin-hint-btn"
              disabled={newPicksDisabled}
              onClick={onNewPicks}
            >
              New picks
            </button>
          </>
        )}
        {showPreviousPicks && (
          <>
            {' · '}
            <button type="button" className="spin-hint-btn" onClick={onPreviousPicks}>
              Previous picks
            </button>
          </>
        )}
      </div>
      {personalised !== null && !statusLabel && (
        <div className="taste-line">
          {personalised
            ? 'Picked for your taste'
            : 'Love a few titles and this will learn your taste'}
        </div>
      )}
    </div>
  );
}
