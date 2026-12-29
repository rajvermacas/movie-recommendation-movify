import { resolve } from 'node:path';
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
import { createMemory } from './memory.ts';
import { createTmdbClient } from './tools/tmdb.ts';
import { createRatingsClient } from './tools/ratings.ts';
import { createWebClient } from './tools/web.ts';
import { runAgent, uiStateSchema } from './agent.ts';
import type { AgentEvent } from './agent.ts';
import { UpstreamError } from './http.ts';
import { buildHomeFeed, moodFor } from './home.ts';
import { createSynopsisService } from './synopsis.ts';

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
};

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  const secrets = collectSecrets(deps.config);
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
  const synopsisService = createSynopsisService({
    db: deps.db,
    modelFactory,
    // Small synopses do not need deep reasoning.
    providerOptions: {
      ...reasoningOptions,
      openai: { ...reasoningOptions.openai, reasoningEffort: 'low' as const },
    },
  });

  const activeRuns = new Map<string, AbortController>();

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
    return c.json(change);
  });

  app.delete('/api/taste/:id', (c) => {
    const id = c.req.param('id');
    const change = memory.forget(id);
    if (!change) {
      return c.json({ error: 'Taste entry not found.' }, 404);
    }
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

    const change = memory.remember({
      kind: parsed.data.reaction,
      value: card.title,
      titleRef: `${card.type}:${card.id}`,
      strength: 'always',
      source: 'reaction',
      quote: `Reacted ${parsed.data.reaction} to ${card.title}`,
    });
    return c.json(change, 201);
  });

  app.get('/api/home', async (c) => {
    try {
      const excluded = memory.getExcludedSets();
      const home = await buildHomeFeed({
        discover: (params, signal) => tmdb.discoverTitles(params, signal),
        // Cached TMDB details (the discover results are likewise cached);
        // the personalised list itself is never cached, so a new reaction
        // is reflected in the next feed at once.
        getTitleDetails: (type, id, signal) => tmdb.getTitleDetails(type, id, signal),
        entries: memory.list(),
        excludedRefs: new Set([...excluded.seenRefs, ...excluded.notForMeRefs, ...excluded.lovedRefs]),
        excludedNames: new Set([...excluded.seenNames, ...excluded.notForMeNames, ...excluded.lovedNames]),
        signal: c.req.raw.signal,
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

      const emit = async (event: AgentEvent) => {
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
            providerOptions: getReasoningProviderOptions(deps.config),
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
      } finally {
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
  const db = openDatabase();
  const app = createApp({ config, db });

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
