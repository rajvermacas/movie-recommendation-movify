import type { DatabaseSync } from 'node:sqlite';
import { cacheGet, cacheSet } from './db.ts';
import { isTitleEntry, mapWithConcurrency, parseTitleRef } from './home-helpers.ts';
import type { BecauseRef, HomeTitle, Mood } from './home-helpers.ts';
import type { TasteEntry } from './memory.ts';
import { reactionKeysForTaste } from './recommend-ai.ts';
import type { AiTastePlan, AiTastePlanService, TasteNoteSummary, TasteSeedSummary } from './recommend-ai.ts';
import { scoreCandidates, selectFromRanked } from './recommend-score.ts';
import type { DirectorWorkGroup, RankedCandidate, ScoreResult, SeedProfile, TasteGroup } from './recommend-score.ts';
import type { MediaType, TitleCard, TitleDetails } from './tools/tmdb.ts';
import type { TitleVibes, VibeId } from './vibes.ts';
import type { ReasonTraits } from './reason.ts';

export const SEED_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PARTIAL_CACHE_TTL_MS = 60 * 1000; // Short retry window for partial failures (Finding 6).
const MAX_SEED_MEMORY = 250; // Bounded memory cache (Finding 8).
const MAX_PERSON_MEMORY = 100;
const SEED_FETCH_CONCURRENCY = 24;
const PERSON_FETCH_CONCURRENCY = 12;

const SEED_CACHE_PREFIX = 'rec:seed:v2:';
const PERSON_CACHE_PREFIX = 'rec:person:v2:';

export type CachedSeedBundle = {
  ref: string;
  type: MediaType;
  id: number;
  title: string;
  year: string | null;
  releaseDate?: string | null;
  language: string | null;
  genreIds: number[];
  genres: string[];
  castIds: number[];
  directorIds: number[];
  directorNames: Array<{ id: number; name: string }>;
  keywords: string[];
  runtimeMinutes?: number | null;
  recPage1: TitleCard[];
  recPage2: TitleCard[];
  similar: TitleCard[];
  partial?: boolean;
};

export type CachedPersonBundle = {
  personId: number;
  name: string;
  candidates: TitleCard[];
};

type TimedEntry<T> = {
  value: T;
  expiresAt: number;
};

export type RecommendTmdbDeps = {
  getTitleDetails: (type: MediaType, id: number, signal?: AbortSignal, ttlMs?: number) => Promise<TitleDetails>;
  getTitleRecommendations: (
    type: MediaType,
    id: number,
    page?: number,
    signal?: AbortSignal,
    ttlMs?: number,
  ) => Promise<TitleCard[]>;
  getTitleSimilar: (type: MediaType, id: number, signal?: AbortSignal, ttlMs?: number) => Promise<TitleCard[]>;
  getPersonCreditCards?: (
    personId: number,
    signal?: AbortSignal,
    ttlMs?: number,
  ) => Promise<{ id: number; name: string; directingCredits: TitleCard[] }>;
};

export type RecommendCache = {
  db?: DatabaseSync;
  seedMemory: Map<string, TimedEntry<CachedSeedBundle>>;
  personMemory: Map<number, TimedEntry<CachedPersonBundle>>;
  inFlightSeeds: Map<string, Promise<CachedSeedBundle | null>>;
  inFlightPersons: Map<number, Promise<CachedPersonBundle | null>>;
  nowFn: () => number;
  /**
   * Memoised scored result, reused until the taste inputs change. Scoring
   * over every loved seed's candidates is the hot path as the marked-title
   * count grows; seed bundles themselves are already cached separately.
   */
  scoredMemo: { key: string; value: RecommendResult } | null;
};

export function createRecommendCache(db?: DatabaseSync, nowFn: () => number = Date.now): RecommendCache {
  return {
    db,
    seedMemory: new Map(),
    personMemory: new Map(),
    inFlightSeeds: new Map(),
    inFlightPersons: new Map(),
    nowFn,
    scoredMemo: null,
  };
}

function scoredMemoKey(input: RecommendInput): string {
  const parts: string[] = [];
  for (const e of input.entries) {
    parts.push(`${e.id}:${e.kind}:${e.titleRef ?? ''}:${e.createdAt}:${e.value.length}:${e.reason ?? ''}`);
    if (e.reason && input.getCachedReasonTraits) {
      parts.push(`rt:${JSON.stringify(input.getCachedReasonTraits(e.reason))}`);
    }
  }
  parts.push(`x:${[...input.excludedRefs].sort().join(',')}`);
  parts.push(`n:${[...input.excludedNames].sort().join(',')}`);
  parts.push(`a:${[...(input.avoidedGenreIds ?? [])].sort((a, b) => a - b).join(',')}`);
  parts.push(`l:${[...(input.explicitLanguages ?? [])].sort().join(',')}`);
  parts.push(`g:${[...(input.explicitGenres ?? [])].sort((a, b) => a - b).join(',')}`);
  parts.push(`k:${input.likesKidsAnimation ? 1 : 0}:${[...(input.likedChildrensFranchises ?? [])].sort().join(',')}`);
  const aiPlan = input.aiPlanOverride !== undefined ? input.aiPlanOverride : input.aiPlanService?.getCached() ?? null;
  if (aiPlan) {
    try {
      parts.push(`ai:${JSON.stringify(aiPlan)}`);
    } catch {
      parts.push('ai:?');
    }
  } else {
    parts.push('ai:none');
  }
  if (input.extraCandidates) {
    parts.push(`e:${input.extraCandidates.map((c) => `${c.type}:${c.id}`).join(',')}`);
  }
  const joined = parts.join('|');
  let h = 5381;
  for (let i = 0; i < joined.length; i++) h = ((h << 5) + h + joined.charCodeAt(i)) | 0;
  return `${joined.length}-${(h >>> 0).toString(36)}`;
}

function setBounded<K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export function readSeedCache(cache: RecommendCache, ref: string): CachedSeedBundle | null {
  const now = cache.nowFn();
  const mem = cache.seedMemory.get(ref);
  if (mem) {
    if (mem.expiresAt > now) {
      // Refresh LRU order.
      cache.seedMemory.delete(ref);
      cache.seedMemory.set(ref, mem);
      return mem.value;
    }
    cache.seedMemory.delete(ref);
  }
  if (!cache.db) return null;
  const dbVal = cacheGet<CachedSeedBundle>(cache.db, `${SEED_CACHE_PREFIX}${ref}`, now);
  if (dbVal) {
    setBounded(cache.seedMemory, ref, { value: dbVal, expiresAt: now + SEED_CACHE_TTL_MS }, MAX_SEED_MEMORY);
    return dbVal;
  }
  return null;
}

export function writeSeedCache(cache: RecommendCache, bundle: CachedSeedBundle, ttlMs?: number): void {
  const now = cache.nowFn();
  const isPartial = Boolean(bundle.partial);
  const effectiveTtl = ttlMs ?? (isPartial ? PARTIAL_CACHE_TTL_MS : SEED_CACHE_TTL_MS);
  setBounded(cache.seedMemory, bundle.ref, { value: bundle, expiresAt: now + effectiveTtl }, MAX_SEED_MEMORY);
  // Finding 6: NEVER persist partial failures into SQLite for days!
  if (cache.db && !isPartial) {
    cacheSet(cache.db, `${SEED_CACHE_PREFIX}${bundle.ref}`, bundle, effectiveTtl, now);
  }
}

function readPersonCache(cache: RecommendCache, personId: number): CachedPersonBundle | null {
  const now = cache.nowFn();
  const mem = cache.personMemory.get(personId);
  if (mem) {
    if (mem.expiresAt > now) {
      cache.personMemory.delete(personId);
      cache.personMemory.set(personId, mem);
      return mem.value;
    }
    cache.personMemory.delete(personId);
  }
  if (!cache.db) return null;
  const dbVal = cacheGet<CachedPersonBundle>(cache.db, `${PERSON_CACHE_PREFIX}${personId}`, now);
  if (dbVal) {
    setBounded(cache.personMemory, personId, { value: dbVal, expiresAt: now + SEED_CACHE_TTL_MS }, MAX_PERSON_MEMORY);
    return dbVal;
  }
  return null;
}

function writePersonCache(cache: RecommendCache, bundle: CachedPersonBundle): void {
  const now = cache.nowFn();
  setBounded(cache.personMemory, bundle.personId, { value: bundle, expiresAt: now + SEED_CACHE_TTL_MS }, MAX_PERSON_MEMORY);
  if (cache.db) {
    cacheSet(cache.db, `${PERSON_CACHE_PREFIX}${bundle.personId}`, bundle, SEED_CACHE_TTL_MS, now);
  }
}

export async function fetchSeedBundle(
  type: MediaType,
  id: number,
  fallbackTitle: string,
  tmdb: RecommendTmdbDeps,
  cache: RecommendCache,
  signal?: AbortSignal,
): Promise<CachedSeedBundle | null> {
  const ref = `${type}:${id}`;
  const cached = readSeedCache(cache, ref);
  if (cached) return cached;

  // Finding 8: share one in-flight request per title across concurrent callers.
  const pending = cache.inFlightSeeds.get(ref);
  if (pending) return pending;

  const task = (async (): Promise<CachedSeedBundle | null> => {
    const [detailsRes, rec1Res, rec2Res, simRes] = await Promise.allSettled([
      tmdb.getTitleDetails(type, id, signal, SEED_CACHE_TTL_MS),
      tmdb.getTitleRecommendations(type, id, 1, signal, SEED_CACHE_TTL_MS),
      tmdb.getTitleRecommendations(type, id, 2, signal, SEED_CACHE_TTL_MS),
      tmdb.getTitleSimilar(type, id, signal, SEED_CACHE_TTL_MS),
    ]);

    const details = detailsRes.status === 'fulfilled' ? detailsRes.value : null;
    const recPage1 = rec1Res.status === 'fulfilled' ? rec1Res.value : [];
    const recPage2 = rec2Res.status === 'fulfilled' ? rec2Res.value : [];
    const similar = simRes.status === 'fulfilled' ? simRes.value : [];

    if (!details && recPage1.length === 0 && recPage2.length === 0 && similar.length === 0) {
      return null;
    }

    // Any failed core call (details or rec page 1/2 or similar) marks the bundle partial
    // so it stays in memory for a short 60s retry window instead of being persisted for 7 days.
    const partial =
      detailsRes.status === 'rejected' ||
      rec1Res.status === 'rejected' ||
      rec2Res.status === 'rejected' ||
      simRes.status === 'rejected';

    const bundle: CachedSeedBundle = {
      ref,
      type,
      id,
      title: details?.title ?? fallbackTitle,
      year: details?.year ?? null,
      releaseDate: details?.releaseDate ?? null,
      language: details?.language ?? null,
      genreIds: details?.genreIds ?? [],
      genres: details?.genres ?? [],
      castIds: (details?.cast ?? []).map((c) => c.id),
      directorIds: (details?.directors ?? []).map((d) => d.id),
      directorNames: (details?.directors ?? []).map((d) => ({ id: d.id, name: d.name })),
      keywords: details?.keywords ?? [],
      runtimeMinutes: details?.runtimeMinutes ?? null,
      recPage1,
      recPage2,
      similar,
      ...(partial ? { partial: true } : {}),
    };

    writeSeedCache(cache, bundle);
    return bundle;
  })().finally(() => {
    cache.inFlightSeeds.delete(ref);
  });

  cache.inFlightSeeds.set(ref, task);
  return task;
}

async function fetchPersonBundle(
  personId: number,
  tmdb: RecommendTmdbDeps,
  cache: RecommendCache,
  signal?: AbortSignal,
): Promise<CachedPersonBundle | null> {
  const cached = readPersonCache(cache, personId);
  if (cached) return cached;
  const pending = cache.inFlightPersons.get(personId);
  if (pending) return pending;
  if (!tmdb.getPersonCreditCards) return null;

  const task = tmdb
    .getPersonCreditCards(personId, signal, SEED_CACHE_TTL_MS)
    .then((res) => {
      const bundle: CachedPersonBundle = {
        personId: res.id,
        name: res.name,
        candidates: res.directingCredits,
      };
      writePersonCache(cache, bundle);
      return bundle;
    })
    .catch(() => null)
    .finally(() => {
      cache.inFlightPersons.delete(personId);
    });

  cache.inFlightPersons.set(personId, task);
  return task;
}

function computeRecencyWeights(count: number, timestamps: readonly number[]): number[] {
  if (count === 0) return [];
  if (count === 1) return [1.0];
  const allSame = timestamps.every((t) => t === timestamps[0]);
  if (allSame) return timestamps.map(() => 1.0);
  return timestamps.map((_, idx) => 1.25 - (0.4 * idx) / (count - 1));
}

export type ExtractedTasteRefs = {
  loved: Array<{ ref: string; type: MediaType; id: number; title: string; createdAt: number }>;
  disliked: Array<{ ref: string; type: MediaType; id: number; title: string; createdAt: number; reason?: string | null }> ;
  notes: TasteNoteSummary[];
};

/**
 * Extracts ALL loved and disliked title refs (no 80/40 truncation — Finding 9)
 * plus all written non-title taste notes (Finding 1).
 */
export function extractTasteRefs(entries: readonly TasteEntry[]): ExtractedTasteRefs {
  const sorted = [...entries].sort((a, b) => b.createdAt - a.createdAt);
  const loved: ExtractedTasteRefs['loved'] = [];
  const disliked: ExtractedTasteRefs['disliked'] = [];
  const notes: TasteNoteSummary[] = [];
  const seen = new Set<string>();

  for (const entry of sorted) {
    if (!isTitleEntry(entry)) {
      if (
        entry.kind === 'like' ||
        entry.kind === 'dislike' ||
        entry.kind === 'avoid' ||
        entry.kind === 'mood' ||
        entry.kind === 'language' ||
        entry.kind === 'person'
      ) {
        notes.push({ kind: entry.kind, value: entry.value });
      }
      continue;
    }
    const isLoved = entry.kind === 'loved' || (entry.kind === 'like' && Boolean(entry.titleRef?.trim()));
    const isDisliked = entry.kind === 'not_for_me';
    if (!isLoved && !isDisliked) continue;
    const parsed = parseTitleRef(entry.titleRef);
    if (!parsed) continue;
    const ref = `${parsed.type}:${parsed.id}`;
    if (seen.has(ref)) continue;
    seen.add(ref);
    if (isLoved) {
      loved.push({ ref, type: parsed.type, id: parsed.id, title: entry.value, createdAt: entry.createdAt });
    } else {
      disliked.push({ ref, type: parsed.type, id: parsed.id, title: entry.value, createdAt: entry.createdAt, reason: entry.reason ?? null });
    }
  }
  return { loved, disliked, notes };
}

function bundleToProfile(
  bundle: CachedSeedBundle,
  recencyWeight: number,
  getCachedVibes?: (type: MediaType, id: number) => TitleVibes | null,
  reasonTraits?: ReasonTraits | null,
): SeedProfile {
  return {
    ref: bundle.ref,
    type: bundle.type,
    id: bundle.id,
    title: bundle.title,
    year: bundle.year,
    releaseDate: bundle.releaseDate ?? null,
    language: bundle.language,
    genreIds: bundle.genreIds,
    genres: bundle.genres,
    castIds: bundle.castIds,
    directorIds: bundle.directorIds,
    keywords: bundle.keywords,
    runtimeMinutes: bundle.runtimeMinutes ?? null,
    vibes: getCachedVibes?.(bundle.type, bundle.id) ?? null,
    ...(reasonTraits !== undefined ? { reasonTraits } : {}),
    recencyWeight,
    recPage1: bundle.recPage1,
    recPage2: bundle.recPage2,
    similar: bundle.similar,
  };
}

function toSummary(bundle: CachedSeedBundle): TasteSeedSummary {
  return {
    ref: bundle.ref,
    type: bundle.type,
    id: bundle.id,
    title: bundle.title,
    year: bundle.year,
    language: bundle.language,
    genres: bundle.genres,
  };
}

export type RecommendInput = {
  entries: readonly TasteEntry[];
  excludedRefs: ReadonlySet<string>;
  excludedNames: ReadonlySet<string>;
  tmdb: RecommendTmdbDeps;
  cache: RecommendCache;
  getCachedVibes?: (type: MediaType, id: number) => TitleVibes | null;
  getCachedReasonTraits?: (reason: string) => ReasonTraits | null;
  aiPlanService?: AiTastePlanService;
  aiPlanOverride?: AiTastePlan | null;
  extraCandidates?: readonly TitleCard[];
  avoidedGenreIds?: ReadonlySet<number>;
  explicitLanguages?: ReadonlySet<string>;
  explicitGenres?: ReadonlySet<number>;
  likesKidsAnimation?: boolean;
  likedChildrensFranchises?: ReadonlySet<string>;
  signal?: AbortSignal;
  now?: Date;
  triggerAiRefresh?: boolean;
};

export type RecommendResult = {
  lovedCount: number;
  scoreResult: ScoreResult;
  groups: TasteGroup[];
  lovedProfiles: SeedProfile[];
  dislikedProfiles: SeedProfile[];
  directorWorks: DirectorWorkGroup[];
  aiPlanUsed: boolean;
  aiRefreshTriggered: boolean;
  fetchedSeedCount: number;
};

export async function computeRecommendations(input: RecommendInput): Promise<RecommendResult> {
  const { loved: lovedRefs, disliked: dislikedRefs, notes } = extractTasteRefs(input.entries);
  if (lovedRefs.length === 0) {
    return {
      lovedCount: 0,
      scoreResult: { ranked: [], groups: [], languageShare: new Map(), tvRatio: 0.4 },
      groups: [],
      lovedProfiles: [],
      dislikedProfiles: [],
      directorWorks: [],
      aiPlanUsed: false,
      aiRefreshTriggered: false,
      fetchedSeedCount: 0,
    };
  }

  const memoKey = scoredMemoKey(input);
  const memo = input.cache.scoredMemo;
  if (memo && memo.key === memoKey) {
    return { ...memo.value, fetchedSeedCount: 0, aiRefreshTriggered: false };
  }

  let fetchedSeedCount = 0;
  const fetchOne = async (item: { ref: string; type: MediaType; id: number; title: string }) => {
    const wasCached = readSeedCache(input.cache, item.ref) !== null;
    const bundle = await fetchSeedBundle(item.type, item.id, item.title, input.tmdb, input.cache, input.signal);
    if (!wasCached && bundle) fetchedSeedCount += 1;
    return bundle;
  };

  const [lovedSettled, dislikedSettled] = await Promise.all([
    mapWithConcurrency(lovedRefs, SEED_FETCH_CONCURRENCY, fetchOne),
    mapWithConcurrency(dislikedRefs, SEED_FETCH_CONCURRENCY, fetchOne),
  ]);

  const lovedBundles: CachedSeedBundle[] = [];
  const lovedTimestamps: number[] = [];
  lovedSettled.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value) {
      lovedBundles.push(r.value);
      lovedTimestamps.push(lovedRefs[i]!.createdAt);
    }
  });

  const dislikedBundles: CachedSeedBundle[] = [];
  const dislikedTimestamps: number[] = [];
  dislikedSettled.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value) {
      dislikedBundles.push(r.value);
      dislikedTimestamps.push(dislikedRefs[i]!.createdAt);
    }
  });

  const lovedWeights = computeRecencyWeights(lovedBundles.length, lovedTimestamps);
  const dislikedWeights = computeRecencyWeights(dislikedBundles.length, dislikedTimestamps);

  const lovedProfiles = lovedBundles.map((b, i) =>
    bundleToProfile(b, lovedWeights[i] ?? 1.0, input.getCachedVibes),
  );
  const reasonByRef = new Map<string, string | null>();
  for (const d of dislikedRefs) reasonByRef.set(d.ref, d.reason ?? null);
  const dislikedProfiles = dislikedBundles.map((b, i) => {
    const reason = reasonByRef.get(b.ref) ?? null;
    const traits = reason ? (input.getCachedReasonTraits?.(reason) ?? null) : undefined;
    return bundleToProfile(b, dislikedWeights[i] ?? 1.0, input.getCachedVibes, traits);
  });

  // Directors / creators loved at least twice.
  const personCounts = new Map<number, { name: string; lovedRefs: string[] }>();
  for (const b of lovedBundles) {
    const seenForTitle = new Set<number>();
    for (const d of b.directorNames) {
      if (seenForTitle.has(d.id)) continue;
      seenForTitle.add(d.id);
      const entry = personCounts.get(d.id) ?? { name: d.name, lovedRefs: [] };
      entry.lovedRefs.push(b.ref);
      personCounts.set(d.id, entry);
    }
  }
  const repeatedDirectors = [...personCounts.entries()]
    .filter(([, info]) => info.lovedRefs.length >= 2)
    .sort((a, b) => b[1].lovedRefs.length - a[1].lovedRefs.length)
    .slice(0, 14);

  const directorWorks: DirectorWorkGroup[] = [];
  if (input.tmdb.getPersonCreditCards && repeatedDirectors.length > 0) {
    const personSettled = await mapWithConcurrency(
      repeatedDirectors,
      PERSON_FETCH_CONCURRENCY,
      async ([personId, info]) => {
        const bundle = await fetchPersonBundle(personId, input.tmdb, input.cache, input.signal);
        return bundle ? { ...bundle, lovedRefs: info.lovedRefs } : null;
      },
    );
    for (const r of personSettled) {
      if (r.status === 'fulfilled' && r.value) directorWorks.push(r.value);
    }
  }

  const aiPlan =
    input.aiPlanOverride !== undefined
      ? input.aiPlanOverride
      : input.aiPlanService?.getCached() ?? null;

  // Finding 9: reaction keys are built from the FULL uncapped taste lists + notes!
  const reasonSummaries = dislikedRefs
    .filter((d) => d.reason)
    .map((d) => ({ title: d.title, reason: d.reason! }));
  const allReactionKeys = reactionKeysForTaste(
    lovedRefs.map((l) => l.ref),
    dislikedRefs.map((d) => d.ref),
    notes,
    reasonSummaries,
  );

  let aiRefreshTriggered = false;
  if (input.triggerAiRefresh && input.aiPlanService && lovedBundles.length >= 3) {
    aiRefreshTriggered = input.aiPlanService.refreshInBackground({
      loved: lovedBundles.map(toSummary),
      disliked: dislikedBundles.map(toSummary),
      notes,
      reasons: reasonSummaries,
      allReactionKeys,
      excludedRefs: input.excludedRefs,
      excludedNames: input.excludedNames,
    });
  }

  // Finding 8: only expose cached details for refs that actually appear in the active candidate set.
  const candidateRefSet = new Set<string>();
  for (const s of lovedBundles) {
    for (const c of s.recPage1) candidateRefSet.add(`${c.type}:${c.id}`);
    for (const c of s.recPage2) candidateRefSet.add(`${c.type}:${c.id}`);
    for (const c of s.similar) candidateRefSet.add(`${c.type}:${c.id}`);
  }
  for (const dw of directorWorks) {
    for (const c of dw.candidates) candidateRefSet.add(`${c.type}:${c.id}`);
  }
  if (aiPlan) {
    for (const g of aiPlan.groups) {
      for (const c of g.candidates) candidateRefSet.add(`${c.type}:${c.id}`);
    }
  }
  if (input.extraCandidates) {
    for (const c of input.extraCandidates) candidateRefSet.add(`${c.type}:${c.id}`);
  }
  const candidateDetails = new Map<string, Pick<SeedProfile, 'castIds' | 'directorIds' | 'keywords' | 'runtimeMinutes'>>();
  const now = input.cache.nowFn();
  for (const ref of candidateRefSet) {
    const timed = input.cache.seedMemory.get(ref);
    if (timed && timed.expiresAt > now) {
      candidateDetails.set(ref, {
        castIds: timed.value.castIds,
        directorIds: timed.value.directorIds,
        keywords: timed.value.keywords,
        runtimeMinutes: timed.value.runtimeMinutes ?? null,
      });
    }
  }

  const scoreResult = scoreCandidates({
    loved: lovedProfiles,
    disliked: dislikedProfiles,
    directorWorks,
    aiPlan,
    getCachedVibes: input.getCachedVibes,
    candidateDetails,
    avoidedGenreIds: input.avoidedGenreIds,
    explicitLanguages: input.explicitLanguages,
    explicitGenres: input.explicitGenres,
    likesKidsAnimation: input.likesKidsAnimation,
    likedChildrensFranchises: input.likedChildrensFranchises,
    excludedRefs: input.excludedRefs,
    excludedNames: input.excludedNames,
    extraCandidates: input.extraCandidates,
  });

  const result: RecommendResult = {
    lovedCount: lovedRefs.length,
    scoreResult,
    groups: scoreResult.groups,
    lovedProfiles,
    dislikedProfiles,
    directorWorks,
    aiPlanUsed: Boolean(aiPlan),
    aiRefreshTriggered,
    fetchedSeedCount,
  };
  input.cache.scoredMemo = { key: memoKey, value: result };
  return result;
}

export function buildGalaxyAndVault(
  result: RecommendResult,
  opts: { now?: Date; galaxyLimit?: number; vaultLimit?: number } = {},
): { galaxy: HomeTitle[]; vault: HomeTitle[]; galaxyPicked: RankedCandidate[]; vaultPicked: RankedCandidate[] } {
  const now = opts.now ?? new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const cutoffYear = Number(todayIso.slice(0, 4)) - 2;
  const galaxyLimit = opts.galaxyLimit ?? 24;
  const vaultLimit = opts.vaultLimit ?? 14;

  const galaxySel = selectFromRanked(result.scoreResult.ranked, {
    section: 'galaxy',
    limit: galaxyLimit,
    tvRatio: result.scoreResult.tvRatio,
    groups: result.groups,
    cutoffYear,
    todayIso,
    maxPerFranchise: 2,
  });
  const galaxyTaken = new Set(galaxySel.picked.map((p) => p.ref));
  const vaultSel = selectFromRanked(result.scoreResult.ranked, {
    section: 'vault',
    limit: vaultLimit,
    tvRatio: result.scoreResult.tvRatio,
    groups: result.groups,
    alreadyTaken: galaxyTaken,
    cutoffYear,
    todayIso,
    maxPerFranchise: 2,
  });

  return {
    galaxy: galaxySel.items,
    vault: vaultSel.items,
    galaxyPicked: galaxySel.picked,
    vaultPicked: vaultSel.picked,
  };
}

export function selectForView(
  result: RecommendResult,
  opts: {
    view: 'galaxy' | 'vault';
    limit: number;
    excludeRefs?: readonly string[];
    category?: { genreId?: number | null; mood?: Mood | null; vibe?: VibeId | null };
    getCachedVibes?: (type: MediaType, id: number) => TitleVibes | null;
    confirmedVibes?: ReadonlyMap<string, TitleVibes>;
    now?: Date;
  },
): { titles: HomeTitle[]; picked: RankedCandidate[]; recycled: boolean } {
  const now = opts.now ?? new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const cutoffYear = Number(todayIso.slice(0, 4)) - 2;
  const shown = opts.excludeRefs ?? [];
  const primary = selectFromRanked(result.scoreResult.ranked, {
    section: opts.view,
    limit: opts.limit,
    tvRatio: result.scoreResult.tvRatio,
    groups: result.groups,
    alreadyTaken: new Set(shown),
    category: opts.category,
    getCachedVibes: opts.getCachedVibes,
    confirmedVibes: opts.confirmedVibes,
    cutoffYear,
    todayIso,
    maxPerFranchise: 2,
  });
  if (primary.items.length >= opts.limit || shown.length === 0) {
    return { titles: primary.items, picked: primary.picked, recycled: false };
  }
  const recycled = selectFromRanked(result.scoreResult.ranked, {
    section: opts.view,
    limit: opts.limit,
    tvRatio: result.scoreResult.tvRatio,
    groups: result.groups,
    category: opts.category,
    getCachedVibes: opts.getCachedVibes,
    confirmedVibes: opts.confirmedVibes,
    cutoffYear,
    todayIso,
    maxPerFranchise: 2,
    recycleRefs: shown,
  });
  return { titles: recycled.items, picked: recycled.picked, recycled: recycled.recycled };
}

export type ForYouPick = {
  id: number;
  type: MediaType;
  title: string;
  year: string | null;
  rating: number | null;
  votes: number;
  language: string | null;
  genreIds: number[];
  posterUrl: string | null;
  mood: Mood;
  ignored: number | null;
  because: BecauseRef | null;
  score: number;
  group: string;
};

export function formatForYouPicks(
  picked: readonly RankedCandidate[],
  groups: readonly TasteGroup[],
  section: 'galaxy' | 'vault',
  titles: readonly HomeTitle[],
): ForYouPick[] {
  const groupNameById = new Map(groups.map((g) => [g.id, g.name]));
  return picked.map((p, i) => {
    const t = titles[i]!;
    return {
      id: t.id,
      type: t.type,
      title: t.title,
      year: t.year,
      rating: t.rating,
      votes: t.votes,
      language: t.language,
      genreIds: t.genreIds,
      posterUrl: t.posterUrl,
      mood: t.mood,
      ignored: section === 'vault' ? t.ignored : null,
      because: t.because,
      score: Math.round(p.score * 100) / 100,
      group: p.aiGroupName ?? groupNameById.get(p.groupId) ?? 'Taste match',
    };
  });
}
