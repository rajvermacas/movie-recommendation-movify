import { toW342PosterUrl } from '../posterArt';

export type PosterLoadResult =
  | { status: 'loaded'; image: HTMLImageElement; url: string }
  | { status: 'error'; url: string }
  | { status: 'aborted'; url: string };

type QueueItem = {
  key: string;
  url: string;
  priority: number;
  aborted: boolean;
  resolve: (result: PosterLoadResult) => void;
};

type ActiveEntry = {
  img: HTMLImageElement;
  finish: (result: PosterLoadResult) => void;
};

/**
 * Lazy poster loader with bounded concurrency (max 4 requests in flight),
 * TMDB w342 sizing, priority ordering (front posters first), and safe cancellation.
 */
export class PosterLoader {
  private readonly maxConcurrent: number;
  private queue: QueueItem[] = [];
  private active = new Map<string, ActiveEntry>();
  private failedUrls = new Set<string>();
  private cache = new Map<string, HTMLImageElement>();
  private disposed = false;

  constructor(maxConcurrent = 4) {
    this.maxConcurrent = maxConcurrent;
  }

  getCached(rawUrl: string | null | undefined): HTMLImageElement | null {
    const url = toW342PosterUrl(rawUrl);
    if (!url) return null;
    return this.cache.get(url) ?? null;
  }

  hasFailed(rawUrl: string | null | undefined): boolean {
    const url = toW342PosterUrl(rawUrl);
    return url ? this.failedUrls.has(url) : false;
  }

  load(key: string, rawUrl: string | null | undefined, priority = 0): Promise<PosterLoadResult> {
    if (this.disposed) return Promise.resolve({ status: 'aborted', url: '' });
    const url = toW342PosterUrl(rawUrl);
    if (!url) return Promise.resolve({ status: 'error', url: '' });

    const cached = this.cache.get(url);
    if (cached) {
      return Promise.resolve({ status: 'loaded', image: cached, url });
    }
    if (this.failedUrls.has(url)) {
      return Promise.resolve({ status: 'error', url });
    }

    // Cancel any existing queued or in-flight request for this key
    this.cancel(key);

    return new Promise<PosterLoadResult>((resolve) => {
      const item: QueueItem = { key, url, priority, aborted: false, resolve };
      this.queue.push(item);
      this.pump();
    });
  }

  cancel(key: string): void {
    for (const item of this.queue) {
      if (item.key === key && !item.aborted) {
        item.aborted = true;
        item.resolve({ status: 'aborted', url: item.url });
      }
    }
    this.queue = this.queue.filter((it) => !it.aborted);

    const entry = this.active.get(key);
    if (entry) {
      entry.finish({ status: 'aborted', url: '' });
    }
  }

  evictUnused(keepUrls: Set<string>): void {
    for (const url of this.cache.keys()) {
      if (!keepUrls.has(url)) {
        this.cache.delete(url);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const item of this.queue) {
      item.aborted = true;
      item.resolve({ status: 'aborted', url: item.url });
    }
    this.queue = [];
    for (const entry of [...this.active.values()]) {
      entry.finish({ status: 'aborted', url: '' });
    }
    this.active.clear();
    this.cache.clear();
    this.failedUrls.clear();
  }

  private pump(): void {
    if (this.disposed) return;
    while (this.active.size < this.maxConcurrent && this.queue.length > 0) {
      this.queue.sort((a, b) => b.priority - a.priority);
      const item = this.queue.shift();
      if (!item || item.aborted) continue;

      const cached = this.cache.get(item.url);
      if (cached) {
        item.resolve({ status: 'loaded', image: cached, url: item.url });
        continue;
      }

      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';

      let settled = false;
      const finish = (result: PosterLoadResult) => {
        if (settled) return;
        settled = true;
        img.onload = null;
        img.onerror = null;
        if (result.status === 'aborted') {
          img.src = '';
        }
        if (this.active.get(item.key)?.img === img) {
          this.active.delete(item.key);
        }
        item.resolve(result.url ? result : { ...result, url: item.url });
        this.pump();
      };

      this.active.set(item.key, { img, finish });

      img.onload = () => {
        if (item.aborted || this.disposed) {
          finish({ status: 'aborted', url: item.url });
          return;
        }
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          this.cache.set(item.url, img);
          finish({ status: 'loaded', image: img, url: item.url });
        } else {
          this.failedUrls.add(item.url);
          finish({ status: 'error', url: item.url });
        }
      };

      img.onerror = () => {
        if (item.aborted || this.disposed) {
          finish({ status: 'aborted', url: item.url });
          return;
        }
        this.failedUrls.add(item.url);
        finish({ status: 'error', url: item.url });
      };

      img.src = item.url;
    }
  }
}
