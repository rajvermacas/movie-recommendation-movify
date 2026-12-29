import { useEffect, useId, useRef, useState } from 'react';
import type { MediaType } from '../types';

export type ReasonTarget = { type: MediaType; id: number; title: string };
export type SaveReasonFn = (
  target: ReasonTarget,
  reason: string,
) => Promise<{ ok: boolean; error?: string }>;

const QUICK_CHIPS = ['Too slow', 'Too violent', 'Weak story', 'Not my kind of humour'] as const;

type Props = {
  target: ReasonTarget;
  initialReason: string | null;
  /** Focus the input on mount. Only for user-initiated Edit/Add clicks. */
  autoFocus?: boolean;
  onSave: SaveReasonFn;
  /** Called with the saved reason (null when cleared). */
  onDone: (savedReason: string | null) => void;
  onCancel: () => void;
};

/**
 * Optional "why not for me" editor. Enter saves, Escape cancels (without
 * closing the surrounding card/panel). Typing never reaches global
 * shortcuts, and the input is exempt from the debug log's text capture.
 */
export function ReasonEditor({ target, initialReason, autoFocus = false, onSave, onDone, onCancel }: Props) {
  const [text, setText] = useState(initialReason ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const inputId = useId();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  const trimmed = text.trim();
  const unchanged = trimmed === (initialReason ?? '').trim();
  const canSave = !saving && !unchanged;

  async function save() {
    if (saving) return;
    const reason = trimmed.slice(0, 240);
    setSaving(true);
    setError(null);
    const res = await onSave(target, reason);
    if (!mountedRef.current) return; // late reply: never touch a gone editor
    setSaving(false);
    if (res.ok) onDone(reason || null);
    else setError(res.error || 'Could not save your reason.');
  }

  function fillChip(chip: string) {
    setError(null);
    setText((prev) => {
      const base = prev.trim();
      if (!base) return chip;
      if (base.toLowerCase().includes(chip.toLowerCase())) return prev;
      return `${base.replace(/[\s,]+$/, '')}, ${chip}`.slice(0, 240);
    });
    inputRef.current?.focus({ preventScroll: true });
  }

  return (
    <form
      className="reason-editor"
      aria-label={`Why not for me: ${target.title}`}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          onCancel();
        }
      }}
    >
      <label className="reason-label" htmlFor={inputId}>
        What put you off? (optional)
      </label>
      <input
        ref={inputRef}
        id={inputId}
        className="reason-input"
        type="text"
        value={text}
        maxLength={240}
        placeholder="Too slow, too violent, weak ending"
        autoComplete="off"
        data-private-input=""
        onChange={(e) => {
          setText(e.target.value);
          if (error) setError(null);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          } else if (e.key === 'Enter') {
            e.preventDefault();
            void save();
          }
        }}
        aria-describedby={error ? `${inputId}-error` : undefined}
      />
      <div className="reason-chips" role="group" aria-label="Quick reasons">
        {QUICK_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            className="chip chip-secondary chip-sm"
            aria-label={`Use "${chip}" as your reason`}
            onClick={() => fillChip(chip)}
          >
            {chip}
          </button>
        ))}
      </div>
      {error && (
        <div className="inline-error reason-error" role="alert" id={`${inputId}-error`}>
          <span>{error}</span>
          <button type="button" className="reset-btn" disabled={saving} onClick={() => void save()}>
            Retry
          </button>
        </div>
      )}
      <div className="reason-actions">
        <button type="submit" className="reset-btn reason-save" disabled={!canSave}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="reset-btn reason-skip" onClick={onCancel}>
          {initialReason ? 'Cancel' : 'Skip'}
        </button>
      </div>
    </form>
  );
}

/** Saved reason display with Edit, used on the card and in My Library. */
export function ReasonDisplay({
  reason,
  thanks = false,
  onEdit,
}: {
  reason: string;
  thanks?: boolean;
  onEdit: () => void;
}) {
  return (
    <div className="reason-display">
      <span className="reason-text">
        {thanks && <strong>Thanks, noted. </strong>}“{reason}”
      </span>
      <button type="button" className="reset-btn reason-edit" onClick={onEdit}>
        Edit
      </button>
    </div>
  );
}
