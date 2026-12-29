import type { MediaType, TitleDetailsResponse } from './types';
import { titleKey } from './types';
import { fetchTitleDetails } from './api';

const MAX_CONCURRENT = 2;
const MAX_CACHE = 20;
const FETCH_TIMEOUT_MS = 20_000;

const cache = new Map<string, TitleDetailsResponse>();

type Task = {
  key: string;
  type: MediaType;
  id: number;
  started: boolean;
  resolve: (v: TitleDetailsResponse) => void;
  reject: (e: unknown) => void;
};

const inflight = new Map<string, Promise<TitleDetailsResponse>>();
const tasks = new Map<string, Task>();
const queue: Task[] = [];
let running = 0;

function pump(): void {
  while (running < MAX_CONCURRENT && queue.length > 0) {
    const task = queue.shift()!;
    task.started = true;
    running += 1;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    fetchTitleDetails(task.type, task.id, ctrl.signal)
      .then((details) => task.resolve(details))
      .catch((err) => task.reject(err))
      .finally(() => {
        window.clearTimeout(timer);
        running -= 1;
        pump();
      });
  }
}

/**
 * Loads title details through a small cache so hover-prefetch and click share
 * one request. At most MAX_CONCURRENT fetches run at once; the rest queue.
 * `priority` (a real click) jumps the queue ahead of prefetches.
 */
export function requestTitleDetails(
  type: MediaType,
  id: number,
  priority = false,
): Promise<TitleDetailsResponse> {
  const key = titleKey(type, id);
  const cached = cache.get(key);
  if (cached) return Promise.resolve(cached);
  const existing = inflight.get(key);
  if (existing) {
    if (priority) {
      const task = tasks.get(key);
      if (task && !task.started) {
        const idx = queue.indexOf(task);
        if (idx > 0) {
          queue.splice(idx, 1);
          queue.unshift(task);
        }
      }
    }
    return existing;
  }

  let resolve!: (v: TitleDetailsResponse) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<TitleDetailsResponse>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const task: Task = { key, type, id, started: false, resolve, reject };
  tasks.set(key, task);
  inflight.set(key, promise);
  promise.then(
    (details) => {
      inflight.delete(key);
      tasks.delete(key);
      cache.set(key, details);
      while (cache.size > MAX_CACHE) {
        const oldest = cache.keys().next().value as string | undefined;
        if (!oldest) break;
        cache.delete(oldest);
      }
    },
    () => {
      inflight.delete(key);
      tasks.delete(key);
    },
  );

  if (priority) queue.unshift(task);
  else queue.push(task);
  pump();
  return promise;
}

export function prefetchTitleDetails(type: MediaType, id: number): Promise<TitleDetailsResponse> {
  return requestTitleDetails(type, id, false);
}

export function getCachedTitleDetails(
  type: MediaType,
  id: number,
): TitleDetailsResponse | null {
  return cache.get(titleKey(type, id)) ?? null;
}
