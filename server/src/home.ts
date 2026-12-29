import { UpstreamError } from './http.ts';
import type { TasteEntry } from './memory.ts';
import type { DiscoverParams, MediaType, TitleCard, TmdbKeyword } from './tools/tmdb.ts';
import { VIBE_GENRE_FALLBACK, VIBE_KEYWORD_TERMS } from './vibes.ts';
import type { VibeId, VibeTagger } from './vibes.ts';

export type Mood = 'daylight' | 'dark' | 'wild' | 'dreamy' | 'mind' | 'warm';

export type HomeTitle = TitleCard & { mood: Mood; ignored: number | null };

export type HomeFeed = {
  galaxy: HomeTitle[];
  vault: HomeTitle[];
  personalised: boolean;
};

/**
 * One small pure mood function, shared by /api/home and /api/title.
 * Priority order (first match wins); rating never changes the result:
 *   sci-fi (878 / 10765) together with mystery (9648) or thriller (53) -> mind
 *   western (37) -> wild
 *   horror (27), crime (80), war (10752 / 10768) or thriller (53) -> dark
 *   other sci-fi films (878), unless action and adventure are both present -> mind
 *   animation (16) or fantasy (14) [incl. romance+fantasy] -> dreamy
 *   comedy (35), family (10751) or romance (10749) -> warm
 *   action (28), adventure (12) or action & adventure (10759) -> wild
 *   plain drama (18) / anything else -> daylight
 * The second parameter is accepted for call-site compatibility and ignored.
 */
export function moodFor(genreIds: readonly number[], _rating?: number | null): Mood {
  void _rating;
  const has = (...ids: number[]) => genreIds.some((g) => ids.includes(g));
  const sciFi = has(878, 10765);
  if (sciFi && has(9648, 53)) return 'mind';
  if (has(37)) return 'wild';
  if (has(27, 80, 10752, 10768, 53)) return 'dark';
  if (has(878) && !(has(28) && has(12))) return 'mind';
  if (has(16, 14)) return 'dreamy';
  if (has(35, 10751, 10749)) return 'warm';
  if (has(28, 12, 10759)) return 'wild';
  return 'daylight';
}

export const MOODS: readonly Mood[] = ['daylight', 'dark', 'wild', 'dreamy', 'mind', 'warm'];

/** Canonical display names for every TMDB genre id (film and TV lists combined). */
export const GENRE_NAME_BY_ID: Record<number, string> = {
  28: 'Action',
  12: 'Adventure',
  10759: 'Action & Adventure',
  16: 'Animation',
  35: 'Comedy',
  80: 'Crime',
  99: 'Documentary',
  18: 'Drama',
  10751: 'Family',
  14: 'Fantasy',
  36: 'History',
  27: 'Horror',
  10402: 'Music',
  9648: 'Mystery',
  10749: 'Romance',
  878: 'Science Fiction',
  10765: 'Sci-Fi & Fantasy',
  10770: 'TV Movie',
  53: 'Thriller',
  10752: 'War',
  10768: 'War & Politics',
  37: 'Western',
  10762: 'Kids',
  10763: 'News',
  10764: 'Reality',
  10766: 'Soap',
  10767: 'Talk',
};

/**
 * Genre ids to discover/check for one media type, mapping between the film
 * and TV genre lists. Returns null when the other type has no equivalent
 * (e.g. Horror/Thriller/Romance/Music/History are film-only genres), in
 * which case that type is simply not discovered for the category — titles
 * are never guessed with a wrong genre.
 */
export function genreIdsForType(genreId: number, type: MediaType): number[] | null {
  const sameBoth = [16, 35, 80, 99, 18, 10751, 9648, 37];
  if (sameBoth.includes(genreId)) return [genreId];
  switch (genreId) {
    case 28:
      return type === 'movie' ? [28] : [10759];
    case 12:
      return type === 'movie' ? [12] : [10759];
    case 10759:
      return type === 'movie' ? [28] : [10759];
    case 14:
      return type === 'movie' ? [14] : [10765];
    case 878:
      return type === 'movie' ? [878] : [10765];
    case 10765:
      return type === 'movie' ? [878, 14] : [10765];
    case 10752:
      return type === 'movie' ? [10752] : [10768];
    case 10768:
      return type === 'movie' ? [10752] : [10768];
    case 10762:
      return type === 'movie' ? [10751] : [10762];
    case 27:
    case 53:
    case 10402:
    case 36:
    case 10749:
    case 10770:
      return type === 'movie' ? [genreId] : null;
    case 10763:
    case 10764:
    case 10766:
    case 10767:
      return type === 'tv' ? [genreId] : null;
    default:
      return null;
  }
}

export function isKnownGenreId(genreId: number): boolean {
  return GENRE_NAME_BY_ID[genreId] !== undefined;
}

/**
 * TMDB `with_genres` values (pipe = OR, comma = AND — this is TMDB's real
 * separator semantics; getting it backwards returns almost nothing) that
 * lead to each mood, per media type. This is THE mapping from moods to
 * discover mixes — when moods become ~24 named moods, update this table
 * (and moodFor) here. Candidates are always re-checked with moodFor().
 */
export const MOOD_GENRE_MIXES: Record<Mood, { movie: readonly string[]; tv: readonly string[] }> = {
  mind: { movie: ['878,9648', '878,53', '878'], tv: ['10765,9648'] },
  dark: { movie: ['27|80|53|10752'], tv: ['80|10768'] },
  wild: { movie: ['28|12|37'], tv: ['10759'] },
  dreamy: { movie: ['16|14'], tv: ['16|10765'] },
  warm: { movie: ['35|10751|10749'], tv: ['35|10751'] },
  daylight: { movie: ['18|36'], tv: ['18'] },
};

/**
 * Vault "ignored" crime level from votes: fewer votes = higher (more ignored).
 * Log-scaled between the vault floor/ceiling so it lands in 50..99, clamped
 * outside. Hindi (hi) TMDB vote counts undercount fame, so its range is
 * scaled down: others 120 -> 99 … 1200 -> 50; Hindi 40 -> 99 … 250 -> 50.
 */
export function ignoredForVotes(votes: number, language?: string | null): number {
  const hindi = language === 'hi';
  const floor = hindi ? 40 : 120;
  const ceiling = hindi ? 250 : 1200;
  const ratio = Math.log10(Math.max(votes, 1) / floor) / Math.log10(ceiling / floor);
  const level = 99 - Math.round(49 * ratio);
  return Math.min(99, Math.max(50, level));
}

const HOME_CACHE_VERSION = 'home-v2';
// Documentary, Music, Kids, News, Reality, Talk, Soap, TV Movie: never listed.
const EXCLUDED_GENRE_IDS = [99, 10402, 10762, 10763, 10764, 10767, 10766, 10770] as const;
const EXCLUDED_GENRE_ID_SET = new Set<number>(EXCLUDED_GENRE_IDS);
const EXCLUDED_GENRES_PARAM = EXCLUDED_GENRE_IDS.join(',');

function galaxyMinVotes(language: string): number {
  if (language === 'en') return 1500;
  if (language === 'hi') return 150;
  return 500; // ja, ko, fr, de, es, it
}

function vaultVoteRange(language: string): { min: number; max: number } {
  return language === 'hi' ? { min: 40, max: 250 } : { min: 120, max: 1200 };
}

// Vault selection is weighted towards these genres (drama a weaker tie-break).
const VAULT_CORE_GENRES = [53, 9648, 80, 878, 10765] as const;

const LANGUAGES = ['hi', 'en', 'ko', 'ja', 'fr', 'de', 'es', 'it'] as const;

const LANGUAGE_NAMES: Record<string, string> = {
  hindi: 'hi',
  english: 'en',
  korean: 'ko',
  japanese: 'ja',
  french: 'fr',
  german: 'de',
  spanish: 'es',
  italian: 'it',
  portuguese: 'pt',
  europe: 'eu',
  european: 'eu',
};

// Genre name -> TMDB genre ids (movie and tv ids differ for a few genres).
const GENRE_NAMES: Record<string, number[]> = {
  action: [28, 10759],
  adventure: [12, 10759],
  animation: [16],
  animated: [16],
  anime: [16],
  cartoon: [16],
  comedy: [35],
  crime: [80],
  documentary: [99],
  documentaries: [99],
  drama: [18],
  dramas: [18],
  family: [10751],
  fantasy: [14],
  history: [36],
  horror: [27],
  music: [10402],
  musical: [10402],
  musicals: [10402],
  mystery: [9648],
  romance: [10749],
  romantic: [10749],
  'science fiction': [878, 10765],
  'sci-fi': [878, 10765],
  scifi: [878, 10765],
  thriller: [53],
  thrillers: [53],
  war: [10752, 10768],
  western: [37],
  kids: [10762],
};

function normalizeTitleText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Children's franchises that should not surface in the home feed by default
// (all ASCII-folded; "Pokémon" folds to "pokemon").
const CHILDRENS_FRANCHISE_PATTERNS = [
  'pokemon',
  'pikachu',
  'paw patrol',
  'peppa pig',
  'bluey',
  'spongebob',
  'sponge bob',
  'cocomelon',
  'teletubbies',
  'blues clues',
  'pj masks',
  'my little pony',
  'dora the explorer',
  'barney and friends',
  'digimon',
  'beyblade',
  'yokai watch',
  'care bears',
  'powerpuff girls',
  'ninjago',
  'bubble guppies',
  'little einsteins',
  'octonauts',
  'hey duggee',
  'masha and the bear',
] as const;

const CHILDRENS_FRANCHISE_RES = CHILDRENS_FRANCHISE_PATTERNS.map(
  (pattern) => new RegExp(`\\b${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`),
);

export function matchedChildrensFranchise(title: string): string | null {
  const normalized = normalizeTitleText(title);
  for (let i = 0; i < CHILDRENS_FRANCHISE_PATTERNS.length; i += 1) {
    if (CHILDRENS_FRANCHISE_RES[i]!.test(normalized)) return CHILDRENS_FRANCHISE_PATTERNS[i]!;
  }
  return null;
}

export function isChildrensFranchiseTitle(title: string): boolean {
  return matchedChildrensFranchise(title) !== null;
}

/** Animated titles aimed at children, or a known children's franchise. */
export function isChildrensAnimatedTitle(card: Pick<TitleCard, 'title' | 'genreIds'>): boolean {
  if (isChildrensFranchiseTitle(card.title)) return true;
  const animated = card.genreIds.includes(16);
  const forKids = card.genreIds.includes(10762) || card.genreIds.includes(10751);
  return animated && forKids;
}

const ANIMATION_WORD_RE = /\b(animation|animated|anime|cartoons?)\b/;
const KIDS_WORD_RE = /\b(kids?|children|childrens|child)\b/;

/**
 * An entry that refers to a specific title. Title entries must never be
 * keyword-matched on the title name: "The Dark Knight" is not a mood, and
 * "Parasite" says nothing until its real TMDB attributes are resolved.
 */
export function isTitleEntry(entry: TasteEntry): boolean {
  return (
    entry.kind === 'loved' ||
    entry.kind === 'not_for_me' ||
    entry.kind === 'seen' ||
    Boolean(entry.titleRef?.trim())
  );
}

export function tasteLikesKidsAnimation(entries: readonly TasteEntry[]): boolean {
  for (const entry of entries) {
    if (isTitleEntry(entry)) continue;
    if (entry.kind !== 'like' && entry.kind !== 'mood') continue;
    const text = normalizeTitleText(entry.value);
    if (ANIMATION_WORD_RE.test(text) && KIDS_WORD_RE.test(text)) return true;
  }
  return false;
}

export function parseTitleRef(
  ref: string | undefined,
): { type: MediaType; id: number } | null {
  if (!ref) return null;
  const m = /^(movie|tv):(\d+)$/.exec(ref.trim());
  if (!m) return null;
  const id = Number(m[2]);
  if (!Number.isInteger(id) || id <= 0) return null;
  return { type: m[1] as MediaType, id };
}

export function normalizeExclusionName(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

function wordIncludes(text: string, phrase: string): boolean {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`).test(text);
}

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

/**
 * Keyword parsing of what the user SAID about taste only (like / dislike /
 * avoid / language / mood). Entries referring to a title (loved, not_for_me,
 * seen, or any entry with a titleRef) are never keyword-matched on the title
 * name — their real attributes are resolved from TMDB details instead.
 */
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
    const text = entry.value.toLowerCase();
    const normalizedText = normalizeTitleText(entry.value);

    if (entry.kind === 'avoid' || entry.kind === 'dislike') {
      if (ANIMATION_WORD_RE.test(normalizedText) && KIDS_WORD_RE.test(normalizedText)) {
        avoidsKidsAnimation = true;
      }
      // Obvious always-avoid values map to TMDB genres; the rest are ignored.
      for (const [name, ids] of Object.entries(GENRE_NAMES)) {
        if (wordIncludes(text, name)) ids.forEach((id) => avoidedGenreIds.add(id));
      }
      continue;
    }
    if (entry.kind !== 'like' && entry.kind !== 'language' && entry.kind !== 'mood') continue;

    if (entry.kind === 'like' || entry.kind === 'mood') {
      if (ANIMATION_WORD_RE.test(normalizedText) && KIDS_WORD_RE.test(normalizedText)) {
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
      for (const mood of ['daylight', 'dark', 'wild', 'dreamy', 'mind', 'warm'] as const) {
        if (wordIncludes(text, mood)) moods.add(mood);
      }
    }
    if (entry.kind === 'mood') {
      for (const mood of ['daylight', 'dark', 'wild', 'dreamy', 'mind', 'warm'] as const) {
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
) => Promise<ResolvedTitleTaste>;

/** How many recent loved/not_for_me titles we resolve per home request. */
export const MAX_RESOLVED_TITLE_REFS = 10;
const TITLE_RESOLVE_CONCURRENCY = 3;
const POSITIVE_GENRE_WEIGHT = 1;
const NEGATIVE_GENRE_WEIGHT = -0.5;

/**
 * Resolve titleRef entries (recent first, capped, low concurrency) through
 * cached TMDB details into genre/language/mood weights. Loved titles add
 * positive genre, language and mood weight; not_for_me adds a smaller
 * negative genre weight only (never language). Seen alone is neutral and is
 * not resolved. A failed lookup is skipped silently.
 */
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

function hashSeed(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(items: readonly T[], seedText: string): T[] {
  const rng = mulberry32(hashSeed(seedText));
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next;
      next += 1;
      try {
        results[index] = { status: 'fulfilled', value: await fn(items[index]!) };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

type FetchSpec = {
  key: string;
  /** Specs sharing a groupKey merge into one selection bucket. */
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
  const cutoffYear = Number(now.toISOString().slice(0, 4)) - 2;
  const page = opts?.page ?? 1;
  const category = opts?.category;
  const specs: FetchSpec[] = [];
  for (const language of LANGUAGES) {
    for (const type of ['movie', 'tv'] as const) {
      const groupKey = `${language}:${type}`;
      // Which with_genres value(s) to discover for this type?
      // - Explicit genre: the mapped ids for this type, or skip the type
      //   entirely when it has no equivalent (never guess wrong genres).
      // - Mood only: the genre mixes that lead to that mood.
      // - Neither: no genre filter (the plain home feed).
      let mixes: { withGenres?: string; withKeywords?: string }[];
      if (category?.genreId != null) {
        const ids = genreIdsForType(category.genreId, type);
        if (!ids) continue;
        mixes = [{ withGenres: ids.join('|') }]; // pipe = OR on TMDB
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
      // Kids (10762) stays excluded upstream unless allowed (galaxy only);
      // an explicitly chosen genre is never excluded upstream.
      const excludedFor = (section: 'galaxy' | 'vault') =>
        EXCLUDED_GENRE_IDS.filter(
          (g) =>
            !(section === 'galaxy' && allowKidsAnimation && g === 10762) &&
            !(genreTargets?.includes(g) ?? false),
        ).join('|'); // pipe = OR: exclude titles with ANY of these genres
      mixes.forEach((mix, mixIndex) => {
        const { withGenres, withKeywords } = mix;
        const mixSuffix = mixes.length > 1 ? `:m${mixIndex}` : '';
        // Galaxy merges two discover flavours per bucket: acclaimed (top-rated)
        // and beloved (popular), both behind solid per-language vote floors.
        // Mood mixes use one flavour per mix to bound the fan-out.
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
                page,
                sortBy: 'popularity.desc',
                limit: 8,
                cacheVersion: HOME_CACHE_VERSION,
              },
            });
          }
        }
        const range = vaultVoteRange(language);
        if (opts?.section !== 'galaxy') specs.push({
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
            // The vault never shows children's titles, whatever the taste;
            // an explicitly chosen genre is still never excluded upstream.
            withoutGenres: excludedFor('vault'),
            // Released at least 2 years ago (primary_release_date.lte for
            // movies, first_air_date.lte for series, via yearTo).
            yearTo: cutoffYear,
            page,
            sortBy: 'vote_average.desc',
            limit: 8,
            cacheVersion: HOME_CACHE_VERSION,
          },
        });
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
  /** Cached TMDB details resolver used to learn real attributes of loved titles. */
  getTitleDetails?: TitleDetailsResolver;
  /** Alias for getTitleDetails. */
  titleDetails?: TitleDetailsResolver;
  /** TMDB keyword search, used to resolve vibe keyword terms to ids. */
  searchKeywords?: (query: string, signal?: AbortSignal) => Promise<readonly TmdbKeyword[]>;
  /** AI/fallback vibe tagger; confirms candidates for ?vibe= fresh rounds. */
  tagVibes?: VibeTagger;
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
  /** Refs already shown this session, oldest first. */
  excludeRefs: readonly string[];
  /** Optional explicit category: a TMDB genre id and/or a mood name and/or a vibe id. */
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

async function buildHomeFeedInternal(
  input: BuildHomeInput,
  mode: InternalMode = {},
): Promise<HomeFeed & { fresh?: FreshHomeFeed }> {
  const now = input.now ?? new Date();
  const dayKey = now.toISOString().slice(0, 10);
  const cutoffYear = Number(dayKey.slice(0, 4)) - 2;
  const prefs = parsePreferences(input.entries);

  // Learn real attributes (genres, language, mood) of loved titles from TMDB
  // details; not_for_me contributes a smaller negative genre weight. This is
  // recomputed every request — only discover/details are cached upstream, so
  // a new reaction is reflected in the very next feed.
  const resolvedWeights = await resolveTitleTasteWeights(
    input.entries,
    input.getTitleDetails ?? input.titleDetails,
    input.signal,
  );
  prefs.genreWeights = resolvedWeights.genreWeights;
  prefs.languageWeights = resolvedWeights.languageWeights;
  prefs.moodWeights = resolvedWeights.moodWeights;

  // Loved / seen / not_for_me titles never appear: exact type+id always, plus
  // normalised name only when the entry had no titleRef.
  const titleExclusionRefs = new Set<string>(input.excludedRefs);
  const titleExclusionNames = new Set<string>(input.excludedNames);
  for (const entry of input.entries) {
    if (entry.kind !== 'loved' && entry.kind !== 'seen' && entry.kind !== 'not_for_me') continue;
    const parsed = parseTitleRef(entry.titleRef);
    if (parsed) {
      titleExclusionRefs.add(`${parsed.type}:${parsed.id}`);
    } else {
      // Missing or malformed ref: treated as absent, so exclude by name.
      titleExclusionNames.add(normalizeExclusionName(entry.value));
    }
  }

  type SelectOpts = { seedKey?: string; recycleRefs?: readonly string[]; category?: HomeCategoryFilter };
  const select = (
    section: 'galaxy' | 'vault',
    buckets: Bucket[],
    taken: Set<string>,
    limit: number,
    selectOpts?: SelectOpts,
  ) => {
    const seedBase = selectOpts?.seedKey ? `${dayKey}:${selectOpts.seedKey}` : dayKey;
    const category = selectOpts?.category;
    const categoryChosen = category != null && (category.genreId != null || category.mood != null);
    const explicitKidsGenre =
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
        // The chosen genre must really be among the title's genres.
        if (!explicitGenreIds || !card.genreIds.some((g) => explicitGenreIds.includes(g))) return false;
      }
      if (category?.mood && moodFor(card.genreIds) !== category.mood) return false;
      if (card.genreIds.some((g) => EXCLUDED_GENRE_ID_SET.has(g))) {
        // An explicitly chosen genre wins over the usual excluded-genre
        // block for that genre. Animated kids titles are allowed in the
        // galaxy only when the taste likes animation for kids (or the user
        // explicitly chose Family/Animation/Kids). Vault: never children.
        const excludedPresent = card.genreIds.filter((g) => EXCLUDED_GENRE_ID_SET.has(g));
        const explicitCovers = excludedPresent.every((g) => explicitGenreIds?.includes(g) ?? false);
        const onlyKidsExcluded = excludedPresent.every((g) => g === 10762);
        const kidsAllowedByTaste =
          prefs.likesKidsAnimation && onlyKidsExcluded && card.genreIds.includes(16);
        if (
          !(
            explicitCovers ||
            (section === 'galaxy' &&
              ((categoryChosen ? explicitKidsGenre : kidsAllowedByTaste) &&
                onlyKidsExcluded &&
                card.genreIds.includes(16)))
          )
        )
          return false;
      }
      if (section === 'vault' && isChildrensAnimatedTitle(card)) return false;
      if (isChildrensAnimatedTitle(card)) {
        if (categoryChosen) {
          if (!(section === 'galaxy' && explicitKidsGenre)) return false;
        } else if (!prefs.likesKidsAnimation) {
          const franchise = matchedChildrensFranchise(card.title);
          if (!franchise || !prefs.likedChildrensFranchises.has(franchise)) return false;
        }
      }
      // An avoided genre is allowed when the user explicitly chose it.
      if (
        card.genreIds.some(
          (g) => prefs.avoidedGenreIds.has(g) && !(explicitGenreIds?.includes(g) ?? false),
        )
      )
        return false;
      if (card.rating === null) return false;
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

    const prepared = buckets
      .filter((b) => b.section === section)
      .map((bucket) => {
        const shuffled = seededShuffle(
          bucket.items.filter((card) => eligible(bucket, card)),
          `${seedBase}:${bucket.key}`,
        );
        const score = (card: TitleCard) => {
          let s = 0;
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
          if (section === 'vault') {
            if (card.genreIds.some((g) => (VAULT_CORE_GENRES as readonly number[]).includes(g))) s += 2;
            else if (card.genreIds.includes(18)) s += 1;
          }
          return s;
        };
        // Stable sort keeps the seeded shuffle within equal preference scores.
        const items = shuffled
          .map((card, index) => ({ card, index, s: score(card) }))
          .sort((a, b) => b.s - a.s || a.index - b.index)
          .map((x) => x.card);
        return { bucket, items };
      });

    // Deterministic bucket order, preferred languages first; preferred buckets
    // get double weight in the rotation so they gently take a larger share.
    // Preferred = spoken language taste plus languages of loved titles.
    const preferredLanguages = new Set<string>(prefs.languages);
    for (const [lang, weight] of prefs.languageWeights) {
      if (weight > 0) preferredLanguages.add(lang);
    }
    const ordered = seededShuffle(prepared, `${seedBase}:order:${section}`).sort((a, b) => {
      const ap = preferredLanguages.has(a.bucket.language) ? 0 : 1;
      const bp = preferredLanguages.has(b.bucket.language) ? 0 : 1;
      return ap - bp;
    });
    const rotation = ordered.flatMap((entry) => (preferredLanguages.has(entry.bucket.language) ? [entry, entry] : [entry]));

    // Flatten the round-robin into one sequence, then pick from it. Galaxy
    // targets ~40% series (10 of 24) on the first pass and caps animation at
    // 3 (vault: 2); a second pass relaxes only the series quota so a thin
    // pool for one type cannot leave the list short.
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

    // Fresh-feed recycling: shown refs are allowed again only after every
    // unshown candidate, oldest shown first (deduped by ref).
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

    // Balance (galaxy only): learned taste shifts the mix but never takes it
    // over. Caps are relative to the number of picks we can actually make;
    // a reserve of picks stays outside the learned taste when such picks exist.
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
    // Balance caps count against the real galaxy size: the number of picks
    // we can actually make, min(limit, eligible candidates). Picking runs in
    // a fixed stepwise sequence of passes — caps are relaxed only when the
    // earlier passes cannot fill the feed — so a thin pool still returns its
    // candidates instead of a nearly empty feed. No unbounded loops.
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
      /** 'target' caps vs real size, 'limit' caps vs intended size, or none. */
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
        // A chosen category wins over the 40% mood cap.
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
        // Raw TMDB overviews can spoil and must never reach the browser.
        overview: '',
        mood,
        ignored: section === 'vault' ? ignoredForVotes(card.votes, entry.bucket.language) : null,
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

  // The TMDB client caches every discover URL for 6 hours; here we fan out in
  // parallel with a small concurrency limit and keep whatever succeeds.
  const explicitKidsGenre =
    mode.view === 'galaxy' &&
    mode.category?.genreId != null &&
    [10751, 16, 10762].includes(mode.category.genreId);
  // Resolve vibe keyword terms to TMDB keyword ids (exact name matches only).
  let vibeKeywords: string | undefined;
  if (mode.category?.vibe && input.searchKeywords) {
    const terms = VIBE_KEYWORD_TERMS[mode.category.vibe] ?? [];
    const fold = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
    const settledTerms = await mapWithConcurrency(terms, 3, (term) =>
      input.searchKeywords!(term, input.signal),
    );
    const ids: number[] = [];
    terms.forEach((term, i) => {
      const result = settledTerms[i];
      if (result?.status !== 'fulfilled') return;
      const hit = result.value.find((k) => fold(k.name) === fold(term));
      if (hit && !ids.includes(hit.id)) ids.push(hit.id);
    });
    if (ids.length > 0) vibeKeywords = ids.join('|');
  }
  const specs = fetchSpecs(now, prefs.likesKidsAnimation || explicitKidsGenre, {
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
  const buckets: Bucket[] = [...bucketMap.values()];

  // Vibe rounds: candidates (discovered by keyword/genre) must be CONFIRMED
  // by tags — lead vibe, or a supporting vibe with strength >= 0.5.
  if (mode.view && mode.category?.vibe && input.tagVibes) {
    const vibe = mode.category.vibe;
    const sectionBuckets = buckets.filter((b) => b.section === mode.view);
    const candidates: TitleCard[] = [];
    const candidateRefs = new Set<string>();
    const pointers = new Map<Bucket, number>(sectionBuckets.map((b) => [b, 0]));
    let progressed = true;
    while (progressed && candidates.length < 80) {
      progressed = false;
      for (const bucket of sectionBuckets) {
        const idx = pointers.get(bucket) ?? 0;
        if (idx >= bucket.items.length) continue;
        pointers.set(bucket, idx + 1);
        progressed = true;
        const card = bucket.items[idx]!;
        const ref = `${card.type}:${card.id}`;
        if (!candidateRefs.has(ref)) {
          candidateRefs.add(ref);
          candidates.push(card);
          if (candidates.length >= 80) break;
        }
      }
    }
    try {
      const tags = await input.tagVibes(candidates, input.signal);
      const confirmed = (card: TitleCard) => {
        const tag = tags.get(`${card.type}:${card.id}`);
        return (
          tag != null &&
          (tag.lead === vibe || tag.supporting.some((s) => s.id === vibe && s.strength >= 0.5))
        );
      };
      for (const bucket of buckets) {
        if (bucket.section === mode.view) bucket.items = bucket.items.filter(confirmed);
      }
    } catch {
      // Tagger failure: keep the keyword/genre-discovered candidates.
    }
  }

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

    // Both genre+mood: if fewer than 8 titles match both, fill with genre
    // matches (mood relaxed) behind the exact matches.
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
    // Pool ran dry: allow shown refs again, oldest first (after all unshown).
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

/**
 * One fresh round for the spinning sphere: deeper TMDB page by round, same
 * taste weighting/quality/caps as /api/home, shown refs excluded while
 * enough other candidates exist (oldest recycled first when the pool dries).
 */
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
