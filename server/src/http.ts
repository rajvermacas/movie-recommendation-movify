import { serverLog } from './debugLog.ts';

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

function serviceName(allowedHost: string): string {
  switch (allowedHost) {
    case 'api.themoviedb.org':
      return 'TMDB';
    case 'api.tavily.com':
      return 'Web search';
    case 'api.mdblist.com':
      return 'MDBList';
    case 'www.omdbapi.com':
      return 'OMDb';
    default:
      return 'Upstream service';
  }
}

function logUpstreamFailure(
  service: string,
  host: string,
  path: string,
  status: number,
  code: string,
): void {
  // Path only: never log the query string (it can carry API keys).
  serverLog('upstream', { service, host, path, status, code, retries: 0 });
  console.error(`[upstream] service=${service} host=${host} path=${path} status=${status} code=${code}`);
}

function assertAllowedUrl(rawUrl: string, allowedHost: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' || parsed.hostname !== allowedHost) {
    throw new UpstreamError(
      `${serviceName(allowedHost)} request was blocked. Please try again.`,
      'upstream',
      400,
    );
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

// Some networks reset a share of new connections to TMDB. A reset fails fast and
// GET is safe to repeat, so reconnect before reporting an outage.
const RECONNECT_CODES = new Set(['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET']);
const MAX_RECONNECTS = 5;

function connectionCode(err: unknown): string | undefined {
  const cause = err instanceof Error ? (err.cause as { code?: unknown } | undefined) : undefined;
  return typeof cause?.code === 'string' ? cause.code : undefined;
}

async function fetchWithReconnect(
  request: () => Promise<Response>,
  retryable: boolean,
  signal: AbortSignal,
): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await request();
    } catch (err) {
      const code = connectionCode(err);
      if (!retryable || !code || !RECONNECT_CODES.has(code) || attempt >= MAX_RECONNECTS) throw err;
      await sleep(50 * (attempt + 1), signal);
    }
  }
}

export async function fetchJson(options: FetchJsonOptions): Promise<unknown> {
  const parsed = assertAllowedUrl(options.url, options.allowedHost);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const maxRetries429 = options.maxRetries429 ?? 1;

  for (let attempt = 0; attempt <= maxRetries429; attempt += 1) {
    const started = Date.now();
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;

    let response: Response;
    try {
      response = await fetchWithReconnect(
        () =>
          fetchImpl(parsed.toString(), {
            method: options.method ?? 'GET',
            headers: options.headers,
            body: options.body === undefined ? undefined : JSON.stringify(options.body),
            redirect: 'error',
            signal,
          }),
        (options.method ?? 'GET') === 'GET',
        signal,
      );
    } catch (err) {
      if (options.signal?.aborted) throw err;
      const service = serviceName(options.allowedHost);
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        logUpstreamFailure(service, options.allowedHost, parsed.pathname, 0, 'timeout');
        throw new UpstreamError(`${service} did not answer in time. Please try again.`, 'timeout', 504);
      }
      if (err instanceof TypeError && /redirect/i.test(err.message)) {
        logUpstreamFailure(service, options.allowedHost, parsed.pathname, 0, 'upstream');
        throw new UpstreamError(
          `${service} redirected the request, so it was blocked. Please try again.`,
          'upstream',
          502,
        );
      }
      logUpstreamFailure(service, options.allowedHost, parsed.pathname, 0, 'upstream');
      throw new UpstreamError(`${service} did not answer. Please try again.`, 'upstream', 502);
    }

    if (response.status === 429) {
      if (attempt < maxRetries429) {
        const delayMs = parseRetryAfterMs(response.headers.get('retry-after'));
        await sleep(delayMs, options.signal);
        continue;
      }
      const service = serviceName(options.allowedHost);
      logUpstreamFailure(service, options.allowedHost, parsed.pathname, 429, 'rate_limited');
      throw new UpstreamError(
        `${service} is busy right now (rate limit, HTTP 429). Please try again shortly.`,
        'rate_limited',
        429,
      );
    }

    if (!response.ok) {
      const service = serviceName(options.allowedHost);
      logUpstreamFailure(service, options.allowedHost, parsed.pathname, response.status, 'upstream');
      throw new UpstreamError(
        `${service} could not complete that request (HTTP ${response.status}). Please try again.`,
        'upstream',
        response.status >= 400 && response.status < 600 ? response.status : 502,
      );
    }

    serverLog('upstream', { service: serviceName(options.allowedHost), host: options.allowedHost, path: parsed.pathname, status: response.status, ms: Date.now() - started, retries: attempt });
    try {
      return await response.json();
    } catch {
      const service = serviceName(options.allowedHost);
      logUpstreamFailure(service, options.allowedHost, parsed.pathname, response.status, 'invalid_response');
      throw new UpstreamError(
        `${service} returned an unexpected response. Please try again.`,
        'invalid_response',
        502,
      );
    }
  }

  const service = serviceName(options.allowedHost);
  logUpstreamFailure(service, options.allowedHost, parsed.pathname, 429, 'rate_limited');
  throw new UpstreamError(
    `${service} is busy right now (rate limit, HTTP 429). Please try again shortly.`,
    'rate_limited',
    429,
  );
}
