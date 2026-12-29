import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

/** True only after `value` has stayed true for `ms` — skeletons skip the shimmer flash. */
export function useDelayedFlag(value: boolean, ms = 120, resetKey?: string): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!value) {
      setOn(false);
      return;
    }
    const t = window.setTimeout(() => setOn(true), ms);
    return () => window.clearTimeout(t);
    // resetKey retriggers the delay when a new title arrives mid-load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, ms, resetKey]);
  return on;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

type SectionSlotProps = {
  /** Reserved height (px) the skeleton occupies while loading. */
  reserve: number;
  loading: boolean;
  skeleton: ReactNode;
  children: ReactNode;
};

/**
 * Holds a section at its reserved skeleton height while loading, then eases
 * the wrapper height to the final content height (never snaps), revealing the
 * content with an opacity-only fade. Sections below only ever glide.
 */
export function SectionSlot({ reserve, loading, skeleton, children }: SectionSlotProps) {
  const innerRef = useRef<HTMLDivElement | null>(null);
  const wasLoadingRef = useRef(loading);
  const [height, setHeight] = useState<number | null>(loading ? reserve : null);

  useEffect(() => {
    if (loading) {
      wasLoadingRef.current = true;
      setHeight(reserve);
      return;
    }
    if (!wasLoadingRef.current) return;
    wasLoadingRef.current = false;
    if (prefersReducedMotion()) {
      setHeight(null);
      return;
    }
    const natural = innerRef.current?.offsetHeight ?? reserve;
    setHeight(Math.round(natural));
    const t = window.setTimeout(() => setHeight(null), 300);
    return () => window.clearTimeout(t);
  }, [loading, reserve]);

  return (
    <div
      className="section-slot"
      style={height !== null ? { height } : undefined}
      aria-busy={loading || undefined}
    >
      <div ref={innerRef} key={loading ? 'skel' : 'done'} className={loading ? undefined : 'section-fade'}>
        {loading ? skeleton : children}
      </div>
    </div>
  );
}

export function SkeletonShell({
  shimmering,
  className,
  children,
}: {
  shimmering: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`skeleton-shell${shimmering ? ' is-shimmering' : ''}${className ? ` ${className}` : ''}`}
      aria-hidden="true"
    >
      {children}
    </div>
  );
}

export function AboutSkeleton() {
  return (
    <div className="skel-about">
      <span className="skel skel-line w100" />
      <span className="skel skel-line w92" />
      <span className="skel skel-line w64" />
    </div>
  );
}

export function RatingTilesSkeleton() {
  const widths = ['62%', '44%', '55%', '38%'];
  return (
    <div className="ratings">
      {widths.map((w, i) => (
        <div className="rating" key={i}>
          <div className="rating-row">
            <span className="skel skel-label" style={{ width: w }} />
            <span className="skel skel-value" />
          </div>
          <span className="skel skel-caption" />
          <div className="bar">
            <i className="skel-fill" style={{ width: w }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CastSkeleton() {
  return (
    <div className="cast-row skel-cast-row">
      {[0, 1, 2, 3, 4].map((i) => (
        <span className="cast-person skel-cast-person" key={i}>
          <span className="portrait skel skel-round" />
          <span className="skel skel-name-line" style={{ width: i % 2 ? 44 : 56 }} />
          <span className="skel skel-name-line short" style={{ width: i % 2 ? 30 : 38 }} />
          <span className="skel skel-role-line" />
        </span>
      ))}
    </div>
  );
}

export function WatchSkeleton() {
  return (
    <div className="watch-groups">
      <span className="skel skel-sublabel" />
      <span className="chips">
        <span className="skel skel-chip" style={{ width: 72 }} />
        <span className="skel skel-chip" style={{ width: 92 }} />
        <span className="skel skel-chip" style={{ width: 60 }} />
      </span>
      <span className="skel skel-credit" />
    </div>
  );
}

export function GenreChipsSkeleton() {
  return (
    <span className="chips">
      <span className="skel skel-chip" style={{ width: 78 }} />
      <span className="skel skel-chip" style={{ width: 104 }} />
      <span className="skel skel-chip" style={{ width: 64 }} />
    </span>
  );
}

export function MediaRowSkeleton() {
  return (
    <div className="media-row media-row-skel" aria-hidden="true">
      <span className="media-thumb skel skel-thumb" />
      <span className="media-info">
        <span className="skel skel-line w60" />
        <span className="skel skel-line-sm w40" />
      </span>
      <span className="media-row-actions">
        <span className="skel skel-pill" />
        <span className="skel skel-pill short" />
      </span>
    </div>
  );
}

export function TasteRowSkeleton() {
  return (
    <div className="taste-entry skel-taste-entry" aria-hidden="true">
      <span className="skel skel-line w92" />
    </div>
  );
}
