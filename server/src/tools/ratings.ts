import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import { cacheGet, cacheSet } from '../db.ts';
import { fetchJson, UpstreamError } from '../http.ts';
import type { MediaType } from './tmdb.ts';

const MDBLIST_HOST = 'api.mdblist.com';
const OMDB_HOST = 'www.omdbapi.com';
const TTL_MS = 24 * 60 * 60 * 1000;

export type RatingScore = {
  source: 'imdb' | 'rt' | 'rt_audience' | 'metacritic' | 'letterboxd';
  label: string;
  value: number;
  scale: '/10' | '%' | '/100' | '/5';
  display: string;
  votes?: number;
};

export type RatingsResult = {
  provider: 'mdblist' | 'omdb';
  imdbId: string | null;
  scores: RatingScore[];
};

const mdbListSchema = z.object({
  imdbid: z.string().nullable().optional(),
  ratings: z
    .array(
      z.object({
        source: z.string(),
        value: z.number().nullable().optional(),
        score: z.number().nullable().optional(),
        votes: z.number().nullable().optional(),
      }),
    )
    .default([]),
});

const omdbSchema = z.object({
  Response: z.string().optional(),
  Error: z.string().optional(),
  imdbID: z.string().optional(),
  imdbRating: z.string().optional(),
  imdbVotes: z.string().optional(),
  Metascore: z.string().optional(),
  Ratings: z
    .array(
      z.object({
        Source: z.string(),
        Value: z.string(),
      }),
    )
    .optional(),
});

function parseMdbListScores(raw: z.infer<typeof mdbListSchema>): RatingScore[] {
  const scores: RatingScore[] = [];
  for (const item of raw.ratings) {
    if (typeof item.value !== 'number' || !Number.isFinite(item.value) || item.value <= 0) {
      continue;
    }
    const votes = typeof item.votes === 'number' && item.votes > 0 ? Math.round(item.votes) : undefined;
    switch (item.source) {
      case 'imdb':
        scores.push({
          source: 'imdb',
          label: 'IMDb',
          value: Math.round(item.value * 10) / 10,
          scale: '/10',
          display: `${(Math.round(item.value * 10) / 10).toFixed(1)}/10`,
          ...(votes ? { votes } : {}),
        });
        break;
      case 'tomatoes':
        scores.push({
          source: 'rt',
          label: 'Rotten Tomatoes',
          value: Math.round(item.value),
          scale: '%',
          display: `${Math.round(item.value)}%`,
          ...(votes ? { votes } : {}),
        });
        break;
      case 'tomatoesaudience':
        scores.push({
          source: 'rt_audience',
          label: 'RT Audience',
          value: Math.round(item.value),
          scale: '%',
          display: `${Math.round(item.value)}%`,
          ...(votes ? { votes } : {}),
        });
        break;
      case 'metacritic':
        scores.push({
          source: 'metacritic',
          label: 'Metacritic',
          value: Math.round(item.value),
          scale: '/100',
          display: `${Math.round(item.value)}/100`,
          ...(votes ? { votes } : {}),
        });
        break;
      case 'letterboxd':
        scores.push({
          source: 'letterboxd',
          label: 'Letterboxd',
          value: Math.round(item.value * 10) / 10,
          scale: '/5',
          display: `${(Math.round(item.value * 10) / 10).toFixed(1)}/5`,
          ...(votes ? { votes } : {}),
        });
        break;
      default:
        break;
    }
  }
  return scores;
}

function parseOmdbScores(raw: z.infer<typeof omdbSchema>): RatingScore[] {
  const scores: RatingScore[] = [];
  const seen = new Set<RatingScore['source']>();

  const imdbVotes = raw.imdbVotes ? Number(raw.imdbVotes.replaceAll(',', '')) : NaN;
  const imdbVal = raw.imdbRating && raw.imdbRating !== 'N/A' ? Number(raw.imdbRating) : NaN;
  if (Number.isFinite(imdbVal) && imdbVal > 0) {
    scores.push({
      source: 'imdb',
      label: 'IMDb',
      value: Math.round(imdbVal * 10) / 10,
      scale: '/10',
      display: `${(Math.round(imdbVal * 10) / 10).toFixed(1)}/10`,
      ...(Number.isFinite(imdbVotes) && imdbVotes > 0 ? { votes: Math.round(imdbVotes) } : {}),
    });
    seen.add('imdb');
  }

  for (const item of raw.Ratings ?? []) {
    if (item.Source === 'Rotten Tomatoes' && !seen.has('rt')) {
      const m = /^(\d{1,3})%$/.exec(item.Value.trim());
      if (m) {
        const val = Number(m[1]);
        scores.push({ source: 'rt', label: 'Rotten Tomatoes', value: val, scale: '%', display: `${val}%` });
        seen.add('rt');
      }
    } else if (item.Source === 'Metacritic' && !seen.has('metacritic')) {
      const m = /^(\d{1,3})\/100$/.exec(item.Value.trim());
      if (m) {
        const val = Number(m[1]);
        scores.push({ source: 'metacritic', label: 'Metacritic', value: val, scale: '/100', display: `${val}/100` });
        seen.add('metacritic');
      }
    }
  }

  if (!seen.has('metacritic') && raw.Metascore && raw.Metascore !== 'N/A') {
    const val = Number(raw.Metascore);
    if (Number.isFinite(val) && val >= 0) {
      scores.push({ source: 'metacritic', label: 'Metacritic', value: Math.round(val), scale: '/100', display: `${Math.round(val)}/100` });
    }
  }

  return scores;
}

export type RatingsClientOptions = {
  mdbListApiKey: string | undefined;
  omdbApiKey: string | undefined;
  db: DatabaseSync;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export function createRatingsClient(options: RatingsClientOptions) {
  async function getRatings(
    input: { tmdbId?: number; type?: MediaType; imdbId?: string },
    signal?: AbortSignal,
  ): Promise<RatingsResult> {
    if (!options.mdbListApiKey && !options.omdbApiKey) {
      throw new UpstreamError(
        'Ratings are not configured: neither MDBLIST_API_KEY nor OMDB_API_KEY is set.',
        'not_configured',
        503,
      );
    }

    const cacheKey = `ratings:${input.type ?? 'movie'}:${input.tmdbId ?? ''}:${input.imdbId ?? ''}`;
    const cached = cacheGet<RatingsResult>(options.db, cacheKey);
    if (cached !== undefined) return cached;

    let lastError: unknown;

    if (options.mdbListApiKey && (input.imdbId || input.tmdbId)) {
      try {
        const media = input.type === 'tv' ? 'show' : 'movie';
        const url = input.imdbId
          ? new URL(`https://${MDBLIST_HOST}/imdb/${media}/${encodeURIComponent(input.imdbId)}`)
          : new URL(`https://${MDBLIST_HOST}/tmdb/${media}/${encodeURIComponent(String(input.tmdbId))}`);
        url.searchParams.set('apikey', options.mdbListApiKey);

        const raw = await fetchJson({
          url: url.toString(),
          allowedHost: MDBLIST_HOST,
          timeoutMs: options.timeoutMs ?? 8000,
          signal,
          fetchImpl: options.fetchImpl,
        });
        const parsed = mdbListSchema.safeParse(raw);
        if (!parsed.success) {
          throw new UpstreamError('MDBList returned an unexpected response. Please try again.', 'invalid_response', 502);
        }

        const result: RatingsResult = {
          provider: 'mdblist',
          imdbId: parsed.data.imdbid ?? input.imdbId ?? null,
          scores: parseMdbListScores(parsed.data),
        };
        if (result.scores.length > 0 || !options.omdbApiKey) {
          cacheSet(options.db, cacheKey, result, TTL_MS);
          return result;
        }
      } catch (err) {
        if (signal?.aborted) throw err;
        lastError = err;
      }
    }

    if (options.omdbApiKey && input.imdbId) {
      const url = new URL(`https://${OMDB_HOST}/`);
      url.searchParams.set('i', input.imdbId);
      url.searchParams.set('apikey', options.omdbApiKey);

      const raw = await fetchJson({
        url: url.toString(),
        allowedHost: OMDB_HOST,
        timeoutMs: options.timeoutMs ?? 8000,
        signal,
        fetchImpl: options.fetchImpl,
      });
      const parsed = omdbSchema.safeParse(raw);
      if (!parsed.success) {
        throw new UpstreamError('OMDb returned an unexpected response. Please try again.', 'invalid_response', 502);
      }
      if (parsed.data.Response === 'False') {
        throw new UpstreamError(parsed.data.Error || 'Title not found on OMDb.', 'upstream', 404);
      }

      const result: RatingsResult = {
        provider: 'omdb',
        imdbId: parsed.data.imdbID ?? input.imdbId,
        scores: parseOmdbScores(parsed.data),
      };
      cacheSet(options.db, cacheKey, result, TTL_MS);
      return result;
    }

    if (lastError instanceof Error) throw lastError;
    throw new UpstreamError('Ratings lookup requires an IMDb or TMDB id (OMDb fallback requires imdbId).', 'invalid_response', 400);
  }

  return {
    isConfigured: () => Boolean(options.mdbListApiKey || options.omdbApiKey),
    getRatings,
  };
}

export type RatingsClient = ReturnType<typeof createRatingsClient>;
