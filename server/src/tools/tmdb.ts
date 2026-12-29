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

export type MediaType = 'movie' | 'tv';

export type TitleCard = {
  id: number;
  type: MediaType;
  title: string;
  year: string | null;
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

function toCard(raw: z.infer<typeof rawSearchItemSchema>, forcedType?: MediaType): TitleCard | null {
  const type = forcedType ?? (raw.media_type === 'movie' || raw.media_type === 'tv' ? raw.media_type : null);
  if (!type) return null;
  const title = (type === 'movie' ? raw.title : raw.name) ?? raw.title ?? raw.name;
  if (!title) return null;
  return {
    id: raw.id,
    type,
    title,
    year: yearFromDate(raw.release_date ?? raw.first_air_date),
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
  withGenres?: string;
  withoutGenres?: string;
  originalLanguage?: string;
  yearFrom?: number;
  yearTo?: number;
  /** ISO YYYY-MM-DD lower bound for primary_release_date (movie) / first_air_date (tv); overrides yearFrom. */
  dateFrom?: string;
  /** ISO YYYY-MM-DD upper bound for primary_release_date (movie) / first_air_date (tv); overrides yearTo. */
  dateTo?: string;
  /** Cache-key namespace only (never sent upstream), e.g. to version home discover lists. */
  cacheVersion?: string;
  sortBy?: 'vote_average.desc' | 'popularity.desc' | 'primary_release_date.desc' | 'first_air_date.desc';
  limit?: number;
};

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
      throw new UpstreamError('TMDB returned an unexpected response shape.', 'invalid_response', 502);
    }

    cacheSet(options.db, cacheKey, parsed.data, ttlMs);
    return parsed.data;
  }

  async function searchTitles(
    query: string,
    opts?: { type?: MediaType | 'multi'; limit?: number; signal?: AbortSignal },
  ): Promise<TitleCard[]> {
    const clean = query.trim().slice(0, 120);
    if (!clean) return [];
    const kind = opts?.type ?? 'multi';
    const path = kind === 'movie' ? '/search/movie' : kind === 'tv' ? '/search/tv' : '/search/multi';
    const data = await request(
      path,
      { query: clean, include_adult: 'false', language: 'en-US', page: 1 },
      searchResponseSchema,
      opts?.signal,
    );
    const forced = kind === 'multi' ? undefined : kind;
    return data.results
      .map((item) => toCard(item, forced))
      .filter((item): item is TitleCard => item !== null)
      .slice(0, opts?.limit ?? 10);
  }

  async function getTitleDetails(
    type: MediaType,
    id: number,
    signal?: AbortSignal,
  ): Promise<TitleDetails> {
    if (!Number.isInteger(id) || id <= 0) {
      throw new UpstreamError('Invalid TMDB title id.', 'invalid_response', 400);
    }
    const raw = await request(
      `/${type}/${id}`,
      { append_to_response: 'credits,watch/providers,external_ids', language: 'en-US' },
      rawDetailsSchema,
      signal,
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

    return {
      id: raw.id,
      type,
      title,
      year: yearFromDate(raw.release_date ?? raw.first_air_date),
      overview: (raw.overview ?? '').slice(0, 1000),
      posterUrl: img(IMAGE_POSTER_BASE, raw.poster_path),
      backdropUrl: img(IMAGE_BACKDROP_BASE, raw.backdrop_path),
      rating: typeof raw.vote_average === 'number' && raw.vote_average > 0 ? Math.round(raw.vote_average * 10) / 10 : null,
      votes: Math.max(0, Math.round(raw.vote_count ?? 0)),
      language: raw.original_language ?? null,
      genreIds: raw.genres.map((g) => g.id),
      genres: raw.genres.map((g) => g.name),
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
  ): Promise<PersonDetails> {
    if (!Number.isInteger(personId) || personId <= 0) {
      throw new UpstreamError('Invalid TMDB person id.', 'invalid_response', 400);
    }
    const raw = await request(
      `/person/${personId}`,
      { append_to_response: 'combined_credits', language: 'en-US' },
      rawPersonSchema,
      signal,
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
    const dateField = params.type === 'movie' ? 'primary_release_date' : 'first_air_date';
    const dateFrom = params.dateFrom ?? (params.yearFrom ? `${params.yearFrom}-01-01` : undefined);
    const dateTo = params.dateTo ?? (params.yearTo ? `${params.yearTo}-12-31` : undefined);
    const data = await request(
      `/discover/${params.type}`,
      {
        include_adult: 'false',
        language: 'en-US',
        page: 1,
        sort_by: params.sortBy ?? 'vote_average.desc',
        'vote_average.gte': params.minRating,
        'vote_count.gte': params.minVotes ?? 50,
        'vote_count.lte': params.maxVotes,
        with_genres: params.withGenres,
        without_genres: params.withoutGenres,
        with_original_language: params.originalLanguage,
        [`${dateField}.gte`]: dateFrom,
        [`${dateField}.lte`]: dateTo,
      },
      searchResponseSchema,
      signal,
      TTL_MS,
      params.cacheVersion,
    );

    return data.results
      .map((item) => toCard(item, params.type))
      .filter((item): item is TitleCard => item !== null)
      .slice(0, params.limit ?? 12);
  }

  return {
    isConfigured: () => Boolean(options.apiToken),
    searchTitles,
    getTitleDetails,
    verifyTitleById,
    getPersonFilmography,
    discoverTitles,
  };
}

export type TmdbClient = ReturnType<typeof createTmdbClient>;
