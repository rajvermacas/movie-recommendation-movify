import { useEffect, useRef, useState } from 'react';
import type { OpinionKind, SearchResult, TitleReactionState } from '../types';
import { titleKey } from '../types';
import { fetchSearch } from '../api';
import { toW342PosterUrl } from '../posterArt';
import { ReactionButtons } from './ReactionButtons';
import { MediaRowSkeleton, SkeletonShell, useDelayedFlag } from './Skeleton';

type Props = {
  open: boolean;
  reactions: Record<string, TitleReactionState>;
  savingKeys: Record<string, boolean>;
  onClose: () => void;
  onOpenTitle: (result: SearchResult) => void;
  onPrefetchTitle?: (result: SearchResult) => void;
  onToggleOpinion: (
    target: { type: SearchResult['type']; id: number; title: string },
    kind: OpinionKind,
  ) => void;
};

function Thumb({ url, title }: { url: string | null; title: string }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);
  const w342 = toW342PosterUrl(url);
  return (
    <span className="media-thumb" aria-hidden="true">
      {w342 && !broken ? (
        <img src={w342} alt="" loading="lazy" onError={() => setBroken(true)} />
      ) : (
        <span>{title.slice(0, 1).toUpperCase()}</span>
      )}
    </span>
  );
}

export function SearchPanel({
  open,
  reactions,
  savingKeys,
  onClose,
  onOpenTitle,
  onPrefetchTitle,
  onToggleOpinion,
}: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    if (open) {
      // Select any previous query so typing replaces it instead of appending.
      inputRef.current?.focus();
      inputRef.current?.select();
    } else {
      abortRef.current?.abort();
      setActiveIndex(-1);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      abortRef.current?.abort();
      setResults([]);
      setLoading(false);
      setError(null);
      setActiveIndex(-1);
      return;
    }

    const timer = window.setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const seq = ++seqRef.current;

      setLoading(true);
      setError(null);
      try {
        const res = await fetchSearch(trimmed, ctrl.signal);
        if (ctrl.signal.aborted || seq !== seqRef.current) return;
        setResults(res.results);
        setActiveIndex(res.results.length > 0 ? 0 : -1);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        if (seq !== seqRef.current) return;
        setError(err instanceof Error ? err.message : 'Search failed.');
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    }, 250);

    return () => {
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const showSearchShimmer = useDelayedFlag(open && loading && results.length === 0, 120);

  if (!open) return null;

  const trimmed = query.trim();

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="search-panel" role="dialog" aria-modal="true" aria-label="Search titles">
        <div className="panel-head">
          <h2>Search</h2>
          <button
            type="button"
            className="close-btn"
            aria-label="Close search"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="panel-search-row">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <label htmlFor="global-search-input" className="sr-only">
            Search movies and series
          </label>
          <input
            ref={inputRef}
            id="global-search-input"
            type="search"
            value={query}
            maxLength={100}
            placeholder="Search movies and series…"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && results.length > 0) {
                e.preventDefault();
                setActiveIndex((i) => (i + 1) % results.length);
              } else if (e.key === 'ArrowUp' && results.length > 0) {
                e.preventDefault();
                setActiveIndex((i) => (i <= 0 ? results.length - 1 : i - 1));
              } else if (e.key === 'Enter' && activeIndex >= 0 && results[activeIndex]) {
                e.preventDefault();
                onOpenTitle(results[activeIndex]);
              }
            }}
          />
          {query && (
            <button type="button" className="reset-btn" onClick={() => setQuery('')}>
              Clear
            </button>
          )}
        </div>

        {error && (
          <div className="inline-error" role="alert">
            <span>{error}</span>
          </div>
        )}

        <div className="panel-scroll" role="list" aria-label="Search results" aria-busy={loading || undefined}>
          {trimmed.length < 2 ? (
            <div className="panel-empty">
              Type at least 2 characters to search TMDB films and series. Titles you already watched or disliked appear here so you can update them.
            </div>
          ) : loading && results.length === 0 ? (
            <>
              <span className="sr-only" role="status">
                Searching…
              </span>
              <SkeletonShell shimmering={showSearchShimmer}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <MediaRowSkeleton />
                  <MediaRowSkeleton />
                  <MediaRowSkeleton />
                  <MediaRowSkeleton />
                </div>
              </SkeletonShell>
            </>
          ) : results.length === 0 ? (
            <div className="panel-empty">No matches found for “{trimmed}”.</div>
          ) : (
            results.map((item, idx) => {
              const key = titleKey(item.type, item.id);
              const liveState: TitleReactionState = reactions[key] ?? {
                loved: item.loved,
                notForMe: item.notForMe,
                watched: item.watched,
              };
              const watchedOnly = liveState.watched && !liveState.loved && !liveState.notForMe;
              return (
                <div
                  key={key}
                  role="listitem"
                  className={`media-row${idx === activeIndex ? ' is-active' : ''}`}
                >
                  <button
                    type="button"
                    className="media-row-main"
                    onClick={() => onOpenTitle(item)}
                    onMouseEnter={() => {
                      if (!onPrefetchTitle) return;
                      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
                      hoverTimerRef.current = window.setTimeout(() => onPrefetchTitle(item), 150);
                    }}
                    onMouseLeave={() => {
                      if (hoverTimerRef.current !== null) {
                        window.clearTimeout(hoverTimerRef.current);
                        hoverTimerRef.current = null;
                      }
                    }}
                  >
                    <Thumb url={item.posterUrl} title={item.title} />
                    <span className="media-info">
                      <span className="media-title">{item.title}</span>
                      <span className="media-meta">
                        <span>{item.type === 'movie' ? 'Film' : 'Series'}</span>
                        {item.year && <span>· {item.year}</span>}
                        {item.rating && <span>· {item.rating.toFixed(1)}/10</span>}
                        {watchedOnly && <span className="watched-pill">Watched</span>}
                      </span>
                    </span>
                  </button>
                  <div className="media-row-actions">
                    <ReactionButtons
                      compact
                      state={liveState}
                      disabled={Boolean(savingKeys[key])}
                      titleLabel={item.title}
                      onToggle={(kind) =>
                        onToggleOpinion({ type: item.type, id: item.id, title: item.title }, kind)
                      }
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
