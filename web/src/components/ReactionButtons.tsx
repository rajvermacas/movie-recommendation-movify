import type { OpinionKind, TitleReactionState } from '../types';

type Props = {
  state: TitleReactionState;
  disabled?: boolean;
  compact?: boolean;
  titleLabel?: string;
  onToggle: (kind: OpinionKind) => void;
};

/**
 * Shared two-button reaction control (Love it / Not for me).
 * Both imply watched; they exclude each other; clicking the active one clears all reactions.
 */
export function ReactionButtons({
  state,
  disabled = false,
  compact = false,
  titleLabel,
  onToggle,
}: Props) {
  const suffix = titleLabel ? ` ${titleLabel}` : '';
  return (
    <div className={`actions${compact ? ' compact' : ''}`}>
      <button
        className="action-btn"
        type="button"
        data-kind="loved"
        aria-pressed={state.loved}
        aria-label={`Love it${suffix}`}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          onToggle('loved');
        }}
      >
        {state.loved && (
          <span className="action-check" aria-hidden="true">
            ✓
          </span>
        )}
        <span>Love it</span>
      </button>
      <button
        className="action-btn"
        type="button"
        data-kind="not_for_me"
        aria-pressed={state.notForMe}
        aria-label={`Not for me${suffix}`}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          onToggle('not_for_me');
        }}
      >
        {state.notForMe && (
          <span className="action-check" aria-hidden="true">
            ✓
          </span>
        )}
        <span>Not for me</span>
      </button>
    </div>
  );
}
