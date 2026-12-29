import { dirname as pathDirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { serve } from '@hono/node-server';
import { z } from 'zod';
import { collectSecrets, getConfigStatus, loadConfig, redactSecrets } from './config.ts';
import type { AppConfig } from './config.ts';
import { createModel, getReasoningProviderOptions } from './ai.ts';
import type { ModelFactory } from './ai.ts';
import { openDatabase } from './db.ts';
import type { DatabaseSync } from 'node:sqlite';
import { canonicalTitleRef, createMemory } from './memory.ts';
import { createTmdbClient } from './tools/tmdb.ts';
import { createRatingsClient } from './tools/ratings.ts';
import { createWebClient } from './tools/web.ts';
import { runAgent, uiStateSchema } from './agent.ts';
import { resolveOpenContext } from './openContext.ts';
import { createSuggestionsService } from './suggestions.ts';
import type { OpenState } from './openContext.ts';
import type { AgentEvent } from './agent.ts';
import { UpstreamError } from './http.ts';
import { MOODS, buildFreshHomeFeed, buildHomeFeed, isKnownGenreId, moodFor, parseTitleRef } from './home.ts';
import type { Mood } from './home.ts';
import { createSynopsisService } from './synopsis.ts';
import { COMMON_VIBES, VIBES, createVibesService, isVibeId, vibeLabel, vibeRefKey } from './vibes.ts';
import { createReasonInterpreter } from './reason.ts';
import { loadVibeSeed, seedCardsForVibe, seedTag } from './vibe-category.ts';
import type { TitleCard } from './tools/tmdb.ts';
import type { VibeTagInput } from './vibes.ts';
import { createAiTastePlanService } from './recommend-ai.ts';
import { computeRecommendations, createRecommendCache, formatForYouPicks, selectForView } from './recommend.ts';
import { initServerLogger, logContext, serverLog, validOrNewId } from './debugLog.ts';
import type { ForYouQuery, ForYouResult } from './agent.ts';

const MAX_BODY_BYTES = 64 * 1024;
const MAX_MESSAGE_LENGTH = 4000;
const LOCALHOST_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

const chatBodySchema = z.object({
  conversationId: z.string().min(1).max(128).optional(),
  message: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
  state: uiStateSchema.optional(),
});

const reactionBodySchema = z.object({
  type: z.enum(['movie', 'tv']),
  id: z.number().int().positive(),
  title: z.string().trim().min(1).max(160),
  reaction: z.enum(['loved', 'like', 'not_for_me', 'seen']),
});

const deleteReactionBodySchema = z.object({
  type: z.enum(['movie', 'tv']),
  id: z.number().int().positive(),
  // Optional: without it, every reaction for the title is cleared.
  reaction: z.enum(['loved', 'like', 'not_for_me', 'notForMe', 'seen', 'watched']).optional(),
});

const reasonBodySchema = z.object({
  type: z.enum(['movie', 'tv']),
  id: z.number().int().positive(),
  reason: z.string().max(240),
});

function isAllowedHostHeader(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  try {
    const parsed = new URL(`http://${hostHeader.trim()}`);
    return LOCALHOST_NAMES.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isAllowedOriginHeader(originHeader: string | undefined): boolean {
  if (!originHeader) return true;
  if (originHeader === 'null') return false;
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return LOCALHOST_NAMES.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export type AppDeps = {
  config: AppConfig;
  db: DatabaseSync;
  fetchImpl?: typeof fetch;
  modelFactory?: ModelFactory;
  maxAgentSteps?: number;
  /** Warm the vibe cache in the background shortly after startup (real server only). */
  warmOnStart?: boolean;
  logDir?: string;
};

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  const secrets = collectSecrets(deps.config);
  if (deps.logDir || process.env.LOG_DIR) {
    initServerLogger(deps.logDir ?? process.env.LOG_DIR, secrets);
  }
  const memory = createMemory(deps.db);
  const tmdb = createTmdbClient({
    apiToken: deps.config.tmdbApiToken,
    db: deps.db,
    fetchImpl: deps.fetchImpl,
  });
  const ratings = createRatingsClient({
    mdbListApiKey: deps.config.mdbListApiKey,
    omdbApiKey: deps.config.omdbApiKey,
    db: deps.db,
    fetchImpl: deps.fetchImpl,
  });
  const web = createWebClient({
    apiKey: deps.config.tavilyApiKey,
    db: deps.db,
    fetchImpl: deps.fetchImpl,
  });
  const modelFactory: ModelFactory =
    deps.modelFactory ?? ((sessionId) => createModel(deps.config, sessionId));

  const reasoningOptions = getReasoningProviderOptions(deps.config);
  const lowReasoningProviderOptions = {
    ...reasoningOptions,
    openai: { ...reasoningOptions.openai, reasoningEffort: 'low' as const },
  };
  const synopsisService = createSynopsisService({
    db: deps.db,
    modelFactory,
    // Small synopses do not need deep reasoning.
    providerOptions: lowReasoningProviderOptions,
  });
  const suggestionsService = createSuggestionsService({
    db: deps.db,
    modelFactory,
    providerOptions: lowReasoningProviderOptions,
  });
  const vibesService = createVibesService({
    db: deps.db,
    modelFactory,
    providerOptions: lowReasoningProviderOptions,
    // Live single-title tagging: small batches so a card's vibe lands in ~3s.
    batchSize: 4,
  });
  const reasonInterpreter = createReasonInterpreter({
    db: deps.db,
    modelFactory,
    providerOptions: lowReasoningProviderOptions,
    // Same budget as the (working) vibes calls: reasoning models under
    // contention routinely need well over 15s for one call.
    timeoutMs: 60_000,
  });

  const vibeSeed = loadVibeSeed();
  const getAnyCachedVibes = (type: 'movie' | 'tv', id: number) =>
    vibesService.getCached(type, id) ?? seedTag(vibeSeed, type, id);
  const recommendCache = createRecommendCache(deps.db);
  const aiPlanService = createAiTastePlanService({
    db: deps.db,
    modelFactory: deps.config.openCodeApiKey || deps.modelFactory ? modelFactory : undefined,
    providerOptions: lowReasoningProviderOptions,
    searchTitles: (query, opts) => tmdb.searchTitles(query, opts),
  });

  async function detailsToVibeInput(card: TitleCard, signal?: AbortSignal): Promise<VibeTagInput | null> {
    try {
      const details = await tmdb.getTitleDetails(card.type, card.id, signal);
      return {
        type: details.type,
        id: details.id,
        title: details.title,
        year: details.year,
        genres: details.genres,
        language: details.language,
        keywords: details.keywords,
        overview: details.overview,
      };
    } catch {
      return null;
    }
  }

  const foldTitle = (s: string) =>
    s.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');

  const suggestVibeTitlesFor = (vibe: import('./vibes.ts').VibeId, signal?: AbortSignal) =>
    vibesService.suggestTitlesForVibe(
      vibe,
      async (title, year, type) => {
        const results = await tmdb.searchTitles(title, { type: 'multi', limit: 10, signal });
        const exact = results
          .filter((r) => foldTitle(r.title) === foldTitle(title) && r.type === type && r.year === String(year))
          .sort((a, b) => b.votes - a.votes);
        return exact[0] ?? null;
      },
      signal,
    );

  const tagVibesForCards = async (cards: readonly TitleCard[], signal?: AbortSignal) => {
    const inputs: VibeTagInput[] = [];
    for (let i = 0; i < cards.length; i += 3) {
      const chunk = await Promise.all(cards.slice(i, i + 3).map((card) => detailsToVibeInput(card, signal)));
      for (const input of chunk) if (input) inputs.push(input);
    }
    return vibesService.tagBatch(inputs);
  };

  const activeRuns = new Map<string, AbortController>();

  const homeFeedDeps = (signal?: AbortSignal) => {
    const excluded = memory.getExcludedSets();
    return {
      discover: (params: Parameters<typeof tmdb.discoverTitles>[0], s?: AbortSignal) =>
        tmdb.discoverTitles(params, s),
      getTitleDetails: (type: 'movie' | 'tv', id: number, s?: AbortSignal, ttlMs?: number) =>
        tmdb.getTitleDetails(type, id, s, ttlMs),
      getTitleRecommendations: (type: 'movie' | 'tv', id: number, page?: number, s?: AbortSignal, ttlMs?: number) =>
        tmdb.getTitleRecommendations(type, id, page, s, ttlMs),
      getTitleSimilar: (type: 'movie' | 'tv', id: number, s?: AbortSignal, ttlMs?: number) =>
        tmdb.getTitleSimilar(type, id, s, ttlMs),
      getPersonCreditCards: (personId: number, s?: AbortSignal, ttlMs?: number) =>
        tmdb.getPersonCreditCards(personId, s, ttlMs),
      recommendCache,
      getCachedVibes: getAnyCachedVibes,
      seedCardsForVibe: (vibe: import('./vibes.ts').VibeId) => seedCardsForVibe(vibeSeed, vibe),
      aiPlanService,
      triggerAiRefresh: true,
      searchKeywords: (query: string, s?: AbortSignal) => tmdb.searchKeywords(query, s),
      searchTitles: (query: string, s?: AbortSignal) => tmdb.searchTitles(query, { type: 'multi', limit: 10, signal: s }),
      suggestVibeTitles: suggestVibeTitlesFor,
      tagVibes: tagVibesForCards,
      getCachedReasonTraits: (reason: string) => reasonInterpreter.getCached(reason),
      interpretReasonSoon: (reason: string) => reasonInterpreter.interpretSoon(reason),
      entries: memory.list(),
      excludedRefs: new Set([...excluded.seenRefs, ...excluded.notForMeRefs, ...excluded.lovedRefs]),
      excludedNames: new Set([...excluded.seenNames, ...excluded.notForMeNames, ...excluded.lovedNames]),
      signal,
    };
  };

  // Background vibe warming: tag the current home pool plus examples of the
  // most common vibes (batch 10, 2 at a time, permanent cache — repeats are
  // cache hits, so steady-state cost stays near zero). Coalesced by flag.
  const vibesAiAvailable = Boolean(deps.modelFactory || deps.config.openCodeApiKey);
  let warmInFlight: Promise<void> | null = null;
  const warmVibeCache = (): Promise<void> => {
    if (warmInFlight || !vibesAiAvailable) return warmInFlight ?? Promise.resolve();
    warmInFlight = (async () => {
      try {
        const feed = await buildHomeFeed(homeFeedDeps());
        const byRef = new Map<string, TitleCard>();
        for (const card of [...feed.galaxy, ...feed.vault]) {
          byRef.set(`${card.type}:${card.id}`, card);
        }
        for (const vibe of COMMON_VIBES) {
          const entry = VIBES.find((v) => v.id === vibe);
          if (!entry) continue;
          for (const exampleTitle of entry.examples) {
            try {
              const results = await tmdb.searchTitles(exampleTitle, { type: 'multi', limit: 10 });
              const exact = results
                .filter((r) => foldTitle(r.title) === foldTitle(exampleTitle))
                .sort((a, b) => b.votes - a.votes);
              const pick = exact[0];
              if (pick) byRef.set(`${pick.type}:${pick.id}`, pick);
            } catch {
              // Skip this example.
            }
          }
        }
        const uncached = [...byRef.values()].filter((c) => !vibesService.getCached(c.type, c.id));
        if (uncached.length > 0) await tagVibesForCards(uncached);
        // Pre-tag the discover candidates of the most common vibes so a
        // first ?vibe= request is already warm for them.
        for (const vibe of COMMON_VIBES) {
          try {
            await buildFreshHomeFeed({
              ...homeFeedDeps(),
              view: 'galaxy',
              round: 1,
              excludeRefs: [],
              category: { vibe },
            });
          } catch {
            // Skip this vibe; the next warm cycle retries.
          }
        }
      } catch {
        // Background warming must never break requests.
      } finally {
        warmInFlight = null;
      }
    })();
    return warmInFlight;
  };
  const scheduleVibeWarm = () => {
    void warmVibeCache().catch(() => {});
  };
  if (deps.warmOnStart) {
    const timer = setTimeout(scheduleVibeWarm, 3000);
    timer.unref?.();
  }

  const runForYou = async (query: ForYouQuery, signal?: AbortSignal): Promise<ForYouResult> => {
    const excluded = memory.getExcludedSets();
    const excludedRefs = new Set([...excluded.seenRefs, ...excluded.notForMeRefs, ...excluded.lovedRefs]);
    const excludedNames = new Set([...excluded.seenNames, ...excluded.notForMeNames, ...excluded.lovedNames]);
    const recResult = await computeRecommendations({
      entries: memory.list(),
      excludedRefs,
      excludedNames,
      tmdb: {
        getTitleDetails: (type, id, s, ttlMs) => tmdb.getTitleDetails(type, id, s, ttlMs),
        getTitleRecommendations: (type, id, page, s, ttlMs) => tmdb.getTitleRecommendations(type, id, page, s, ttlMs),
        getTitleSimilar: (type, id, s, ttlMs) => tmdb.getTitleSimilar(type, id, s, ttlMs),
        getPersonCreditCards: (personId, s, ttlMs) => tmdb.getPersonCreditCards(personId, s, ttlMs),
      },
      cache: recommendCache,
      getCachedVibes: (type, id) => vibesService.getCached(type, id),
      aiPlanService,
      triggerAiRefresh: false,
      signal,
    });
    const view = query.view ?? 'galaxy';
    const limit = Math.min(20, Math.max(1, query.limit ?? 8));
    const sel = selectForView(recResult, {
      view,
      limit,
      category: {
        genreId: query.genreId ?? null,
        mood: query.mood ?? null,
        vibe: query.vibe ?? null,
      },
      getCachedVibes: (type, id) => vibesService.getCached(type, id),
    });
    return {
      picks: formatForYouPicks(sel.picked, recResult.groups, view, sel.titles),
      tasteGroups: recResult.groups.map((g) => ({ name: g.name, seedCount: g.seedRefs.length })),
      lovedCount: recResult.lovedCount,
      aiPlanUsed: recResult.aiPlanUsed,
    };
  };

  const toPublicError = (err: unknown): { status: number; message: string } => {
    if (err instanceof UpstreamError) {
      return { status: err.status, message: redactSecrets(err.message, secrets) };
    }
    const raw = err instanceof Error ? err.message : 'Internal server error.';
    return { status: 500, message: redactSecrets(raw, secrets).slice(0, 240) };
  };

  app.onError((err, c) => {
    const pub = toPublicError(err);
    return c.json({ error: pub.message }, pub.status as 400);
  });

  // Debug IDs + request log (ALS carries ids through upstream/agent calls)
  app.use('*', async (c, next) => {
    const sessionId = validOrNewId(c.req.header('x-movify-session'));
    const requestId = validOrNewId(c.req.header('x-movify-request'));
    c.header('x-movify-session', sessionId);
    c.header('x-movify-request', requestId);
    const started = Date.now();
    await logContext.run({ sessionId, requestId }, async () => {
      await next();
      const u = new URL(c.req.url);
      serverLog('request', {
        method: c.req.method,
        path: u.pathname,
        query: Object.fromEntries(
          [...u.searchParams.entries()].map(([k, v]) => [
            k,
            k === 'exclude'
              ? `<${v ? v.split(',').filter(Boolean).length : 0} refs>`
              : k === 'state'
                ? '<state>'
                : v,
          ]),
        ),
        status: c.res.status,
        ms: Date.now() - started,
      });
    });
  });

  // Security middleware: localhost Host & Origin only + body size guard
  app.use('*', async (c, next) => {
    const rawHost = c.req.header('host');
    const hostToCheck = rawHost !== undefined ? rawHost : new URL(c.req.url).host;
    if (!isAllowedHostHeader(hostToCheck)) {
      return c.json({ error: 'Forbidden host.' }, 403);
    }
    if (!isAllowedOriginHeader(c.req.header('origin'))) {
      return c.json({ error: 'Forbidden origin.' }, 403);
    }
    const contentLength = c.req.header('content-length');
    if (contentLength) {
      const bytes = Number(contentLength);
      if (Number.isFinite(bytes) && bytes > MAX_BODY_BYTES) {
        return c.json({ error: 'Request body too large.' }, 413);
      }
    }
    await next();
  });

  app.get('/api/health', (c) => {
    const status = getConfigStatus(deps.config);
    return c.json({
      ok: true,
      configured: status,
      model: deps.config.aiModel,
      reasoningEffort: deps.config.aiReasoningEffort,
    });
  });

  app.get('/api/taste', (c) => {
    return c.json({ entries: memory.list() });
  });

  app.delete('/api/taste', (c) => {
    const change = memory.forgetAll();
    scheduleVibeWarm();
    return c.json(change);
  });

  app.delete('/api/taste/:id', (c) => {
    const id = c.req.param('id');
    const change = memory.forget(id);
    if (!change) {
      return c.json({ error: 'Taste entry not found.' }, 404);
    }
    scheduleVibeWarm();
    return c.json(change);
  });

  app.post('/api/reactions', async (c) => {
    const rawText = await c.req.text();
    if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
      return c.json({ error: 'Request body too large.' }, 413);
    }
    let json: unknown;
    try {
      json = JSON.parse(rawText);
    } catch {
      return c.json({ error: 'Invalid JSON.' }, 400);
    }
    const parsed = reactionBodySchema.safeParse(json);
    if (!parsed.success) {
      return c.json({ error: 'Invalid reaction payload.' }, 400);
    }

    let card;
    try {
      card = await tmdb.verifyTitleById(parsed.data.type, parsed.data.id, c.req.raw.signal);
    } catch (err) {
      const pub = toPublicError(err);
      return c.json({ error: pub.message }, pub.status as 503);
    }
    if (!card) {
      return c.json({ error: 'Title not found in TMDB.' }, 404);
    }

    serverLog('reaction', { action: 'add', reaction: parsed.data.reaction, ref: `${card.type}:${card.id}`, title: card.title });
    const change = memory.remember({
      kind: parsed.data.reaction,
      value: card.title,
      titleRef: `${card.type}:${card.id}`,
      strength: 'always',
      source: 'reaction',
      quote: `Reacted ${parsed.data.reaction} to ${card.title}`,
    });
    scheduleVibeWarm();
    return c.json(
      { ...change, ...memory.getTitleReactionState(`${card.type}:${card.id}`) },
      201,
    );
  });

  // Clear one reaction, or — with no "reaction" — every reaction (loved,
  // not_for_me and seen) for the title in one transaction. Loved/Not for me
  // exclude each other via remember(); watched is derived from either.
  app.delete('/api/reactions', async (c) => {
    const rawText = await c.req.text();
    if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
      return c.json({ error: 'Request body too large.' }, 413);
    }
    let json: unknown;
    try {
      json = JSON.parse(rawText);
    } catch {
      return c.json({ error: 'Invalid JSON.' }, 400);
    }
    const parsed = deleteReactionBodySchema.safeParse(json);
    if (!parsed.success) {
      return c.json({ error: 'Invalid reaction payload.' }, 400);
    }
    const { type, id, reaction } = parsed.data;
    const kinds =
      reaction === undefined
        ? (['loved', 'like', 'not_for_me', 'seen'] as const)
        : reaction === 'loved' || reaction === 'like'
          ? (['loved', 'like'] as const)
          : reaction === 'not_for_me' || reaction === 'notForMe'
            ? (['not_for_me'] as const)
            : (['seen'] as const);
    const ref = `${type}:${id}`;
    serverLog('reaction', { action: 'delete', ref, kinds, reaction: reaction ?? null });
    memory.deleteTitleReaction(ref, kinds);
    scheduleVibeWarm();
    return c.json(memory.getTitleReactionState(ref));
  });

  // Optional user reason for a not_for_me title. '' removes it. The reason
  // text itself is never logged (only its length) and never blocks on AI:
  // interpretation runs in the background and is cached by the text.
  app.put('/api/reactions/reason', async (c) => {
    const rawText = await c.req.text();
    if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
      return c.json({ error: 'Request body too large.' }, 413);
    }
    let json: unknown;
    try {
      json = JSON.parse(rawText);
    } catch {
      return c.json({ error: 'Invalid JSON.' }, 400);
    }
    const parsed = reasonBodySchema.safeParse(json);
    if (!parsed.success) {
      return c.json({ error: 'Invalid reason payload (type, id and reason up to 240 chars required).' }, 400);
    }
    const ref = `${parsed.data.type}:${parsed.data.id}`;
    const result = memory.setTitleReason(ref, parsed.data.reason);
    if (!result) {
      return c.json({ error: 'Title is not marked not for me.' }, 404);
    }
    serverLog('reaction.reason', { ref, length: result.reason?.length ?? 0 });
    if (result.reason) reasonInterpreter.interpretSoon(result.reason);
    return c.json({ entry: result.entry, reason: result.reason });
  });

  app.get('/api/search', async (c) => {
    const q = (c.req.query('q') ?? '').trim().slice(0, 100);
    if (q.length < 2) return c.json({ results: [] });
    try {
      const found = await tmdb.searchTitles(q, {
        type: 'multi',
        limit: 20,
        signal: c.req.raw.signal,
        ttlMs: 5 * 60 * 1000,
      });
      const fold = (s: string) =>
        s
          .trim()
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/\s+/g, ' ');
      // Sensible order: exact-name matches first, then most votes, then rating.
      const sorted = [...found].sort((a, b) => {
        const ea = fold(a.title) === fold(q) ? 0 : 1;
        const eb = fold(b.title) === fold(q) ? 0 : 1;
        if (ea !== eb) return ea - eb;
        if (b.votes !== a.votes) return b.votes - a.votes;
        return (b.rating ?? -1) - (a.rating ?? -1);
      });
      const stateByRef = new Map<string, { loved: boolean; notForMe: boolean; watched: boolean }>();
      for (const entry of memory.list()) {
        const ref = canonicalTitleRef(entry.titleRef);
        if (!ref) continue;
        const state = stateByRef.get(ref) ?? { loved: false, notForMe: false, watched: false };
        if (entry.kind === 'loved' || entry.kind === 'like') state.loved = true;
        else if (entry.kind === 'not_for_me') state.notForMe = true;
        else if (entry.kind === 'seen') state.watched = true;
        state.watched = state.watched || state.loved || state.notForMe;
        stateByRef.set(ref, state);
      }
      const results = sorted.slice(0, 20).map((t) => {
        const state = stateByRef.get(`${t.type}:${t.id}`) ?? { loved: false, notForMe: false, watched: false };
        return {
          type: t.type,
          id: t.id,
          title: t.title,
          year: t.year,
          posterUrl: t.posterUrl,
          rating: t.rating,
          loved: state.loved,
          notForMe: state.notForMe,
          watched: state.watched,
        };
      });
      return c.json({ results });
    } catch (err) {
      const pub = toPublicError(err);
      return c.json({ error: pub.message }, pub.status as 503);
    }
  });

  app.get('/api/library', async (c) => {
    type LibraryGroup = {
      ref: string | null;
      fallbackTitle: string;
      entryIds: string[];
      loved: boolean;
      notForMe: boolean;
      watched: boolean;
      reason: string | null;
      updatedAt: number;
    };
    const groups = new Map<string, LibraryGroup>();
    for (const entry of memory.list()) {
      const ref = canonicalTitleRef(entry.titleRef) ?? null;
      // A bare "like" is a taste note, not a library title; with a ref it is a
      // loved-title reaction. loved/not_for_me/seen always count as titles.
      const isLoved = entry.kind === 'loved' || (entry.kind === 'like' && ref !== null);
      const isNotForMe = entry.kind === 'not_for_me';
      const isWatched = entry.kind === 'seen';
      if (!isLoved && !isNotForMe && !isWatched) continue;
      const key = ref
        ? `ref:${ref}`
        : `name:${entry.value.trim().toLowerCase().replace(/\s+/g, ' ')}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          ref,
          fallbackTitle: entry.value,
          entryIds: [],
          loved: false,
          notForMe: false,
          watched: false,
          reason: null,
          updatedAt: entry.createdAt,
        };
        groups.set(key, group);
      }
      group.entryIds.push(entry.id);
      if (isLoved) group.loved = true;
      if (isNotForMe) {
        group.notForMe = true;
        if (group.reason === null && entry.reason) group.reason = entry.reason;
      }
      if (isWatched) group.watched = true;
      group.updatedAt = Math.max(group.updatedAt, entry.createdAt);
    }

    const groupList = [...groups.values()];
    const resolved = new Map<LibraryGroup, { title: string; year: string | null; posterUrl: string | null }>();
    const withRefs = groupList.filter((g) => g.ref !== null);
    for (let i = 0; i < withRefs.length; i += 3) {
      await Promise.all(
        withRefs.slice(i, i + 3).map(async (group) => {
          const [type, idText] = group.ref!.split(':');
          try {
            const details = await tmdb.getTitleDetails(
              type as 'movie' | 'tv',
              Number(idText),
              c.req.raw.signal,
            );
            resolved.set(group, { title: details.title, year: details.year, posterUrl: details.posterUrl });
          } catch {
            // One failing title still returns, under its saved name.
            resolved.set(group, { title: group.fallbackTitle, year: null, posterUrl: null });
          }
        }),
      );
    }

    const items = groupList
      .map((group) => {
        const info = group.ref
          ? (resolved.get(group) ?? { title: group.fallbackTitle, year: null, posterUrl: null })
          : { title: group.fallbackTitle, year: null, posterUrl: null };
        const [type, idText] = group.ref ? group.ref.split(':') : [null, null];
        return {
          type: type as 'movie' | 'tv' | null,
          id: idText === null ? null : Number(idText),
          title: info.title,
          year: info.year,
          posterUrl: info.posterUrl,
          loved: group.loved,
          notForMe: group.notForMe,
          watched: group.watched || group.loved || group.notForMe,
          reason: group.reason,
          updatedAt: group.updatedAt,
          entryIds: group.entryIds,
        };
      })
      .sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title));
    return c.json({ items });
  });

  app.get('/api/home/fresh', async (c) => {
    const view = c.req.query('view');
    if (view !== 'galaxy' && view !== 'vault') {
      return c.json({ error: 'view must be galaxy or vault.' }, 400);
    }
    const roundRaw = c.req.query('round');
    let round = 1;
    if (roundRaw !== undefined) {
      if (!/^\d+$/.test(roundRaw)) return c.json({ error: 'round must be an integer between 1 and 500.' }, 400);
      round = Number(roundRaw);
      if (!Number.isInteger(round) || round < 1 || round > 500) {
        return c.json({ error: 'round must be an integer between 1 and 500.' }, 400);
      }
    }
    const genreRaw = c.req.query('genre');
    let genreId: number | null = null;
    if (genreRaw !== undefined && genreRaw.trim() !== '') {
      if (!/^\d+$/.test(genreRaw.trim()) || !isKnownGenreId(Number(genreRaw.trim()))) {
        return c.json(
          { error: `Unknown genre id "${genreRaw}". Use a TMDB genre id such as 28 (Action) or 53 (Thriller).` },
          400,
        );
      }
      genreId = Number(genreRaw.trim());
    }
    const moodRaw = c.req.query('mood');
    let mood: Mood | null = null;
    if (moodRaw !== undefined && moodRaw.trim() !== '') {
      const normalizedMood = moodRaw.trim().toLowerCase();
      if (!(MOODS as readonly string[]).includes(normalizedMood)) {
        return c.json({ error: `Unknown mood "${moodRaw}". Use one of: ${MOODS.join(', ')}.` }, 400);
      }
      mood = normalizedMood as Mood;
    }
    const vibeRaw = c.req.query('vibe');
    let vibe: import('./vibes.ts').VibeId | null = null;
    if (vibeRaw !== undefined && vibeRaw.trim() !== '') {
      const normalizedVibe = vibeRaw.trim();
      if (!isVibeId(normalizedVibe)) {
        return c.json({ error: `Unknown vibe "${vibeRaw}". Use an id from /api/vibes/list.` }, 400);
      }
      vibe = normalizedVibe;
    }
    const excludeRaw = c.req.query('exclude') ?? '';
    const excludeRefs: string[] = [];
    if (excludeRaw.trim() !== '') {
      const tokens = excludeRaw.split(',');
      if (tokens.length > 400) {
        return c.json({ error: 'exclude must contain at most 400 refs.' }, 400);
      }
      for (const token of tokens) {
        const parsed = parseTitleRef(token.trim());
        if (!parsed || token.trim() !== token || !/^(movie|tv):\d+$/.test(token)) {
          return c.json({ error: 'exclude refs must look like movie:123 or tv:456.' }, 400);
        }
        const ref = `${parsed.type}:${parsed.id}`;
        if (!excludeRefs.includes(ref)) excludeRefs.push(ref);
      }
    }
    try {
      const fresh = await buildFreshHomeFeed({
        ...homeFeedDeps(c.req.raw.signal),
        view,
        round,
        excludeRefs,
        category: { genreId, mood, vibe },
      });
      serverLog('home.fresh', {
        view,
        round,
        genreId,
        mood,
        vibe,
        excluded: excludeRefs.length,
        titles: Array.isArray((fresh as { titles?: unknown }).titles)
          ? (fresh as { titles: unknown[] }).titles.length
          : 0,
        relaxed: (fresh as { relaxed?: unknown }).relaxed ?? null,
        recycled: (fresh as { recycled?: unknown }).recycled ?? null,
        personalised: (fresh as { personalised?: unknown }).personalised ?? null,
      });
      return c.json(fresh);
    } catch (err) {
      const pub = toPublicError(err);
      const status = pub.status === 503 ? 503 : pub.status;
      return c.json(
        { error: status === 503 ? pub.message : 'Home feed is unavailable. Please try again shortly.' },
        status as 503,
      );
    }
  });

  app.get('/api/home', async (c) => {
    try {
      const home = await buildHomeFeed(homeFeedDeps(c.req.raw.signal));
      serverLog('home.build', {
        galaxy: home.galaxy?.length ?? 0,
        vault: home.vault?.length ?? 0,
        personalised: Boolean(home.personalised),
      });
      return c.json(home);
    } catch (err) {
      const pub = toPublicError(err);
      const status = pub.status === 503 ? 503 : pub.status;
      return c.json(
        { error: status === 503 ? pub.message : 'Home feed is unavailable. Please try again shortly.' },
        status as 503,
      );
    }
  });

  app.get('/api/title/:type/:id', async (c) => {
    const type = c.req.param('type');
    if (type !== 'movie' && type !== 'tv') {
      return c.json({ error: 'Type must be movie or tv.' }, 400);
    }
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Invalid title id.' }, 400);
    }
    try {
      const details = await tmdb.getTitleDetails(type, id, c.req.raw.signal);
      let ratingsResult = null;
      let ratingsError: string | undefined;
      if (ratings.isConfigured()) {
        try {
          ratingsResult = await ratings.getRatings(
            { type, tmdbId: id, imdbId: details.imdbId ?? undefined },
            c.req.raw.signal,
          );
        } catch (err) {
          ratingsResult = null;
          const raw = err instanceof Error ? err.message : 'Ratings lookup failed.';
          ratingsError = redactSecrets(raw, secrets).slice(0, 240);
        }
      }
      return c.json({
        ...details,
        // Raw TMDB overviews can spoil; never send them to the browser.
        overview: '',
        synopsis: synopsisService.getCached(type, id),
        vibes: getAnyCachedVibes(type, id),
        mood: moodFor(details.genreIds, details.rating),
        ratings: ratingsResult,
        ...(ratingsError ? { ratingsError } : {}),
      });
    } catch (err) {
      const pub = toPublicError(err);
      return c.json({ error: pub.message }, pub.status as 503);
    }
  });

  app.get('/api/title/:type/:id/synopsis', async (c) => {
    const type = c.req.param('type');
    if (type !== 'movie' && type !== 'tv') {
      return c.json({ error: 'Type must be movie or tv.' }, 400);
    }
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Invalid title id.' }, 400);
    }
    try {
      const details = await tmdb.getTitleDetails(type, id, c.req.raw.signal);
      const result = await synopsisService.getSynopsis(details, c.req.raw.signal);
      return c.json(result);
    } catch (err) {
      const pub = toPublicError(err);
      return c.json({ error: pub.message }, pub.status as 503);
    }
  });

  app.get('/api/vibes/list', (c) =>
    c.json({
      vibes: VIBES.map((v) => ({
        id: v.id,
        label: vibeLabel(v.id),
        definition: v.definition,
        examples: [...v.examples],
      })),
    }),
  );

  app.get('/api/vibes', async (c) => {
    const refsRaw = c.req.query('refs') ?? '';
    const tokens = refsRaw.split(',').map((t) => t.trim()).filter(Boolean);
    if (tokens.length === 0) {
      return c.json({ error: 'refs must list at least one title like movie:1,tv:2.' }, 400);
    }
    if (tokens.length > 24) {
      return c.json({ error: 'refs must contain at most 24 titles.' }, 400);
    }
    const parsedRefs: Array<{ type: 'movie' | 'tv'; id: number; ref: string }> = [];
    for (const token of tokens) {
      const parsed = parseTitleRef(token);
      if (!parsed || !/^(movie|tv):\d+$/.test(token)) {
        return c.json({ error: `Invalid ref "${token}". Use refs like movie:1 or tv:2.` }, 400);
      }
      parsedRefs.push({ ...parsed, ref: `${parsed.type}:${parsed.id}` });
    }
    // Seed/cached tags answer instantly; only unseeded titles hit the model.
    const tagged = new Map<string, import('./vibes.ts').TitleVibes>();
    const unseededRefs: typeof parsedRefs = [];
    for (const r of parsedRefs) {
      const seeded = seedTag(vibeSeed, r.type, r.id) ?? vibesService.getCached(r.type, r.id);
      if (seeded) tagged.set(r.ref, seeded);
      else unseededRefs.push(r);
    }
    const inputs: VibeTagInput[] = [];
    const inputByRef = new Map<string, VibeTagInput>();
    for (let i = 0; i < unseededRefs.length; i += 3) {
      const chunk = await Promise.all(
        unseededRefs.slice(i, i + 3).map((r) =>
          detailsToVibeInput({ type: r.type, id: r.id } as TitleCard, c.req.raw.signal),
        ),
      );
      for (const input of chunk) {
        if (input) {
          inputs.push(input);
          inputByRef.set(vibeRefKey(input.type, input.id), input);
        }
      }
    }
    const fresh = await vibesService.tagBatch(inputs);
    for (const [ref, tag] of fresh) tagged.set(ref, tag);
    const vibes: Record<string, unknown> = {};
    for (const r of parsedRefs) {
      const tag = tagged.get(r.ref);
      if (tag) vibes[r.ref] = tag;
      else if (!inputByRef.has(r.ref)) {
        // Details unavailable for this title: omit it rather than guessing.
      }
    }
    return c.json({ vibes });
  });

  app.get('/api/person/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Invalid person id.' }, 400);
    }
    try {
      const person = await tmdb.getPersonFilmography(id, c.req.raw.signal);
      return c.json(person);
    } catch (err) {
      const pub = toPublicError(err);
      return c.json({ error: pub.message }, pub.status as 503);
    }
  });

  app.get('/api/suggestions', async (c) => {
    let state: OpenState | undefined;
    const rawState = c.req.query('state');
    if (rawState) {
      try {
        const parsed = uiStateSchema.safeParse(JSON.parse(rawState));
        if (parsed.success) state = parsed.data;
      } catch { state = undefined; }
    }
    if (!state) {
      const t = c.req.query('selectedTitleType');
      const id = Number(c.req.query('selectedTitleId'));
      const pid = Number(c.req.query('selectedPersonId'));
      const viewRaw = c.req.query('view');
      state = {
        ...((t === 'movie' || t === 'tv') && Number.isInteger(id) && id > 0 ? { selectedTitleType: t, selectedTitleId: id } : {}),
        ...(Number.isInteger(pid) && pid > 0 ? { selectedPersonId: pid } : {}),
        ...(c.req.query('selectedPersonName') ? { selectedPersonName: c.req.query('selectedPersonName')!.slice(0, 120) } : {}),
        ...(viewRaw === 'stage' || viewRaw === 'title' || viewRaw === 'person' || viewRaw === 'vault' ? { view: viewRaw } : {}),
        ...(c.req.query('activeMood') ? { activeMood: c.req.query('activeMood')!.slice(0, 40) } : {}),
      };
    }
    try {
      const open = await resolveOpenContext({ tmdb, memory, ratings: ratings as never, getCachedSynopsis: (t, i) => synopsisService.getCached(t, i), getCachedVibes: (t, i) => getAnyCachedVibes(t, i) }, state, c.req.raw.signal).catch(() => ({ block: '', titleName: null, titleRef: null, type: null, genres: [], personName: null, summary: {} } as Awaited<ReturnType<typeof resolveOpenContext>>));
      const suggestions = await suggestionsService.getSuggestions({ state, entries: memory.list(), open }, c.req.raw.signal);
      return c.json({ suggestions });
    } catch {
      return c.json({ suggestions: [] });
    }
  });

  app.post('/api/chat', async (c) => {
    const rawText = await c.req.text();
    if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
      return c.json({ error: 'Request body too large.' }, 413);
    }
    let json: unknown;
    try {
      json = JSON.parse(rawText);
    } catch {
      return c.json({ error: 'Invalid JSON.' }, 400);
    }
    const parsed = chatBodySchema.safeParse(json);
    if (!parsed.success) {
      return c.json({ error: 'Invalid chat payload (message must be 1-4000 characters).' }, 400);
    }

    const conversationId = memory.ensureConversation(parsed.data.conversationId);
    if (activeRuns.has(conversationId)) {
      return c.json({ error: 'A response is already running for this conversation.' }, 409);
    }

    let model;
    try {
      model = modelFactory(conversationId);
    } catch (err) {
      const message = redactSecrets(
        err instanceof Error ? err.message : 'AI is not configured.',
        secrets,
      );
      return streamSSE(c, async (stream) => {
        await stream.writeSSE({ data: JSON.stringify({ type: 'error', message } satisfies AgentEvent) });
        await stream.writeSSE({ data: JSON.stringify({ type: 'done' } satisfies AgentEvent) });
      });
    }

    const runController = new AbortController();
    activeRuns.set(conversationId, runController);

    const onReqAbort = () => runController.abort(c.req.raw.signal.reason);
    c.req.raw.signal.addEventListener('abort', onReqAbort, { once: true });

    return streamSSE(c, async (stream) => {
      stream.onAbort(() => {
        runController.abort(new Error('Client disconnected'));
      });

      const agentStarted = Date.now();
      let agentSteps = 0;
      serverLog('agent.run-start', {
        conversationId,
        messageLength: parsed.data.message.length,
        view: parsed.data.state?.view ?? null,
      });
      const emit = async (event: AgentEvent) => {
        if (event.type === 'memory') scheduleVibeWarm();
        if (event.type === 'step') {
          agentSteps++;
          serverLog('agent.step', { conversationId, tool: event.tool, label: event.label, step: agentSteps, ms: Date.now() - agentStarted });
        } else if (event.type === 'action') {
          serverLog('agent.action', { conversationId, name: event.name, args: event.args });
        } else if (event.type === 'message') {
          serverLog('agent.final', { conversationId, ms: Date.now() - agentStarted, steps: agentSteps, titles: event.titles?.length ?? 0 });
        } else if (event.type === 'error') {
          serverLog('agent.error', { conversationId, ms: Date.now() - agentStarted, steps: agentSteps, error: event.message });
        }
        if (stream.aborted || stream.closed) return;
        await stream.writeSSE({ data: JSON.stringify(event) });
      };

      try {
        await runAgent(
          {
            model,
            memory,
            tmdb,
            ratings,
            web,
            forYou: runForYou,
            seedCardsForVibe: (vibe: import('./vibes.ts').VibeId) => seedCardsForVibe(vibeSeed, vibe),
            providerOptions: getReasoningProviderOptions(deps.config),
            getCachedSynopsis: (t, i) => synopsisService.getCached(t, i),
            getCachedVibes: (t, i) => vibesService.getCached(t, i),
            secrets,
            maxSteps: deps.maxAgentSteps,
          },
          {
            conversationId,
            message: parsed.data.message,
            state: parsed.data.state,
            abortSignal: runController.signal,
            emit,
          },
        );
      } catch (err) {
        serverLog('agent.error', {
          conversationId,
          ms: Date.now() - agentStarted,
          steps: agentSteps,
          error: err instanceof Error ? err.message : String(err),
          stack: err instanceof Error ? err.stack : undefined,
        });
        throw err;
      } finally {
        serverLog('agent.run-finish', {
          conversationId,
          ms: Date.now() - agentStarted,
          steps: agentSteps,
          finishReason: 'done',
        });
        c.req.raw.signal.removeEventListener('abort', onReqAbort);
        activeRuns.delete(conversationId);
      }
    });
  });

  return app;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const config = loadConfig();
  const serverDir = resolve(pathDirname(fileURLToPath(import.meta.url)), '..');
  const logDir = resolve(process.env.LOG_DIR ?? join(serverDir, 'logs'));
  initServerLogger(logDir, collectSecrets(config));
  serverLog('server.start', {
    version: process.env.MOVIFY_BUILD ?? 'dev',
    port: config.port,
    configured: getConfigStatus(config),
    logDir,
  });
  const db = openDatabase();
  const app = createApp({ config, db, warmOnStart: true, logDir });

  serve(
    {
      fetch: app.fetch,
      hostname: '127.0.0.1',
      port: config.port,
    },
    (info) => {
      const status = getConfigStatus(config);
      console.log(`Movify server listening on http://127.0.0.1:${info.port}`);
      console.log(
        `Configured: ai=${status.ai} tmdb=${status.tmdb} ratings=${status.ratings} web=${status.web}`,
      );
    },
  );
}
