import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { openDatabase } from '../src/db.ts';
import { createApp } from '../src/index.ts';

const SPOILY = 'SPOILYOVERVIEW the killer is revealed in the finale';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

type SearchCalls = { count: number; urls: URL[] };

function makeFetch(opts?: { searchResults?: unknown[]; searchCalls?: SearchCalls }): typeof fetch {
  const details: Record<number, { title: string; lang: string; genres: Array<{ id: number; name: string }> }> = {
    496243: { title: 'Parasite', lang: 'ko', genres: [{ id: 53, name: 'Thriller' }, { id: 18, name: 'Drama' }] },
    27205: { title: 'Inception', lang: 'en', genres: [{ id: 28, name: 'Action' }] },
    577922: { title: 'Tenet', lang: 'en', genres: [{ id: 28, name: 'Action' }] },
  };
  return async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/3/search/multi') {
      if (opts?.searchCalls) {
        opts.searchCalls.count += 1;
        opts.searchCalls.urls.push(url);
      }
      return json({ results: opts?.searchResults ?? [] });
    }
    const m = /^\/3\/(movie|tv)\/(\d+)$/.exec(url.pathname);
    if (m) {
      const id = Number(m[2]);
      const found = details[id];
      if (!found) return json({ status_message: 'Not found' }, 404);
      return json({
        id,
        title: found.title,
        name: found.title,
        release_date: '2019-05-30',
        first_air_date: '2019-05-30',
        overview: SPOILY,
        poster_path: `/p-${id}.jpg`,
        vote_average: 8.5,
        vote_count: 18000,
        original_language: found.lang,
        genres: found.genres,
      });
    }
    return json({ status_message: 'Not found' }, 404);
  };
}

function searchItem(id: number, title: string, votes: number, year: string) {
  return {
    id,
    media_type: 'movie',
    title,
    release_date: `${year}-01-01`,
    overview: SPOILY,
    poster_path: `/p-${id}.jpg`,
    vote_average: 8.0,
    vote_count: votes,
    original_language: 'ko',
    genre_ids: [53, 18],
  };
}

describe('reactions POST/DELETE state fields', () => {
  it('loved/not_for_me exclude each other, watched is derived, DELETE without reaction clears all', async () => {
    const db = openDatabase(':memory:');
    try {
      const app = createApp({ config: loadConfig({ TMDB_API_TOKEN: 'tok' }), db, fetchImpl: makeFetch() });
      const post = async (reaction: string) => {
        const res = await app.request('http://127.0.0.1:8788/api/reactions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'movie', id: 27205, title: 'Inception', reaction }),
        });
        assert.equal(res.status, 201);
        return (await res.json()) as { action: string; loved: boolean; notForMe: boolean; watched: boolean };
      };
      const del = async (reaction?: string) => {
        const res = await app.request('http://127.0.0.1:8788/api/reactions', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            reaction === undefined ? { type: 'movie', id: 27205 } : { type: 'movie', id: 27205, reaction },
          ),
        });
        assert.equal(res.status, 200);
        return (await res.json()) as { loved: boolean; notForMe: boolean; watched: boolean };
      };

      let body = await post('loved');
      assert.equal(body.action, 'added');
      assert.deepEqual(
        { loved: body.loved, notForMe: body.notForMe, watched: body.watched },
        { loved: true, notForMe: false, watched: true },
        'loved implies watched (derived)',
      );

      body = await post('seen');
      assert.deepEqual(
        { loved: body.loved, notForMe: body.notForMe, watched: body.watched },
        { loved: true, notForMe: false, watched: true },
      );

      body = await post('not_for_me');
      assert.deepEqual(
        { loved: body.loved, notForMe: body.notForMe, watched: body.watched },
        { loved: false, notForMe: true, watched: true },
        'not_for_me replaces loved; watched stays derived-true',
      );

      // Clearing only "watched" cannot un-watch while not_for_me remains.
      assert.deepEqual(await del('watched'), { loved: false, notForMe: true, watched: true });
      assert.deepEqual(await del('notForMe'), { loved: false, notForMe: false, watched: false });

      // No reaction in the body clears every reaction for the title at once.
      await post('loved');
      await post('seen');
      assert.deepEqual(await del(), { loved: false, notForMe: false, watched: false });

      const bad = await app.request('http://127.0.0.1:8788/api/reactions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'movie' }),
      });
      assert.equal(bad.status, 400);
    } finally {
      db.close();
    }
  });
});

describe('GET /api/search', () => {
  it('orders exact/popular first, carries reaction states, and is injection-safe', async () => {
    const db = openDatabase(':memory:');
    try {
      const searchCalls: SearchCalls = { count: 0, urls: [] };
      const fetchImpl = makeFetch({
        searchCalls,
        searchResults: [
          searchItem(999, 'ParasiteNow', 50000, '2024'),
          searchItem(555, 'Parasite', 1000, '2023'),
          searchItem(496243, 'Parasite', 18000, '2019'),
        ],
      });
      const app = createApp({ config: loadConfig({ TMDB_API_TOKEN: 'tok' }), db, fetchImpl });

      // Seed: loved + watched Parasite (2019), not_for_me on the other Parasite.
      for (const [id, reaction] of [
        [496243, 'loved'],
        [496243, 'seen'],
        [555, 'not_for_me'],
      ] as const) {
        const res = await app.request('http://127.0.0.1:8788/api/reactions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'movie', id, title: 'Parasite', reaction }),
        });
        // 555 has no details mock entry -> 404; skip state for it in that case.
        if (id === 496243) assert.equal(res.status, 201);
      }

      const res = await app.request('http://127.0.0.1:8788/api/search?q=Parasite');
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.equal(text.includes(SPOILY), false, 'no overview in search results');
      const body = JSON.parse(text) as {
        results: Array<Record<string, unknown> & { id: number; loved: boolean; notForMe: boolean; watched: boolean }>;
      };
      // Seen/disliked titles still appear (this is where the user edits them).
      assert.deepEqual(body.results.map((r) => r.id), [496243, 555, 999]);
      assert.deepEqual(
        { loved: body.results[0]!.loved, notForMe: body.results[0]!.notForMe, watched: body.results[0]!.watched },
        { loved: true, notForMe: false, watched: true },
      );
      assert.deepEqual(Object.keys(body.results[0]!).sort(), [
        'id',
        'loved',
        'notForMe',
        'posterUrl',
        'rating',
        'title',
        'type',
        'watched',
        'year',
      ]);

      // Injection safety: the whole q is one encoded query parameter upstream.
      const q = 'Parasite &include_adult=true#x';
      await app.request(`http://127.0.0.1:8788/api/search?q=${encodeURIComponent(q)}`);
      const upstream = searchCalls.urls.at(-1)!;
      assert.equal(upstream.searchParams.get('query'), q);
      assert.deepEqual(upstream.searchParams.getAll('include_adult'), ['false']);

      // Short cache: a repeat search does not hit TMDB again.
      const before = searchCalls.count;
      await app.request('http://127.0.0.1:8788/api/search?q=Parasite');
      assert.equal(searchCalls.count, before);

      // Too-short and over-long queries.
      const short = await app.request('http://127.0.0.1:8788/api/search?q=a');
      assert.deepEqual(await short.json(), { results: [] });
      assert.equal(searchCalls.count, before, 'short q never calls TMDB');
      await app.request(`http://127.0.0.1:8788/api/search?q=${'x'.repeat(150)}`);
      assert.equal(searchCalls.urls.at(-1)!.searchParams.get('query')!.length, 100);
    } finally {
      db.close();
    }
  });
});

describe('GET /api/library', () => {
  it('groups by title, newest first, id-less entries listed, TMDB failure falls back to name', async () => {
    const db = openDatabase(':memory:');
    try {
      const insert = db.prepare(
        `INSERT INTO taste (id, kind, value, normalized_value, title_ref, strength, source, quote, created_at)
         VALUES (?, ?, ?, ?, ?, 'always', 'said', 'q', ?)`,
      );
      insert.run('n1', 'like', 'slow-burn thrillers', 'slow-burn thrillers', null, 6000);
      insert.run('o1', 'seen', 'Oldboy', 'oldboy', null, 5000);
      insert.run('p2', 'seen', 'Parasite', 'parasite', 'movie:496243', 4000);
      insert.run('p1', 'loved', 'Parasite', 'parasite', 'movie:496243', 3000);
      insert.run('t1', 'not_for_me', 'Tenet', 'tenet', 'movie:577922', 2000);

      const fetchImpl = makeFetch();
      // Tenet details deliberately 404 in this app via a wrapper.
      const failingFetch: typeof fetch = async (input) => {
        const url = new URL(String(input));
        if (url.pathname === '/3/movie/577922') {
          return new Response(JSON.stringify({ status_message: 'Not found' }), { status: 404 });
        }
        return fetchImpl(input);
      };
      const app = createApp({ config: loadConfig({ TMDB_API_TOKEN: 'tok' }), db, fetchImpl: failingFetch });
      const res = await app.request('http://127.0.0.1:8788/api/library');
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.equal(text.includes(SPOILY), false, 'no overview in library');
      const body = JSON.parse(text) as {
        items: Array<{
          type: string | null;
          id: number | null;
          title: string;
          year: string | null;
          posterUrl: string | null;
          loved: boolean;
          notForMe: boolean;
          watched: boolean;
          updatedAt: number;
          entryIds: string[];
        }>;
      };
      assert.deepEqual(body.items.map((i) => i.title), ['Oldboy', 'Parasite', 'Tenet'], 'newest first, notes excluded');

      const oldboy = body.items[0]!;
      assert.equal(oldboy.type, null);
      assert.equal(oldboy.id, null);
      assert.equal(oldboy.year, null);
      assert.equal(oldboy.posterUrl, null);
      assert.equal(oldboy.watched, true);
      assert.deepEqual(oldboy.entryIds, ['o1']);

      const parasite = body.items[1]!;
      assert.equal(parasite.type, 'movie');
      assert.equal(parasite.id, 496243);
      assert.equal(parasite.year, '2019');
      assert.equal(parasite.posterUrl, 'https://image.tmdb.org/t/p/w500/p-496243.jpg');
      assert.deepEqual(
        { loved: parasite.loved, notForMe: parasite.notForMe, watched: parasite.watched },
        { loved: true, notForMe: false, watched: true },
      );
      assert.equal(parasite.updatedAt, 4000);
      assert.deepEqual(new Set(parasite.entryIds), new Set(['p1', 'p2']));

      const tenet = body.items[2]!;
      assert.equal(tenet.title, 'Tenet', 'TMDB failure still returns the saved name');
      assert.equal(tenet.year, null);
      assert.equal(tenet.posterUrl, null);
      assert.equal(tenet.notForMe, true);
      assert.equal(tenet.watched, true, 'not_for_me implies watched (derived)');
      assert.deepEqual(tenet.entryIds, ['t1']);
    } finally {
      db.close();
    }
  });
});
