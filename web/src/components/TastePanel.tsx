import { useState } from 'react';
import type { TasteEntry } from '../types';
import { plainMemory, plainMemorySentence } from '../format';

type Props = {
  open: boolean;
  entries: TasteEntry[];
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRetry: () => void;
  onDeleteOne: (id: string) => void;
  onForgetAll: () => void;
};

export function TastePanel({
  open,
  entries,
  loading,
  error,
  onClose,
  onRetry,
  onDeleteOne,
  onForgetAll,
}: Props) {
  const [armed, setArmed] = useState(false);

  if (!open) return null;

  return (
    <section className="taste-panel" role="dialog" aria-modal="false" aria-label="My taste">
      <div className="taste-head">
        <h3>My taste</h3>
        <button
          type="button"
          className="taste-delete"
          aria-label="Close my taste"
          onClick={() => {
            setArmed(false);
            onClose();
          }}
        >
          ×
        </button>
      </div>

      {error && (
        <div className="inline-error" role="alert">
          <span>{error}</span>
          <button type="button" className="reset-btn" onClick={onRetry}>
            Retry
          </button>
        </div>
      )}

      <div className="taste-list">
        {loading && entries.length === 0 ? (
          <p className="chat-foot-note">Loading your saved taste…</p>
        ) : entries.length === 0 ? (
          <p className="chat-foot-note">
            Nothing saved yet — tell Movify things like “I hate gore”, or press Love it on a title.
          </p>
        ) : (
          entries.map((entry) => (
            <div className="taste-entry" key={entry.id}>
              <span className="taste-what">
                {plainMemorySentence(entry)}
                {entry.quote && <span className="taste-quote">“{entry.quote}”</span>}
              </span>
              <button
                type="button"
                className="taste-delete"
                aria-label={`Forget: ${plainMemory(entry)}`}
                onClick={() => onDeleteOne(entry.id)}
              >
                ×
              </button>
            </div>
          ))
        )}
      </div>

      <div className="taste-foot">
        <button
          type="button"
          className={`reset-btn forget-all${armed ? ' confirm' : ''}`}
          disabled={entries.length === 0}
          onClick={() => {
            if (!armed) {
              setArmed(true);
              return;
            }
            setArmed(false);
            onForgetAll();
          }}
        >
          {armed ? 'Tap again to forget everything' : 'Forget everything'}
        </button>
        <span className="chat-foot-note">Saved only on this computer.</span>
      </div>
    </section>
  );
}
