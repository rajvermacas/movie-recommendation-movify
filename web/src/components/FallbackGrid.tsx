import { useRef } from 'react';
import type { StageTitle, TitleReactionState } from '../types';
import { itemPosterColors, toW342PosterUrl } from '../posterArt';

type Props = {
  titles: StageTitle[];
  isVault: boolean;
  reactions: Record<string, TitleReactionState>;
  onSelectTitle: (item: StageTitle) => void;
  onPrefetchTitle?: (item: StageTitle) => void;
};

export function FallbackGrid({ titles, isVault, reactions, onSelectTitle, onPrefetchTitle }: Props) {
  const hoverTimerRef = useRef<number | null>(null);
  const startHover = (item: StageTitle) => {
    if (!onPrefetchTitle) return;
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => onPrefetchTitle(item), 150);
  };
  const stopHover = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };
  return (
    <div id="fallback" className="show">
      <div className="fallback-head">
        Flat view — 3D could not start. Pick a title below.
      </div>
      <div className="fallback-grid">
        {titles.map((item, idx) => {
          const p = itemPosterColors(idx);
          const reaction = reactions[item.key];
          const poster = toW342PosterUrl(item.posterUrl);
          return (
            <button
              key={item.key}
              type="button"
              className={`flat-card${reaction?.watched && !reaction?.loved && !reaction?.notForMe ? ' dim' : ''}${reaction?.notForMe ? ' gone' : ''}`}
              style={{
                background: `radial-gradient(circle at 70% 24%, ${p.c2} 0%, transparent 50%), linear-gradient(160deg, ${p.mid}, ${p.deep} 82%)`,
              }}
              aria-label={`Open details for ${item.title}${item.year ? `, ${item.year}` : ''}`}
              onClick={() => onSelectTitle(item)}
              onMouseEnter={() => startHover(item)}
              onMouseLeave={stopHover}
            >
              {poster && (
                <img
                  src={poster}
                  alt=""
                  className="flat-card-img"
                  loading="lazy"
                  crossOrigin="anonymous"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              )}
              <div className="flat-card-scrim" />
              <span className="flat-top">
                {item.type === 'movie' ? 'Film' : 'Series'}
                {item.year ? ` · ${item.year}` : ''}
              </span>
              <span className="flat-title">{item.title}</span>
              {isVault && item.ignored ? (
                <span className="flat-crime">Crime level: {item.ignored}% ignored</span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
