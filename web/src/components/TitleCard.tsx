import { useEffect, useRef, useState } from 'react';
import type {
  MoodName,
  OpinionKind,
  StageTitle,
  TitleDetailsResponse,
  TitleReactionState,
} from '../types';
import type { BecauseRef, TitleVibes } from '../categories';
import { formatVibeLabel, resolveGenreId } from '../categories';
import { getVibeLabel } from '../vibeCache';
import { initialsFor, scoreAria, scoreCaption, scoreMax } from '../format';
import { ReactionButtons } from './ReactionButtons';
import { ReasonDisplay, ReasonEditor, type SaveReasonFn } from './ReasonEditor';
import {
  AboutSkeleton,
  CastSkeleton,
  GenreChipsSkeleton,
  RatingTilesSkeleton,
  SectionSlot,
  SkeletonShell,
  WatchSkeleton,
  useDelayedFlag,
} from './Skeleton';

type PersonEntry = {
  id: number;
  name: string;
  role: string;
  profileUrl: string | null;
  isLead: boolean;
};

type Props = {
  open: boolean;
  stageItem: StageTitle | null;
  details: TitleDetailsResponse | null;
  loading: boolean;
  error: string | null;
  synopsis: string | null;
  synopsisLoading: boolean;
  synopsisError: string | null;
  mood: MoodName;
  vibes?: TitleVibes | null;
  vibesSettled?: boolean;
  because?: BecauseRef | null;
  activeGenreId?: number | null;
  activeVibeId?: string | null;
  reaction: TitleReactionState;
  savingReaction: boolean;
  reactionError: string | null;
  userReason?: string | null;
  onSaveReason?: SaveReasonFn;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onClose: () => void;
  onRetry: () => void;
  onRetrySynopsis: () => void;
  onSelectPerson: (id: number, name: string, role: string) => void;
  onSelectGenre?: (genreId: number, genreName: string) => void;
  onSelectVibe?: (vibeId: string, vibeLabel: string) => void;
  onSelectBecause?: (ref: BecauseRef) => void;
  onToggleOpinion: (kind: OpinionKind) => void;
};

function PortraitAvatar({
  name,
  profileUrl,
  isLead,
}: {
  name: string;
  profileUrl: string | null;
  isLead: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setBroken(false);
    setLoaded(false);
  }, [profileUrl]);

  return (
    <span className={`portrait${isLead ? ' is-lead' : ''}`} aria-hidden="true">
      <span className="portrait-initials">{initialsFor(name)}</span>
      {profileUrl && !broken && (
        <img
          className={`portrait-img${loaded ? ' is-loaded' : ''}`}
          src={profileUrl}
          alt=""
          loading="lazy"
          crossOrigin="anonymous"
          onLoad={() => setLoaded(true)}
          onError={() => setBroken(true)}
        />
      )}
    </span>
  );
}

function GrowBar({ pct, ariaLabel }: { pct: number; ariaLabel: string }) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div className="bar" role="img" aria-label={ariaLabel}>
      <i style={{ width: `${clamped}%` }} />
    </div>
  );
}

function SectionError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <p className="extra-note section-retry">
      <span>{message}</span>
      <button type="button" className="reset-btn" onClick={onRetry}>
        Retry
      </button>
    </p>
  );
}

const RESERVE_ABOUT = 67;
const RESERVE_RATINGS = 136;
const RESERVE_CAST = 112;
const RESERVE_WATCH = 60;
const RESERVE_GENRES = 27;

export function TitleCard({
  open,
  stageItem,
  details,
  loading,
  error,
  synopsis,
  synopsisLoading,
  synopsisError,
  mood: _mood,
  vibes = null,
  vibesSettled = false,
  because = null,
  activeGenreId = null,
  activeVibeId = null,
  reaction,
  savingReaction,
  reactionError,
  userReason = null,
  onSaveReason,
  scrollRef,
  onClose,
  onRetry,
  onRetrySynopsis,
  onSelectPerson,
  onSelectGenre,
  onSelectVibe,
  onSelectBecause,
  onToggleOpinion,
}: Props) {
  void _mood;
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevOpenRef = useRef(false);
  const titleKeyNow = stageItem?.key ?? null;

  const detailsLoading = loading && !details;
  const aboutLoading = !synopsis && !synopsisError && (loading || synopsisLoading);
  const anyLoading = detailsLoading || aboutLoading;

  // Hold skeletons invisible for ~120 ms so fast loads never flash a shimmer.
  const showDetailsShimmer = useDelayedFlag(detailsLoading, 120, titleKeyNow ?? '');
  const showAboutShimmer = useDelayedFlag(aboutLoading, 120, titleKeyNow ?? '');

  // Move focus into the card on open so keyboard users land inside the dialog (rweb.md #8)
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      closeBtnRef.current?.focus({ preventScroll: true });
    }
    prevOpenRef.current = open;
  }, [open]);

  // A new title always starts at the top of the card.
  useEffect(() => {
    if (titleKeyNow && scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [titleKeyNow, scrollRef]);

  const title = details?.title ?? stageItem?.title ?? '';
  const typeLabel = (details?.type ?? stageItem?.type) === 'tv' ? 'Series' : 'Film';
  const year = details?.year ?? stageItem?.year;
  const ignored = stageItem?.ignored;

  const metaParts: string[] = [];
  if (year) metaParts.push(year);
  if (details?.runtimeMinutes && details.type === 'movie') {
    metaParts.push(`${details.runtimeMinutes} min`);
  }
  if (details?.seasons && details.type === 'tv') {
    metaParts.push(`${details.seasons} ${details.seasons === 1 ? 'season' : 'seasons'}`);
  }
  if (ignored && ignored > 0) metaParts.push(`${ignored}% ignored`);
  const metaLine = metaParts.join(' · ');

  const ratings = details?.ratings ?? details?.externalRatings ?? null;
  const scores = ratings?.scores ?? [];

  const people: PersonEntry[] = [];
  const seenIds = new Set<number>();
  if (details) {
    for (const d of details.directors) {
      if (seenIds.has(d.id)) continue;
      seenIds.add(d.id);
      people.push({
        id: d.id,
        name: d.name,
        role: d.job || 'Director',
        profileUrl: d.profileUrl,
        isLead: true,
      });
    }
    for (const c of details.cast) {
      if (seenIds.has(c.id)) continue;
      seenIds.add(c.id);
      people.push({
        id: c.id,
        name: c.name,
        role: 'Cast',
        profileUrl: c.profileUrl,
        isLead: false,
      });
    }
  }

  const wp = details?.watchProvidersIN;
  const hasFlatrate = Boolean(wp && wp.flatrate.length > 0);
  const hasRent = Boolean(wp && wp.rent.length > 0);
  const hasBuy = Boolean(wp && wp.buy.length > 0);
  const hasAnyWatch = hasFlatrate || hasRent || hasBuy;

  const reason = stageItem?.reason;
  const watchedOnly = reaction.watched && !reaction.loved && !reaction.notForMe;

  // Optional "why not for me" field: opens when Not for me turns on, shows
  // the saved reason with Edit otherwise, and stays quiet after a skip.
  const reasonKey = stageItem?.key ?? '';
  const [reasonUi, setReasonUi] = useState<{ key: string; mode: 'closed' | 'editor' | 'saved' }>({
    key: '',
    mode: 'closed',
  });
  if (reasonUi.key !== reasonKey) {
    setReasonUi({ key: reasonKey, mode: 'closed' });
  }
  const [dismissedReasons, setDismissedReasons] = useState<string[]>([]);
  const reasonMode = reasonUi.key === reasonKey ? reasonUi.mode : 'closed';

  const handleToggleOpinion = (kind: OpinionKind) => {
    onToggleOpinion(kind);
    if (!stageItem) return;
    if (kind === 'not_for_me' && !reaction.notForMe) {
      setDismissedReasons((prev) => prev.filter((k) => k !== reasonKey));
      setReasonUi({ key: reasonKey, mode: 'editor' });
    } else if (kind !== 'not_for_me' || reaction.notForMe) {
      setReasonUi({ key: reasonKey, mode: 'closed' });
    }
  };

  // Epic is shown as a genre on the card, not repeated among the vibe chips.
  const epicAsGenre = Boolean(
    vibes &&
      (vibes.lead === 'epic' ||
        (vibes.supporting || []).some((s) => s.id === 'epic' && s.strength >= 0.5)),
  );

  const statusText = anyLoading
    ? `Loading details for ${title || 'this title'}`
    : details
      ? `Details loaded for ${details.title}`
      : '';

  return (
    <aside
      className={`detail${open ? ' open' : ''}`}
      role="dialog"
      aria-modal="false"
      aria-labelledby="detailTitle"
      aria-hidden={!open}
      inert={!open}
    >
      <div className="sr-only" role="status" aria-live="polite">
        {statusText}
      </div>
      <div className="detail-scroll" ref={scrollRef}>
        <div className="detail-head">
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">{typeLabel}</div>
            <h2 id="detailTitle">{title}</h2>
            <div className="meta">{metaLine}</div>
            {because && (
              <p className="because-line">
                Because you loved{' '}
                <button
                  type="button"
                  className="because-link"
                  onClick={() => onSelectBecause?.(because)}
                >
                  {because.title}
                </button>
              </p>
            )}
            <div className="chips" style={{ marginTop: 10 }}>
              {vibes && vibes.source === 'ai' ? (
                <>
                  {vibes.lead !== 'epic' && (
                    <button
                      type="button"
                      className={`chip mood-chip${activeVibeId === vibes.lead ? ' is-active' : ''}`}
                      aria-pressed={activeVibeId === vibes.lead}
                      aria-label={`Show ${getVibeLabel(vibes.lead)} titles`}
                      onClick={() => onSelectVibe?.(vibes.lead, getVibeLabel(vibes.lead))}
                    >
                      {getVibeLabel(vibes.lead)}
                    </button>
                  )}
                  {vibes.supporting
                    .slice(0, 2)
                    .filter((sup) => !(sup.id === 'epic' && sup.strength >= 0.5))
                    .map((sup) => {
                    const supLabel = getVibeLabel(sup.id) || formatVibeLabel(sup.id);
                    const isActive = activeVibeId === sup.id;
                    return (
                      <button
                        key={sup.id}
                        type="button"
                        className={`chip chip-secondary chip-sm${isActive ? ' is-active' : ''}`}
                        aria-pressed={isActive}
                        aria-label={`Show ${supLabel} titles`}
                        onClick={() => onSelectVibe?.(sup.id, supLabel)}
                      >
                        {supLabel}
                      </button>
                    );
                  })}
                </>
              ) : !vibesSettled && open ? (
                <span className="skeleton-shell is-shimmering" aria-label="Loading vibe">
                  <span className="skel vibe-chip-skel" />
                </span>
              ) : null}
              {watchedOnly && <span className="watched-pill">Watched</span>}
            </div>
          </div>
          <button
            ref={closeBtnRef}
            className="close-btn"
            type="button"
            aria-label="Close details"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        {reason && (
          <div className="section-fade">
            <div className="section-label">Why Movify picked it</div>
            <p className="why-line">{reason}</p>
          </div>
        )}

        <div>
          <div className="section-label">About</div>
          <SectionSlot
            reserve={RESERVE_ABOUT}
            loading={aboutLoading}
            skeleton={
              <SkeletonShell shimmering={showAboutShimmer}>
                <AboutSkeleton />
              </SkeletonShell>
            }
          >
            {synopsis ? (
              <p className="why-line">{synopsis}</p>
            ) : synopsisError ? (
              <SectionError message="Could not load the summary." onRetry={onRetrySynopsis} />
            ) : error ? (
              <SectionError message="Could not load the summary." onRetry={onRetry} />
            ) : (
              <p className="extra-note">No description available yet.</p>
            )}
          </SectionSlot>
        </div>

        <div>
          <div className="section-label">Ratings</div>
          <SectionSlot
            reserve={RESERVE_RATINGS}
            loading={detailsLoading}
            skeleton={
              <SkeletonShell shimmering={showDetailsShimmer}>
                <RatingTilesSkeleton />
              </SkeletonShell>
            }
          >
            {scores.length > 0 ? (
              <div className="ratings">
                {scores.map((score) => {
                  const cap = scoreCaption(score);
                  const pct = Math.max(
                    0,
                    Math.min(100, Math.round((score.value / scoreMax(score.scale)) * 100)),
                  );
                  return (
                    <div className="rating" key={score.source}>
                      <div className="rating-row">
                        <span>{score.label}</span>
                        <strong>{score.display}</strong>
                      </div>
                      {cap && <small>{cap}</small>}
                      <GrowBar pct={pct} ariaLabel={scoreAria(score)} />
                    </div>
                  );
                })}
              </div>
            ) : details?.rating ? (
              <div className="ratings">
                <div className="rating">
                  <div className="rating-row">
                    <span>TMDB</span>
                    <strong>{details.rating.toFixed(1)}/10</strong>
                  </div>
                  <GrowBar
                    pct={Math.round((details.rating / 10) * 100)}
                    ariaLabel={`TMDB ${details.rating.toFixed(1)} out of 10`}
                  />
                </div>
                {details.ratingsError && (
                  <div className="extra-note" style={{ alignSelf: 'center' }}>
                    {details.ratingsError}
                  </div>
                )}
              </div>
            ) : error && !details ? (
              <SectionError message="Ratings could not be loaded." onRetry={onRetry} />
            ) : (
              <p className="extra-note">{details?.ratingsError ?? 'No ratings yet.'}</p>
            )}
          </SectionSlot>
        </div>

        <div>
          <div className="section-label">Cast and director</div>
          <SectionSlot
            reserve={RESERVE_CAST}
            loading={detailsLoading}
            skeleton={
              <SkeletonShell shimmering={showDetailsShimmer}>
                <CastSkeleton />
              </SkeletonShell>
            }
          >
            {people.length > 0 ? (
              <div
                className="cast-row"
                tabIndex={0}
                role="region"
                aria-label="Cast and director — scroll horizontally"
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                    e.preventDefault();
                    e.stopPropagation();
                    e.currentTarget.scrollBy({ left: e.key === 'ArrowLeft' ? -72 : 72 });
                  }
                }}
              >
                {people.map((person) => (
                  <button
                    key={`${person.id}-${person.role}`}
                    type="button"
                    className={`cast-person${person.isLead ? ' is-lead' : ''}`}
                    title={person.name}
                    aria-label={`${person.isLead ? 'Show titles by' : 'Show titles with'} ${person.name}`}
                    onClick={() => onSelectPerson(person.id, person.name, person.role)}
                  >
                    <PortraitAvatar
                      name={person.name}
                      profileUrl={person.profileUrl}
                      isLead={person.isLead}
                    />
                    <span className="cast-name">{person.name}</span>
                    <span className="cast-role">{person.role}</span>
                  </button>
                ))}
              </div>
            ) : error && !details ? (
              <SectionError message="Cast could not be loaded." onRetry={onRetry} />
            ) : (
              <p className="extra-note">No cast details available.</p>
            )}
          </SectionSlot>
        </div>

        <div>
          <div className="section-label">Where to watch in India</div>
          <SectionSlot
            reserve={RESERVE_WATCH}
            loading={detailsLoading}
            skeleton={
              <SkeletonShell shimmering={showDetailsShimmer}>
                <WatchSkeleton />
              </SkeletonShell>
            }
          >
            {error && !details ? (
              <SectionError message="Availability could not be loaded." onRetry={onRetry} />
            ) : hasAnyWatch && wp ? (
              <div className="watch-groups">
                {hasFlatrate && (
                  <div className="watch-group">
                    <span className="watch-sublabel">Stream</span>
                    <div className="chips">
                      {wp.flatrate.map((p) => (
                        <span className="chip" key={`f-${p}`}>
                          {p}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {hasRent && (
                  <div className="watch-group">
                    <span className="watch-sublabel">Rent</span>
                    <div className="chips">
                      {wp.rent.map((p) => (
                        <span className="chip chip-secondary" key={`r-${p}`}>
                          {p}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {hasBuy && (
                  <div className="watch-group">
                    <span className="watch-sublabel">Buy</span>
                    <div className="chips">
                      {wp.buy.map((p) => (
                        <span className="chip chip-secondary" key={`b-${p}`}>
                          {p}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                <div className="jw-credit">Streaming data by JustWatch</div>
              </div>
            ) : (
              <div className="watch-groups">
                <p className="extra-note">Not currently listed on streaming platforms in India.</p>
                <div className="jw-credit">Streaming data by JustWatch</div>
              </div>
            )}
          </SectionSlot>
        </div>

        {(detailsLoading || (details && details.genres.length > 0) || (error && !details)) && (
          <div>
            <div className="section-label">Genres</div>
            <SectionSlot
              reserve={RESERVE_GENRES}
              loading={detailsLoading}
              skeleton={
                <SkeletonShell shimmering={showDetailsShimmer}>
                  <GenreChipsSkeleton />
                </SkeletonShell>
              }
            >
              {error && !details ? (
                <SectionError message="Genres could not be loaded." onRetry={onRetry} />
              ) : details ? (
                <div className="chips">
                  {details.genres.map((g, idx) => {
                    const gid = resolveGenreId(g) ?? details.genreIds?.[idx];
                    if (gid != null && onSelectGenre) {
                      const isActive = activeGenreId === gid;
                      return (
                        <button
                          key={g}
                          type="button"
                          className={`chip chip-secondary${isActive ? ' is-active' : ''}`}
                          aria-pressed={isActive}
                          aria-label={`Show ${g} titles`}
                          onClick={() => onSelectGenre(gid, g)}
                        >
                          {g}
                        </button>
                      );
                    }
                    return (
                      <span className="chip chip-secondary" key={g}>
                        {g}
                      </span>
                    );
                  })}
                  {epicAsGenre ? (
                    onSelectVibe ? (
                      <button
                        type="button"
                        className={`chip chip-secondary${activeVibeId === 'epic' ? ' is-active' : ''}`}
                        aria-pressed={activeVibeId === 'epic'}
                        aria-label="Show Epic titles"
                        onClick={() => onSelectVibe('epic', 'Epic')}
                      >
                        Epic
                      </button>
                    ) : (
                      <span className="chip chip-secondary">Epic</span>
                    )
                  ) : (
                    !vibesSettled &&
                    open && (
                      <span
                        className="chip chip-secondary"
                        style={{ visibility: 'hidden' }}
                        aria-hidden="true"
                      >
                        Epic
                      </span>
                    )
                  )}
                </div>
              ) : (
                <p className="extra-note">No genres available.</p>
              )}
            </SectionSlot>
          </div>
        )}

        {reactionError && (
          <div className="inline-error" role="alert">
            <span>{reactionError}</span>
          </div>
        )}
      </div>

      {stageItem && reaction.notForMe && onSaveReason && reasonMode === 'editor' && (
        <ReasonEditor
          key={stageItem.key}
          target={{ type: stageItem.type, id: stageItem.id, title: stageItem.title }}
          initialReason={userReason}
          onSave={onSaveReason}
          onDone={(saved) => {
            setReasonUi({ key: reasonKey, mode: saved ? 'saved' : 'closed' });
          }}
          onCancel={() => {
            if (!userReason) {
              setDismissedReasons((prev) =>
                prev.includes(reasonKey) ? prev : [...prev, reasonKey],
              );
            }
            setReasonUi({ key: reasonKey, mode: 'closed' });
          }}
        />
      )}
      {stageItem &&
        reaction.notForMe &&
        userReason &&
        reasonMode !== 'editor' &&
        !dismissedReasons.includes(reasonKey) && (
          <ReasonDisplay
            reason={userReason}
            thanks={reasonMode === 'saved'}
            onEdit={() => setReasonUi({ key: reasonKey, mode: 'editor' })}
          />
        )}

      <ReactionButtons
        state={reaction}
        disabled={savingReaction || !stageItem}
        titleLabel={title}
        onToggle={handleToggleOpinion}
      />
    </aside>
  );
}
