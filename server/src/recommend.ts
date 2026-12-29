import type { DatabaseSync } from 'node:sqlite';
import { cacheGet, cacheSet } from './db.ts';
import { mapWithConcurrency, parseTitleRef } from './home-helpers.ts';
import type { BecauseRef, HomeTitle, Mood } from './home-helpers.ts';
import type { TasteEntry } from './memory.ts';
import type { AiTastePlan, AiTastePlanService, TasteSeedSummary } from './recommend-ai.ts';
import { scoreCandidates, selectFromRanked } from './recommend-score.ts';
import type { DirectorWorkGroup, RankedCandidate, ScoreResult, SeedProfile, TasteGroup } from './recommend-score.ts';
import type { MediaType, TitleCard, TitleDetails } from './tools/tmdb.ts';
import type { TitleVibes, VibeId } from './vibes.ts';

export const MAX_LOVED_SEEDS = 80;
export const MAX_DISLIKED_SEEDS = 40;
export const SEED_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SEED_FETCH_CONCURRENCY = 24;
const PERSON_FETCH_CONCURRENCY = 12;

const SEED_CACHE_PREFIX = 'rec:seed:v1:';
const PERSON_CACHE_PREFIX = 'rec:person:v1:';

export type CachedSeedBundle = {
  ref: string;
  type: MediaType;
  id: number;
  title: string;
  year: string | null;
  language: string | null;
  genreIds: number[];
  genres: string[];
  castIds: number[];
  directorIds: number[];
  directorNames: Array<{ id: number; name: string }>;
  keywords: string[];
  recPage1: TitleCard[];
  recPage2: TitleCard[];
  similar: TitleCard[];
};

export type CachedPersonBundle = {
  personId: number;
  name: string;
  candidates: TitleCard[];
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
  seedMemory: Map<string, CachedSeedBundle>;
  personMemory: Map<number, CachedPersonBundle>;
};

export function createRecommendCache(db?: DatabaseSync): RecommendCache {
  return {
    db,
    seedMemory: new Map(),
    personMemory: new Map(),
  };
}

function readSeedCache(cache: RecommendCache, ref: string): CachedSeedBundle | null {
  const mem = cache.seedMemory.get(ref);
  if (mem) return mem;
  if (!cache.db) return null;
  const dbVal = cacheGet<CachedSeedBundle>(cache.db, `${SEED_CACHE_PREFIX}${ref}`);
  if (dbVal) {
    cache.seedMemory.set(ref, dbVal);
    return dbVal;
  }
  return null;
}

function writeSeedCache(cache: RecommendCache, bundle: CachedSeedBundle): void {
  cache.seedMemory.set(bundle.ref, bundle);
  if (cache.db) {
    cacheSet(cache.db, `${SEED_CACHE_PREFIX}${bundle.ref}`, bundle, SEED_CACHE_TTL_MS);
  }
}

function readPersonCache(cache: RecommendCache, personId: number): CachedPersonBundle | null {
  const mem = cache.personMemory.get(personId);
  if (mem) return mem;
  if (!cache.db) return null;
  const dbVal = cacheGet<CachedPersonBundle>(cache.db, `${PERSON_CACHE_PREFIX}${personId}`);
  if (dbVal) {
    cache.personMemory.set(personId, dbVal);
    return dbVal;
  }
  return null;
}

function writePersonCache(cache: RecommendCache, bundle: CachedPersonBundle): void {
  cache.personMemory.set(bundle.personId, bundle);
  if (cache.db) {
    cacheSet(cache.db, `${PERSON_CACHE_PREFIX}${bundle.personId}`, bundle, SEED_CACHE_TTL_MS);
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

  const [detailsRes, rec1Res, rec2Res, simRes] = await Promise.allSettled([
    tmdb.getTitleDetails(type, id, signal, SEED_CACHE_TTL_MS),
    tmdb.getTitleRecommendations(type, id, 1, signal, SEED_CACHE_TTL_MS),
    tmdb.getTitleRecommendations(type, id, 2, signal, SEED_CACHE_TTL_MS),
    tmdb.getTitleSimilar(type, id, signal, SEED_CACHE_TTL_MS),
  ]);

  const details = detailsRes.status === 'fulfilled' ? detailsRes.value : null;
  const recPage1 = rec1Res.status === 'fulfilled' ? rec1Res.value : [];
  const recPage2 = simSafePage(rec2Res);
  const similar = simSafePage(simRes);

  // If every single TMDB call failed for this seed, do NOT cache an empty failure.
  if (!details && recPage1.length === 0 && recPage2.length === 0 && similar.length === 0) {
    return null;
  }

  const bundle: CachedSeedBundle = {
    ref,
    type,
    id,
    title: details?.title ?? fallbackTitle,
    year: details?.year ?? null,
    language: details?.language ?? null,
    genreIds: details?.genreIds ?? [],
    genres: details?.genres ?? [],
    castIds: (details?.cast ?? []).map((c) => c.id),
    directorIds: (details?.directors ?? []).map((d) => d.id),
    directorNames: (details?.directors ?? []).map((d) => ({ id: d.id, name: d.name })),
    keywords: details?.keywords ?? [],
    recPage1,
    recPage2,
    similar,
  };

  // Only persist full successes for 7 days; partial failures stay in memory or shorter TTL
  // if details failed we still cache so subsequent home requests don't re-hammer TMDB.
  writeSeedCache(cache, bundle);
  return bundle;
}

function simSafePage(res: PromiseSettledResult<TitleCard[]>): TitleCard[] {
  return res.status === 'fulfilled' ? res.value : [];
}

function computeRecencyWeights(count: number, timestamps: readonly number[]): number[] {
  if (count === 0) return [];
  if (count === 1) return [1.0];
  const allSame = timestamps.every((t) => t === timestamps[0]);
  if (allSame) return timestamps.map(() => 1.0);
  // Entries are expected most-recent-first (rank 0 -> 1.25, oldest -> 0.85).
  return timestamps.map((_, idx) => 1.25 - (0.4 * idx) / (count - 1));
}

export type ExtractedTasteRefs = {
  loved: Array<{ ref: string; type: MediaType; id: number; title: string; createdAt: number }>;
  disliked: Array<{ ref: string; type: MediaType; id: number; title: string; createdAt: number }>;
};

export function extractTasteRefs(entries: readonly TasteEntry[]): ExtractedTasteRefs {
  const sorted = [...entries].sort((a, b) => b.createdAt - a.createdAt);
  const loved: ExtractedTasteRefs['loved'] = [];
  const disliked: ExtractedTasteRefs['disliked'] = [];
  const seen = new Set<string>();

  for (const entry of sorted) {
    const isLoved = entry.kind === 'loved' || (entry.kind === 'like' && Boolean(entry.titleRef?.trim()));
    const isDisliked = entry.kind === 'not_for_me';
    if (!isLoved && !isDisliked) continue;
    const parsed = parseTitleRef(entry.titleRef);
    if (!parsed) continue;
    const ref = `${parsed.type}:${parsed.id}`;
    if (seen.has(ref)) continue;
    seen.add(ref);
    if (isLoved && loved.length < MAX_LOVED_SEEDS) {
      loved.push({ ref, type: parsed.type, id: parsed.id, title: entry.value, createdAt: entry.createdAt });
    } else if (isDisliked && disliked.length < MAX_DISLIKED_SEEDS) {
      disliked.push({ ref, type: parsed.type, id: parsed.id, title: entry.value, createdAt: entry.createdAt });
    }
  }
  return { loved, disliked };
}

function bundleToProfile(
  bundle: CachedSeedBundle,
  recencyWeight: number,
  getCachedVibes?: (type: MediaType, id: number) => TitleVibes | null,
): SeedProfile {
  return {
    ref: bundle.ref,
    type: bundle.type,
    id: bundle.id,
    title: bundle.title,
    year: bundle.year,
    language: bundle.language,
    genreIds: bundle.genreIds,
    genres: bundle.genres,
    castIds: bundle.castIds,
    directorIds: bundle.directorIds,
    keywords: bundle.keywords,
    vibes: getCachedVibes?.(bundle.type, bundle.id) ?? null,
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
  /** Number of seeds that required a live TMDB fetch during this call (0 on warm hit). */
  fetchedSeedCount: number;
};

export async function computeRecommendations(input: RecommendInput): Promise<RecommendResult> {
  const { loved: lovedRefs, disliked: dislikedRefs } = extractTasteRefs(input.entries);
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

  let fetchedSeedCount = 0;
  const fetchOne = async (item: { ref: string; type: MediaType; id: number; title: string }) => {
    const wasCached = readSeedCache(input.cache, item.ref) !== null;
    const bundle = await fetchSeedBundle(item.type, item.id, item.title, input.tmdb, input.cache, input.signal);
    if (!wasCached && bundle) fetchedSeedCount += 1;
    return bundle;
  };

  // Fetch loved & disliked bundles concurrently (only uncached titles touch TMDB!).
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
  const dislikedProfiles = dislikedBundles.map((b, i) =>
    bundleToProfile(b, dislikedWeights[i] ?? 1.0, input.getCachedVibes),
  );

  // Find directors / creators loved at least twice.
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
        const cached = readPersonCache(input.cache, personId);
        if (cached) return { ...cached, lovedRefs: info.lovedRefs };
        const res = await input.tmdb.getPersonCreditCards!(personId, input.signal, SEED_CACHE_TTL_MS);
        const bundle: CachedPersonBundle = {
          personId: res.id,
          name: res.name,
          candidates: res.directingCredits,
        };
        writePersonCache(input.cache, bundle);
        return { ...bundle, lovedRefs: info.lovedRefs };
      },
    );
    for (const r of personSettled) {
      if (r.status === 'fulfilled') directorWorks.push(r.value);
    }
  }

  // Read cached AI plan synchronously (never block home on AI!).
  const aiPlan = input.aiPlanOverride !== undefined
    ? input.aiPlanOverride
    : input.aiPlanService?.getCached() ?? null;

  let aiRefreshTriggered = false;
  if (input.triggerAiRefresh && input.aiPlanService && lovedBundles.length >= 3) {
    aiRefreshTriggered = input.aiPlanService.refreshInBackground({
      loved: lovedBundles.map(toSummary),
      disliked: dislikedBundles.map(toSummary),
      excludedRefs: input.excludedRefs,
      excludedNames: input.excludedNames,
    });
  }

  // Gather any cached candidate details (zero network calls!) for cast/director/keyword/cluster signals.
  const candidateDetails = new Map<string, Pick<SeedProfile, 'castIds' | 'directorIds' | 'keywords'>>();
  for (const [ref, bundle] of input.cache.seedMemory) {
    candidateDetails.set(ref, {
      castIds: bundle.castIds,
      directorIds: bundle.directorIds,
      keywords: bundle.keywords,
    });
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

  return {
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
}

export function buildGalaxyAndVault(
  result: RecommendResult,
  opts: {
    now?: Date;
    galaxyLimit?: number;
    vaultLimit?: number;
  } = {},
): { galaxy: HomeTitle[]; vault: HomeTitle[]; galaxyPicked: RankedCandidate[]; vaultPicked: RankedCandidate[] } {
  const now = opts.now ?? new Date();
  const cutoffYear = Number(now.toISOString().slice(0, 4)) - 2;
  const galaxyLimit = opts.galaxyLimit ?? 24;
  const vaultLimit = opts.vaultLimit ?? 14;

  const galaxySel = selectFromRanked(result.scoreResult.ranked, {
    section: 'galaxy',
    limit: galaxyLimit,
    tvRatio: result.scoreResult.tvRatio,
    groups: result.groups,
    cutoffYear,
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
    now?: Date;
  },
): { titles: HomeTitle[]; picked: RankedCandidate[]; recycled: boolean } {
  const now = opts.now ?? new Date();
  const cutoffYear = Number(now.toISOString().slice(0, 4)) - 2;
  const shown = opts.excludeRefs ?? [];
  const primary = selectFromRanked(result.scoreResult.ranked, {
    section: opts.view,
    limit: opts.limit,
    tvRatio: result.scoreResult.tvRatio,
    groups: result.groups,
    alreadyTaken: new Set(shown),
    category: opts.category,
    getCachedVibes: opts.getCachedVibes,
    cutoffYear,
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
    cutoffYear,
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

export { readSeedCache, writeSeedCache };
