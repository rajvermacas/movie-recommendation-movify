import { UpstreamError } from './http.ts';
import type { TasteEntry } from './memory.ts';
import type { DiscoverParams, MediaType, TitleCard } from './tools/tmdb.ts';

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
 *   horror (27), crime (80), war (10752 / 10768) or thriller (53) -> dark
 *   action (28), adventure (12) or action & adventure (10759) -> wild
 *   animation (16) or fantasy (14) [incl. romance+fantasy] -> dreamy
 *   comedy (35), family (10751) or romance (10749) -> warm
 *   plain drama (18) / anything else -> daylight
 * The second parameter is accepted for call-site compatibility and ignored.
 */
export function moodFor(genreIds: readonly number[], _rating?: number | null): Mood {
  void _rating;
  const has = (...ids: number[]) => genreIds.some((g) => ids.includes(g));
  const sciFi = has(878, 10765);
  if (sciFi && has(9648, 53)) return 'mind';
  if (has(27, 80, 10752, 10768, 53)) return 'dark';
  if (has(28, 12, 10759)) return 'wild';
  if (has(16, 14)) return 'dreamy';
  if (has(35, 10751, 10749)) return 'warm';
  return 'daylight';
}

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

export function tasteLikesKidsAnimation(entries: readonly TasteEntry[]): boolean {
  for (const entry of entries) {
    if (entry.kind === 'avoid') continue;
    if (entry.kind !== 'like' && entry.kind !== 'loved' && entry.kind !== 'mood') continue;
    const text = normalizeTitleText(entry.value);
    if (ANIMATION_WORD_RE.test(text) && KIDS_WORD_RE.test(text)) return true;
  }
  return false;
}

function wordIncludes(text: string, phrase: string): boolean {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`).test(text);
}

function parsePreferences(entries: readonly TasteEntry[]) {
  const languages = new Set<string>();
  const genreIds = new Set<number>();
  const moods = new Set<Mood>();
  const avoidedGenreIds = new Set<number>();
  let likesKidsAnimation = false;
  let avoidsKidsAnimation = false;
  const likedChildrensFranchises = new Set<string>();

  for (const entry of entries) {
    const text = entry.value.toLowerCase();
    const normalizedText = normalizeTitleText(entry.value);
    if (entry.kind === 'avoid') {
      if (ANIMATION_WORD_RE.test(normalizedText) && KIDS_WORD_RE.test(normalizedText)) {
        avoidsKidsAnimation = true;
      }
      // Obvious always-avoid values map to TMDB genres; the rest are ignored.
      for (const [name, ids] of Object.entries(GENRE_NAMES)) {
        if (wordIncludes(text, name)) ids.forEach((id) => avoidedGenreIds.add(id));
      }
      continue;
    }
    const positive = entry.kind === 'language' || entry.kind === 'like' || entry.kind === 'loved' || entry.kind === 'mood';
    if (!positive) continue;
    if (entry.kind === 'like' || entry.kind === 'loved' || entry.kind === 'mood') {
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
    if (entry.kind === 'like' || entry.kind === 'loved') {
      for (const [name, ids] of Object.entries(GENRE_NAMES)) {
        if (wordIncludes(text, name)) ids.forEach((id) => genreIds.add(id));
      }
    }
    for (const mood of ['daylight', 'dark', 'wild', 'dreamy', 'mind', 'warm'] as const) {
      if (entry.kind === 'mood' ? wordIncludes(text, mood) : wordIncludes(text, mood)) moods.add(mood);
    }
  }
  return {
    languages,
    genreIds,
    moods,
    avoidedGenreIds,
    likesKidsAnimation: likesKidsAnimation && !avoidsKidsAnimation,
    likedChildrensFranchises,
  };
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

function fetchSpecs(now: Date, allowKidsAnimation = false): FetchSpec[] {
  const cutoffYear = Number(now.toISOString().slice(0, 4)) - 2;
  // Kids (10762) stays excluded upstream unless the taste vault likes animation for kids.
  const excludedGenresParam = allowKidsAnimation
    ? EXCLUDED_GENRE_IDS.filter((id) => id !== 10762).join(',')
    : EXCLUDED_GENRES_PARAM;
  const specs: FetchSpec[] = [];
  for (const language of LANGUAGES) {
    for (const type of ['movie', 'tv'] as const) {
      const groupKey = `${language}:${type}`;
      // Galaxy merges two discover flavours per bucket: acclaimed (top-rated)
      // and beloved (popular), both behind solid per-language vote floors.
      specs.push(
        {
          key: `galaxy-acclaimed:${groupKey}`,
          groupKey,
          language,
          type,
          section: 'galaxy',
          params: {
            type,
            originalLanguage: language,
            minRating: 7.5,
            minVotes: galaxyMinVotes(language),
            withoutGenres: excludedGenresParam,
            sortBy: 'vote_average.desc',
            limit: 8,
            cacheVersion: HOME_CACHE_VERSION,
          },
        },
        {
          key: `galaxy-popular:${groupKey}`,
          groupKey,
          language,
          type,
          section: 'galaxy',
          params: {
            type,
            originalLanguage: language,
            minRating: 7.0,
            minVotes: galaxyMinVotes(language),
            withoutGenres: excludedGenresParam,
            sortBy: 'popularity.desc',
            limit: 8,
            cacheVersion: HOME_CACHE_VERSION,
          },
        },
      );
      const range = vaultVoteRange(language);
      specs.push({
        key: `vault:${groupKey}`,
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
          withoutGenres: excludedGenresParam,
          // Released at least 2 years ago (primary_release_date.lte for
          // movies, first_air_date.lte for series, via yearTo).
          yearTo: cutoffYear,
          sortBy: 'vote_average.desc',
          limit: 8,
          cacheVersion: HOME_CACHE_VERSION,
        },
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
  signal?: AbortSignal;
  now?: Date;
};

export async function buildHomeFeed(input: BuildHomeInput): Promise<HomeFeed> {
  const now = input.now ?? new Date();
  const dayKey = now.toISOString().slice(0, 10);
  const cutoffYear = Number(dayKey.slice(0, 4)) - 2;
  const prefs = parsePreferences(input.entries);

  const select = (section: 'galaxy' | 'vault', buckets: Bucket[], taken: Set<string>, limit: number) => {
    const eligible = (bucket: Bucket, card: TitleCard) => {
      if (!card.posterUrl) return false;
      const ref = `${card.type}:${card.id}`;
      if (input.excludedRefs.has(ref) || taken.has(ref)) return false;
      const name = card.title.trim().toLowerCase().replace(/\s+/g, ' ');
      if (input.excludedNames.has(name)) return false;
      if (card.genreIds.some((g) => EXCLUDED_GENRE_ID_SET.has(g))) {
        // Animated kids titles are allowed only when the vault likes animation for kids.
        const onlyKidsExcluded = card.genreIds
          .filter((g) => EXCLUDED_GENRE_ID_SET.has(g))
          .every((g) => g === 10762);
        if (!(prefs.likesKidsAnimation && onlyKidsExcluded && card.genreIds.includes(16))) return false;
      }
      if (isChildrensAnimatedTitle(card) && !prefs.likesKidsAnimation) {
        const franchise = matchedChildrensFranchise(card.title);
        if (!franchise || !prefs.likedChildrensFranchises.has(franchise)) return false;
      }
      if (card.genreIds.some((g) => prefs.avoidedGenreIds.has(g))) return false;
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
          `${dayKey}:${bucket.key}`,
        );
        const score = (card: TitleCard) => {
          let s = 0;
          if (prefs.languages.has(bucket.language) || (card.language && prefs.languages.has(card.language))) s += 2;
          if (card.genreIds.some((g) => prefs.genreIds.has(g))) s += 1.5;
          if (prefs.moods.has(moodFor(card.genreIds))) s += 1;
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
    const ordered = seededShuffle(prepared, `${dayKey}:order:${section}`).sort((a, b) => {
      const ap = prefs.languages.has(a.bucket.language) ? 0 : 1;
      const bp = prefs.languages.has(b.bucket.language) ? 0 : 1;
      return ap - bp;
    });
    const rotation = ordered.flatMap((entry) => (prefs.languages.has(entry.bucket.language) ? [entry, entry] : [entry]));

    // Flatten the round-robin into one sequence, then pick from it. Galaxy
    // targets ~40% series (10 of 24) on the first pass and caps animation at
    // 3 (vault: 2); a second pass relaxes only the series quota so a thin
    // pool for one type cannot leave the list short.
    type PreparedEntry = (typeof prepared)[number];
    const sequence: Array<{ entry: PreparedEntry; card: TitleCard }> = [];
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

    const picked: HomeTitle[] = [];
    const seen = new Set<string>(taken);
    let matchedPreference = false;
    const maxAnimated = section === 'galaxy' ? 3 : 2;
    let animatedCount = 0;
    const tvTarget = section === 'galaxy' ? Math.round(limit * 0.4) : null;
    const movieTarget = tvTarget !== null ? limit - tvTarget : null;
    const typeCounts: Record<MediaType, number> = { movie: 0, tv: 0 };

    const tryPick = (entry: PreparedEntry, card: TitleCard, enforceTypeQuota: boolean): boolean => {
      const ref = `${card.type}:${card.id}`;
      if (seen.has(ref)) return false;
      const animated = card.genreIds.includes(16);
      if (animated && animatedCount >= maxAnimated) return false;
      if (enforceTypeQuota && tvTarget !== null && movieTarget !== null) {
        const cap = card.type === 'tv' ? tvTarget : movieTarget;
        if (typeCounts[card.type] >= cap) return false;
      }
      seen.add(ref);
      typeCounts[card.type] += 1;
      if (animated) animatedCount += 1;
      const mood = moodFor(card.genreIds);
      if (
        prefs.languages.has(entry.bucket.language) ||
        (card.language ? prefs.languages.has(card.language) : false) ||
        card.genreIds.some((g) => prefs.genreIds.has(g)) ||
        prefs.moods.has(mood)
      ) {
        matchedPreference = true;
      }
      picked.push({
        ...card,
        mood,
        ignored: section === 'vault' ? ignoredForVotes(card.votes, entry.bucket.language) : null,
      });
      return true;
    };

    for (const { entry, card } of sequence) {
      if (picked.length >= limit) break;
      tryPick(entry, card, true);
    }
    if (picked.length < limit) {
      for (const { entry, card } of sequence) {
        if (picked.length >= limit) break;
        tryPick(entry, card, false);
      }
    }
    return { picked, seen, matchedPreference };
  };

  // The TMDB client caches every discover URL for 6 hours; here we fan out in
  // parallel with a small concurrency limit and keep whatever succeeds.
  const specs = fetchSpecs(now, prefs.likesKidsAnimation);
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

  const galaxyResult = select('galaxy', buckets, new Set(), 24);
  const vaultResult = select('vault', buckets, galaxyResult.seen, 14);

  return {
    galaxy: galaxyResult.picked,
    vault: vaultResult.picked,
    personalised: galaxyResult.matchedPreference || vaultResult.matchedPreference,
  };
}
