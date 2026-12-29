import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  LibraryItem,
  LibraryTab,
  OpinionKind,
  TasteEntry,
  TitleReactionState,
} from '../types';
import { titleKey } from '../types';
import { plainMemory, plainMemorySentence } from '../format';
import { toW342PosterUrl } from '../posterArt';
import { ReactionButtons } from './ReactionButtons';
import { ReasonDisplay, ReasonEditor, type SaveReasonFn } from './ReasonEditor';
import { reasonForTitle } from '../hooks/useReactions';
import { DebugDownload } from './DebugDownload';
import { MediaRowSkeleton, SkeletonShell, TasteRowSkeleton, useDelayedFlag } from './Skeleton';

type Props = {
  open: boolean;
  tab: LibraryTab;
  items: LibraryItem[];
  tasteEntries: TasteEntry[];
  reactions: Record<string, TitleReactionState>;
  savingKeys: Record<string, boolean>;
  loading: boolean;
  error: string | null;
  tasteLoading: boolean;
  tasteError: string | null;
  canUndo: boolean;
  undoBusy: boolean;
  onTabChange: (tab: LibraryTab) => void;
  onClose: () => void;
  onRetryLibrary: () => void;
  onRetryTaste: () => void;
  onOpenTitle: (item: LibraryItem) => void;
  onPrefetchTitle?: (item: LibraryItem) => void;
  onToggleOpinion: (
    target: { type: NonNullable<LibraryItem['type']>; id: number; title: string },
    kind: OpinionKind,
  ) => void;
  onRemoveItem: (item: LibraryItem) => void;
  onUndo: () => void;
  onDeleteTasteOne: (id: string) => void;
  onForgetAllTaste: () => void;
  onSaveReason: SaveReasonFn;
};

function LibThumb({ url, title }: { url: string | null; title: string }) {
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

export function LibraryPanel({
  open,
  tab,
  items,
  tasteEntries,
  reactions,
  savingKeys,
  loading,
  error,
  tasteLoading,
  tasteError,
  canUndo,
  undoBusy,
  onTabChange,
  onClose,
  onRetryLibrary,
  onRetryTaste,
  onOpenTitle,
  onPrefetchTitle,
  onToggleOpinion,
  onRemoveItem,
  onUndo,
  onDeleteTasteOne,
  onForgetAllTaste,
  onSaveReason,
}: Props) {
  const [filter, setFilter] = useState('');
  const [armed, setArmed] = useState(false);
  const [editingReasonKey, setEditingReasonKey] = useState<string | null>(null);
  const showLibShimmer = useDelayedFlag(loading && items.length === 0, 120);
  const showTasteShimmer = useDelayedFlag(tasteLoading && tasteEntries.length === 0, 120);
  const hoverTimerRef = useRef<number | null>(null);

  // Reset confirmation state whenever the panel closes — even via Escape (rweb.md #3)
  useEffect(() => {
    if (!open) {
      setArmed(false);
      setEditingReasonKey(null);
    }
  }, [open]);

  const enriched = useMemo(() => {
    return items.map((it) => {
      if (it.type && it.id !== null) {
        const key = titleKey(it.type, it.id);
        const live = reactions[key];
        const reason = it.reason ?? reasonForTitle(tasteEntries, key);
        if (live) {
          return { ...it, loved: live.loved, notForMe: live.notForMe, watched: live.watched, reason: live.notForMe ? reason : null };
        }
        return { ...it, reason };
      }
      return it;
    });
  }, [items, reactions, tasteEntries]);

  const lovedItems = useMemo(() => enriched.filter((it) => it.loved), [enriched]);
  const notForMeItems = useMemo(() => enriched.filter((it) => it.notForMe), [enriched]);
  const watchedItems = useMemo(() => enriched.filter((it) => it.watched), [enriched]);

  const needle = filter.trim().toLowerCase();
  const visibleItems = useMemo(() => {
    const base =
      tab === 'loved' ? lovedItems : tab === 'not_for_me' ? notForMeItems : watchedItems;
    if (!needle) return base;
    return base.filter((it) => it.title.toLowerCase().includes(needle));
  }, [lovedItems, needle, notForMeItems, tab, watchedItems]);

  const visibleNotes = useMemo(() => {
    if (!needle) return tasteEntries;
    return tasteEntries.filter(
      (e) =>
        plainMemorySentence(e).toLowerCase().includes(needle) ||
        e.quote.toLowerCase().includes(needle),
    );
  }, [needle, tasteEntries]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="library-panel" role="dialog" aria-modal="true" aria-label="My library">
        <div className="panel-head">
          <h2>My library</h2>
          <div className="panel-head-actions">
            {canUndo && (
              <button type="button" className="reset-btn" disabled={undoBusy} onClick={onUndo}>
                Undo
              </button>
            )}
            <button
              type="button"
              className="close-btn"
              aria-label="Close my library"
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </div>

        <div className="panel-tabs" role="tablist" aria-label="Library sections">
          {(
            [
              ['loved', 'Loved', lovedItems.length],
              ['not_for_me', 'Not for me', notForMeItems.length],
              ['watched', 'Watched', watchedItems.length],
              ['taste', 'Taste notes', tasteEntries.length],
            ] as Array<[LibraryTab, string, number]>
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              className="tab-btn"
              aria-selected={tab === id}
              onClick={() => onTabChange(id)}
            >
              <span>{label}</span>
              <span className="tab-count">{count}</span>
            </button>
          ))}
        </div>

        <div className="panel-search-row">
          <label htmlFor="library-filter" className="sr-only">
            Filter library
          </label>
          <input
            id="library-filter"
            type="search"
            value={filter}
            placeholder={tab === 'taste' ? 'Filter taste notes…' : 'Filter your titles…'}
            onChange={(e) => setFilter(e.target.value)}
          />
          {filter && (
            <button type="button" className="reset-btn" onClick={() => setFilter('')}>
              Clear
            </button>
          )}
        </div>

        {tab !== 'taste' ? (
          <>
            {error && (
              <div className="inline-error" role="alert">
                <span>{error}</span>
                <button type="button" className="reset-btn" onClick={onRetryLibrary}>
                  Retry
                </button>
              </div>
            )}
            <div className="panel-scroll" role="tabpanel" aria-label={tab} aria-busy={loading || undefined}>
              {loading && items.length === 0 ? (
                <>
                  <span className="sr-only" role="status">
                    Loading your library…
                  </span>
                  <SkeletonShell shimmering={showLibShimmer}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <MediaRowSkeleton />
                      <MediaRowSkeleton />
                      <MediaRowSkeleton />
                      <MediaRowSkeleton />
                    </div>
                  </SkeletonShell>
                </>
              ) : visibleItems.length === 0 ? (
                <div className="panel-empty">
                  {needle
                    ? `No matches for “${filter.trim()}”.`
                    : tab === 'loved'
                      ? 'Nothing loved yet — open any poster or use Search to mark titles you love.'
                      : tab === 'not_for_me'
                        ? 'Nothing marked as not for me yet.'
                        : 'Nothing watched yet. Loving or skipping a title automatically marks it watched.'}
                </div>
              ) : (
                visibleItems.map((item) => {
                  const hasTmdb = Boolean(item.type && item.id !== null);
                  const key = hasTmdb ? titleKey(item.type!, item.id!) : item.entryIds.join(',');
                  const state: TitleReactionState = {
                    loved: item.loved,
                    notForMe: item.notForMe,
                    watched: item.watched,
                  };
                  const watchedOnly = state.watched && !state.loved && !state.notForMe;
                  return (
                    <div className="media-row" key={key}>
                      <button
                        type="button"
                        className="media-row-main"
                        disabled={!hasTmdb}
                        onClick={() => {
                          if (hasTmdb) onOpenTitle(item);
                        }}
                        onMouseEnter={() => {
                          if (!hasTmdb || !onPrefetchTitle) return;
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
                        <LibThumb url={item.posterUrl} title={item.title} />
                        <span className="media-info">
                          <span className="media-title">{item.title}</span>
                          <span className="media-meta">
                            <span>
                              {item.type === 'movie'
                                ? 'Film'
                                : item.type === 'tv'
                                  ? 'Series'
                                  : 'Saved title'}
                            </span>
                            {item.year && <span>· {item.year}</span>}
                            {watchedOnly && <span className="watched-pill">Watched</span>}
                          </span>
                        </span>
                      </button>
                      <div className="media-row-actions">
                        {hasTmdb && (
                          <ReactionButtons
                            compact
                            state={state}
                            disabled={Boolean(savingKeys[key])}
                            titleLabel={item.title}
                            onToggle={(kind) =>
                              onToggleOpinion(
                                { type: item.type!, id: item.id!, title: item.title },
                                kind,
                              )
                            }
                          />
                        )}
                        <button
                          type="button"
                          className="taste-delete"
                          aria-label={`Remove ${item.title} from library`}
                          onClick={() => onRemoveItem(item)}
                        >
                          ×
                        </button>
                      </div>
                      {hasTmdb && item.notForMe && (
                        <div className="reason-row">
                          {editingReasonKey === key ? (
                            <ReasonEditor
                              target={{ type: item.type!, id: item.id!, title: item.title }}
                              initialReason={item.reason ?? null}
                              autoFocus
                              onSave={onSaveReason}
                              onDone={() => setEditingReasonKey(null)}
                              onCancel={() => setEditingReasonKey(null)}
                            />
                          ) : item.reason ? (
                            <ReasonDisplay
                              reason={item.reason}
                              onEdit={() => setEditingReasonKey(key)}
                            />
                          ) : (
                            <button
                              type="button"
                              className="reset-btn reason-edit"
                              aria-label={`Add a reason for ${item.title}`}
                              onClick={() => setEditingReasonKey(key)}
                            >
                              Add reason
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </>
        ) : (
          <>
            {tasteError && (
              <div className="inline-error" role="alert">
                <span>{tasteError}</span>
                <button type="button" className="reset-btn" onClick={onRetryTaste}>
                  Retry
                </button>
              </div>
            )}
            <div className="panel-scroll" role="tabpanel" aria-label="Taste notes" aria-busy={tasteLoading || undefined}>
              {tasteLoading && tasteEntries.length === 0 ? (
                <>
                  <span className="sr-only" role="status">
                    Loading your taste notes…
                  </span>
                  <SkeletonShell shimmering={showTasteShimmer}>
                    <TasteRowSkeleton />
                    <TasteRowSkeleton />
                    <TasteRowSkeleton />
                  </SkeletonShell>
                </>
              ) : visibleNotes.length === 0 ? (
                <div className="panel-empty">
                  {needle
                    ? `No taste notes match “${filter.trim()}”.`
                    : 'Nothing saved yet — tell Movify things like “I hate gore”, or mark titles with Love it.'}
                </div>
              ) : (
                <div className="taste-list">
                  {visibleNotes.map((entry) => (
                    <div className="taste-entry" key={entry.id}>
                      <span className="taste-what">
                        {plainMemorySentence(entry)}
                        {entry.quote && <span className="taste-quote">“{entry.quote}”</span>}
                      </span>
                      <button
                        type="button"
                        className="taste-delete"
                        aria-label={`Forget: ${plainMemory(entry)}`}
                        onClick={() => onDeleteTasteOne(entry.id)}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="taste-foot">
              <button
                type="button"
                className={`reset-btn forget-all${armed ? ' confirm' : ''}`}
                disabled={tasteEntries.length === 0}
                onClick={() => {
                  if (!armed) {
                    setArmed(true);
                    return;
                  }
                  setArmed(false);
                  onForgetAllTaste();
                }}
              >
                {armed ? 'Tap again to forget everything' : 'Forget everything'}
              </button>
              <span className="chat-foot-note">Saved only on this computer.</span>
            </div>
          </>
        )}
        <DebugDownload />
      </section>
    </div>
  );
}
