import { useEffect, useMemo, useRef, useState } from 'react';
import type { CategoryFilter } from '../categories';
import type { BallScreenInfo } from '../scene/types';

export type MoodBubbleDef = {
  id: string;
  label: string;
  filter: CategoryFilter;
  from: string;
  to: string;
};

/** Drop diameter in px; labels wrap inside it. */
const DROP = 92;
const DROP_SMALL = 82;

// One clearly different colour per mood, all light enough for dark text.
export const MOOD_BUBBLES: MoodBubbleDef[] = [
  { id: 'laugh', label: 'Make me laugh', filter: { genreId: 35, genreName: 'Comedy' }, from: '#ffe27a', to: '#ffc12e' },
  { id: 'cry', label: 'Make me cry', filter: { vibeId: 'tearjerker', vibeLabel: 'Tearjerker' }, from: '#a9ccff', to: '#6d9ff5' },
  { id: 'thrill', label: 'Thrill me', filter: { vibeId: 'adrenaline', vibeLabel: 'Adrenaline' }, from: '#ff9a86', to: '#ff5a45' },
  { id: 'scare', label: 'Scare me', filter: { genreId: 27, genreName: 'Horror' }, from: '#a5f0b4', to: '#45c96b' },
  { id: 'think', label: 'Make me think', filter: { vibeId: 'mind-bending', vibeLabel: 'Mind-bending' }, from: '#d3c1ff', to: '#a586fa' },
  { id: 'love', label: 'Fall in love', filter: { vibeId: 'romantic', vibeLabel: 'Romantic' }, from: '#ffb8d2', to: '#ff7aac' },
  { id: 'feelgood', label: 'Feel good', filter: { vibeId: 'feel-good', vibeLabel: 'Feel-good' }, from: '#ffcf9e', to: '#ff9d4d' },
  { id: 'inspire', label: 'Inspire me', filter: { vibeId: 'inspiring', vibeLabel: 'Inspiring' }, from: '#9df0ea', to: '#3cc9c0' },
];

type Props = {
  ball: BallScreenInfo | null;
  open: boolean;
  cardOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
  onPick: (bubble: MoodBubbleDef) => void;
};

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const fn = () => setReduced(mq.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);
  return reduced;
}

export function MoodBall({ ball, open, cardOpen, onToggle, onClose, onPick }: Props) {
  const reduced = useReducedMotion();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const keyboardOpenedRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const [flood, setFlood] = useState<{ bubble: MoodBubbleDef; x: number; y: number; key: number } | null>(null);
  const [retracting, setRetracting] = useState(false);
  const wasOpenRef = useRef(false);

  // Focus management: keyboard-open focuses the first bubble; closing
  // returns focus to the ball trigger.
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      if (document.activeElement === triggerRef.current) {
        keyboardOpenedRef.current = true;
        const first = containerRef.current?.querySelector<HTMLButtonElement>('.mood-bubble');
        first?.focus({ preventScroll: true });
      }
    }
    if (!open && wasOpenRef.current && keyboardOpenedRef.current) {
      keyboardOpenedRef.current = false;
      triggerRef.current?.focus({ preventScroll: true });
    }
    wasOpenRef.current = open;
  }, [open]);

  // Click outside (anything but the bubbles, trigger or canvas) closes.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || typeof t.closest !== 'function') return;
      if (t.closest('.mood-bubbles') || t.closest('.mood-ball-trigger')) return;
      if (t.id === 'stage') return; // canvas clicks: ball toggles, drags spin-close
      onClose();
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open, onClose]);

  useEffect(() => () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
  }, []);

  const positions = useMemo(() => {
    if (!ball) return [];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const size = vw <= 720 ? DROP_SMALL : DROP;
    const half = size / 2;
    const R = Math.min(
      Math.max(ball.radiusPx + size / 2 + 34, size * 1.36),
      vw / 2 - size / 2 - 10,
      215,
    );
    const minY = 84;
    const maxY = vh - 160;
    let maxX = vw - 12;
    if (cardOpen && vw > 720) maxX = Math.min(maxX, vw - 418);
    const pts = MOOD_BUBBLES.map((_, i) => {
      const angle = -Math.PI / 2 + (i * Math.PI) / 4;
      const x = Math.min(Math.max(ball.x + Math.cos(angle) * R, 10 + half), maxX - half);
      const y = Math.min(Math.max(ball.y + Math.sin(angle) * R, minY + half), maxY - half);
      return { x, y };
    });
    // Gentle separation pass so drops never overlap after clamping.
    for (let iter = 0; iter < 8; iter++) {
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const a = pts[i];
          const b = pts[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy);
          const minDist = size + 6;
          if (dist > 0.01 && dist < minDist) {
            const push = ((minDist - dist) / 2) * (dx / dist);
            const pushY = ((minDist - dist) / 2) * (dy / dist);
            a.x -= push; a.y -= pushY;
            b.x += push; b.y += pushY;
          }
        }
      }
      for (const p of pts) {
        p.x = Math.min(Math.max(p.x, 10 + half), maxX - half);
        p.y = Math.min(Math.max(p.y, minY + half), maxY - half);
      }
    }
    return pts;
  }, [ball, cardOpen]);

  if (!ball) return null;

  const showBubbles = open || retracting;

  function pick(bubble: MoodBubbleDef, index: number) {
    const pos = positions[index] ?? { x: ball!.x, y: ball!.y };
    setFlood({ bubble, x: pos.x, y: pos.y, key: Date.now() });
    setRetracting(true);
    onPick(bubble);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setFlood(null);
      setRetracting(false);
    }, reduced ? 220 : 520);
  }

  function onContainerKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (!e.key.startsWith('Arrow') && e.key !== 'Home' && e.key !== 'End') return;
    const buttons = [...(containerRef.current?.querySelectorAll<HTMLButtonElement>('.mood-bubble') ?? [])];
    if (!buttons.length) return;
    e.preventDefault();
    e.stopPropagation();
    const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next = idx;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % buttons.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + buttons.length) % buttons.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = buttons.length - 1;
    buttons[next]?.focus({ preventScroll: true });
  }

  return (
    <>
      {(open || retracting) && <div className="mood-dim" aria-hidden="true" />}
      {flood && (
        <div
          key={flood.key}
          className="mood-flood"
          aria-hidden="true"
          style={{
            left: flood.x,
            top: flood.y,
            background: `radial-gradient(circle, ${flood.bubble.from} 0%, ${flood.bubble.to} 58%, transparent 74%)`,
          }}
        />
      )}
      <button
        ref={triggerRef}
        type="button"
        className="mood-ball-trigger"
        style={{ left: ball.x, top: ball.y }}
        aria-label="Pick a mood"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={onToggle}
      >
        Pick a mood
      </button>
      {showBubbles && (
        <div
          ref={containerRef}
          className={`mood-bubbles${retracting ? ' is-retracting' : ''}`}
          role="dialog"
          aria-label="Pick a mood"
          onKeyDown={onContainerKeyDown}
        >
          {MOOD_BUBBLES.map((b, i) => {
            const pos = positions[i] ?? { x: ball.x, y: ball.y };
            return (
              <button
                key={b.id}
                type="button"
                className="mood-bubble"
                style={{
                  left: pos.x,
                  top: pos.y,
                  ['--i' as string]: i,
                  ['--tx' as string]: `${ball.x - pos.x}px`,
                  ['--ty' as string]: `${ball.y - pos.y}px`,
                  background: `linear-gradient(135deg, ${b.from}, ${b.to})`,
                  animationDelay: reduced ? '0ms' : `${i * 28}ms`,
                }}
                data-bubble={b.id}
                onClick={() => pick(b, i)}
              >
                {b.label}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
