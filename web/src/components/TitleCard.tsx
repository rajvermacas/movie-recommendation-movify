import { useEffect, useState } from 'react';
import type {
  MoodName,
  ReactionKind,
  StageTitle,
  TitleDetailsResponse,
} from '../types';
import { MOODS } from '../moods';
import { initialsFor, scoreAria, scoreCaption, scoreMax } from '../format';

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
  mood: MoodName;
  reaction: ReactionKind | null;
  savingReaction: boolean;
  reactionError: string | null;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onClose: () => void;
  onRetry: () => void;
  onSelectPerson: (id: number, name: string, role: string) => void;
  onReact: (kind: ReactionKind) => void;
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

  useEffect(() => {
    setBroken(false);
  }, [profileUrl]);

  return (
    <span className={`portrait${isLead ? ' is-lead' : ''}`} aria-hidden="true">
      <span className="portrait-initials">{initialsFor(name)}</span>
      {profileUrl && !broken && (
        <img
          className="portrait-img"
          src={profileUrl}
          alt=""
          loading="lazy"
          crossOrigin="anonymous"
          onError={() => setBroken(true)}
        />
      )}
    </span>
  );
}

export function TitleCard({
  open,
  stageItem,
  details,
  loading,
  error,
  mood,
  reaction,
  savingReaction,
  reactionError,
  scrollRef,
  onClose,
  onRetry,
  onSelectPerson,
  onReact,
}: Props) {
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

  const overview = details?.overview || stageItem?.overview || '';
  const reason = stageItem?.reason;

  return (
    <aside
      className={`detail${open ? ' open' : ''}`}
      role="dialog"
      aria-modal="false"
      aria-labelledby="detailTitle"
      aria-hidden={!open}
    >
      <div className="detail-scroll" ref={scrollRef}>
        <div className="detail-head">
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">{typeLabel}</div>
            <h2 id="detailTitle">{title}</h2>
            {metaLine && <div className="meta">{metaLine}</div>}
            <div style={{ marginTop: 10 }}>
              <span className="chip mood-chip">Mood: {MOODS[mood].label}</span>
            </div>
          </div>
          <button
            className="close-btn"
            type="button"
            aria-label="Close details"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        {reason && (
          <div>
            <div className="section-label">Why Movify picked it</div>
            <p className="why-line">{reason}</p>
          </div>
        )}

        <div>
          <div className="section-label">Overview</div>
          {loading && !overview ? (
            <div className="skeleton-lines" aria-busy="true">
              <div className="skeleton-bar" />
              <div className="skeleton-bar short" />
            </div>
          ) : overview ? (
            <p className="why-line">{overview}</p>
          ) : (
            <p className="extra-note">No overview available for this title.</p>
          )}
        </div>

        {error && (
          <div className="inline-error" role="alert">
            <span>{error}</span>
            <button type="button" className="reset-btn" onClick={onRetry}>
              Retry
            </button>
          </div>
        )}

        <div>
          <div className="section-label">Ratings</div>
          {loading && !details ? (
            <div className="ratings" aria-busy="true">
              <div className="rating skeleton-box" />
              <div className="rating skeleton-box" />
            </div>
          ) : scores.length > 0 ? (
            <div className="ratings">
              {scores.map((score) => {
                const cap = scoreCaption(score);
                const pct = Math.max(0, Math.min(100, Math.round((score.value / scoreMax(score.scale)) * 100)));
                return (
                  <div className="rating" key={score.source}>
                    <div className="rating-row">
                      <span>{score.label}</span>
                      <strong>{score.display}</strong>
                    </div>
                    {cap && <small>{cap}</small>}
                    <div className="bar" role="img" aria-label={scoreAria(score)}>
                      <i style={{ width: `${pct}%` }} />
                    </div>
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
                <div className="bar" role="img" aria-label={`TMDB ${details.rating.toFixed(1)} out of 10`}>
                  <i style={{ width: `${Math.round((details.rating / 10) * 100)}%` }} />
                </div>
              </div>
              {details.ratingsError && (
                <div className="extra-note" style={{ alignSelf: 'center' }}>
                  {details.ratingsError}
                </div>
              )}
            </div>
          ) : (
            <p className="extra-note">
              {details?.ratingsError ?? 'External ratings are not available for this title.'}
            </p>
          )}
        </div>

        <div>
          <div className="section-label">Cast and director</div>
          {loading && !details ? (
            <p className="extra-note">Loading cast and crew…</p>
          ) : people.length > 0 ? (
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
          ) : (
            <p className="extra-note">No cast details available.</p>
          )}
        </div>

        <div>
          <div className="section-label">Where to watch in India</div>
          {loading && !details ? (
            <p className="extra-note">Checking streaming availability…</p>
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
        </div>

        {details && details.genres.length > 0 && (
          <div>
            <div className="section-label">Genres</div>
            <div className="chips">
              {details.genres.map((g) => (
                <span className="chip chip-secondary" key={g}>
                  {g}
                </span>
              ))}
            </div>
          </div>
        )}

        {reactionError && (
          <div className="inline-error" role="alert">
            <span>{reactionError}</span>
          </div>
        )}
      </div>

      <div className="actions">
        <button
          className="action-btn"
          type="button"
          data-kind="loved"
          aria-pressed={reaction === 'loved'}
          disabled={savingReaction || !stageItem}
          onClick={() => onReact('loved')}
        >
          Love it
        </button>
        <button
          className="action-btn"
          type="button"
          data-kind="not_for_me"
          aria-pressed={reaction === 'not_for_me'}
          disabled={savingReaction || !stageItem}
          onClick={() => onReact('not_for_me')}
        >
          Not for me
        </button>
        <button
          className="action-btn"
          type="button"
          data-kind="seen"
          aria-pressed={reaction === 'seen'}
          disabled={savingReaction || !stageItem}
          onClick={() => onReact('seen')}
        >
          Seen it
        </button>
      </div>
    </aside>
  );
}
