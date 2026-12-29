import type { CategoryFilter, FreshCategoryResponse, TitleVibes, VibeListItem } from './categories';
import type {
  AgentEvent,
  HealthResponse,
  HomeResponse,
  LibraryItem,
  MediaType,
  MemoryChange,
  PersonDetails,
  ReactionKind,
  ReactionMutationResponse,
  SearchResult,
  SuggestionsResponse,
  SynopsisResponse,
  TasteEntry,
  TitleDetailsResponse,
  TitleReactionState,
  UIState,
} from './types';

import { logDebug, newRequestId, sessionId, shortText } from './debugLog';

function countTitles(data: unknown): number {
  if (!data || typeof data !== 'object') return 0;
  const o = data as Record<string, unknown>;
  let n = 0;
  for (const k of ['titles', 'results', 'items', 'entries', 'galaxy', 'vault', 'vibes']) {
    const v = o[k];
    if (Array.isArray(v)) n += v.length;
    else if (v && typeof v === 'object') n += Object.keys(v).length;
  }
  return n;
}
function withDebugHeaders(init?: RequestInit): { init: RequestInit; requestId: string } {
  const requestId = newRequestId();
  const headers = new Headers(init?.headers);
  headers.set('x-movify-session', sessionId);
  headers.set('x-movify-request', requestId);
  return { init: { ...init, headers }, requestId };
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function readJson<T>(url: string, init?: RequestInit): Promise<T> {
  const { init: debugInit, requestId } = withDebugHeaders(init);
  const started = Date.now();
  const method = debugInit.method ?? 'GET';
  let res: Response;
  try {
    res = await fetch(url, debugInit);
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    logDebug('api.failed', { requestId, path: url.split('?')[0], method, status: 0, ms: Date.now() - started, error: shortText((err as Error)?.message) });
    throw new ApiError('Cannot reach the Movify server. Start it on port 8788 and try again.', 0);
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  logDebug(res.ok ? 'api.request' : 'api.failed', { requestId, path: url.split('?')[0], method, status: res.status, ms: Date.now() - started, titles: countTitles(data), ...(res.ok ? {} : { error: shortText(data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : `Request failed (${res.status})`) }) });
  if (!res.ok) {
    const msg =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : `Request failed (${res.status}).`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return readJson<HealthResponse>('/api/health', { signal });
}

export async function fetchHome(signal?: AbortSignal): Promise<HomeResponse> {
  return readJson<HomeResponse>('/api/home', { signal });
}

export async function fetchFreshHome(
  view: 'galaxy' | 'vault',
  round: number,
  excludeRefs: readonly string[],
  signal?: AbortSignal,
  category?: CategoryFilter,
): Promise<FreshCategoryResponse> {
  const params = new URLSearchParams();
  params.set('view', view);
  params.set('round', String(Math.max(1, round)));
  if (excludeRefs.length > 0) {
    params.set('exclude', excludeRefs.join(','));
  }
  if (category?.genreId != null) {
    params.set('genre', String(category.genreId));
  }
  if (category?.mood) {
    params.set('mood', category.mood);
  }
  if (category?.vibeId) {
    params.set('vibe', category.vibeId);
  }
  return readJson<FreshCategoryResponse>(`/api/home/fresh?${params.toString()}`, { signal });
}

export async function fetchVibes(
  refs: readonly string[],
  signal?: AbortSignal,
): Promise<{ vibes: Record<string, TitleVibes> }> {
  const unique = [...new Set(refs)].slice(0, 24);
  return readJson<{ vibes: Record<string, TitleVibes> }>(
    `/api/vibes?refs=${encodeURIComponent(unique.join(','))}`,
    { signal },
  );
}

export async function fetchVibesList(signal?: AbortSignal): Promise<{ vibes: VibeListItem[] }> {
  return readJson<{ vibes: VibeListItem[] }>('/api/vibes/list', { signal });
}

export async function fetchTitleDetails(
  type: MediaType,
  id: number,
  signal?: AbortSignal,
): Promise<TitleDetailsResponse> {
  return readJson<TitleDetailsResponse>(`/api/title/${encodeURIComponent(type)}/${id}`, { signal });
}

export async function fetchSynopsis(
  type: MediaType,
  id: number,
  signal?: AbortSignal,
): Promise<SynopsisResponse> {
  return readJson<SynopsisResponse>(`/api/title/${encodeURIComponent(type)}/${id}/synopsis`, {
    signal,
  });
}

export async function fetchSuggestions(state: UIState, signal?: AbortSignal): Promise<SuggestionsResponse> {
  return readJson<SuggestionsResponse>(`/api/suggestions?state=${encodeURIComponent(JSON.stringify(state))}`, { signal });
}

export async function fetchPerson(id: number, signal?: AbortSignal): Promise<PersonDetails> {
  return readJson<PersonDetails>(`/api/person/${id}`, { signal });
}

/** GET /api/vibes?refs=movie:1,tv:2 (max 24 refs). Returns map ref -> vibes for tagged titles. */
export async function fetchVibesBatch(
  refs: readonly string[],
  signal?: AbortSignal,
): Promise<Record<string, TitleVibes>> {
  const capped = refs.slice(0, 24);
  if (!capped.length) return {};
  const res = await fetchVibes(capped, signal);
  return res.vibes || {};
}

export async function fetchSearch(
  query: string,
  signal?: AbortSignal,
): Promise<{ results: SearchResult[] }> {
  return readJson<{ results: SearchResult[] }>(
    `/api/search?q=${encodeURIComponent(query)}`,
    { signal },
  );
}

export async function fetchLibrary(signal?: AbortSignal): Promise<{ items: LibraryItem[] }> {
  return readJson<{ items: LibraryItem[] }>('/api/library', { signal });
}

export async function fetchTaste(signal?: AbortSignal): Promise<{ entries: TasteEntry[] }> {
  return readJson<{ entries: TasteEntry[] }>('/api/taste', { signal });
}

export async function deleteTasteEntry(id: string): Promise<MemoryChange> {
  return readJson<MemoryChange>(`/api/taste/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function clearAllTaste(): Promise<MemoryChange> {
  return readJson<MemoryChange>('/api/taste', { method: 'DELETE' });
}

export async function postReaction(payload: {
  type: MediaType;
  id: number;
  title: string;
  reaction: ReactionKind;
}): Promise<ReactionMutationResponse> {
  return readJson<ReactionMutationResponse>('/api/reactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function putReactionReason(payload: {
  type: MediaType;
  id: number;
  reason: string;
}): Promise<import('./types').ReasonMutationResponse> {
  return readJson<import('./types').ReasonMutationResponse>('/api/reactions/reason', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function deleteReaction(payload: {
  type: MediaType;
  id: number;
  reaction?: ReactionKind;
}): Promise<TitleReactionState> {
  return readJson<TitleReactionState>('/api/reactions', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export type StreamChatParams = {
  conversationId: string;
  message: string;
  state: UIState;
  signal: AbortSignal;
  onEvent: (event: AgentEvent) => void;
};

export async function streamChat(params: StreamChatParams): Promise<void> {
  const { init: chatInit, requestId } = withDebugHeaders({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  const chatStarted = Date.now();
  logDebug('chat.sent', { requestId, conversationId: params.conversationId, message: shortText(params.message, 500) });
  let res: Response;
  try {
    res = await fetch('/api/chat', {
      ...chatInit,
      body: JSON.stringify({
        conversationId: params.conversationId,
        message: params.message,
        state: params.state,
      }),
      signal: params.signal,
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    logDebug('chat.failed', { requestId, status: 0, ms: Date.now() - chatStarted, error: shortText((err as Error)?.message) });
    throw new ApiError('Cannot reach the Movify server. Start it on port 8788 and try again.', 0);
  }

  if (!res.ok) {
    logDebug('chat.failed', { requestId, status: res.status, ms: Date.now() - chatStarted });
    let message = `Chat request failed (${res.status}).`;
    try {
      const json = (await res.json()) as { error?: string };
      if (typeof json.error === 'string') message = json.error;
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(message, res.status);
  }

  if (!res.body) {
    throw new ApiError('The server returned an empty stream.', 502);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatchBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const raw = dataLines.join('\n').trim();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as AgentEvent;
      if (parsed && typeof parsed === 'object' && 'type' in parsed) {
        if (parsed.type === 'step') logDebug('chat.tool-step', { requestId, tool: parsed.tool, label: parsed.label });
        else if (parsed.type === 'action') logDebug('chat.action', { requestId, name: parsed.name, args: parsed.args });
        else if (parsed.type === 'message') logDebug('chat.final', { requestId, ms: Date.now() - chatStarted, titles: parsed.titles?.length ?? 0, suggestions: parsed.suggestions?.length ?? 0, text: shortText(parsed.text, 500) });
        else if (parsed.type === 'error') logDebug('chat.error', { requestId, ms: Date.now() - chatStarted, error: shortText(parsed.message) });
        else if (parsed.type === 'done') logDebug('api.request', { requestId, path: '/api/chat', method: 'POST', status: res.status, ms: Date.now() - chatStarted });
        params.onEvent(parsed);
      }
    } catch {
      // ignore malformed SSE chunk
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sepIndex = buffer.indexOf('\n\n');
      while (sepIndex !== -1) {
        const block = buffer.slice(0, sepIndex);
        buffer = buffer.slice(sepIndex + 2);
        dispatchBlock(block);
        sepIndex = buffer.indexOf('\n\n');
      }
    }
    if (buffer.trim()) {
      dispatchBlock(buffer);
    }
  } finally {
    reader.releaseLock();
  }
}
