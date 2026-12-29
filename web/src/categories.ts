import type { FreshResponse, HomeTitle, MediaType, MoodName } from './types';

export type BecauseRef = {
  type: MediaType;
  id: number;
  title: string;
};

export type VibeMood = {
  brightness: number;
  warmth: number;
  tension: number;
  energy: number;
  wonder: number;
};

export type TitleVibes = {
  lead: string;
  supporting: Array<{ id: string; strength: number }>;
  mood: VibeMood;
  source: 'ai' | 'fallback';
};

export type VibeListItem = {
  id: string;
  label: string;
  definition: string;
  examples: string[];
};

export type HomeTitleWithExtras = HomeTitle & {
  because?: BecauseRef | null;
};

export type FreshCategoryOutput = {
  genre: { id: number; name: string } | null;
  mood: string | null;
  vibe: string | null;
};

export type FreshCategoryResponse = FreshResponse & {
  category?: FreshCategoryOutput;
  relaxed?: boolean;
};

export type CategoryFilter = {
  genreId?: number | null;
  genreName?: string | null;
  vibeId?: string | null;
  vibeLabel?: string | null;
  mood?: MoodName | null;
};

export type GenreOption = {
  id: number;
  name: string;
};

export const GENRE_OPTIONS: readonly GenreOption[] = [
  { id: 28, name: 'Action' },
  { id: 12, name: 'Adventure' },
  { id: 16, name: 'Animation' },
  { id: 35, name: 'Comedy' },
  { id: 80, name: 'Crime' },
  { id: 18, name: 'Drama' },
  { id: 10751, name: 'Family' },
  { id: 14, name: 'Fantasy' },
  { id: 36, name: 'History' },
  { id: 27, name: 'Horror' },
  { id: 9648, name: 'Mystery' },
  { id: 10749, name: 'Romance' },
  { id: 878, name: 'Science Fiction' },
  { id: 53, name: 'Thriller' },
  { id: 10752, name: 'War' },
  { id: 37, name: 'Western' },
];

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

const GENRE_ID_BY_NAME: Record<string, number> = Object.fromEntries(
  Object.entries(GENRE_NAME_BY_ID).map(([id, name]) => [name.toLowerCase(), Number(id)]),
);

export function resolveGenreId(name: string): number | null {
  const key = name.trim().toLowerCase();
  if (key in GENRE_ID_BY_NAME) return GENRE_ID_BY_NAME[key];
  if (key === 'sci-fi') return 878;
  return null;
}

export function formatVibeLabel(id: string): string {
  if (id === 'retro-80s') return 'Retro 80s';
  return id
    .split('-')
    .map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}

export function hasActiveCategory(filter: CategoryFilter | null | undefined): boolean {
  return Boolean(filter && (filter.genreId != null || filter.vibeId || filter.mood));
}

export function formatCategoryLabel(filter: CategoryFilter): string {
  const parts: string[] = [];
  if (filter.vibeId) {
    parts.push(filter.vibeLabel || formatVibeLabel(filter.vibeId));
  }
  if (filter.genreId != null) {
    parts.push(filter.genreName || GENRE_NAME_BY_ID[filter.genreId] || `Genre ${filter.genreId}`);
  }
  if (filter.mood && parts.length === 0) {
    parts.push(filter.mood);
  }
  return parts.join(' · ') || 'Category';
}

export function categoryStateToken(filter: CategoryFilter): string {
  const label = formatCategoryLabel(filter);
  return label.length <= 40 ? label : label.slice(0, 40).trimEnd();
}

export type VibeGroupDef = {
  title: string;
  ids: readonly string[];
};

export const VIBE_GROUPS: readonly VibeGroupDef[] = [
  {
    title: 'Dark & tense',
    ids: [
      'crime',
      'organized-crime',
      'neon-noir',
      'heist',
      'revenge',
      'spy',
      'courtroom',
      'political',
      'prison',
      'paranoia',
      'obsession',
      'cat-and-mouse',
      'serial-killer',
      'claustrophobic',
      'slow-burn',
      'survival',
      'supernatural',
      'folk-horror',
      'slasher',
      'gothic',
      'body-horror',
      'dystopian',
      'post-apocalyptic',
      'small-town-secrets',
      'winter',
      'deep-sea',
    ],
  },
  {
    title: 'Mind & wonder',
    ids: [
      'mystery',
      'mind-bending',
      'mind-blowing',
      'psychological',
      'space',
      'time-travel',
      'cyberpunk',
      'hypnotic',
      'dreamlike',
      'absurd',
      'dark-comedy',
      'satire',
    ],
  },
  {
    title: 'Energy & scale',
    ids: [
      'wild',
      'epic',
      'adrenaline',
      'chaotic',
      'swagger',
      'martial-arts',
      'sports',
      'underdog',
      'masala',
      'party',
      'mythic',
      'retro-80s',
    ],
  },
  {
    title: 'Heart & warmth',
    ids: [
      'romantic',
      'love',
      'forbidden-love',
      'sexy',
      'feel-good',
      'cosy-rainy-day',
      'healing',
      'friendship',
      'family-bonds',
      'inspiring',
      'coming-of-age',
      'road-trip',
      'nostalgic',
      'whimsical',
      'bittersweet',
      'heartbreak',
      'loneliness',
      'tearjerker',
    ],
  },
];
