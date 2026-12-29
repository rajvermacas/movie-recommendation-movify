/* Browser debug log: ring buffer (2000 events / ~1MB), sessionStorage-persisted, batched writes. Works offline. */
export type DebugEvent = { t: string; ms: number; type: string; sessionId: string; details?: Record<string, unknown> };
const LOAD = Date.now();
const MAX_EVENTS = 2000, MAX_BYTES = 1_000_000, KEY = 'movify-debug-log-v1';
function makeId(prefix: string): string {
  try { if (crypto.randomUUID) return crypto.randomUUID(); } catch { /* ignore */ }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
export const sessionId = makeId('sess');
export function newRequestId(): string { return makeId('req'); }

const SECRET_KEY_RE = /(api[-_]?key|access[-_]?token|auth|token|secret|password|passwd|credential|cookie|session[-_]?key)/i;
// Same redactor as the server (server/src/debugLog.ts), plus URL fragments.
const BEARER_RE = /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const BASIC_RE = /\bBasic\s+[A-Za-z0-9._~+/=-]{4,}/gi;
const COOKIE_RE = /((?:^|[\s,;])cookie\s*[:=]\s*)(?:[^\s;,}=]+=[^;,}\s]*;?\s*)+/gi;
const KV_RE = /([A-Za-z0-9_-]*(?:api[-_]?key|access[-_]?token|auth|token|secret|password|passwd|cookie)[A-Za-z0-9_-]*\s*[:=]\s*)([^\s&,;'"\]]{4,})/gi;
const URLQ_RE = /([?&#][A-Za-z0-9_-]*(?:api[-_]?key|access[-_]?token|auth|token|secret|password|passwd|cookie)[A-Za-z0-9_-]*=)([^&\s#]{4,})/gi;
export function redactString(s: string): string {
  return s
    .replace(BASIC_RE, 'Basic [REDACTED]')
    .replace(BEARER_RE, 'Bearer [REDACTED]')
    .replace(COOKIE_RE, '$1[REDACTED]')
    .replace(URLQ_RE, '$1[REDACTED]')
    .replace(KV_RE, '$1[REDACTED]')
    .replace(/\b(?:oc_sk|sk|pk)[-_][A-Za-z0-9_-]{6,}/g, '[REDACTED]')
    .slice(0, 800);
}
export function redactForLog(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return redactString(value);
  if (value instanceof Error) return { name: value.name, message: redactString(value.message), stack: value.stack ? redactString(value.stack) : undefined };
  if (depth > 5) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 40).map((v) => redactForLog(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 60)) out[k] = SECRET_KEY_RE.test(k) ? '[REDACTED]' : redactForLog(v, depth + 1);
    return out;
  }
  return redactString(String(value));
}
export const shortText = (s: unknown, n = 300): string => redactString(typeof s === 'string' ? s : String(s ?? '')).slice(0, n);

let events: DebugEvent[] = [];
let approxBytes = 0;
let persistTimer: number | null = null;
let installed = false;

function evict(): void {
  while (events.length > MAX_EVENTS || approxBytes > MAX_BYTES) {
    const first = events.shift(); if (!first) break;
    approxBytes -= JSON.stringify(first).length + 1;
  }
  if (approxBytes < 0) approxBytes = 0;
}
export function logDebug(type: string, details?: Record<string, unknown>): void {
  try {
    const ev: DebugEvent = { t: new Date().toISOString(), ms: Date.now() - LOAD, type, sessionId, details: details ? (redactForLog(details) as Record<string, unknown>) : undefined };
    events.push(ev); approxBytes += JSON.stringify(ev).length + 1; evict(); schedulePersist();
  } catch { /* logging must never break the UI */ }
}
function schedulePersist(): void {
  if (persistTimer !== null || typeof window === 'undefined') return;
  persistTimer = window.setTimeout(() => { persistTimer = null; persist(); }, 700);
}
export function persist(): void {
  try { sessionStorage.setItem(KEY, JSON.stringify({ exportedAt: new Date().toISOString(), sessions: [...new Set(events.map((e) => e.sessionId))], events })); } catch { /* storage full/blocked */ }
}
function loadPersisted(): void {
  try {
    const raw = sessionStorage.getItem(KEY); if (!raw) return;
    const parsed = JSON.parse(raw) as { events?: DebugEvent[] };
    if (Array.isArray(parsed.events)) { events = parsed.events.slice(-MAX_EVENTS); approxBytes = events.reduce((a, e) => a + JSON.stringify(e).length + 1, 0); evict(); }
  } catch { /* ignore corrupt stored log */ }
}
export function getDebugEvents(): DebugEvent[] { return [...events]; }
export function getSessionId(): string { return sessionId; }
function buildVersion(): string {
  const v = (globalThis as unknown as Record<string, unknown>).__MOVIFY_BUILD__;
  return typeof v === 'string' && v ? v : 'dev';
}
function labelOf(el: Element): string {
  const a = el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.getAttribute('title') || '';
  return a.replace(/\s+/g, ' ').trim().slice(0, 120);
}
function infoOf(el: Element): Record<string, unknown> {
  const rec: Record<string, unknown> = { label: labelOf(el), tag: el.tagName.toLowerCase() };
  for (const attr of ['data-id', 'data-title-id', 'data-ref', 'data-genre-id', 'data-mood', 'data-vibe', 'data-person-id', 'data-kind']) {
    const v = el.getAttribute(attr); if (v) rec[attr] = v;
  }
  const title = el.getAttribute('data-title') || el.getAttribute('alt');
  if (title) rec.title = title.slice(0, 120);
  return rec;
}

let wheelCount = 0, wheelTimer: number | null = null;
let frameSummary = { slow: 0, maxMs: 0, totalMs: 0 };
let lastInputTimer: number | null = null;

export function installDebugLog(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  loadPersisted();
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  logDebug('page.load', { appVersion: buildVersion(), url: location.href, title: document.title, browser: navigator.userAgent, viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio }, reducedMotion: reduced, language: navigator.language });
  window.addEventListener('resize', () => logDebug('window.resize', { w: window.innerWidth, h: window.innerHeight }), { passive: true });

  document.addEventListener('click', (e) => {
    const t = e.target as Element | null; if (!t || typeof t.closest !== 'function') return;
    const el = t.closest('button, a, [role="button"], canvas, .poster, [data-title], [class*="chip"], [class*="card"]') as Element | null;
    if (el) logDebug('ui.click', infoOf(el));
  }, true);

  document.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement | null;
    if (!t || (t.tagName !== 'INPUT' && t.tagName !== 'TEXTAREA')) return;
    // Private inputs (e.g. the not-for-me reason) are never text-logged.
    if (t.hasAttribute('data-private-input')) return;
    if (lastInputTimer !== null) window.clearTimeout(lastInputTimer);
    lastInputTimer = window.setTimeout(() => logDebug('ui.input', { placeholder: t.placeholder || t.getAttribute('aria-label') || '', text: shortText(t.value, 200), length: t.value.length }), 400);
  }, true);

  // Wheel/spin summarised, never per-event.
  document.addEventListener('wheel', () => {
    wheelCount++;
    if (wheelTimer !== null) window.clearTimeout(wheelTimer);
    wheelTimer = window.setTimeout(() => { if (wheelCount) logDebug('ui.wheel-summary', { count: wheelCount }); wheelCount = 0; wheelTimer = null; }, 600);
  }, { passive: true });

  // Pinch zoom: record end level (finger-distance ratio) summarised.
  const touches = new Map<number, { x: number; y: number }>();
  let pinchStart = 0;
  document.addEventListener('touchstart', (e) => { for (const t of Array.from(e.changedTouches)) touches.set(t.identifier, { x: t.clientX, y: t.clientY }); if (touches.size === 2) { const [a, b] = [...touches.values()]; pinchStart = Math.hypot(a.x - b.x, a.y - b.y); } }, { passive: true });
  document.addEventListener('touchmove', (e) => { for (const t of Array.from(e.changedTouches)) touches.set(t.identifier, { x: t.clientX, y: t.clientY }); }, { passive: true });
  document.addEventListener('touchend', (e) => {
    for (const t of Array.from(e.changedTouches)) touches.delete(t.identifier);
    if (pinchStart > 0 && touches.size < 2) { const level = pinchStart ? Math.round((pinchStart / 100) * 100) / 100 : null; logDebug('ui.pinch-zoom-end', { startDistancePx: Math.round(pinchStart), level }); pinchStart = 0; }
  }, { passive: true });

  document.addEventListener('error', (e) => {
    const t = e.target as Element | null;
    if (t && t.tagName === 'IMG') logDebug('poster.failed', { src: redactString((t as HTMLImageElement).currentSrc || (t as HTMLImageElement).src || ''), alt: (t as HTMLImageElement).alt || '' });
  }, true);
  document.addEventListener('webglcontextlost', (e) => logDebug('webgl.context-lost', { detail: shortText(e.type) }), true);
  window.addEventListener('error', (e) => logDebug('window.error', { message: shortText(e.message), file: e.filename, line: e.lineno, col: e.colno, stack: e.error ? redactString(String((e.error as Error).stack ?? '')) : undefined }));
  window.addEventListener('unhandledrejection', (e) => logDebug('unhandled.rejection', { reason: redactForLog(e.reason instanceof Error ? e.reason : String(e.reason)) as Record<string, unknown> }));
  const origError = console.error.bind(console);
  console.error = (...args: unknown[]) => { logDebug('console.error', { args: redactForLog(args.map((a) => (a instanceof Error ? { name: a.name, message: a.message, stack: a.stack } : a))) as unknown as Record<string, unknown> }); origError(...args); };

  try {
    const Po = (window as unknown as { PerformanceObserver?: typeof PerformanceObserver }).PerformanceObserver;
    if (Po) new Po((list) => { for (const entry of list.getEntries()) logDebug('perf.longtask', { durationMs: Math.round(entry.duration), startTime: Math.round(entry.startTime) }); }).observe({ entryTypes: ['longtask'] });
  } catch { /* longtask unsupported */ }

  let lastFrame = performance.now();
  const tick = (now: number) => {
    const dt = now - lastFrame; lastFrame = now;
    if (dt > 100) { frameSummary.slow++; frameSummary.maxMs = Math.max(frameSummary.maxMs, dt); frameSummary.totalMs += dt; }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.setInterval(() => { if (frameSummary.slow > 0) { logDebug('perf.slow-frames-summary', { count: frameSummary.slow, maxMs: Math.round(frameSummary.maxMs), totalMs: Math.round(frameSummary.totalMs) }); frameSummary = { slow: 0, maxMs: 0, totalMs: 0 }; } }, 10000);

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persist(); });
  window.addEventListener('pagehide', persist);
}

export function downloadDebugLogs(userNote = ''): string {
  persist();
  const data = {
    format: 'movify-debug', version: 1,
    exportedAt: new Date().toISOString(),
    sessionId, sessions: [...new Set(events.map((e) => e.sessionId))],
    appVersion: buildVersion(),
    userNote: redactString(userNote).slice(0, 500), // user note is data, kept verbatim-ish (redacted for stray keys)
    contains: 'Includes your searches, chat messages, marked titles and reactions, and titles shown to you. Secrets are redacted where detected. Saved only on this computer.',
    meta: { url: redactString(location.href), title: document.title, browser: navigator.userAgent, viewport: { w: window.innerWidth, h: window.innerHeight } },
    events: getDebugEvents(),
  };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `movify-debug-${stamp}-${sessionId.slice(-6)}.json`;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  logDebug('debug.downloaded', { filename, events: events.length, hasNote: Boolean(userNote.trim()) });
  persist();
  return filename;
}
