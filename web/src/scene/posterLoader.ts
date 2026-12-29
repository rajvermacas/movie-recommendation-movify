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

/**
 * Lazy poster loader with bounded concurrency (max 4 requests in flight),
 * TMDB w342 sizing, priority ordering (front posters first), and cancellation.
 */
export class PosterLoader {
  private readonly maxConcurrent: number;
  private inFlight = 0;
  private queue: QueueItem[] = [];
  private activeImages = new Map<string, HTMLImageElement>();
  private failedUrls = new Set<string>();
  private cache = new Map<string, HTMLImageElement>();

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
    const url = toW342PosterUrl(rawUrl);
    if (!url) return Promise.resolve({ status: 'error', url: '' });

    const cached = this.cache.get(url);
    if (cached) {
      return Promise.resolve({ status: 'loaded', image: cached, url });
    }
    if (this.failedUrls.has(url)) {
      return Promise.resolve({ status: 'error', url });
    }

    // Remove stale queued item for the same key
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

    const img = this.activeImages.get(key);
    if (img) {
      img.onload = null;
      img.onerror = null;
      img.src = '';
      this.activeImages.delete(key);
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
    for (const item of this.queue) {
      item.aborted = true;
      item.resolve({ status: 'aborted', url: item.url });
    }
    this.queue = [];
    for (const img of this.activeImages.values()) {
      img.onload = null;
      img.onerror = null;
      img.src = '';
    }
    this.activeImages.clear();
    this.cache.clear();
    this.failedUrls.clear();
  }

  private pump(): void {
    while (this.inFlight < this.maxConcurrent && this.queue.length > 0) {
      this.queue.sort((a, b) => b.priority - a.priority);
      const item = this.queue.shift();
      if (!item || item.aborted) continue;

      const cached = this.cache.get(item.url);
      if (cached) {
        item.resolve({ status: 'loaded', image: cached, url: item.url });
        continue;
      }

      this.inFlight += 1;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      this.activeImages.set(item.key, img);

      const finish = (result: PosterLoadResult) => {
        if (this.activeImages.get(item.key) === img) {
          this.activeImages.delete(item.key);
        }
        img.onload = null;
        img.onerror = null;
        this.inFlight = Math.max(0, this.inFlight - 1);
        item.resolve(result);
        this.pump();
      };

      img.onload = () => {
        if (item.aborted) {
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
        if (item.aborted) {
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
