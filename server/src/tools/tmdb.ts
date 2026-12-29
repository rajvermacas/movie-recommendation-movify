import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import { cacheGet, cacheSet } from '../db.ts';
import { fetchJson, UpstreamError } from '../http.ts';

const TMDB_HOST = 'api.themoviedb.org';
const TMDB_BASE = 'https://api.themoviedb.org/3';
const IMAGE_POSTER_BASE = 'https://image.tmdb.org/t/p/w500';
const IMAGE_BACKDROP_BASE = 'https://image.tmdb.org/t/p/w1280';
const IMAGE_PROFILE_BASE = 'https://image.tmdb.org/t/p/w185';
const TTL_MS = 6 * 60 * 60 * 1000;
const REC_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type MediaType = 'movie' | 'tv';

export type TitleCard = {
  id: number;
  type: MediaType;
  title: string;
  year: string | null;
  releaseDate?: string | null;
  overview: string;
  posterUrl: string | null;
  backdropUrl: string | null;
  rating: number | null;
  votes: number;
  language: string | null;
  genreIds: number[];
};

export type PersonCredit = {
  id: number;
  type: MediaType;
  title: string;
  year: string | null;
  role: string;
  posterUrl: string | null;
  rating: number | null;
  votes: number;
};

export type CastMember = {
  id: number;
  name: string;
  character: string;
  profileUrl: string | null;
};

export type CrewMember = {
  id: number;
  name: string;
  job: string;
  department: string;
  profileUrl: string | null;
};

export type WatchProvidersIN = {
  link: string | null;
  flatrate: string[];
  rent: string[];
  buy: string[];
};

export type TitleDetails = TitleCard & {
  imdbId: string | null;
  runtimeMinutes: number | null;
  seasons: number | null;
  genres: string[];
  keywords: string[];
  cast: CastMember[];
  directors: CrewMember[];
  watchProvidersIN: WatchProvidersIN;
};

export type PersonDetails = {
  id: number;
  name: string;
  biography: string;
  knownForDepartment: string | null;
  birthday: string | null;
  profileUrl: string | null;
  credits: PersonCredit[];
};

const rawSearchItemSchema = z.object({
  id: z.number().int().positive(),
  media_type: z.string().optional(),
  title: z.string().optional(),
  name: z.string().optional(),
  release_date: z.string().nullable().optional(),
  first_air_date: z.string().nullable().optional(),
  overview: z.string().nullable().optional(),
  poster_path: z.string().nullable().optional(),
  backdrop_path: z.string().nullable().optional(),
  vote_average: z.number().nullable().optional(),
  vote_count: z.number().nullable().optional(),
  original_language: z.string().nullable().optional(),
  genre_ids: z.array(z.number().int()).optional(),
});

const searchResponseSchema = z.object({
  results: z.array(rawSearchItemSchema).default([]),
});

const keywordSearchResponseSchema = z.object({
  results: z
    .array(z.object({ id: z.number().int().positive(), name: z.string() }))
    .default([]),
});

export type TmdbKeyword = { id: number; name: string };

const personSearchResponseSchema = z.object({
  results: z
    .array(
      z.object({
        id: z.number().int().positive(),
        name: z.string(),
        known_for_department: z.string().nullable().optional(),
        profile_path: z.string().nullable().optional(),
        popularity: z.number().nullable().optional(),
      }),
    )
    .default([]),
});

export type PersonSearchResult = {
  id: number;
  name: string;
  knownForDepartment: string | null;
  profileUrl: string | null;
  popularity: number;
};

const providerItemSchema = z.object({
  provider_name: z.string(),
});

const rawDetailsSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().optional(),
  name: z.string().optional(),
  release_date: z.string().nullable().optional(),
  first_air_date: z.string().nullable().optional(),
  overview: z.string().nullable().optional(),
  poster_path: z.string().nullable().optional(),
  backdrop_path: z.string().nullable().optional(),
  vote_average: z.number().nullable().optional(),
  vote_count: z.number().nullable().optional(),
  original_language: z.string().nullable().optional(),
  imdb_id: z.string().nullable().optional(),
  external_ids: z.object({ imdb_id: z.string().nullable().optional() }).optional(),
  runtime: z.number().nullable().optional(),
  episode_run_time: z.array(z.number()).optional(),
  number_of_seasons: z.number().nullable().optional(),
  created_by: z
    .array(
      z.object({
        id: z.number().int().positive(),
        name: z.string(),
        profile_path: z.string().nullable().optional(),
      }),
    )
    .default([]),
  genres: z.array(z.object({ id: z.number().int(), name: z.string() })).default([]),
  // Movie details: {keywords:[{name}]}; TV details: {results:[{name}]}
  keywords: z
    .object({
      keywords: z.array(z.object({ name: z.string() })).optional(),
      results: z.array(z.object({ name: z.string() })).optional(),
    })
    .optional(),
  credits: z
    .object({
      cast: z
        .array(
          z.object({
            id: z.number().int().positive(),
            name: z.string(),
            character: z.string().optional(),
            profile_path: z.string().nullable().optional(),
          }),
        )
        .default([]),
      crew: z
        .array(
          z.object({
            id: z.number().int().positive(),
            name: z.string(),
            job: z.string().optional(),
            department: z.string().optional(),
            profile_path: z.string().nullable().optional(),
          }),
        )
        .default([]),
    })
    .optional(),
  'watch/providers': z
    .object({
      results: z
        .record(
          z.string(),
          z.object({
            link: z.string().optional(),
            flatrate: z.array(providerItemSchema).optional(),
            rent: z.array(providerItemSchema).optional(),
            buy: z.array(providerItemSchema).optional(),
          }),
        )
        .optional(),
    })
    .optional(),
});

const rawPersonSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  biography: z.string().nullable().optional(),
  known_for_department: z.string().nullable().optional(),
  birthday: z.string().nullable().optional(),
  profile_path: z.string().nullable().optional(),
  combined_credits: z
    .object({
      cast: z
        .array(
          z.object({
            id: z.number().int().positive(),
            media_type: z.enum(['movie', 'tv']),
            title: z.string().optional(),
            name: z.string().optional(),
            character: z.string().optional(),
            release_date: z.string().nullable().optional(),
            first_air_date: z.string().nullable().optional(),
            poster_path: z.string().nullable().optional(),
            backdrop_path: z.string().nullable().optional(),
            overview: z.string().nullable().optional(),
            original_language: z.string().nullable().optional(),
            genre_ids: z.array(z.number().int()).optional(),
            vote_average: z.number().nullable().optional(),
            vote_count: z.number().nullable().optional(),
          }),
        )
        .default([]),
      crew: z
        .array(
          z.object({
            id: z.number().int().positive(),
            media_type: z.enum(['movie', 'tv']),
            title: z.string().optional(),
            name: z.string().optional(),
            job: z.string().optional(),
            release_date: z.string().nullable().optional(),
            first_air_date: z.string().nullable().optional(),
            poster_path: z.string().nullable().optional(),
            backdrop_path: z.string().nullable().optional(),
            overview: z.string().nullable().optional(),
            original_language: z.string().nullable().optional(),
            genre_ids: z.array(z.number().int()).optional(),
            vote_average: z.number().nullable().optional(),
            vote_count: z.number().nullable().optional(),
          }),
        )
        .default([]),
    })
    .optional(),
});

function yearFromDate(dateStr: string | null | undefined): string | null {
  if (!dateStr || dateStr.length < 4) return null;
  const year = dateStr.slice(0, 4);
  return /^\d{4}$/.test(year) ? year : null;
}

function img(base: string, path: string | null | undefined): string | null {
  if (!path || !path.startsWith('/')) return null;
  return `${base}${path}`;
}

function isoDateOrNull(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  const trimmed = dateStr.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

function toCard(raw: z.infer<typeof rawSearchItemSchema>, forcedType?: MediaType): TitleCard | null {
  const type = forcedType ?? (raw.media_type === 'movie' || raw.media_type === 'tv' ? raw.media_type : null);
  if (!type) return null;
  const title = (type === 'movie' ? raw.title : raw.name) ?? raw.title ?? raw.name;
  if (!title) return null;
  const rawDate = raw.release_date ?? raw.first_air_date;
  return {
    id: raw.id,
    type,
    title,
    year: yearFromDate(rawDate),
    releaseDate: isoDateOrNull(rawDate),
    overview: (raw.overview ?? '').slice(0, 600),
    posterUrl: img(IMAGE_POSTER_BASE, raw.poster_path),
    backdropUrl: img(IMAGE_BACKDROP_BASE, raw.backdrop_path),
    rating: typeof raw.vote_average === 'number' && raw.vote_average > 0 ? Math.round(raw.vote_average * 10) / 10 : null,
    votes: Math.max(0, Math.round(raw.vote_count ?? 0)),
    language: raw.original_language ?? null,
    genreIds: raw.genre_ids ?? [],
  };
}

export type TmdbClientOptions = {
  apiToken: string | undefined;
  db: DatabaseSync;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export type DiscoverParams = {
  type: MediaType;
  minRating?: number;
  minVotes?: number;
  maxVotes?: number;
  withGenres?: string | number | readonly (string | number)[];
  withoutGenres?: string | number | readonly (string | number)[];
  /** TMDB keyword ids, comma = AND / pipe = OR (same semantics as genres). */
  withKeywords?: string;
  /** TMDB person ids (cast/crew), comma = AND / pipe = OR. */
  withPeople?: string;
  originalLanguage?: string;
  yearFrom?: number;
  yearTo?: number;
  /** ISO YYYY-MM-DD lower bound for primary_release_date (movie) / first_air_date (tv); overrides yearFrom. */
  dateFrom?: string;
  /** ISO YYYY-MM-DD upper bound for primary_release_date (movie) / first_air_date (tv); overrides yearTo. */
  dateTo?: string;
  /** Cache-key namespace only (never sent upstream), e.g. to version home discover lists. */
  cacheVersion?: string;
  sortBy?: string;
  limit?: number;
  /** TMDB discover page (1-based, max 500). Defaults to 1. */
  page?: number;
};

/** A model-supplied discover argument that cannot be sent to TMDB safely. */
export class InvalidTmdbParamsError extends UpstreamError {
  readonly field: string;
  constructor(message: string, field = 'discover') {
    super(message, 'invalid_response', 400);
    this.name = 'InvalidTmdbParamsError';
    this.field = field;
  }
}

const MOVIE_GENRE_BY_NAME: Record<string, number> = {
  action: 28,
  'action and adventure': 28,
  adventure: 12,
  animation: 16,
  animated: 16,
  anime: 16,
  cartoon: 16,
  comedy: 35,
  crime: 80,
  documentary: 99,
  documentaries: 99,
  drama: 18,
  dramas: 18,
  family: 10751,
  fantasy: 14,
  history: 36,
  horror: 27,
  music: 10402,
  musical: 10402,
  mystery: 9648,
  romance: 10749,
  romantic: 10749,
  'science fiction': 878,
  'sci-fi and fantasy': 878,
  'sci-fi': 878,
  scifi: 878,
  thriller: 53,
  thrillers: 53,
  'tv movie': 10770,
  war: 10752,
  western: 37,
};

const TV_GENRE_BY_NAME: Record<string, number> = {
  action: 10759,
  'action and adventure': 10759,
  adventure: 10759,
  animation: 16,
  animated: 16,
  anime: 16,
  cartoon: 16,
  children: 10762,
  childrens: 10762,
  comedy: 35,
  crime: 80,
  documentary: 99,
  documentaries: 99,
  drama: 18,
  dramas: 18,
  family: 10751,
  fantasy: 10765,
  kids: 10762,
  kid: 10762,
  mystery: 9648,
  news: 10763,
  reality: 10764,
  'sci-fi and fantasy': 10765,
  'science fiction': 10765,
  'sci-fi': 10765,
  scifi: 10765,
  soap: 10766,
  talk: 10767,
  'war and politics': 10768,
  war: 10768,
  western: 37,
};

const GENRE_BY_NAME_BY_TYPE: Record<MediaType, Record<string, number>> = {
  movie: MOVIE_GENRE_BY_NAME,
  tv: TV_GENRE_BY_NAME,
};

const CROSS_TYPE_GENRE_EQUIVALENT: Record<MediaType, Record<number, number>> = {
  // movie id -> tv id
  movie: { 10759: 28, 10765: 878, 10768: 10752, 10762: 10751 },
  // tv id -> movie id
  tv: { 28: 10759, 12: 10759, 878: 10765, 14: 10765, 10752: 10768 },
};

function normalizeGenreText(text: string): string {
  return text
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[’']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const ALL_GENRE_NAMES = [...new Set([...Object.keys(MOVIE_GENRE_BY_NAME), ...Object.keys(TV_GENRE_BY_NAME)])]
  .map((name) => normalizeGenreText(name))
  .sort((a, b) => b.length - a.length);

const GENRE_STOPWORDS = new Set(['and', 'with', 'genre', 'genres', 'movie', 'movies', 'film', 'films', 'series', 'show', 'shows', 'tv']);

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Normalise a genre argument (ids and/or names; TMDB separator semantics are
 * comma = AND, pipe = OR) to a
 * TMDB genre-id string valid for `type`. Throws InvalidTmdbParamsError with a
 * precise message instead of letting a bad value reach TMDB. For exclusions
 * (`strict: false`) numeric ids for the other media type are passed through,
 * because TMDB simply ignores irrelevant exclusion ids.
 */
export function normalizeTmdbGenres(
  value: string | number | readonly (string | number)[] | undefined,
  type: MediaType,
  field: 'withGenres' | 'withoutGenres',
): string | undefined {
  if (value === undefined) return undefined;
  const raw = Array.isArray(value) ? value.join(',') : String(value);
  if (!raw.trim()) return undefined;
  // TMDB discover: comma-separated genres must ALL be present (AND),
  // pipe-separated means ANY (OR). Preserve whichever the caller used.
  const separator = raw.includes('|') ? '|' : ',';
  const negative = /-\d+/.exec(raw);
  if (negative) {
    throw new InvalidTmdbParamsError(
      `Invalid ${field} "${raw.trim()}": genre id ${negative[0]} must be a positive integer (negative genre ids are not allowed).`,
      field,
    );
  }
  let text = ` ${normalizeGenreText(raw)} `;

  const numbers: number[] = [];
  text = text.replace(/\b\d+\b/g, (match) => {
    numbers.push(Number(match));
    return ' ';
  });

  const foundNames: string[] = [];
  for (const name of ALL_GENRE_NAMES) {
    const re = new RegExp(`\\b${escapeRegExp(name)}\\b`, 'g');
    if (re.test(text)) {
      foundNames.push(name);
      text = text.replace(re, ' ');
    }
  }

  const leftovers = text
    .split(/[^a-z]+/)
    .map((w) => w.trim())
    .filter((w) => w && !GENRE_STOPWORDS.has(w));
  if (leftovers.length > 0) {
    throw new InvalidTmdbParamsError(
      `Invalid ${field} "${raw.trim()}": "${leftovers.join(' ')}" is not a recognised genre name. Use TMDB genre ids (e.g. 53 for Thriller) or names such as ${Object.keys(GENRE_BY_NAME_BY_TYPE[type]).slice(0, 8).join(', ')}.`,
      field,
    );
  }

  const strict = field === 'withGenres';
  const typeLabel = type === 'tv' ? 'TV' : 'movie';
  const validIds = new Set(Object.values(GENRE_BY_NAME_BY_TYPE[type]));
  const otherValidIds = new Set(Object.values(GENRE_BY_NAME_BY_TYPE[type === 'tv' ? 'movie' : 'tv']));
  const ids: number[] = [];

  for (const n of numbers) {
    if (!Number.isInteger(n) || n <= 0) {
      throw new InvalidTmdbParamsError(`Invalid ${field} "${raw.trim()}": genre id ${n} must be a positive integer.`, field);
    }
    if (validIds.has(n)) ids.push(n);
    else if (!strict) {
      // Exclusions: pass ids through unchanged (TMDB ignores ids that do not
      // apply to this media type; translating them could exclude wrong genres).
      ids.push(n);
    } else if (CROSS_TYPE_GENRE_EQUIVALENT[type]?.[n] !== undefined) {
      ids.push(CROSS_TYPE_GENRE_EQUIVALENT[type][n]!);
    } else if (otherValidIds.has(n)) {
      // A real genre id for the other media type (e.g. 53 Thriller for TV):
      // TMDB accepts global genre ids, so keep it rather than failing.
      ids.push(n);
    } else {
      throw new InvalidTmdbParamsError(
        `Invalid ${field} "${raw.trim()}": genre id ${n} is not a recognised TMDB genre id. Use ${typeLabel} genre ids such as ${[...validIds].slice(0, 8).join(', ')} or genre names.`,
        field,
      );
    }
  }

  for (const name of foundNames) {
    const id = GENRE_BY_NAME_BY_TYPE[type][name];
    if (id !== undefined) {
      ids.push(id);
    } else {
      const other = GENRE_BY_NAME_BY_TYPE[type === 'tv' ? 'movie' : 'tv'][name];
      if (other !== undefined) {
        ids.push(CROSS_TYPE_GENRE_EQUIVALENT[type]?.[other] ?? other);
      } else {
        throw new InvalidTmdbParamsError(`Invalid ${field} "${raw.trim()}": genre "${name}" is not recognised.`, field);
      }
    }
  }

  const deduped = [...new Set(ids)];
  return deduped.length > 0 ? deduped.join(separator) : undefined;
}

export function normalizeTmdbSortBy(sortBy: string | undefined, type: MediaType): string {
  const dateField = type === 'movie' ? 'primary_release_date' : 'first_air_date';
  const valid = `popularity, vote_average, vote_count, ${dateField}, original_title (each with .asc or .desc)`;
  if (sortBy === undefined || !String(sortBy).trim()) return 'vote_average.desc';
  const raw = String(sortBy).trim().toLowerCase().replace(/\s+/g, '_');
  const aliases: Record<string, string> = {
    rating: 'vote_average.desc',
    ratings: 'vote_average.desc',
    top_rated: 'vote_average.desc',
    'top-rated': 'vote_average.desc',
    popularity: 'popularity.desc',
    popular: 'popularity.desc',
    votes: 'vote_count.desc',
    most_voted: 'vote_count.desc',
    newest: `${dateField}.desc`,
    latest: `${dateField}.desc`,
    release_date: `${dateField}.desc`,
    release: `${dateField}.desc`,
    oldest: `${dateField}.asc`,
  };
  if (aliases[raw]) return aliases[raw]!;
  const m = /^([a-z_]+)\.(asc|desc)$/.exec(raw);
  if (!m) {
    throw new InvalidTmdbParamsError(
      `Invalid sortBy "${sortBy}": use one of ${valid} for ${type === 'tv' ? 'TV' : 'movie'} discover.`,
      'sortBy',
    );
  }
  const field = m[1]!;
  const direction = m[2]!;
  if (field === 'primary_release_date' || field === 'first_air_date' || field === 'release_date' || field === 'air_date') {
    // primary_release_date is movie-only and first_air_date is TV-only on TMDB;
    // remap to the field valid for this media type instead of sending a 400.
    return `${dateField}.${direction}`;
  }
  if (field === 'popularity' || field === 'vote_average' || field === 'vote_count' || field === 'original_title') {
    return `${field}.${direction}`;
  }
  throw new InvalidTmdbParamsError(
    `Invalid sortBy "${sortBy}": "${field}" is not a valid sort field for ${type === 'tv' ? 'TV' : 'movie'} discover. Use one of ${valid}.`,
    'sortBy',
  );
}

const LANGUAGE_BY_NAME: Record<string, string> = {
  english: 'en', hindi: 'hi', korean: 'ko', japanese: 'ja', french: 'fr', german: 'de',
  spanish: 'es', italian: 'it', portuguese: 'pt', chinese: 'zh', russian: 'ru',
  arabic: 'ar', turkish: 'tr', dutch: 'nl', polish: 'pl', swedish: 'sv',
  norwegian: 'no', danish: 'da', finnish: 'fi', persian: 'fa', urdu: 'ur',
  bengali: 'bn', tamil: 'ta', telugu: 'te', malayalam: 'ml', marathi: 'mr',
  punjabi: 'pa', thai: 'th', indonesian: 'id', vietnamese: 'vi', ukrainian: 'uk',
  czech: 'cs', greek: 'el', hebrew: 'he', romanian: 'ro', hungarian: 'hu',
};

export function normalizeTmdbLanguage(value: string | undefined): string | undefined {
  if (value === undefined || !String(value).trim()) return undefined;
  const raw = String(value).trim();
  const byName = LANGUAGE_BY_NAME[raw.toLowerCase()];
  if (byName) return byName;
  const m = /^([a-z]{2,3})(?:[_-][a-z]{2})?$/i.exec(raw);
  if (m) return m[1]!.toLowerCase();
  throw new InvalidTmdbParamsError(
    `Invalid originalLanguage "${raw}": use a language name such as "Korean" or an ISO code such as "ko" or "en".`,
    'originalLanguage',
  );
}

function assertValidIsoDate(value: string, field: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) {
    throw new InvalidTmdbParamsError(`Invalid ${field} "${value}": use a YYYY-MM-DD date.`, field);
  }
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) {
    throw new InvalidTmdbParamsError(`Invalid ${field} "${value}": that is not a real calendar date.`, field);
  }
  return value;
}

function assertValidYear(value: number, field: string): number {
  if (!Number.isInteger(value) || value < 1870 || value > 2100) {
    throw new InvalidTmdbParamsError(`Invalid ${field} ${value}: use a year between 1870 and 2100.`, field);
  }
  return value;
}

export type NormalizedDiscoverParams = Omit<DiscoverParams, 'withGenres' | 'withoutGenres' | 'sortBy'> & {
  withGenres?: string;
  withoutGenres?: string;
  sortBy: string;
  dateParamFrom?: string;
  dateParamTo?: string;
};

/**
 * Validate/normalise every model-supplied discover argument so a bad value
 * cannot reach TMDB. Throws InvalidTmdbParamsError with a precise message.
 */
export function normalizeDiscoverParams(params: DiscoverParams): NormalizedDiscoverParams {
  if (params.type !== 'movie' && params.type !== 'tv') {
    throw new InvalidTmdbParamsError(
      `Invalid type "${String(params.type)}": discover needs type "movie" or "tv".`,
      'type',
    );
  }
  const type = params.type;

  if (params.minRating !== undefined && (!Number.isFinite(params.minRating) || params.minRating < 0 || params.minRating > 10)) {
    throw new InvalidTmdbParamsError(
      `Invalid minRating ${params.minRating}: use a number between 0 and 10 (for example 7.5).`,
      'minRating',
    );
  }
  for (const [field, v] of [
    ['minVotes', params.minVotes],
    ['maxVotes', params.maxVotes],
  ] as const) {
    if (v !== undefined && (!Number.isInteger(v) || v < 0 || (field === 'maxVotes' && v < 1))) {
      throw new InvalidTmdbParamsError(
        `Invalid ${field} ${v}: use a ${field === 'maxVotes' ? 'positive' : 'non-negative'} integer vote count.`,
        field,
      );
    }
  }
  if (params.minVotes !== undefined && params.maxVotes !== undefined && params.minVotes > params.maxVotes) {
    throw new InvalidTmdbParamsError(
      `Invalid vote range: minVotes ${params.minVotes} is greater than maxVotes ${params.maxVotes}.`,
      'minVotes',
    );
  }
  if (params.limit !== undefined && !Number.isFinite(params.limit)) {
    throw new InvalidTmdbParamsError(`Invalid limit ${params.limit}: use an integer between 1 and 20.`, 'limit');
  }
  if (params.page !== undefined && (!Number.isInteger(params.page) || params.page < 1 || params.page > 500)) {
    throw new InvalidTmdbParamsError(`Invalid page ${params.page}: use an integer between 1 and 500.`, 'page');
  }

  const yearFrom = params.yearFrom !== undefined ? assertValidYear(params.yearFrom, 'yearFrom') : undefined;
  const yearTo = params.yearTo !== undefined ? assertValidYear(params.yearTo, 'yearTo') : undefined;
  if (yearFrom !== undefined && yearTo !== undefined && yearFrom > yearTo) {
    throw new InvalidTmdbParamsError(
      `Invalid year range: yearFrom ${yearFrom} is after yearTo ${yearTo}.`,
      'yearFrom',
    );
  }
  const dateParamFrom =
    params.dateFrom !== undefined
      ? assertValidIsoDate(params.dateFrom, 'dateFrom')
      : yearFrom !== undefined
        ? `${yearFrom}-01-01`
        : undefined;
  const dateParamTo =
    params.dateTo !== undefined
      ? assertValidIsoDate(params.dateTo, 'dateTo')
      : yearTo !== undefined
        ? `${yearTo}-12-31`
        : undefined;
  if (dateParamFrom && dateParamTo && dateParamFrom > dateParamTo) {
    throw new InvalidTmdbParamsError(
      `Invalid date range: dateFrom ${dateParamFrom} is after dateTo ${dateParamTo}.`,
      'dateFrom',
    );
  }

  const normalizeIdList = (raw: string, field: string): string | undefined => {
    if (/^-\d+/.test(raw) || /-\d+/.test(raw)) {
      throw new InvalidTmdbParamsError(`Invalid ${field} "${raw.trim()}": ids must be positive integers.`, field);
    }
    const ids = [...new Set((raw.match(/\d+/g) ?? []).map(Number))];
    if (ids.length === 0 || !/^[\d|,\s]+$/.test(raw) || ids.some((n) => n <= 0)) {
      throw new InvalidTmdbParamsError(`Invalid ${field} "${raw.trim()}": use positive ids separated by "," (AND) or "|" (OR).`, field);
    }
    return ids.join(raw.includes('|') ? '|' : ',');
  };
  const withPeople =
    params.withPeople !== undefined && String(params.withPeople).trim() !== ''
      ? normalizeIdList(String(params.withPeople), 'withPeople')
      : undefined;
  let withKeywords: string | undefined;
  if (params.withKeywords !== undefined && String(params.withKeywords).trim() !== '') {
    const rawKeywords = String(params.withKeywords);
    if (/-\d+/.test(rawKeywords)) {
      throw new InvalidTmdbParamsError(
        `Invalid withKeywords "${rawKeywords.trim()}": keyword ids must be positive integers.`,
        'withKeywords',
      );
    }
    const ids = [...new Set((rawKeywords.match(/\d+/g) ?? []).map(Number))];
    if (ids.length === 0 || !/^[\d|,\s]+$/.test(rawKeywords) || ids.some((n) => n <= 0)) {
      throw new InvalidTmdbParamsError(
        `Invalid withKeywords "${rawKeywords.trim()}": use TMDB keyword ids separated by "," (AND) or "|" (OR).`,
        'withKeywords',
      );
    }
    withKeywords = ids.join(rawKeywords.includes('|') ? '|' : ',');
  }

  return {
    ...params,
    type,
    sortBy: normalizeTmdbSortBy(params.sortBy, type),
    withGenres: normalizeTmdbGenres(params.withGenres, type, 'withGenres'),
    withoutGenres: normalizeTmdbGenres(params.withoutGenres, type, 'withoutGenres'),
    withKeywords,
    withPeople,
    originalLanguage: normalizeTmdbLanguage(params.originalLanguage),
    limit: params.limit === undefined ? undefined : Math.min(20, Math.max(1, Math.trunc(params.limit))),
    dateParamFrom,
    dateParamTo,
  };
}

export function createTmdbClient(options: TmdbClientOptions) {
  function requireToken(): string {
    if (!options.apiToken) {
      throw new UpstreamError('TMDB is not configured: TMDB_API_TOKEN is missing.', 'not_configured', 503);
    }
    return options.apiToken;
  }

  async function request<T>(
    path: string,
    params: Record<string, string | number | undefined>,
    schema: z.ZodType<T>,
    signal?: AbortSignal,
    ttlMs: number = TTL_MS,
    cacheKeyPrefix?: string,
  ): Promise<T> {
    const token = requireToken();
    const url = new URL(`${TMDB_BASE}${path}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && String(value) !== '') {
        url.searchParams.set(key, String(value));
      }
    }

    const cacheKey = `tmdb:${cacheKeyPrefix ? `${cacheKeyPrefix}:` : ''}${url.pathname}${url.search}`;
    const cached = cacheGet<T>(options.db, cacheKey);
    if (cached !== undefined) return cached;

    const raw = await fetchJson({
      url: url.toString(),
      allowedHost: TMDB_HOST,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      timeoutMs: options.timeoutMs ?? 8000,
      signal,
      fetchImpl: options.fetchImpl,
    });

    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new UpstreamError('TMDB returned an unexpected response. Please try again.', 'invalid_response', 502);
    }

    cacheSet(options.db, cacheKey, parsed.data, ttlMs);
    return parsed.data;
  }

  async function searchTitles(
    query: string,
    opts?: { type?: MediaType | 'multi'; limit?: number; signal?: AbortSignal; ttlMs?: number },
  ): Promise<TitleCard[]> {
    const clean = String(query ?? '').trim().slice(0, 120);
    if (!clean) return [];
    const kind = opts?.type ?? 'multi';
    const path = kind === 'movie' ? '/search/movie' : kind === 'tv' ? '/search/tv' : '/search/multi';
    // `query` is set via URLSearchParams, so &, #, etc. in user input stay a
    // single encoded parameter and can never inject extra TMDB params.
    const data = await request(
      path,
      { query: clean, include_adult: 'false', language: 'en-US', page: 1 },
      searchResponseSchema,
      opts?.signal,
      opts?.ttlMs,
    );
    const forced = kind === 'multi' ? undefined : kind;
    return data.results
      .map((item) => toCard(item, forced))
      .filter((item): item is TitleCard => item !== null)
      .slice(0, opts?.limit ?? 10);
  }

  async function searchPeople(
    query: string,
    opts?: { limit?: number; signal?: AbortSignal; ttlMs?: number },
  ): Promise<PersonSearchResult[]> {
    const clean = String(query ?? '').trim().slice(0, 120);
    if (!clean) return [];
    const data = await request(
      '/search/person',
      { query: clean, include_adult: 'false', language: 'en-US', page: 1 },
      personSearchResponseSchema,
      opts?.signal,
      opts?.ttlMs,
    );
    return data.results
      .slice(0, opts?.limit ?? 10)
      .map((r) => ({
        id: r.id,
        name: r.name,
        knownForDepartment: r.known_for_department ?? null,
        profileUrl: img(IMAGE_PROFILE_BASE, r.profile_path),
        popularity: typeof r.popularity === 'number' ? r.popularity : 0,
      }));
  }

  async function searchKeywords(
    query: string,
    signal?: AbortSignal,
  ): Promise<TmdbKeyword[]> {
    const clean = String(query ?? '').trim().slice(0, 100);
    if (!clean) return [];
    const data = await request(
      '/search/keyword',
      { query: clean, include_adult: 'false', page: 1 },
      keywordSearchResponseSchema,
      signal,
    );
    return data.results;
  }

  async function getTitleDetails(
    type: MediaType,
    id: number,
    signal?: AbortSignal,
    ttlMs: number = TTL_MS,
  ): Promise<TitleDetails> {
    if (!Number.isInteger(id) || id <= 0) {
      throw new UpstreamError('Invalid TMDB title id.', 'invalid_response', 400);
    }
    const raw = await request(
      `/${type}/${id}`,
      { append_to_response: 'credits,watch/providers,external_ids,keywords', language: 'en-US' },
      rawDetailsSchema,
      signal,
      ttlMs,
    );

    const title = (type === 'movie' ? raw.title : raw.name) ?? raw.title ?? raw.name ?? 'Untitled';
    const inProviders = raw['watch/providers']?.results?.IN;
    const cast: CastMember[] = (raw.credits?.cast ?? []).slice(0, 12).map((person) => ({
      id: person.id,
      name: person.name,
      character: person.character ?? '',
      profileUrl: img(IMAGE_PROFILE_BASE, person.profile_path),
    }));
    const directors: CrewMember[] = [];
    const seenDirectorIds = new Set<number>();
    for (const creator of raw.created_by) {
      if (seenDirectorIds.has(creator.id)) continue;
      seenDirectorIds.add(creator.id);
      directors.push({
        id: creator.id,
        name: creator.name,
        job: 'Creator',
        department: 'Writing',
        profileUrl: img(IMAGE_PROFILE_BASE, creator.profile_path),
      });
    }
    const allowedJobs =
      type === 'tv'
        ? new Set(['Director', 'Series Director', 'Creator', 'Executive Producer'])
        : new Set(['Director']);
    for (const member of raw.credits?.crew ?? []) {
      if (directors.length >= 6) break;
      if (!member.job || !allowedJobs.has(member.job)) continue;
      if (seenDirectorIds.has(member.id)) continue;
      seenDirectorIds.add(member.id);
      directors.push({
        id: member.id,
        name: member.name,
        job: member.job,
        department: member.department ?? '',
        profileUrl: img(IMAGE_PROFILE_BASE, member.profile_path),
      });
    }

    const rawDate = raw.release_date ?? raw.first_air_date;
    return {
      id: raw.id,
      type,
      title,
      year: yearFromDate(rawDate),
      releaseDate: isoDateOrNull(rawDate),
      overview: (raw.overview ?? '').slice(0, 1000),
      posterUrl: img(IMAGE_POSTER_BASE, raw.poster_path),
      backdropUrl: img(IMAGE_BACKDROP_BASE, raw.backdrop_path),
      rating: typeof raw.vote_average === 'number' && raw.vote_average > 0 ? Math.round(raw.vote_average * 10) / 10 : null,
      votes: Math.max(0, Math.round(raw.vote_count ?? 0)),
      language: raw.original_language ?? null,
      genreIds: raw.genres.map((g) => g.id),
      genres: raw.genres.map((g) => g.name),
      keywords: (raw.keywords?.keywords ?? raw.keywords?.results ?? []).map((k) => k.name),
      imdbId: raw.imdb_id ?? raw.external_ids?.imdb_id ?? null,
      runtimeMinutes: raw.runtime ?? raw.episode_run_time?.[0] ?? null,
      seasons: raw.number_of_seasons ?? null,
      cast,
      directors,
      watchProvidersIN: {
        link: inProviders?.link ?? null,
        flatrate: (inProviders?.flatrate ?? []).map((p) => p.provider_name),
        rent: (inProviders?.rent ?? []).map((p) => p.provider_name),
        buy: (inProviders?.buy ?? []).map((p) => p.provider_name),
      },
    };
  }

  async function verifyTitleById(
    type: MediaType,
    id: number,
    signal?: AbortSignal,
  ): Promise<TitleCard | null> {
    if (!Number.isInteger(id) || id <= 0) return null;
    try {
      const details = await getTitleDetails(type, id, signal);
      return {
        id: details.id,
        type: details.type,
        title: details.title,
        year: details.year,
        overview: details.overview,
        posterUrl: details.posterUrl,
        backdropUrl: details.backdropUrl,
        rating: details.rating,
        votes: details.votes,
        language: details.language,
        genreIds: details.genreIds,
      };
    } catch (err) {
      if (signal?.aborted) throw err;
      if (err instanceof UpstreamError && err.status === 404) return null;
      throw err;
    }
  }

  async function getPersonFilmography(
    personId: number,
    signal?: AbortSignal,
    ttlMs: number = TTL_MS,
  ): Promise<PersonDetails> {
    if (!Number.isInteger(personId) || personId <= 0) {
      throw new UpstreamError('Invalid TMDB person id.', 'invalid_response', 400);
    }
    const raw = await request(
      `/person/${personId}`,
      { append_to_response: 'combined_credits', language: 'en-US' },
      rawPersonSchema,
      signal,
      ttlMs,
    );

    const seen = new Set<string>();
    const credits: PersonCredit[] = [];
    const pushCredit = (
      item: {
        id: number;
        media_type: MediaType;
        title?: string;
        name?: string;
        release_date?: string | null;
        first_air_date?: string | null;
        poster_path?: string | null;
        vote_average?: number | null;
        vote_count?: number | null;
      },
      role: string,
    ) => {
      const key = `${item.media_type}:${item.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      const title = (item.media_type === 'movie' ? item.title : item.name) ?? item.title ?? item.name;
      if (!title) return;
      credits.push({
        id: item.id,
        type: item.media_type,
        title,
        year: yearFromDate(item.release_date ?? item.first_air_date),
        role,
        posterUrl: img(IMAGE_POSTER_BASE, item.poster_path),
        rating: typeof item.vote_average === 'number' && item.vote_average > 0 ? Math.round(item.vote_average * 10) / 10 : null,
        votes: Math.max(0, Math.round(item.vote_count ?? 0)),
      });
    };

    for (const c of raw.combined_credits?.crew ?? []) {
      if (c.job === 'Director' || c.job === 'Creator' || c.job === 'Writer') {
        pushCredit(c, c.job);
      }
    }
    for (const c of raw.combined_credits?.cast ?? []) {
      pushCredit(c, c.character || 'Cast');
    }

    credits.sort((a, b) => b.votes - a.votes);

    return {
      id: raw.id,
      name: raw.name,
      biography: (raw.biography ?? '').slice(0, 1000),
      knownForDepartment: raw.known_for_department ?? null,
      birthday: raw.birthday ?? null,
      profileUrl: img(IMAGE_PROFILE_BASE, raw.profile_path),
      credits: credits.slice(0, 24),
    };
  }

  async function discoverTitles(params: DiscoverParams, signal?: AbortSignal): Promise<TitleCard[]> {
    // Throws InvalidTmdbParamsError before any network call on bad input.
    const normalized = normalizeDiscoverParams(params);
    const dateField = normalized.type === 'movie' ? 'primary_release_date' : 'first_air_date';
    const data = await request(
      `/discover/${normalized.type}`,
      {
        include_adult: 'false',
        language: 'en-US',
        page: normalized.page ?? 1,
        sort_by: normalized.sortBy,
        'vote_average.gte': normalized.minRating,
        'vote_count.gte': normalized.minVotes ?? 50,
        'vote_count.lte': normalized.maxVotes,
        with_genres: normalized.withGenres,
        without_genres: normalized.withoutGenres,
        with_keywords: normalized.withKeywords,
        with_people: normalized.withPeople,
        with_original_language: normalized.originalLanguage,
        [`${dateField}.gte`]: normalized.dateParamFrom,
        [`${dateField}.lte`]: normalized.dateParamTo,
      },
      searchResponseSchema,
      signal,
      TTL_MS,
      normalized.cacheVersion,
    );

    return data.results
      .map((item) => toCard(item, normalized.type))
      .filter((item): item is TitleCard => item !== null)
      .slice(0, normalized.limit ?? 12);
  }

  async function getTitleRecommendations(
    type: MediaType,
    id: number,
    page = 1,
    signal?: AbortSignal,
    ttlMs: number = REC_TTL_MS,
  ): Promise<TitleCard[]> {
    if (!Number.isInteger(id) || id <= 0) {
      throw new UpstreamError('Invalid TMDB title id.', 'invalid_response', 400);
    }
    const safePage = Math.min(5, Math.max(1, Math.trunc(page)));
    const data = await request(
      `/${type}/${id}/recommendations`,
      { language: 'en-US', page: safePage },
      searchResponseSchema,
      signal,
      ttlMs,
    );
    return data.results
      .map((item) => toCard(item, type))
      .filter((item): item is TitleCard => item !== null);
  }

  async function getTitleSimilar(
    type: MediaType,
    id: number,
    signal?: AbortSignal,
    ttlMs: number = REC_TTL_MS,
  ): Promise<TitleCard[]> {
    if (!Number.isInteger(id) || id <= 0) {
      throw new UpstreamError('Invalid TMDB title id.', 'invalid_response', 400);
    }
    const data = await request(
      `/${type}/${id}/similar`,
      { language: 'en-US', page: 1 },
      searchResponseSchema,
      signal,
      ttlMs,
    );
    return data.results
      .map((item) => toCard(item, type))
      .filter((item): item is TitleCard => item !== null);
  }

  async function getPersonCreditCards(
    personId: number,
    signal?: AbortSignal,
    ttlMs: number = REC_TTL_MS,
  ): Promise<{ id: number; name: string; directingCredits: TitleCard[] }> {
    if (!Number.isInteger(personId) || personId <= 0) {
      throw new UpstreamError('Invalid TMDB person id.', 'invalid_response', 400);
    }
    const raw = await request(
      `/person/${personId}`,
      { append_to_response: 'combined_credits', language: 'en-US' },
      rawPersonSchema,
      signal,
      ttlMs,
    );
    const seen = new Set<string>();
    const directingCredits: TitleCard[] = [];
    const allowedJobs = new Set(['Director', 'Creator', 'Series Director', 'Showrunner', 'Writer', 'Screenplay', 'Executive Producer']);
    for (const c of raw.combined_credits?.crew ?? []) {
      if (!c.job || !allowedJobs.has(c.job)) continue;
      const key = `${c.media_type}:${c.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const card = toCard(c, c.media_type);
      if (card) directingCredits.push(card);
    }
    return { id: raw.id, name: raw.name, directingCredits };
  }

  return {
    isConfigured: () => Boolean(options.apiToken),
    searchTitles,
    searchPeople,
    searchKeywords,
    getTitleDetails,
    getTitleRecommendations,
    getTitleSimilar,
    getPersonCreditCards,
    verifyTitleById,
    getPersonFilmography,
    discoverTitles,
  };
}

export type TmdbClient = ReturnType<typeof createTmdbClient>;
