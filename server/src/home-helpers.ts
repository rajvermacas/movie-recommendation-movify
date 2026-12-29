import type { TasteEntry } from './memory.ts';
import type { MediaType, TitleCard } from './tools/tmdb.ts';

export type Mood = 'daylight' | 'dark' | 'wild' | 'dreamy' | 'mind' | 'warm';

export type BecauseRef = {
  type: MediaType;
  id: number;
  title: string;
};

export type HomeTitle = TitleCard & {
  mood: Mood;
  ignored: number | null;
  because: BecauseRef | null;
};

export type HomeFeed = {
  galaxy: HomeTitle[];
  vault: HomeTitle[];
  personalised: boolean;
};

/**
 * One small pure mood function, shared by /api/home and /api/title.
 * Priority order (first match wins); rating never changes the result.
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
 * Log-scaled between the vault floor/ceiling so it lands in 50..99.
 */
export function ignoredForVotes(votes: number, language?: string | null): number {
  const hindi = language === 'hi';
  const floor = hindi ? 40 : 120;
  const ceiling = hindi ? 250 : 1200;
  const ratio = Math.log10(Math.max(votes, 1) / floor) / Math.log10(ceiling / floor);
  const level = 99 - Math.round(49 * ratio);
  return Math.min(99, Math.max(50, level));
}

// Documentary, Music, Kids, News, Reality, Talk, Soap, TV Movie: never listed.
export const EXCLUDED_GENRE_IDS = [99, 10402, 10762, 10763, 10764, 10767, 10766, 10770] as const;
export const EXCLUDED_GENRE_ID_SET = new Set<number>(EXCLUDED_GENRE_IDS);

export function galaxyMinVotes(language: string | null | undefined): number {
  if (language === 'en') return 1500;
  if (language === 'hi') return 150;
  return 500;
}

export function vaultVoteRange(language: string | null | undefined): { min: number; max: number } {
  return language === 'hi' ? { min: 40, max: 250 } : { min: 120, max: 1200 };
}

export const VAULT_CORE_GENRES = [53, 9648, 80, 878, 10765] as const;
export const LANGUAGES = ['hi', 'en', 'ko', 'ja', 'fr', 'de', 'es', 'it'] as const;

export const LANGUAGE_NAMES: Record<string, string> = {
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

export const GENRE_NAMES: Record<string, number[]> = {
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

export function normalizeTitleText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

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

export function isChildrensAnimatedTitle(card: Pick<TitleCard, 'title' | 'genreIds'>): boolean {
  if (isChildrensFranchiseTitle(card.title)) return true;
  const animated = card.genreIds.includes(16);
  const forKids = card.genreIds.includes(10762) || card.genreIds.includes(10751);
  return animated && forKids;
}

const ANIMATION_WORD_RE = /\b(animation|animated|anime|cartoons?)\b/;
const KIDS_WORD_RE = /\b(kids?|children|childrens|child)\b/;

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

export function parseTitleRef(ref: string | undefined): { type: MediaType; id: number } | null {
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

export function wordIncludes(text: string, phrase: string): boolean {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`).test(text);
}

export function hashSeed(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededShuffle<T>(items: readonly T[], seedText: string): T[] {
  const rng = mulberry32(hashSeed(seedText));
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export async function mapWithConcurrency<T, R>(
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
