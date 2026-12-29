import { UpstreamError } from './http.ts';
import type { TasteEntry } from './memory.ts';
import {
  EXCLUDED_GENRE_IDS,
  EXCLUDED_GENRE_ID_SET,
  GENRE_NAME_BY_ID,
  GENRE_NAMES,
  LANGUAGES,
  LANGUAGE_NAMES,
  MOODS,
  MOOD_GENRE_MIXES,
  VAULT_CORE_GENRES,
  galaxyMinVotes,
  genreIdsForType,
  hashSeed,
  ignoredForVotes,
  isChildrensAnimatedTitle,
  isChildrensFranchiseTitle,
  isKnownGenreId,
  isTitleEntry,
  mapWithConcurrency,
  matchedChildrensFranchise,
  moodFor,
  mulberry32,
  normalizeExclusionName,
  normalizeTitleText,
  parseTitleRef,
  seededShuffle,
  tasteLikesKidsAnimation,
  vaultVoteRange,
  wordIncludes,
} from './home-helpers.ts';
import type { BecauseRef, HomeFeed, HomeTitle, Mood } from './home-helpers.ts';
import type { AiTastePlan, AiTastePlanService } from './recommend-ai.ts';
import {
  buildGalaxyAndVault,
  computeRecommendations,
  createRecommendCache,
  extractTasteRefs,
  selectForView,
} from './recommend.ts';
import type { RecommendCache, RecommendTmdbDeps } from './recommend.ts';
import { isTitleReleased, scoreCandidates, selectFromRanked } from './recommend-score.ts';
import type { RankedCandidate } from './recommend-score.ts';
import type { DiscoverParams, MediaType, TitleCard, TitleDetails, TmdbKeyword } from './tools/tmdb.ts';
import { VIBE_GENRE_FALLBACK } from './vibes.ts';
import {
  applyVibeConfirmation,
  resolveVibeExampleCards,
  resolveVibeKeywords,
  seedBuckets,
  tagCardsWithDeadline,
} from './vibe-category.ts';
import type { TitleVibes, VibeId, VibeTagger } from './vibes.ts';

export {
  GENRE_NAME_BY_ID,
  MOODS,
  MOOD_GENRE_MIXES,
  genreIdsForType,
  ignoredForVotes,
  isChildrensAnimatedTitle,
  isChildrensFranchiseTitle,
  isKnownGenreId,
  isTitleEntry,
  matchedChildrensFranchise,
  moodFor,
  normalizeExclusionName,
  parseTitleRef,
  tasteLikesKidsAnimation,
};
export type { BecauseRef, HomeFeed, HomeTitle, Mood };

const HOME_CACHE_VERSION = 'home-v2';

export type KeywordPreferences = {
  languages: Set<string>;
  genreIds: Set<number>;
  moods: Set<Mood>;
  avoidedGenreIds: Set<number>;
  likesKidsAnimation: boolean;
  likedChildrensFranchises: Set<string>;
  /** Resolved weights from loved/not_for_me titles (filled in buildHomeFeed). */
  genreWeights: Map<number, number>;
  languageWeights: Map<string, number>;
  moodWeights: Map<Mood, number>;
};

const PLAIN_NOTE_FILLER =
  /\b(no|not|any|all|the|a|an|and|or|of|too|much|more|very|really|please|i|do|don|dont|t|never|hate|hates|dislike|dislikes|avoid|like|likes|watch|genre|genres|movies?|films?|series|shows?|tv|titles?|stuff|in|general)\b/g;

/**
 * True only for a note that is just genre names ("horror", "no war films").
 * A longer note ("police arcs over crime family focus") names a genre without
 * rejecting it, so it must never ban the whole genre.
 */
function isPlainGenreNote(text: string): boolean {
  let rest = ` ${text.replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  for (const name of Object.keys(GENRE_NAMES).sort((a, b) => b.length - a.length)) {
    rest = rest.replaceAll(` ${name.replace(/[^\p{L}\p{N}]+/gu, ' ')} `, '  ');
  }
  return rest.replace(PLAIN_NOTE_FILLER, '').trim() === '';
}

export function parsePreferences(entries: readonly TasteEntry[]): KeywordPreferences {
  const languages = new Set<string>();
  const genreIds = new Set<number>();
  const moods = new Set<Mood>();
  const avoidedGenreIds = new Set<number>();
  let likesKidsAnimation = false;
  let avoidsKidsAnimation = false;
  const likedChildrensFranchises = new Set<string>();

  for (const entry of entries) {
    if (isTitleEntry(entry)) continue;
    // "Crime family" is about the mob, not the Family genre.
    const text = entry.value.toLowerCase().replace(/\bcrime famil(y|ies)\b/g, 'crime');
    const normalizedText = normalizeTitleText(entry.value);

    if (entry.kind === 'avoid' || entry.kind === 'dislike') {
      if (/\b(animation|animated|anime|cartoons?)\b/.test(normalizedText) && /\b(kids?|children|childrens|child)\b/.test(normalizedText)) {
        avoidsKidsAnimation = true;
      }
      if (isPlainGenreNote(text)) {
        for (const [name, ids] of Object.entries(GENRE_NAMES)) {
          if (wordIncludes(text, name)) ids.forEach((id) => avoidedGenreIds.add(id));
        }
      }
      continue;
    }
    if (entry.kind !== 'like' && entry.kind !== 'language' && entry.kind !== 'mood') continue;

    if (entry.kind === 'like' || entry.kind === 'mood') {
      if (/\b(animation|animated|anime|cartoons?)\b/.test(normalizedText) && /\b(kids?|children|childrens|child)\b/.test(normalizedText)) {
        likesKidsAnimation = true;
      }
      const franchise = matchedChildrensFranchise(entry.value);
      if (franchise) likedChildrensFranchises.add(franchise);
    }

    if (entry.kind === 'language') {
      const code = text.trim();
      if ((LANGUAGES as readonly string[]).includes(code) || code === 'pt') languages.add(code);
    }
    for (const [name, code] of Object.entries(LANGUAGE_NAMES)) {
      if (wordIncludes(text, name)) {
        if (code === 'eu') ['fr', 'de', 'es', 'it'].forEach((l) => languages.add(l));
        else languages.add(code);
      }
    }
    if (entry.kind === 'like') {
      for (const [name, ids] of Object.entries(GENRE_NAMES)) {
        if (wordIncludes(text, name)) ids.forEach((id) => genreIds.add(id));
      }
      for (const mood of MOODS) {
        if (wordIncludes(text, mood)) moods.add(mood);
      }
    }
    if (entry.kind === 'mood') {
      for (const mood of MOODS) {
        if (wordIncludes(text, mood)) moods.add(mood);
      }
    }
  }
  return {
    languages,
    genreIds,
    moods,
    avoidedGenreIds,
    likesKidsAnimation: likesKidsAnimation && !avoidsKidsAnimation,
    likedChildrensFranchises,
    genreWeights: new Map(),
    languageWeights: new Map(),
    moodWeights: new Map(),
  };
}

export type ResolvedTitleTaste = {
  genreIds: readonly number[];
  language: string | null;
  genres?: readonly string[];
};

export type TitleDetailsResolver = (
  type: MediaType,
  id: number,
  signal?: AbortSignal,
  ttlMs?: number,
) => Promise<ResolvedTitleTaste>;

/** How many recent loved/not_for_me titles the legacy weight helper resolves. */
export const MAX_RESOLVED_TITLE_REFS = 10;
const TITLE_RESOLVE_CONCURRENCY = 3;
const POSITIVE_GENRE_WEIGHT = 1;
const NEGATIVE_GENRE_WEIGHT = -0.5;

export async function resolveTitleTasteWeights(
  entries: readonly TasteEntry[],
  resolver: TitleDetailsResolver | undefined,
  signal?: AbortSignal,
): Promise<{ genreWeights: Map<number, number>; languageWeights: Map<string, number>; moodWeights: Map<Mood, number> }> {
  const genreWeights = new Map<number, number>();
  const languageWeights = new Map<string, number>();
  const moodWeights = new Map<Mood, number>();
  if (!resolver) return { genreWeights, languageWeights, moodWeights };

  type RefWork = { ref: string; type: MediaType; id: number; negative: boolean };
  const work: RefWork[] = [];
  const seenRefs = new Set<string>();
  for (const entry of entries) {
    const positive = entry.kind === 'loved' || (entry.kind === 'like' && Boolean(entry.titleRef?.trim()));
    const negative = entry.kind === 'not_for_me';
    if (!positive && !negative) continue;
    const parsed = parseTitleRef(entry.titleRef);
    if (!parsed) continue;
    const ref = `${parsed.type}:${parsed.id}`;
    if (seenRefs.has(ref)) continue;
    seenRefs.add(ref);
    work.push({ ref, type: parsed.type, id: parsed.id, negative });
    if (work.length >= MAX_RESOLVED_TITLE_REFS) break;
  }
  if (work.length === 0) return { genreWeights, languageWeights, moodWeights };

  const settled = await mapWithConcurrency(work, TITLE_RESOLVE_CONCURRENCY, (item) =>
    resolver(item.type, item.id, signal),
  );
  work.forEach((item, i) => {
    const result = settled[i];
    if (result?.status !== 'fulfilled') return;
    const details = result.value;
    const genreIds = (details.genreIds ?? []).filter((g) => Number.isInteger(g));
    if (item.negative) {
      for (const g of genreIds) {
        genreWeights.set(g, (genreWeights.get(g) ?? 0) + NEGATIVE_GENRE_WEIGHT);
      }
      return;
    }
    for (const g of genreIds) {
      genreWeights.set(g, (genreWeights.get(g) ?? 0) + POSITIVE_GENRE_WEIGHT);
    }
    if (details.language) {
      languageWeights.set(details.language, (languageWeights.get(details.language) ?? 0) + 1);
    }
    const mood = moodFor(genreIds);
    moodWeights.set(mood, (moodWeights.get(mood) ?? 0) + 1);
  });
  return { genreWeights, languageWeights, moodWeights };
}

type FetchSpec = {
  key: string;
  groupKey: string;
  language: string;
  type: MediaType;
  section: 'galaxy' | 'vault';
  params: DiscoverParams;
};

type Bucket = {
  key: string;
  language: string;
  type: MediaType;
  section: 'galaxy' | 'vault';
  items: TitleCard[];
};

export type HomeCategoryFilter = {
  genreId: number | null;
  mood: Mood | null;
  vibe?: VibeId | null;
};

function fetchSpecs(
  now: Date,
  allowKidsAnimation = false,
  opts?: { page?: number; section?: 'galaxy' | 'vault'; category?: HomeCategoryFilter; vibeKeywords?: string },
): FetchSpec[] {
  const todayIso = now.toISOString().slice(0, 10);
  const cutoffYear = Number(todayIso.slice(0, 4)) - 2;
  const page = opts?.page ?? 1;
  const category = opts?.category;
  const specs: FetchSpec[] = [];
  for (const language of LANGUAGES) {
    for (const type of ['movie', 'tv'] as const) {
      const groupKey = `${language}:${type}`;
      let mixes: { withGenres?: string; withKeywords?: string }[];
      if (category?.genreId != null) {
        const ids = genreIdsForType(category.genreId, type);
        if (!ids) continue;
        mixes = [{ withGenres: ids.join('|') }];
      } else if (category?.mood) {
        mixes = MOOD_GENRE_MIXES[category.mood][type].map((withGenres) => ({ withGenres }));
      } else if (category?.vibe) {
        mixes = [];
        if (opts?.vibeKeywords) mixes.push({ withKeywords: opts.vibeKeywords });
        const genreFallback = VIBE_GENRE_FALLBACK[category.vibe]?.[type];
        if (genreFallback) mixes.push({ withGenres: genreFallback });
        if (mixes.length === 0) mixes = [{}];
      } else {
        mixes = [{}];
      }
      const genreTargets = category?.genreId != null ? genreIdsForType(category.genreId, type) : null;
      const excludedFor = (section: 'galaxy' | 'vault') =>
        EXCLUDED_GENRE_IDS.filter(
          (g) =>
            !(section === 'galaxy' && allowKidsAnimation && g === 10762) &&
            !(genreTargets?.includes(g) ?? false),
        ).join('|');
      mixes.forEach((mix, mixIndex) => {
        const { withGenres, withKeywords } = mix;
        const mixSuffix = mixes.length > 1 ? `:m${mixIndex}` : '';
        if (opts?.section !== 'vault') {
          specs.push({
            key: `galaxy-acclaimed:${groupKey}${mixSuffix}`,
            groupKey,
            language,
            type,
            section: 'galaxy',
            params: {
              type,
              originalLanguage: language,
              minRating: 7.5,
              minVotes: galaxyMinVotes(language),
              withGenres,
              withKeywords,
              withoutGenres: excludedFor('galaxy'),
              dateTo: todayIso,
              page,
              sortBy: 'vote_average.desc',
              limit: 8,
              cacheVersion: HOME_CACHE_VERSION,
            },
          });
          if ((!category?.mood || category.genreId != null) && !category?.vibe) {
            specs.push({
              key: `galaxy-popular:${groupKey}${mixSuffix}`,
              groupKey,
              language,
              type,
              section: 'galaxy',
              params: {
                type,
                originalLanguage: language,
                minRating: 7.0,
                minVotes: galaxyMinVotes(language),
                withGenres,
                withoutGenres: excludedFor('galaxy'),
                dateTo: todayIso,
                page,
                sortBy: 'popularity.desc',
                limit: 8,
                cacheVersion: HOME_CACHE_VERSION,
              },
            });
          }
        }
        const range = vaultVoteRange(language);
        if (opts?.section !== 'galaxy') {
          specs.push({
            key: `vault:${groupKey}${mixSuffix}`,
            groupKey,
            language,
            type,
            section: 'vault',
            params: {
              type,
              originalLanguage: language,
              minRating: 7.2,
              minVotes: range.min,
              maxVotes: range.max,
              withGenres,
              withKeywords,
              withoutGenres: excludedFor('vault'),
              yearTo: cutoffYear,
              page,
              sortBy: 'vote_average.desc',
              limit: 8,
              cacheVersion: HOME_CACHE_VERSION,
            },
          });
        }
      });
    }
  }
  return specs;
}

export type BuildHomeInput = {
  discover: (params: DiscoverParams, signal?: AbortSignal) => Promise<TitleCard[]>;
  entries: readonly TasteEntry[];
  excludedRefs: ReadonlySet<string>;
  excludedNames: ReadonlySet<string>;
  getTitleDetails?: TitleDetailsResolver;
  titleDetails?: TitleDetailsResolver;
  searchKeywords?: (query: string, signal?: AbortSignal) => Promise<readonly TmdbKeyword[]>;
  searchTitles?: (query: string, signal?: AbortSignal) => Promise<readonly TitleCard[]>;
  /** AI suggestions for a vibe, already verified against TMDB (exact title+year). */
  suggestVibeTitles?: (vibe: VibeId, signal?: AbortSignal) => Promise<readonly TitleCard[]>;
  tagVibes?: VibeTagger;
  /** Seed titles confirmed for a vibe (answered from memory, no TMDB call). */
  seedCardsForVibe?: (vibe: VibeId) => TitleCard[];
  /** Test hook: first-answer budget for vibe tagging in fresh rounds. */
  vibeDeadlineMs?: number;
  /** Recommendation engine hooks (when present, powers full personalized ranking). */
  getTitleRecommendations?: RecommendTmdbDeps['getTitleRecommendations'];
  getTitleSimilar?: RecommendTmdbDeps['getTitleSimilar'];
  getPersonCreditCards?: RecommendTmdbDeps['getPersonCreditCards'];
  recommendCache?: RecommendCache;
  getCachedVibes?: (type: MediaType, id: number) => TitleVibes | null;
  aiPlanService?: AiTastePlanService;
  aiPlanOverride?: AiTastePlan | null;
  triggerAiRefresh?: boolean;
  signal?: AbortSignal;
  now?: Date;
};

export type FreshCategoryOutput = {
  genre: { id: number; name: string } | null;
  mood: string | null;
  vibe: string | null;
};

export type FreshHomeFeed = {
  titles: HomeTitle[];
  personalised: boolean;
  recycled: boolean;
  category: FreshCategoryOutput;
  relaxed: boolean;
};

export type BuildFreshHomeInput = BuildHomeInput & {
  view: 'galaxy' | 'vault';
  round: number;
  excludeRefs: readonly string[];
  category?: { genreId?: number | null; mood?: Mood | null; vibe?: VibeId | null };
};

export function categoryOutput(category: HomeCategoryFilter | undefined): FreshCategoryOutput {
  if (!category) return { genre: null, mood: null, vibe: null };
  return {
    genre:
      category.genreId != null
        ? { id: category.genreId, name: GENRE_NAME_BY_ID[category.genreId] ?? String(category.genreId) }
        : null,
    mood: category.mood ?? null,
    vibe: category.vibe ?? null,
  };
}

type InternalMode = {
  view?: 'galaxy' | 'vault';
  page?: number;
  seedKey?: string;
  shownRefs?: readonly string[];
  category?: HomeCategoryFilter;
};

function buildExclusionSets(input: BuildHomeInput): {
  titleExclusionRefs: Set<string>;
  titleExclusionNames: Set<string>;
} {
  const titleExclusionRefs = new Set<string>(input.excludedRefs);
  const titleExclusionNames = new Set<string>(input.excludedNames);
  for (const entry of input.entries) {
    const isExcludedKind =
      entry.kind === 'loved' ||
      entry.kind === 'seen' ||
      entry.kind === 'not_for_me' ||
      (entry.kind === 'like' && Boolean(entry.titleRef?.trim()));
    if (!isExcludedKind) continue;
    const parsed = parseTitleRef(entry.titleRef);
    if (parsed) titleExclusionRefs.add(`${parsed.type}:${parsed.id}`);
    else titleExclusionNames.add(normalizeExclusionName(entry.value));
  }
  return { titleExclusionRefs, titleExclusionNames };
}

function asFullDetailsResolver(
  resolver: TitleDetailsResolver | undefined,
): RecommendTmdbDeps['getTitleDetails'] | null {
  if (!resolver) return null;
  return async (type, id, signal, ttlMs) => {
    const raw = (await resolver(type, id, signal, ttlMs)) as Partial<TitleDetails>;
    return {
      id: raw.id ?? id,
      type: raw.type ?? type,
      title: raw.title ?? `Title ${id}`,
      year: raw.year ?? null,
      overview: raw.overview ?? '',
      posterUrl: raw.posterUrl ?? null,
      backdropUrl: raw.backdropUrl ?? null,
      rating: raw.rating ?? null,
      votes: raw.votes ?? 0,
      language: raw.language ?? null,
      genreIds: [...(raw.genreIds ?? [])],
      genres: [...(raw.genres ?? [])],
      keywords: [...(raw.keywords ?? [])],
      imdbId: raw.imdbId ?? null,
      runtimeMinutes: raw.runtimeMinutes ?? null,
      seasons: raw.seasons ?? null,
      cast: raw.cast ?? [],
      directors: raw.directors ?? [],
      watchProvidersIN: raw.watchProvidersIN ?? { link: null, flatrate: [], rent: [], buy: [] },
    };
  };
}

async function buildDiscoverBuckets(
  input: BuildHomeInput,
  now: Date,
  allowKidsAnimation: boolean,
  mode: InternalMode,
): Promise<Bucket[]> {
  const vibeKeywords = await resolveVibeKeywords(mode.category?.vibe, input.searchKeywords, input.signal);
  const specs = fetchSpecs(now, allowKidsAnimation, {
    page: mode.page ?? 1,
    section: mode.view,
    category: mode.category,
    vibeKeywords,
  });
  const settled = await mapWithConcurrency(specs, 5, (spec) => input.discover(spec.params, input.signal));
  const fulfilled = settled.filter((r): r is PromiseFulfilledResult<TitleCard[]> => r.status === 'fulfilled');
  if (fulfilled.length === 0) {
    if (input.signal?.aborted) {
      throw new UpstreamError('Home feed request was aborted.', 'upstream', 503);
    }
    throw new UpstreamError(
      'Home feed is unavailable because TMDB could not be reached. Please try again shortly.',
      'upstream',
      503,
    );
  }
  const bucketMap = new Map<string, Bucket>();
  specs.forEach((spec, i) => {
    const bucketKey = `${spec.section}:${spec.groupKey}`;
    let bucket = bucketMap.get(bucketKey);
    if (!bucket) {
      bucket = { key: bucketKey, language: spec.language, type: spec.type, section: spec.section, items: [] };
      bucketMap.set(bucketKey, bucket);
    }
    const result = settled[i];
    if (result?.status === 'fulfilled') bucket.items.push(...result.value);
  });
  return [...bucketMap.values()];
}

async function buildHomeFeedInternal(
  input: BuildHomeInput,
  mode: InternalMode = {},
): Promise<HomeFeed & { fresh?: FreshHomeFeed }> {
  const requestStartedAt = Date.now();
  const vibeDeadline = requestStartedAt + (input.vibeDeadlineMs ?? 3500);
  const now = input.now ?? new Date();
  const dayKey = now.toISOString().slice(0, 10);
  const cutoffYear = Number(dayKey.slice(0, 4)) - 2;
  const prefs = parsePreferences(input.entries);
  const { titleExclusionRefs, titleExclusionNames } = buildExclusionSets(input);

  const hasRecEngine = Boolean(input.getTitleRecommendations && input.getTitleSimilar);
  const detailsResolver = input.getTitleDetails ?? input.titleDetails;
  const fullDetails = asFullDetailsResolver(detailsResolver);
  const { loved: lovedRefs } = extractTasteRefs(input.entries);
  const useFullRecEngine = hasRecEngine && fullDetails !== null && lovedRefs.length >= 5;

  // ── Full Recommendation Engine (>= 5 loved titles) ─────────────────────────
  // Drops the fixed language mix and mood caps; drives Galaxy, Vault, Fresh
  // rounds, and category filters from the same multi-seed scoring engine.
  if (useFullRecEngine && fullDetails) {
    const cache = input.recommendCache ?? createRecommendCache();
    const recResult = await computeRecommendations({
      entries: input.entries,
      excludedRefs: titleExclusionRefs,
      excludedNames: titleExclusionNames,
      tmdb: {
        getTitleDetails: fullDetails,
        getTitleRecommendations: input.getTitleRecommendations!,
        getTitleSimilar: input.getTitleSimilar!,
        getPersonCreditCards: input.getPersonCreditCards,
      },
      cache,
      getCachedVibes: input.getCachedVibes,
      aiPlanService: input.aiPlanService,
      aiPlanOverride: input.aiPlanOverride,
      avoidedGenreIds: prefs.avoidedGenreIds,
      explicitLanguages: prefs.languages,
      explicitGenres: prefs.genreIds,
      likesKidsAnimation: prefs.likesKidsAnimation,
      likedChildrensFranchises: prefs.likedChildrensFranchises,
      signal: input.signal,
      now,
      triggerAiRefresh: input.triggerAiRefresh ?? !mode.view,
    });

    // If recommendation fetching succeeded (at least 1 loved bundle resolved), use it!
    // Otherwise degrade quietly to the discover feed below.
    if (recResult.lovedProfiles.length > 0 && recResult.scoreResult.ranked.length > 0) {
      if (!mode.view) {
        const { galaxy, vault } = buildGalaxyAndVault(recResult, { now, galaxyLimit: 24, vaultLimit: 14 });
        // Only fall back to discover fill if the candidate pool couldn't even fill a tiny slice.
        if (galaxy.length >= 6) {
          return { galaxy, vault, personalised: true };
        }
      } else {
        const limit = mode.view === 'galaxy' ? 24 : 14;
        const shownRefs = mode.shownRefs ?? [];
        const category = mode.category;
        const categoryOut = categoryOutput(category);
        const hasCategory = Boolean(category && (category.genreId != null || category.mood != null || category.vibe != null));

        const confirmedVibes = new Map<string, TitleVibes>();
        if (category?.vibe) {
          // Rec-pool titles confirm from CACHE only here: the AI budget goes
          // to the vibe-discovered candidates below, and background warming
          // keeps adding cached tags for the next call.
          const shownSet0 = new Set(shownRefs);
          for (const c of recResult.scoreResult.ranked) {
            if (shownSet0.has(c.ref) || titleExclusionRefs.has(c.ref)) continue;
            const cached = input.getCachedVibes?.(c.card.type, c.card.id);
            if (cached) confirmedVibes.set(c.ref, cached);
          }
        }

        const primary = selectForView(recResult, {
          view: mode.view,
          limit,
          excludeRefs: shownRefs,
          category,
          getCachedVibes: input.getCachedVibes,
          confirmedVibes,
          now,
        });

        let titles = primary.titles;
        let recycled = primary.recycled;
        let relaxed = false;

        // For category filters (or deep fresh rounds that exceed the rec pool),
        // supplement with TMDB discover scored by the exact same engine.
        if (titles.length < limit && (hasCategory || (mode.page ?? 1) > 1)) {
          try {
            const explicitKidsGenre =
              mode.view === 'galaxy' &&
              category?.genreId != null &&
              [10751, 16, 10762].includes(category.genreId);
            // Seed-first: with >=12 seeded titles for this vibe, answer from
            // memory at once and skip the discover fetch entirely.
            const seedCardsEarly = category?.vibe ? (input.seedCardsForVibe?.(category.vibe) ?? []) : [];
            const seedReady = seedCardsEarly.length >= 12;
            const buckets: Bucket[] =
              category?.vibe && seedReady
                ? []
                : await buildDiscoverBuckets(
                    input,
                    now,
                    prefs.likesKidsAnimation || explicitKidsGenre,
                    mode,
                  );
            const extraCards: TitleCard[] = [];
            const seenExtra = new Set<string>();
            // Round-robin across buckets so the tagging budget covers every
            // language/type bucket, not just the first ones.
            const extraBuckets = buckets.filter((b) => b.section === mode.view);
            const extraPointers = new Map<Bucket, number>(extraBuckets.map((b) => [b, 0]));
            let extraProgressed = true;
            while (extraProgressed) {
              extraProgressed = false;
              for (const b of extraBuckets) {
                const idx = extraPointers.get(b) ?? 0;
                if (idx >= b.items.length) continue;
                extraPointers.set(b, idx + 1);
                extraProgressed = true;
                const c = b.items[idx]!;
                const ref = `${c.type}:${c.id}`;
                if (seenExtra.has(ref)) continue;
                seenExtra.add(ref);
                extraCards.push(c);
              }
            }
            if (category?.vibe) {
              // Catalogue examples and seed titles join the tagging pool
              // first; strict selection below leaves out anything unconfirmed.
              const exampleCards = seedReady
                ? []
                : await resolveVibeExampleCards(input, category.vibe, input.signal);
              const seedCards = seedCardsEarly;
              for (const c of seedCards) {
                const ref = `${c.type}:${c.id}`;
                if (!seenExtra.has(ref)) {
                  seenExtra.add(ref);
                  extraCards.push(c);
                }
              }
              const toTag: TitleCard[] = [];
              const toTagRefs = new Set<string>();
              for (const c of [...exampleCards, ...seedCards, ...extraCards]) {
                const ref = `${c.type}:${c.id}`;
                if (toTagRefs.has(ref)) continue;
                toTagRefs.add(ref);
                toTag.push(c);
                if (toTag.length >= 80) break;
              }
              for (const c of exampleCards) {
                const ref = `${c.type}:${c.id}`;
                if (!seenExtra.has(ref)) {
                  seenExtra.add(ref);
                  extraCards.push(c);
                }
              }
              // Seed titles are tagged already, so never make the user wait for AI.
              const tags = await tagCardsWithDeadline(input, toTag, seedReady ? Date.now() : vibeDeadline);
              for (const [ref, tag] of tags) confirmedVibes.set(ref, tag);
            }
            const rescored = scoreCandidates({
              loved: recResult.lovedProfiles,
              disliked: recResult.dislikedProfiles,
              directorWorks: recResult.directorWorks,
              aiPlan: input.aiPlanOverride !== undefined ? input.aiPlanOverride : input.aiPlanService?.getCached() ?? null,
              getCachedVibes: input.getCachedVibes,
              avoidedGenreIds: category?.genreId != null
                ? new Set([...prefs.avoidedGenreIds].filter((g) => g !== category.genreId))
                : prefs.avoidedGenreIds,
              explicitLanguages: prefs.languages,
              explicitGenres: prefs.genreIds,
              likesKidsAnimation: prefs.likesKidsAnimation || explicitKidsGenre,
              likedChildrensFranchises: prefs.likedChildrensFranchises,
              excludedRefs: titleExclusionRefs,
              excludedNames: titleExclusionNames,
              extraCandidates: extraCards,
            });
            const already = new Set<string>([...shownRefs, ...titles.map((t) => `${t.type}:${t.id}`)]);
            const fill = selectFromRanked(rescored.ranked, {
              section: mode.view,
              limit: limit - titles.length,
              tvRatio: rescored.tvRatio,
              groups: rescored.groups,
              alreadyTaken: already,
              category,
              getCachedVibes: input.getCachedVibes,
              confirmedVibes,
              cutoffYear,
              todayIso: dayKey,
              maxPerFranchise: 2,
            });
            titles = [...titles, ...fill.items].slice(0, limit);
            recycled = false;

            // Still short for a vibe: AI suggestions verified against TMDB,
            // tagged (deadline-bounded) and only confirmed ones may fill.
            if (category?.vibe && titles.length < 12 && input.suggestVibeTitles) {
              try {
                const remaining = vibeDeadline - Date.now();
                if (remaining > 0) {
                  const suggestPromise = input.suggestVibeTitles(category.vibe, undefined);
                  suggestPromise.catch(() => {});
                  let timer: ReturnType<typeof setTimeout> | undefined;
                  const timeout = new Promise<never>((_, reject) => {
                    timer = setTimeout(() => reject(new Error('vibe suggestions deadline')), remaining);
                  });
                  let suggested: readonly TitleCard[] = [];
                  try {
                    suggested = await Promise.race([suggestPromise, timeout]);
                  } catch {
                    suggested = [];
                  } finally {
                    if (timer) clearTimeout(timer);
                  }
                  if (suggested.length > 0) {
                    const tags2 = await tagCardsWithDeadline(input, suggested, vibeDeadline);
                    for (const [ref, tag] of tags2) confirmedVibes.set(ref, tag);
                    const rescored2 = scoreCandidates({
                      loved: recResult.lovedProfiles,
                      disliked: recResult.dislikedProfiles,
                      directorWorks: recResult.directorWorks,
                      aiPlan: input.aiPlanOverride !== undefined ? input.aiPlanOverride : input.aiPlanService?.getCached() ?? null,
                      getCachedVibes: input.getCachedVibes,
                      avoidedGenreIds: prefs.avoidedGenreIds,
                      explicitLanguages: prefs.languages,
                      explicitGenres: prefs.genreIds,
                      likesKidsAnimation: prefs.likesKidsAnimation,
                      likedChildrensFranchises: prefs.likedChildrensFranchises,
                      excludedRefs: titleExclusionRefs,
                      excludedNames: titleExclusionNames,
                      extraCandidates: [...suggested],
                    });
                    const taken3 = new Set<string>([...shownRefs, ...titles.map((t) => `${t.type}:${t.id}`)]);
                    const fill3 = selectFromRanked(rescored2.ranked, {
                      section: mode.view,
                      limit: limit - titles.length,
                      tvRatio: rescored2.tvRatio,
                      groups: rescored2.groups,
                      alreadyTaken: taken3,
                      category,
                      getCachedVibes: input.getCachedVibes,
                      confirmedVibes,
                      cutoffYear,
                      todayIso: dayKey,
                      maxPerFranchise: 2,
                    });
                    titles = [...titles, ...fill3.items].slice(0, limit);
                  }
                }
              } catch {
                // Suggestions are a bonus fill source only.
              }
            }

            if (category?.genreId != null && category.mood && titles.length < 8) {
              relaxed = true;
              const taken2 = new Set<string>([...shownRefs, ...titles.map((t) => `${t.type}:${t.id}`)]);
              const fill2 = selectFromRanked(rescored.ranked, {
                section: mode.view,
                limit: limit - titles.length,
                tvRatio: rescored.tvRatio,
                groups: rescored.groups,
                alreadyTaken: taken2,
                category: { genreId: category.genreId, mood: null },
                getCachedVibes: input.getCachedVibes,
                cutoffYear,
                todayIso: dayKey,
                maxPerFranchise: 2,
              });
              titles = [...titles, ...fill2.items].slice(0, limit);
            }
          } catch {
            // Partial/discover failure keeps whatever the recommendation pool returned.
          }
        }

        if (titles.length > 0) {
          const shownSetFinal = new Set(shownRefs);
          recycled = titles.some((t) => shownSetFinal.has(`${t.type}:${t.id}`));
          return {
            galaxy: [],
            vault: [],
            personalised: true,
            fresh: { titles, personalised: true, recycled, category: categoryOut, relaxed },
          };
        }
      }
    }
  }

  // ── Legacy / Blended Path (0–4 loved titles, or fallback on total rec outage) ──
  const resolvedWeights = await resolveTitleTasteWeights(input.entries, detailsResolver, input.signal);
  prefs.genreWeights = resolvedWeights.genreWeights;
  prefs.languageWeights = resolvedWeights.languageWeights;
  prefs.moodWeights = resolvedWeights.moodWeights;

  // For 1..4 loved titles with rec deps, compute recommendation scores to boost & attribute `because`.
  const becauseByRef = new Map<string, BecauseRef>();
  const recBoostByRef = new Map<string, number>();
  let blendExtras: RankedCandidate[] = [];
  if (hasRecEngine && fullDetails && lovedRefs.length >= 1 && lovedRefs.length < 5) {
    try {
      const recResult = await computeRecommendations({
        entries: input.entries,
        excludedRefs: titleExclusionRefs,
        excludedNames: titleExclusionNames,
        tmdb: {
          getTitleDetails: fullDetails,
          getTitleRecommendations: input.getTitleRecommendations!,
          getTitleSimilar: input.getTitleSimilar!,
          getPersonCreditCards: input.getPersonCreditCards,
        },
        cache: input.recommendCache ?? createRecommendCache(),
        getCachedVibes: input.getCachedVibes,
        aiPlanService: input.aiPlanService,
        aiPlanOverride: input.aiPlanOverride,
        avoidedGenreIds: prefs.avoidedGenreIds,
        explicitLanguages: prefs.languages,
        explicitGenres: prefs.genreIds,
        likesKidsAnimation: prefs.likesKidsAnimation,
        likedChildrensFranchises: prefs.likedChildrensFranchises,
        signal: input.signal,
        now,
        triggerAiRefresh: input.triggerAiRefresh ?? !mode.view,
      });
      blendExtras = recResult.scoreResult.ranked;
      for (const rc of blendExtras) {
        if (rc.because) becauseByRef.set(rc.ref, rc.because);
        recBoostByRef.set(rc.ref, rc.score);
      }
    } catch {
      // Quietly fall back to plain discover blending.
    }
  }

  const explicitKidsGenre =
    mode.view === 'galaxy' &&
    mode.category?.genreId != null &&
    [10751, 16, 10762].includes(mode.category.genreId);

  // Seed-first for vibe rounds: with >=12 seeded titles the answer comes
  // from memory at once (no discover fetch); tagging new titles is left to
  // the background confirmation below / warming, never delaying this answer.
  const seedCards =
    mode.view && mode.category?.vibe && input.seedCardsForVibe
      ? input.seedCardsForVibe(mode.category.vibe)
      : [];
  const buckets: Bucket[] =
    mode.view && mode.category?.vibe && seedCards.length >= 12
      ? seedBuckets(seedCards, mode.view)
      : await buildDiscoverBuckets(input, now, prefs.likesKidsAnimation || explicitKidsGenre, mode);

  // Inject blend recommendation cards into matching language/type buckets when 1..4 loved.
  if (blendExtras.length > 0) {
    const bucketByKey = new Map(buckets.map((b) => [b.key, b]));
    for (const rc of blendExtras.slice(0, 60)) {
      if (rc.score <= 0) continue;
      const lang = rc.card.language ?? 'en';
      const targetKey = `galaxy:${lang}:${rc.card.type}`;
      const b = bucketByKey.get(targetKey);
      if (b && !b.items.some((i) => i.type === rc.card.type && i.id === rc.card.id)) {
        b.items.push(rc.card);
      }
    }
  }

  let confirmedVibeTags: Map<string, TitleVibes> | undefined;
  if (mode.view && mode.category?.vibe) {
    confirmedVibeTags = await applyVibeConfirmation(
      input,
      buckets,
      mode.category.vibe,
      mode.view,
      vibeDeadline,
      input.signal,
    );
  }

  type SelectOpts = { seedKey?: string; recycleRefs?: readonly string[]; category?: HomeCategoryFilter };
  const select = (
    section: 'galaxy' | 'vault',
    selectBuckets: Bucket[],
    taken: Set<string>,
    limit: number,
    selectOpts?: SelectOpts,
  ) => {
    const seedBase = selectOpts?.seedKey ? `${dayKey}:${selectOpts.seedKey}` : dayKey;
    const category = selectOpts?.category;
    const categoryChosen =
      category != null && (category.genreId != null || category.mood != null || category.vibe != null);
    const catKidsGenre =
      category?.genreId != null && [10751, 16, 10762].includes(category.genreId);
    const eligible = (bucket: Bucket, card: TitleCard) => {
      if (!card.posterUrl) return false;
      const ref = `${card.type}:${card.id}`;
      if (titleExclusionRefs.has(ref) || taken.has(ref)) return false;
      const name = normalizeExclusionName(card.title);
      if (titleExclusionNames.has(name)) return false;
      const explicitGenreIds =
        category?.genreId != null ? genreIdsForType(category.genreId, card.type) : null;
      if (category?.genreId != null) {
        if (!explicitGenreIds || !card.genreIds.some((g) => explicitGenreIds.includes(g))) return false;
      }
      if (category?.mood && moodFor(card.genreIds) !== category.mood) return false;
      if (category?.vibe) {
        // Unknown is NOT a match: tag it (above) or leave it out.
        const tag =
          confirmedVibeTags?.get(ref) ?? input.getCachedVibes?.(card.type, card.id);
        if (
          !tag ||
          (tag.lead !== category.vibe &&
            !tag.supporting.some((s) => s.id === category.vibe && s.strength >= 0.5))
        )
          return false;
      }
      if (card.genreIds.some((g) => EXCLUDED_GENRE_ID_SET.has(g))) {
        const excludedPresent = card.genreIds.filter((g) => EXCLUDED_GENRE_ID_SET.has(g));
        const explicitCovers = excludedPresent.every((g) => explicitGenreIds?.includes(g) ?? false);
        const onlyKidsExcluded = excludedPresent.every((g) => g === 10762);
        const kidsAllowedByTaste =
          prefs.likesKidsAnimation && onlyKidsExcluded && card.genreIds.includes(16);
        if (
          !(
            explicitCovers ||
            (section === 'galaxy' &&
              ((categoryChosen ? catKidsGenre : kidsAllowedByTaste) &&
                onlyKidsExcluded &&
                card.genreIds.includes(16)))
          )
        ) {
          return false;
        }
      }
      if (section === 'vault' && isChildrensAnimatedTitle(card)) return false;
      if (isChildrensAnimatedTitle(card)) {
        if (categoryChosen) {
          if (!(section === 'galaxy' && catKidsGenre)) return false;
        } else if (!prefs.likesKidsAnimation) {
          const franchise = matchedChildrensFranchise(card.title);
          if (!franchise || !prefs.likedChildrensFranchises.has(franchise)) return false;
        }
      }
      if (
        card.genreIds.some(
          (g) => prefs.avoidedGenreIds.has(g) && !(explicitGenreIds?.includes(g) ?? false),
        )
      ) {
        return false;
      }
      if (card.rating === null) return false;
      if (card.releaseDate || card.year) {
        if (!isTitleReleased(card, dayKey)) return false;
      }
      if (section === 'galaxy') {
        return card.rating >= 7.0 && card.votes >= galaxyMinVotes(bucket.language);
      }
      const range = vaultVoteRange(bucket.language);
      const releasedLongAgo =
        card.year === null || !/^\d{4}$/.test(card.year) ? true : Number(card.year) <= cutoffYear;
      return (
        card.rating >= 7.2 && card.votes >= range.min && card.votes <= range.max && releasedLongAgo
      );
    };

    const prepared = selectBuckets
      .filter((b) => b.section === section)
      .map((bucket) => {
        const shuffled = seededShuffle(
          bucket.items.filter((card) => eligible(bucket, card)),
          `${seedBase}:${bucket.key}`,
        );
        const score = (card: TitleCard) => {
          let s = 0;
          const ref = `${card.type}:${card.id}`;
          const recBoost = recBoostByRef.get(ref);
          if (recBoost !== undefined) s += Math.min(4, Math.max(-4, recBoost * 0.6));
          const keywordLanguage =
            prefs.languages.has(bucket.language) ||
            (card.language !== null && prefs.languages.has(card.language));
          const languageWeight = Math.max(
            prefs.languageWeights.get(bucket.language) ?? 0,
            card.language ? (prefs.languageWeights.get(card.language) ?? 0) : 0,
          );
          s += keywordLanguage ? 2 : Math.min(2, Math.max(0, languageWeight));
          if (card.genreIds.some((g) => prefs.genreIds.has(g))) s += 1.5;
          const resolvedGenreScore = card.genreIds.reduce(
            (sum, g) => sum + (prefs.genreWeights.get(g) ?? 0),
            0,
          );
          s += Math.min(2, Math.max(-1, resolvedGenreScore));
          const mood = moodFor(card.genreIds);
          if (prefs.moods.has(mood)) s += 1;
          const moodWeight = prefs.moodWeights.get(mood) ?? 0;
          if (moodWeight > 0) s += Math.min(1, moodWeight * 0.5);
          if (category?.vibe) {
            const tag = confirmedVibeTags?.get(ref) ?? input.getCachedVibes?.(card.type, card.id);
            if (tag) {
              if (tag.lead === category.vibe) s += 4;
              else {
                const sup = tag.supporting.find((x) => x.id === category.vibe);
                if (sup && sup.strength >= 0.5) s += 2 + sup.strength;
              }
            }
          }
          if (section === 'vault') {
            if (card.genreIds.some((g) => (VAULT_CORE_GENRES as readonly number[]).includes(g))) s += 2;
            else if (card.genreIds.includes(18)) s += 1;
          }
          return s;
        };
        const items = shuffled
          .map((card, index) => ({ card, index, s: score(card) }))
          .sort((a, b) => b.s - a.s || a.index - b.index)
          .map((x) => x.card);
        return { bucket, items };
      });

    const preferredLanguages = new Set<string>(prefs.languages);
    for (const [lang, weight] of prefs.languageWeights) {
      if (weight > 0) preferredLanguages.add(lang);
    }
    const ordered = seededShuffle(prepared, `${seedBase}:order:${section}`).sort((a, b) => {
      const ap = preferredLanguages.has(a.bucket.language) ? 0 : 1;
      const bp = preferredLanguages.has(b.bucket.language) ? 0 : 1;
      return ap - bp;
    });
    const rotation = ordered.flatMap((entry) =>
      preferredLanguages.has(entry.bucket.language) ? [entry, entry] : [entry],
    );

    type PreparedEntry = (typeof prepared)[number];
    let sequence: Array<{ entry: PreparedEntry; card: TitleCard }> = [];
    const pointers = new Map<PreparedEntry, number>(ordered.map((entry) => [entry, 0]));
    let exhausted = false;
    while (!exhausted) {
      exhausted = true;
      for (const entry of rotation) {
        const index = pointers.get(entry) ?? 0;
        if (index >= entry.items.length) continue;
        exhausted = false;
        pointers.set(entry, index + 1);
        sequence.push({ entry, card: entry.items[index]! });
      }
    }

    if (selectOpts?.recycleRefs && selectOpts.recycleRefs.length > 0) {
      const recycleIndex = new Map<string, number>();
      selectOpts.recycleRefs.forEach((ref, i) => {
        if (!recycleIndex.has(ref)) recycleIndex.set(ref, i);
      });
      const primarySeq = sequence.filter(({ card }) => !recycleIndex.has(`${card.type}:${card.id}`));
      const recycledByRef = new Map<string, { entry: PreparedEntry; card: TitleCard }>();
      for (const item of sequence) {
        const ref = `${item.card.type}:${item.card.id}`;
        if (recycleIndex.has(ref) && !recycledByRef.has(ref)) recycledByRef.set(ref, item);
      }
      const recycledSeq = [...recycledByRef.values()].sort(
        (a, b) =>
          recycleIndex.get(`${a.card.type}:${a.card.id}`)! - recycleIndex.get(`${b.card.type}:${b.card.id}`)!,
      );
      sequence = [...primarySeq, ...recycledSeq];
    }

    const picked: HomeTitle[] = [];
    const seen = new Set<string>(taken);
    let matchedPreference = false;
    const maxAnimated = section === 'galaxy' ? 3 : 2;
    let animatedCount = 0;
    const tvTarget = section === 'galaxy' ? Math.round(limit * 0.4) : null;
    const movieTarget = tvTarget !== null ? limit - tvTarget : null;
    const typeCounts: Record<MediaType, number> = { movie: 0, tv: 0 };

    const matchesTaste = (entry: PreparedEntry, card: TitleCard): boolean => {
      const mood = moodFor(card.genreIds);
      if (
        prefs.languages.has(entry.bucket.language) ||
        (card.language ? prefs.languages.has(card.language) : false) ||
        card.genreIds.some((g) => prefs.genreIds.has(g)) ||
        prefs.moods.has(mood)
      ) {
        return true;
      }
      const languageWeight = Math.max(
        prefs.languageWeights.get(entry.bucket.language) ?? 0,
        card.language ? (prefs.languageWeights.get(card.language) ?? 0) : 0,
      );
      if (languageWeight > 0) return true;
      if (card.genreIds.some((g) => (prefs.genreWeights.get(g) ?? 0) > 0)) return true;
      if ((prefs.moodWeights.get(mood) ?? 0) > 0) return true;
      return false;
    };

    const eligibleUniqueCount = new Set(sequence.map(({ card }) => `${card.type}:${card.id}`)).size;
    const balanceTarget = section === 'galaxy' ? Math.min(limit, eligibleUniqueCount) : limit;
    const moodCapTarget =
      section === 'galaxy' && balanceTarget > 0
        ? Math.max(1, Math.floor(balanceTarget * 0.4))
        : Number.POSITIVE_INFINITY;
    const languageCapTarget =
      section === 'galaxy' && balanceTarget > 0
        ? Math.max(1, Math.floor(balanceTarget * 0.35))
        : Number.POSITIVE_INFINITY;
    const moodCapLimit =
      section === 'galaxy' ? Math.max(1, Math.floor(limit * 0.4)) : Number.POSITIVE_INFINITY;
    const languageCapLimit =
      section === 'galaxy' ? Math.max(1, Math.floor(limit * 0.35)) : Number.POSITIVE_INFINITY;
    let reachableNonMatch = 0;
    if (section === 'galaxy') {
      const firstByRef = new Map<string, { entry: PreparedEntry; card: TitleCard }>();
      for (const item of sequence) {
        const ref = `${item.card.type}:${item.card.id}`;
        if (!firstByRef.has(ref)) firstByRef.set(ref, item);
      }
      let animatedNonMatch = 0;
      for (const item of firstByRef.values()) {
        if (matchesTaste(item.entry, item.card)) continue;
        if (item.card.genreIds.includes(16)) animatedNonMatch += 1;
        else reachableNonMatch += 1;
      }
      reachableNonMatch += Math.min(animatedNonMatch, maxAnimated);
    }
    const discoveryReserve =
      section === 'galaxy' && balanceTarget > 0
        ? Math.min(Math.ceil(balanceTarget * 0.2), reachableNonMatch)
        : 0;
    const matchedCap = discoveryReserve > 0 ? balanceTarget - discoveryReserve : Number.POSITIVE_INFINITY;
    const moodCounts = new Map<Mood, number>();
    const languageCounts = new Map<string, number>();
    let matchedCount = 0;

    type PickPass = {
      enforceTypeQuota: boolean;
      balance: 'target' | 'limit' | 'none';
      enforceReserve: boolean;
      enforceAnimated: boolean;
    };
    const tryPick = (entry: PreparedEntry, card: TitleCard, pass: PickPass): boolean => {
      const ref = `${card.type}:${card.id}`;
      if (seen.has(ref)) return false;
      const animated = card.genreIds.includes(16);
      if (pass.enforceAnimated && animated && animatedCount >= maxAnimated) return false;
      const mood = moodFor(card.genreIds);
      const languageKey = card.language ?? entry.bucket.language;
      const isMatch = matchesTaste(entry, card);
      if (section === 'galaxy' && pass.balance !== 'none') {
        const moodCap = pass.balance === 'target' ? moodCapTarget : moodCapLimit;
        const languageCap = pass.balance === 'target' ? languageCapTarget : languageCapLimit;
        if (!categoryChosen && (moodCounts.get(mood) ?? 0) >= moodCap) return false;
        if ((languageCounts.get(languageKey) ?? 0) >= languageCap) return false;
        if (pass.enforceReserve && isMatch && matchedCount >= matchedCap) return false;
      }
      if (pass.enforceTypeQuota && tvTarget !== null && movieTarget !== null) {
        const cap = card.type === 'tv' ? tvTarget : movieTarget;
        if (typeCounts[card.type] >= cap) return false;
      }
      seen.add(ref);
      typeCounts[card.type] += 1;
      if (animated) animatedCount += 1;
      moodCounts.set(mood, (moodCounts.get(mood) ?? 0) + 1);
      languageCounts.set(languageKey, (languageCounts.get(languageKey) ?? 0) + 1);
      if (isMatch) {
        matchedCount += 1;
        matchedPreference = true;
      }
      picked.push({
        ...card,
        overview: '',
        mood,
        ignored: section === 'vault' ? ignoredForVotes(card.votes, entry.bucket.language) : null,
        because: becauseByRef.get(ref) ?? null,
      });
      return true;
    };

    const pickPasses: PickPass[] = [
      { enforceTypeQuota: true, balance: 'target', enforceReserve: true, enforceAnimated: true },
      { enforceTypeQuota: false, balance: 'target', enforceReserve: true, enforceAnimated: true },
      { enforceTypeQuota: false, balance: 'target', enforceReserve: false, enforceAnimated: true },
      { enforceTypeQuota: false, balance: 'limit', enforceReserve: false, enforceAnimated: true },
      { enforceTypeQuota: false, balance: 'none', enforceReserve: false, enforceAnimated: false },
    ];
    for (const pass of pickPasses) {
      if (picked.length >= limit) break;
      for (const { entry, card } of sequence) {
        if (picked.length >= limit) break;
        tryPick(entry, card, pass);
      }
    }
    return { picked, seen, matchedPreference };
  };

  if (mode.view) {
    const limit = mode.view === 'galaxy' ? 24 : 14;
    const shownRefs = mode.shownRefs ?? [];
    const category = mode.category;
    const categoryOut = categoryOutput(category);
    const primary = select(mode.view, buckets, new Set(shownRefs), limit, {
      seedKey: mode.seedKey,
      category,
    });
    let titles = primary.picked;
    let personalised = primary.matchedPreference;
    let relaxed = false;

    if (category?.genreId != null && category.mood && titles.length < 8) {
      relaxed = true;
      const taken = new Set<string>(shownRefs);
      for (const t of titles) taken.add(`${t.type}:${t.id}`);
      const fill = select(mode.view, buckets, taken, limit, {
        seedKey: `${mode.seedKey}:genre-fill`,
        category: { genreId: category.genreId, mood: null },
      });
      titles = [...titles, ...fill.picked].slice(0, limit);
      personalised = personalised || fill.matchedPreference;
    }

    if (titles.length >= limit || shownRefs.length === 0) {
      return {
        galaxy: [],
        vault: [],
        personalised,
        fresh: { titles, personalised, recycled: false, category: categoryOut, relaxed },
      };
    }
    const combined = select(mode.view, buckets, new Set(), limit, {
      seedKey: mode.seedKey,
      recycleRefs: shownRefs,
      category: relaxed ? { genreId: category!.genreId, mood: null } : category,
    });
    const shownSet = new Set(shownRefs);
    const combinedTitles = combined.picked;
    return {
      galaxy: [],
      vault: [],
      personalised: combined.matchedPreference,
      fresh: {
        titles: combinedTitles,
        personalised: combined.matchedPreference,
        recycled: combinedTitles.some((t) => shownSet.has(`${t.type}:${t.id}`)),
        category: categoryOut,
        relaxed,
      },
    };
  }

  const galaxyResult = select('galaxy', buckets, new Set(), 24);
  const vaultResult = select('vault', buckets, galaxyResult.seen, 14);
  return {
    galaxy: galaxyResult.picked,
    vault: vaultResult.picked,
    personalised: galaxyResult.matchedPreference || vaultResult.matchedPreference,
  };
}

export async function buildHomeFeed(input: BuildHomeInput): Promise<HomeFeed> {
  const { galaxy, vault, personalised } = await buildHomeFeedInternal(input);
  return { galaxy, vault, personalised };
}

export async function buildFreshHomeFeed(input: BuildFreshHomeInput): Promise<FreshHomeFeed> {
  const round = Math.min(500, Math.max(1, Math.trunc(input.round)));
  const shownRefs = [...new Set(input.excludeRefs)];
  const category: HomeCategoryFilter = {
    genreId: input.category?.genreId ?? null,
    mood: input.category?.mood ?? null,
    vibe: input.category?.vibe ?? null,
  };
  const hasCategory = category.genreId != null || category.mood != null || category.vibe != null;
  const result = await buildHomeFeedInternal(input, {
    view: input.view,
    page: round,
    seedKey: `fresh:${input.view}:r${round}`,
    shownRefs,
    category: hasCategory ? category : undefined,
  });
  return (
    result.fresh ?? {
      titles: [],
      personalised: false,
      recycled: false,
      category: categoryOutput(hasCategory ? category : undefined),
      relaxed: false,
    }
  );
}

// Keep unused imports suppressed cleanly if any linter complains.
void hashSeed;
void mulberry32;
