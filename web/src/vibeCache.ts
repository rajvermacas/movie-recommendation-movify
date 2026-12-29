import type { TitleVibes, VibeListItem } from './categories';
import { formatVibeLabel } from './categories';

const vibesMap = new Map<string, TitleVibes>();
const settledEmpty = new Set<string>();
const listeners = new Set<() => void>();

let vibeListCache: VibeListItem[] | null = null;
let vibeListPromise: Promise<VibeListItem[]> | null = null;

// Sequential background queue: at most one /api/vibes request in flight at a time.
let bgAbort: AbortController | null = null;
let bgSeq = 0;
let bgTimer: number | null = null;
let bgInFlight = false;
let pendingBgKeys: string[] | null = null;

function notify(): void {
  for (const fn of listeners) fn();
}

export function subscribeVibes(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCachedVibes(key: string): TitleVibes | null {
  return vibesMap.get(key) ?? null;
}

export function isVibeSettled(key: string): boolean {
  return vibesMap.has(key) || settledEmpty.has(key);
}

export function setCachedVibes(key: string, vibes: TitleVibes | null): void {
  if (!vibes) return;
  const prev = vibesMap.get(key);
  vibesMap.set(key, vibes);
  settledEmpty.delete(key);
  if (
    !prev ||
    prev.lead !== vibes.lead ||
    prev.source !== vibes.source ||
    prev.supporting.length !== vibes.supporting.length
  ) {
    notify();
  }
}

async function fetchVibesBatch(keys: readonly string[], signal: AbortSignal): Promise<Record<string, TitleVibes>> {
  const unique = [...new Set(keys)].slice(0, 24);
  if (unique.length === 0) return {};
  const res = await fetch(`/api/vibes?refs=${encodeURIComponent(unique.join(','))}`, { signal });
  if (!res.ok) throw new Error(`Vibes request failed (${res.status}).`);
  const data = (await res.json()) as { vibes?: Record<string, TitleVibes> };
  return data.vibes ?? {};
}

async function runBackgroundBatch(keys: string[]): Promise<void> {
  const missing = [...new Set(keys)].filter((k) => !vibesMap.has(k) && !settledEmpty.has(k)).slice(0, 24);
  if (missing.length === 0) return;

  bgAbort?.abort();
  const ctrl = new AbortController();
  bgAbort = ctrl;
  const seq = ++bgSeq;
  bgInFlight = true;

  try {
    const result = await fetchVibesBatch(missing, ctrl.signal);
    if (ctrl.signal.aborted || seq !== bgSeq) return;
    let changed = false;
    for (const k of missing) {
      const v = result[k];
      if (v) {
        vibesMap.set(k, v);
        settledEmpty.delete(k);
        changed = true;
      } else {
        settledEmpty.add(k);
        changed = true;
      }
    }
    if (changed) notify();
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') return;
    if (seq !== bgSeq) return;
    // Mark as settled so the card shows genres alone instead of spinning forever.
    for (const k of missing) {
      if (!vibesMap.has(k)) settledEmpty.add(k);
    }
    notify();
  } finally {
    if (seq === bgSeq) {
      bgInFlight = false;
      bgAbort = null;
      if (pendingBgKeys) {
        const next = pendingBgKeys;
        pendingBgKeys = null;
        void runBackgroundBatch(next);
      }
    }
  }
}

/**
 * Schedules a non-blocking background /api/vibes request after the globe settles.
 * At most one request runs at a time; newer sets supersede stale ones.
 */
export function scheduleBackgroundVibes(keys: readonly string[], delayMs = 450): void {
  if (bgTimer !== null) window.clearTimeout(bgTimer);
  const snapshot = [...new Set(keys)].slice(0, 24);
  bgTimer = window.setTimeout(() => {
    bgTimer = null;
    const missing = snapshot.filter((k) => !vibesMap.has(k) && !settledEmpty.has(k));
    if (missing.length === 0) return;
    if (bgInFlight) {
      pendingBgKeys = missing;
      bgAbort?.abort();
      bgInFlight = false;
    }
    void runBackgroundBatch(missing);
  }, delayMs);
}

/**
 * Requests vibes for a single opened title card if not already cached.
 */
export function requestSingleVibes(key: string): void {
  if (vibesMap.has(key) || settledEmpty.has(key)) return;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 20_000);
  fetchVibesBatch([key], ctrl.signal)
    .then((result) => {
      const v = result[key];
      if (v) {
        vibesMap.set(key, v);
        settledEmpty.delete(key);
      } else {
        settledEmpty.add(key);
      }
      notify();
    })
    .catch(() => {
      settledEmpty.add(key);
      notify();
    })
    .finally(() => {
      window.clearTimeout(timer);
    });
}

export function cancelBackgroundVibes(): void {
  if (bgTimer !== null) {
    window.clearTimeout(bgTimer);
    bgTimer = null;
  }
  pendingBgKeys = null;
  bgAbort?.abort();
  bgAbort = null;
  bgSeq += 1;
  bgInFlight = false;
}

export function loadVibesList(): Promise<VibeListItem[]> {
  if (vibeListCache) return Promise.resolve(vibeListCache);
  if (vibeListPromise) return vibeListPromise;
  vibeListPromise = fetch('/api/vibes/list')
    .then(async (res) => {
      if (!res.ok) throw new Error(`Vibes list failed (${res.status}).`);
      const data = (await res.json()) as { vibes?: VibeListItem[] };
      const list = Array.isArray(data.vibes) ? data.vibes : [];
      vibeListCache = list;
      return list;
    })
    .catch((err) => {
      vibeListPromise = null;
      throw err;
    });
  return vibeListPromise;
}

export function getVibeLabel(id: string): string {
  const found = vibeListCache?.find((v) => v.id === id);
  return found?.label ?? formatVibeLabel(id);
}
