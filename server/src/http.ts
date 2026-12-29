export class UpstreamError extends Error {
  readonly status: number;
  readonly code: 'not_configured' | 'rate_limited' | 'timeout' | 'upstream' | 'invalid_response';

  constructor(
    message: string,
    code: 'not_configured' | 'rate_limited' | 'timeout' | 'upstream' | 'invalid_response',
    status = 502,
  ) {
    super(message);
    this.name = 'UpstreamError';
    this.code = code;
    this.status = status;
  }
}

export type FetchJsonOptions = {
  url: string;
  allowedHost: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  maxRetries429?: number;
};

function assertAllowedUrl(rawUrl: string, allowedHost: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' || parsed.hostname !== allowedHost) {
    throw new UpstreamError('Blocked request to disallowed host.', 'upstream', 400);
  }
  return parsed;
}

function parseRetryAfterMs(headerValue: string | null): number {
  if (!headerValue) return 500;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.max(seconds * 1000, 100), 2000);
  }
  return 500;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function fetchJson(options: FetchJsonOptions): Promise<unknown> {
  const parsed = assertAllowedUrl(options.url, options.allowedHost);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const maxRetries429 = options.maxRetries429 ?? 1;

  for (let attempt = 0; attempt <= maxRetries429; attempt += 1) {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;

    let response: Response;
    try {
      response = await fetchImpl(parsed.toString(), {
        method: options.method ?? 'GET',
        headers: options.headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        redirect: 'error',
        signal,
      });
    } catch (err) {
      if (options.signal?.aborted) throw err;
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw new UpstreamError('Upstream request timed out.', 'timeout', 504);
      }
      if (err instanceof TypeError && /redirect/i.test(err.message)) {
        throw new UpstreamError('Blocked upstream redirect.', 'upstream', 502);
      }
      throw new UpstreamError('Upstream request failed.', 'upstream', 502);
    }

    if (response.status === 429) {
      if (attempt < maxRetries429) {
        const delayMs = parseRetryAfterMs(response.headers.get('retry-after'));
        await sleep(delayMs, options.signal);
        continue;
      }
      throw new UpstreamError('Upstream rate limit reached (429). Try again shortly.', 'rate_limited', 429);
    }

    if (!response.ok) {
      throw new UpstreamError(`Upstream returned HTTP ${response.status}.`, 'upstream', response.status >= 400 && response.status < 600 ? response.status : 502);
    }

    try {
      return await response.json();
    } catch {
      throw new UpstreamError('Upstream returned invalid JSON.', 'invalid_response', 502);
    }
  }

  throw new UpstreamError('Upstream rate limit reached (429).', 'rate_limited', 429);
}
