import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateText } from 'ai';
import { createModel, getReasoningProviderOptions } from '../src/ai.ts';
import { loadConfig } from '../src/config.ts';
import { openDatabase } from '../src/db.ts';
import { createTmdbClient } from '../src/tools/tmdb.ts';
import type { MediaType, TitleCard } from '../src/tools/tmdb.ts';
import {
  VIBES,
  VIBE_GENRE_FALLBACK,
  VIBE_KEYWORD_TERMS,
  VIBES_PROMPT_VERSION,
  createVibesService,
  isVibeId,
  vibeRefKey,
} from '../src/vibes.ts';
import type { VibeId, VibeTagInput } from '../src/vibes.ts';

/**
 * Build data-seed/vibes.json (~1,000-1,300 tagged titles, >=14 confirmed per
 * vibe where TMDB allows). Run by hand:
 *   node --env-file-if-exists=../.env scripts/build-vibe-seed.ts
 * Resumable: tagged entries are saved after every batch; rerunning skips
 * titles already in the seed file. Batches of 10, 4 model calls at once.
 * Stops early on repeated rate-limit errors.
 */
const SERVER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_PATH = resolve(SERVER_DIR, 'data-seed', 'vibes.json');
const MAX_UNIQUE = 1300;
const TARGET_PER_VIBE = 30;
const MIN_PER_VIBE = 24;

type SeedEntry = {
  type: MediaType;
  id: number;
  title: string;
  year: string | null;
  language: string | null;
  genreIds: number[];
  genres: string[];
  posterPath: string | null;
  rating: number | null;
  votes: number;
  lead: VibeId;
  supporting: Array<{ id: VibeId; strength: number }>;
  mood: { brightness: number; warmth: number; tension: number; energy: number; wonder: number };
};

function fold(s: string): string {
  return s.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
}

function isRateLimit(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.message} ${(err as { code?: string }).code ?? ''}` : String(err);
  return /429|rate.?limit|too many/i.test(msg);
}

async function main(): Promise<void> {
  const startedAll = Date.now();
  const config = loadConfig();
  if (!config.openCodeApiKey) {
    console.error('FAIL: OPENCODE_API_KEY is missing. Set it in ../.env and retry.');
    process.exitCode = 1;
    return;
  }
  if (!config.tmdbApiToken) {
    console.error('FAIL: TMDB_API_TOKEN is missing. Set it in ../.env and retry.');
    process.exitCode = 1;
    return;
  }

  const db = openDatabase(':memory:');
  const tmdb = createTmdbClient({ apiToken: config.tmdbApiToken, db });
  const reasoning = getReasoningProviderOptions(config);
  let batchCalls = 0;
  let tokensIn = 0;
  let tokensOut = 0;
  const vibes = createVibesService({
    db,
    modelFactory: (sessionId) => createModel(config, sessionId),
    providerOptions: { ...reasoning, openai: { ...reasoning.openai, reasoningEffort: 'low' as const } },
    timeoutMs: 60_000,
    batchSize: 10,
    maxConcurrentBatches: 4,
    onBatchStats: (s) => {
      batchCalls += 1;
      tokensIn += s.inputTokens ?? 0;
      tokensOut += s.outputTokens ?? 0;
    },
  });

  const entries = new Map<string, SeedEntry>();
  if (existsSync(OUT_PATH)) {
    try {
      const parsed = JSON.parse(readFileSync(OUT_PATH, 'utf8')) as { entries?: SeedEntry[] };
      for (const e of parsed.entries ?? []) entries.set(vibeRefKey(e.type, e.id), e);
      console.log(`resume: ${entries.size} entries already in seed`);
    } catch {
      console.log('resume: existing seed unreadable, starting fresh');
    }
  }
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  const save = () => {
    const tmp = `${OUT_PATH}.tmp`;
    writeFileSync(tmp, JSON.stringify({ version: 1, promptVersion: VIBES_PROMPT_VERSION, entries: [...entries.values()] }));
    renameSync(tmp, OUT_PATH);
  };
  const matchesVibe = (e: SeedEntry, vibe: VibeId) =>
    e.lead === vibe || e.supporting.some((s) => s.id === vibe && s.strength >= 0.5);
  const confirmedCount = (vibe: VibeId) => [...entries.values()].filter((e) => matchesVibe(e, vibe)).length;

  const vibesArg = process.argv.find((a) => a.startsWith('--vibes='))?.slice('--vibes='.length);
  const namedVibes = (vibesArg ? vibesArg.split(',').map((s) => s.trim()).filter(Boolean) : []) as VibeId[];
  for (const n of namedVibes) {
    if (!isVibeId(n)) {
      console.error(`FAIL: unknown vibe "${n}" in --vibes. Use ids from src/vibes.ts.`);
      process.exitCode = 1;
      return;
    }
  }
  const suggestMode = process.argv.includes('--suggest');
  if (suggestMode && namedVibes.length === 0) {
    namedVibes.push(
      ...(['masala', 'hypnotic', 'mind-blowing', 'winter', 'retro-80s', 'cosy-rainy-day', 'love', 'neon-noir', 'party', 'deep-sea'] as VibeId[]),
    );
  }
  const namedSet = new Set<VibeId>(namedVibes);
  const startSize = entries.size;
  const runCap = namedVibes.length > 0 ? startSize + 250 : Math.max(MAX_UNIQUE, entries.size);
  const targetVibes: VibeId[] =
    namedVibes.length > 0
      ? [...new Set([...namedVibes, ...VIBES.filter((v) => confirmedCount(v.id) < MIN_PER_VIBE).map((v) => v.id)])]
      : VIBES.map((v) => v.id);
  const targetFor = (vibe: VibeId) => (namedSet.has(vibe) ? 30 : TARGET_PER_VIBE);

  let stoppedForRateLimit = false;
  let consecutiveRate = 0;
  const noteError = (err: unknown) => {
    if (isRateLimit(err)) {
      consecutiveRate += 1;
      if (consecutiveRate >= 3) stoppedForRateLimit = true;
    } else {
      consecutiveRate = 0;
    }
    return stoppedForRateLimit;
  };

  // ---- Candidate generation -------------------------------------------------
  type Candidate = { card: TitleCard; vibes: Set<VibeId> };
  const candidates = new Map<string, Candidate>();
  const addCard = (card: TitleCard, vibe: VibeId) => {
    const ref = vibeRefKey(card.type, card.id);
    const existing = candidates.get(ref);
    if (existing) existing.vibes.add(vibe);
    else candidates.set(ref, { card, vibes: new Set([vibe]) });
  };

  const exactByTitle = async (title: string, year?: number, type?: MediaType): Promise<TitleCard | null> => {
    const results = await tmdb.searchTitles(title, { type: 'multi', limit: 10 });
    const exact = results.filter(
      (r) => fold(r.title) === fold(title) && (type === undefined || r.type === type),
    );
    const byYear = year ? exact.filter((r) => r.year === String(year)) : [];
    return byYear[0] ?? [...exact].sort((a, b) => b.votes - a.votes)[0] ?? null;
  };

  let suggestionCalls = 0;
  if (suggestMode) {
    // Segmented model suggestions: different languages/decades/types per
    // call, each verified against TMDB by exact title + year.
    const segmentsFor = (vibe: VibeId): string[] =>
      vibe === 'masala'
        ? [
            'Hindi mass entertainers (1970s-2000s Bollywood action/comedy/melodrama)',
            'Tamil mass entertainers (Rajinikanth/Vijay/ mass action films)',
            'Telugu mass entertainers (action/comedy/melodrama blockbusters)',
            'classic Hindi films (1950s-1990s popular cinema)',
            'Indian series (Hindi/Tamil/Telugu streaming series)',
            'worldwide larger-than-life action entertainers',
          ]
        : [
            'Hindi films',
            'Tamil and Telugu films',
            'Korean and Japanese films',
            'European films',
            'English-language films',
            'series from around the world',
          ];
    type SegTask = { vibe: VibeId; segment: string };
    const tasks: SegTask[] = [];
    for (const vibe of targetVibes) for (const segment of segmentsFor(vibe)) tasks.push({ vibe, segment });
    const runSegment = async (task: SegTask) => {
      if (stoppedForRateLimit) return;
      try {
        suggestionCalls += 1;
        const entry = VIBES.find((v) => v.id === task.vibe)!;
        const model = createModel(config, `vibe-topup:${task.vibe}`);
        const generation = generateText({
          model,
          system: [
            `Suggest 12 well-known ${task.segment} that strongly embody the vibe "${task.vibe}" (${entry.definition}).`,
            'Reply with ONLY a JSON array: [{"title":"...","year":1999,"type":"movie"}]. Never include spoiler information.',
          ].join('\n'),
          prompt: `Vibe: ${task.vibe}. Segment: ${task.segment}. List 12 titles.`,
          maxOutputTokens: 2000,
          providerOptions: { ...reasoning, openai: { ...reasoning.openai, reasoningEffort: 'low' as const } },
        });
        generation.catch(() => {});
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('segment suggestions timed out')), 60_000);
        });
        let text: string;
        try {
          ({ text } = await Promise.race([generation, timeout]));
        } finally {
          if (timer) clearTimeout(timer);
        }
        const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
        const parsed: unknown = JSON.parse(cleaned);
        if (!Array.isArray(parsed)) return;
        consecutiveRate = 0;
        for (const s of parsed.slice(0, 14)) {
          if (!s || typeof s !== 'object') continue;
          const o = s as Record<string, unknown>;
          if (typeof o.title !== 'string' || typeof o.year !== 'number' || (o.type !== 'movie' && o.type !== 'tv')) continue;
          try {
            const results = await tmdb.searchTitles(String(o.title), { type: 'multi', limit: 10 });
            const exact = results
              .filter((r) => fold(r.title) === fold(String(o.title)) && r.type === o.type && r.year === String(o.year))
              .sort((a, b) => b.votes - a.votes);
            if (exact[0]) addCard(exact[0], task.vibe);
          } catch (err) {
            if (noteError(err)) return;
          }
        }
      } catch (err) {
        noteError(err);
      }
    };
    for (let i = 0; i < tasks.length; i += 4) {
      await Promise.all(tasks.slice(i, i + 4).map(runSegment));
      if (stoppedForRateLimit) break;
    }
    console.log(`suggest-mode candidates: ${candidates.size} unique, suggestion calls=${suggestionCalls}`);
  } else {
  for (const vibeId of targetVibes) {
    if (stoppedForRateLimit) break;
    const vibeEntry = VIBES.find((v) => v.id === vibeId)!;
    const vibe = vibeEntry.id;
    // Definition examples.
    for (const exampleTitle of vibeEntry.examples) {
      try {
        const card = await exactByTitle(exampleTitle);
        if (card) addCard(card, vibe);
        consecutiveRate = 0;
      } catch (err) {
        if (noteError(err)) break;
      }
    }
    // AI suggestions verified against TMDB by exact title + year.
    if (!stoppedForRateLimit) {
      try {
        suggestionCalls += 1;
        const suggested = await vibes.suggestTitlesForVibe(vibe, async (title, year, type) => {
          const results = await tmdb.searchTitles(title, { type: 'multi', limit: 10 });
          const exact = results
            .filter((r) => fold(r.title) === fold(title) && r.type === type && r.year === String(year))
            .sort((a, b) => b.votes - a.votes);
          return exact[0] ?? null;
        });
        for (const card of suggested) addCard(card, vibe);
        consecutiveRate = 0;
      } catch (err) {
        if (noteError(err)) break;
      }
    }
    // Keyword + genre discovery (page 1; top-ups below go deeper).
    if (!stoppedForRateLimit) {
      try {
        const terms = VIBE_KEYWORD_TERMS[vibe] ?? [];
        const keywordIds: number[] = [];
        for (const term of terms.slice(0, 3)) {
          const found = await tmdb.searchKeywords(term);
          const hit = found.find((k) => fold(k.name) === fold(term));
          if (hit && !keywordIds.includes(hit.id)) keywordIds.push(hit.id);
        }
        for (const type of ['movie', 'tv'] as const) {
          if (keywordIds.length > 0) {
            const byKeyword = await tmdb.discoverTitles({
              type, withKeywords: keywordIds.join('|'), sortBy: 'popularity.desc', limit: 20, page: 1,
            });
            for (const card of byKeyword) addCard(card, vibe);
          }
          const fallback = VIBE_GENRE_FALLBACK[vibe]?.[type];
          if (fallback) {
            const byGenre = await tmdb.discoverTitles({
              type, withGenres: fallback, sortBy: 'popularity.desc', limit: 20, page: 1,
            });
            for (const card of byGenre) addCard(card, vibe);
          }
        }
        consecutiveRate = 0;
      } catch (err) {
        if (noteError(err)) break;
      }
    }
    console.log(`candidates ${vibe}: ${candidates.size} unique so far`);
  }
  }
  console.log(`candidates total: ${candidates.size}, stoppedForRateLimit=${stoppedForRateLimit}`);

  // ---- Tagging ---------------------------------------------------------------
  const detailsCache = new Map<string, VibeTagInput | null>();
  const getInput = async (card: TitleCard): Promise<VibeTagInput | null> => {
    const ref = vibeRefKey(card.type, card.id);
    if (detailsCache.has(ref)) return detailsCache.get(ref)!;
    try {
      const d = await tmdb.getTitleDetails(card.type, card.id);
      const input: VibeTagInput = {
        type: d.type, id: d.id, title: d.title, year: d.year,
        genres: d.genres, language: d.language, keywords: d.keywords, overview: d.overview,
      };
      detailsCache.set(ref, input);
      return input;
    } catch (err) {
      noteError(err);
      detailsCache.set(ref, null);
      return null;
    }
  };

  let consecutiveFallbackBatches = 0;
  const tagCards = async (cards: TitleCard[]): Promise<void> => {
    const inputs: VibeTagInput[] = [];
    for (let i = 0; i < cards.length; i += 5) {
      const chunk = await Promise.all(cards.slice(i, i + 5).map((c) => getInput(c)));
      for (const input of chunk) if (input) inputs.push(input);
    }
    if (inputs.length === 0) return;
    const tagged = await vibes.tagBatch(inputs);
    let aiCount = 0;
    for (const input of inputs) {
      const ref = vibeRefKey(input.type, input.id);
      const tag = tagged.get(ref);
      if (!tag || tag.source !== 'ai') continue;
      aiCount += 1;
      if (entries.has(ref)) continue;
      const details = detailsCache.get(ref);
      const card = candidates.get(ref)?.card;
      if (!details || !card) continue;
      entries.set(ref, {
        type: input.type,
        id: input.id,
        title: input.title,
        year: input.year,
        language: input.language,
        genreIds: card.genreIds,
        genres: [...input.genres],
        posterPath: card.posterUrl ? card.posterUrl.replace('https://image.tmdb.org/t/p/w500', '') : null,
        rating: card.rating,
        votes: card.votes,
        lead: tag.lead,
        supporting: tag.supporting,
        mood: tag.mood,
      });
    }
    save();
    if (aiCount === 0) {
      consecutiveFallbackBatches += 1;
      if (consecutiveFallbackBatches >= 3) stoppedForRateLimit = true;
    } else {
      consecutiveFallbackBatches = 0;
    }
  };

  const byVibeCandidates = (vibe: VibeId) =>
    [...candidates.values()]
      .filter((c) => c.vibes.has(vibe) && !entries.has(vibeRefKey(c.card.type, c.card.id)))
      .sort((a, b) => b.card.votes - a.card.votes)
      .map((c) => c.card);

  // Pass 1: reach the per-vibe target first (fair across vibes).
  for (const vibeId of targetVibes) {
    if (stoppedForRateLimit || entries.size >= runCap) break;
    const vibe = vibeId;
    let pool = byVibeCandidates(vibe);
    while (confirmedCount(vibe) < targetFor(vibe) && pool.length > 0 && !stoppedForRateLimit && entries.size < runCap) {
      const slice = pool.slice(0, 20);
      await tagCards(slice);
      pool = byVibeCandidates(vibe);
    }
    console.log(`pass1 ${vibe}: confirmed=${confirmedCount(vibe)} total=${entries.size}`);
  }

  // Pass 2: fill remaining candidate budget by popularity.
  if (!stoppedForRateLimit && namedVibes.length === 0) {
    const rest = [...candidates.values()]
      .filter((c) => !entries.has(vibeRefKey(c.card.type, c.card.id)))
      .sort((a, b) => b.card.votes - a.card.votes)
      .map((c) => c.card);
    for (let i = 0; i < rest.length && entries.size < runCap && !stoppedForRateLimit; i += 20) {
      await tagCards(rest.slice(i, i + 20));
    }
  }

  // Top up vibes below the minimum with deeper discover pages.
  for (const vibeId of targetVibes) {
    if (stoppedForRateLimit || entries.size >= runCap) break;
    const vibe = vibeId;
    for (let page = 2; page <= 8 && confirmedCount(vibe) < targetFor(vibe) && !stoppedForRateLimit && entries.size < runCap; page += 1) {
      try {
        const terms = VIBE_KEYWORD_TERMS[vibe] ?? [];
        const keywordIds: number[] = [];
        for (const term of terms.slice(0, 3)) {
          const found = await tmdb.searchKeywords(term);
          const hit = found.find((k) => fold(k.name) === fold(term));
          if (hit && !keywordIds.includes(hit.id)) keywordIds.push(hit.id);
        }
        for (const type of ['movie', 'tv'] as const) {
          if (keywordIds.length > 0) {
            const byKeyword = await tmdb.discoverTitles({
              type, withKeywords: keywordIds.join('|'), sortBy: 'popularity.desc', limit: 20, page,
            });
            for (const card of byKeyword) addCard(card, vibe);
          }
          const fallback = VIBE_GENRE_FALLBACK[vibe]?.[type];
          if (fallback) {
            const byGenre = await tmdb.discoverTitles({
              type, withGenres: fallback, sortBy: 'popularity.desc', limit: 20, page,
            });
            for (const card of byGenre) addCard(card, vibe);
          }
        }
      } catch (err) {
        if (noteError(err)) break;
        continue;
      }
      const pool = byVibeCandidates(vibe);
      if (pool.length > 0) await tagCards(pool.slice(0, 20));
    }
  }

  save();
  const counts = VIBES.map((v) => ({ vibe: v.id, confirmed: confirmedCount(v.id) }));
  const deficient = counts.filter((c) => c.confirmed < MIN_PER_VIBE);
  console.log(`\nseed entries: ${entries.size} (run cap ${runCap}, new ${entries.size - startSize})`);
  console.log(`per-vibe confirmed min=${Math.min(...counts.map((c) => c.confirmed))} max=${Math.max(...counts.map((c) => c.confirmed))}`);
  if (deficient.length > 0) console.log(`below ${MIN_PER_VIBE}: ${deficient.map((c) => `${c.vibe}=${c.confirmed}`).join(', ')}`);
  console.log(`AI tagging batches: ${batchCalls}, suggestion calls: ${suggestionCalls}, tokens in=${tokensIn} out=${tokensOut}`);
  console.log(`stoppedForRateLimit=${stoppedForRateLimit} elapsed=${Math.round((Date.now() - startedAll) / 1000)}s`);
  db.close();
  if (stoppedForRateLimit) process.exitCode = 2;
}

await main();
