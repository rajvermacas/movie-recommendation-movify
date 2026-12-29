import { Component, useState } from 'react';
import type { ReactNode } from 'react';
import { downloadDebugLogs, logDebug } from '../debugLog';

export function DebugDownload({ compact = false }: { compact?: boolean }) {
  const [note, setNote] = useState('');
  const [done, setDone] = useState<string | null>(null);
  return (
    <section className={`debug-download${compact ? ' compact' : ''}`} aria-label="Debug logs" style={compact ? { marginTop: 8 } : { marginTop: 16, paddingTop: 12, borderTop: '1px solid rgba(255,255,255,0.12)', opacity: 0.85 }}>
      <p style={{ fontSize: 12, margin: '0 0 6px' }}>Debug logs help fix problems. Includes your searches, chat messages, marked titles and reactions, and titles shown to you. Secrets are redacted where detected. Saved only on this computer.</p>
      <label style={{ display: 'block', fontSize: 12, marginBottom: 6 }}>
        What went wrong? (optional)
        <input className="debug-input" type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. posters froze after spin" />
      </label>
      <button type="button" className="reset-btn" onClick={() => { const f = downloadDebugLogs(note); setDone(f); }}>
        Download debug logs
      </button>
      {done && <span role="status" style={{ fontSize: 12, marginLeft: 8 }}>Saved {done}</span>}
    </section>
  );
}

export class DebugErrorBoundary extends Component<{ children: ReactNode; fallback?: (reset: () => void) => ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: { componentStack?: string }) {
    logDebug('react.error-boundary', { message: error.message, stack: error.stack, componentStack: info.componentStack });
  }
  reset = () => this.setState({ error: null });
  render() {
    if (this.state.error) {
      return (
        <div role="alert" style={{ padding: 24, maxWidth: 640, margin: '10vh auto' }}>
          <h1>Something went wrong</h1>
          <p>{this.state.error.message}</p>
          <p style={{ fontSize: 13 }}>The debug log recorded this error. Download it and share it to help fix the problem.</p>
          <button type="button" onClick={this.reset}>Try again</button>
          <DebugDownload compact />
        </div>
      );
    }
    return this.props.children;
  }
}
