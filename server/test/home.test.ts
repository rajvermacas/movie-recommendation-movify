import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { openDatabase } from '../src/db.ts';
import { createApp } from '../src/index.ts';
import {
  buildHomeFeed,
  ignoredForVotes,
  isChildrensAnimatedTitle,
  isChildrensFranchiseTitle,
  moodFor,
  tasteLikesKidsAnimation,
} from '../src/home.ts';
import { createMemory } from '../src/memory.ts';
import type { HomeTitle } from '../src/home.ts';
import { createTmdbClient } from '../src/tools/tmdb.ts';
import type { TitleCard } from '../src/tools/tmdb.ts';
import type { TasteEntry } from '../src/memory.ts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const LANG_INDEX: Record<string, number> = { hi: 0, en: 1, ko: 2, ja: 3, fr: 4, de: 5, es: 6, it: 7 };
const MOVIE_GENRES = [28, 18, 35, 53, 14];
const TV_GENRES = [10759, 18, 35, 9648, 10765];

function discoverItem(lang: string, type: 'movie' | 'tv', vault: boolean, i: number) {
  const langIdx = LANG_INDEX[lang] ?? 1;
  const id = 100000 + langIdx * 1000 + (type === 'tv' ? 500 : 0) + (vault ? 20000 : 0) + i * 17 + 1;
  const genres = type === 'movie' ? MOVIE_GENRES : TV_GENRES;
  const currentYear = new Date().getFullYear();
  const year = vault && i === 3 ? currentYear : 2021; // i=3 vault item is brand new
  const galaxyVotes =
    lang === 'en' ? 2000 + i * 1000 : lang === 'hi' ? 180 + i * 50 : 600 + i * 300;
  const vaultVotes = lang === 'hi' ? 50 + i * 40 : 150 + i * 200;
  return {
    id,
    media_type: type,
    ...(type === 'movie' ? { title: `Title ${lang} ${type} ${i}` } : { name: `Title ${lang} ${type} ${i}` }),
    release_date: type === 'movie' ? `${year}-01-01` : undefined,
    first_air_date: type === 'tv' ? `${year}-01-01` : undefined,
    overview: 'Overview.',
    poster_path: i === 0 ? null : `/poster-${id}.jpg`,
    backdrop_path: `/backdrop-${id}.jpg`,
    vote_average: vault ? 7.3 + i * 0.2 : 7.5 + i * 0.3,
    vote_count: vault ? vaultVotes : galaxyVotes,
    original_language: lang,
    // i=0 no poster, i=2 animation, i=4 horror, i=5 documentary (all must be filtered/capped)
    genre_ids: [i === 5 ? 99 : i === 4 ? 27 : i === 2 ? 16 : genres[(langIdx + i) % genres.length]],
  };
}

function makeFetch(opts: { failLanguage?: string; ratingsFail?: boolean } = {}): typeof fetch {
  return async (input) => {
    const url = new URL(String(input));
    if (url.hostname === 'api.mdblist.com') {
      if (opts.ratingsFail) return json({ error: 'down' }, 500);
      return json({ imdbid: 'tt1375666', ratings: [{ source: 'imdb', value: 8.8, votes: 1000 }] });
    }
    if (url.pathname === '/3/movie/27205') {
      return json({
        id: 27205,
        title: 'Inception',
        release_date: '2010-07-16',
        overview: 'Dreams.',
        poster_path: '/inception.jpg',
        vote_average: 8.4,
        vote_count: 35000,
        original_language: 'en',
        genres: [{ id: 28, name: 'Action' }],
        external_ids: { imdb_id: 'tt1375666' },
      });
    }
    if (url.pathname.startsWith('/3/discover/')) {
      const lang = url.searchParams.get('with_original_language') ?? 'en';
      if (opts.failLanguage === lang) return json({ status_message: 'down' }, 503);
      const type = url.pathname.endsWith('/movie') ? 'movie' : 'tv';
      const vault = url.searchParams.has('vote_count.lte');
      return json({ results: [0, 1, 2, 3, 4, 5].map((i) => discoverItem(lang, type as 'movie' | 'tv', vault, i)) });
    }
    return json({ status_message: 'Not found' }, 404);
  };
}

type HomeBody = { galaxy: HomeTitle[]; vault: HomeTitle[]; personalised: boolean };

describe('moodFor / ignoredForVotes', () => {
  it('matches real titles by their TMDB genre ids (rating never changes mood)', () => {
    // Prisoners: Drama, Thriller, Crime
    assert.equal(moodFor([18, 53, 80], 8.1), 'dark');
    assert.equal(moodFor([18, 53, 80], 9.9), 'dark');
    // Dark (TV): Crime, Drama, Mystery, Sci-Fi & Fantasy
    assert.equal(moodFor([80, 18, 9648, 10765], 8.7), 'mind');
    // Coherence: Science Fiction, Thriller, Drama
    assert.equal(moodFor([878, 53, 18], 7.2), 'mind');
    // Breaking Bad (TV): Crime, Drama, Mystery
    assert.equal(moodFor([80, 18, 9648], 9.5), 'dark');
    // Paddington 2: Comedy, Family
    assert.equal(moodFor([35, 10751], 7.8), 'warm');
    // Your Name: Animation, Romance, Fantasy
    assert.equal(moodFor([16, 10749, 14], 8.5), 'dreamy');
    // Mad Max: Fury Road: Action, Adventure, Science Fiction
    assert.equal(moodFor([28, 12, 878], 8.1), 'wild');
    // The Family Man (TV): Action & Adventure, Drama — wild or dark both acceptable
    assert.ok(['wild', 'dark'].includes(moodFor([10759, 18], 8.7)));
    // Plain drama / mystery alone fall through to daylight; romance alone is warm.
    assert.equal(moodFor([18], 9.0), 'daylight');
    assert.equal(moodFor([9648], 9.0), 'daylight');
    assert.equal(moodFor([10749], 7.0), 'warm');
    assert.equal(moodFor([], null), 'daylight');
  });

  it('ignored level falls with votes per language range, clamped to 50..99', () => {
    assert.equal(ignoredForVotes(120), 99);
    assert.equal(ignoredForVotes(1200), 50);
    assert.ok(ignoredForVotes(200) > ignoredForVotes(1000));
    assert.equal(ignoredForVotes(10), 99);
    assert.equal(ignoredForVotes(100000), 50);
    // Hindi votes undercount fame: 40..250 maps onto the same 99..50 scale.
    assert.equal(ignoredForVotes(40, 'hi'), 99);
    assert.equal(ignoredForVotes(250, 'hi'), 50);
    assert.ok(ignoredForVotes(60, 'hi') > ignoredForVotes(200, 'hi'));
    assert.ok(ignoredForVotes(250, 'hi') < ignoredForVotes(250, 'en'));
  });
});

describe('tmdb.discoverTitles params', () => {
  it('sends without_genres and release-date bounds, and versions the cache key', async () => {
    const db = openDatabase(':memory:');
    try {
      const seen: URL[] = [];
      const tmdb = createTmdbClient({
        apiToken: 'tok',
        db,
        fetchImpl: async (input) => {
          seen.push(new URL(String(input)));
          return json({ results: [] });
        },
      });
      await tmdb.discoverTitles({
        type: 'movie',
        withoutGenres: '99,10402',
        dateTo: '2020-06-01',
        cacheVersion: 'home-v2',
      });
      await tmdb.discoverTitles({ type: 'tv', withoutGenres: '99', yearTo: 2020 });
      assert.equal(seen[0]?.searchParams.get('without_genres'), '99,10402');
      assert.equal(seen[0]?.searchParams.get('primary_release_date.lte'), '2020-06-01');
      assert.equal(seen[1]?.searchParams.get('without_genres'), '99');
      assert.equal(seen[1]?.searchParams.get('first_air_date.lte'), '2020-12-31');
      const keys = (db.prepare('SELECT key FROM cache').all() as Array<{ key: string }>).map((r) => r.key);
      assert.ok(keys.some((k) => k.includes('home-v2')), `cache key bumped: ${keys.join(', ')}`);
    } finally {
      db.close();
    }
  });
});

describe('/api/home', () => {
  it('returns varied poster-only galaxy+vault, no overlap, deterministic per day', async () => {
    const db = openDatabase(':memory:');
    try {
      const app = createApp({ config: loadConfig({ TMDB_API_TOKEN: 'tok' }), db, fetchImpl: makeFetch() });
      const res = await app.request('http://127.0.0.1:8788/api/home');
      assert.equal(res.status, 200);
      const body = (await res.json()) as HomeBody;

      assert.ok(body.galaxy.length > 0 && body.galaxy.length <= 24);
      assert.ok(body.vault.length > 0 && body.vault.length <= 14);
      assert.equal(body.personalised, false);
      assert.ok(body.galaxy.every((t) => t.posterUrl !== null && t.ignored === null));
      assert.ok(body.vault.every((t) => t.posterUrl !== null && t.ignored !== null && t.ignored >= 50 && t.ignored <= 99));

      const galaxyFloor = (lang: string | null) => (lang === 'en' ? 1500 : lang === 'hi' ? 150 : 500);
      assert.ok(
        body.galaxy.every((t) => (t.rating ?? 0) >= 7.0 && t.votes >= galaxyFloor(t.language)),
        'galaxy vote floors by language',
      );
      const cutoffYear = new Date().getFullYear() - 2;
      assert.ok(
        body.vault.every((t) => {
          const range = t.language === 'hi' ? { min: 40, max: 250 } : { min: 120, max: 1200 };
          return (
            (t.rating ?? 0) >= 7.2 &&
            t.votes >= range.min &&
            t.votes <= range.max &&
            (t.year === null || Number(t.year) <= cutoffYear)
          );
        }),
        'vault rating/votes/release-age rules',
      );

      const excluded = new Set([99, 10402, 10762, 10763, 10764, 10767, 10766, 10770]);
      assert.ok(
        [...body.galaxy, ...body.vault].every((t) => !t.genreIds.some((g) => excluded.has(g))),
        'documentary/music/kids/news/reality/talk/soap/tv-movie excluded',
      );
      assert.ok(body.galaxy.filter((t) => t.genreIds.includes(16)).length <= 3, 'galaxy at most 3 animated');
      assert.ok(body.vault.filter((t) => t.genreIds.includes(16)).length <= 2, 'vault at most 2 animated');
      const series = body.galaxy.filter((t) => t.type === 'tv').length;
      assert.ok(series >= 8 && series <= 11, `galaxy about 40% series (got ${series}/${body.galaxy.length})`);
      assert.ok(
        body.vault.some((t) => t.genreIds.some((g) => [53, 9648, 80, 878, 10765, 18].includes(g))),
        'vault weighted towards thriller/mystery/crime/sci-fi/drama',
      );

      const refs = new Set([...body.galaxy, ...body.vault].map((t) => `${t.type}:${t.id}`));
      assert.equal(refs.size, body.galaxy.length + body.vault.length, 'no overlap / no duplicates');

      const langs = new Set(body.galaxy.map((t) => t.language));
      for (const lang of ['hi', 'en', 'ko', 'ja']) assert.ok(langs.has(lang), `galaxy has ${lang}`);
      assert.ok([...langs].some((l) => ['fr', 'de', 'es', 'it'].includes(l ?? '')), 'galaxy has a European language');
      assert.ok(new Set(body.galaxy.map((t) => t.type)).size === 2, 'galaxy mixes movie and tv');

      const again = (await (await app.request('http://127.0.0.1:8788/api/home')).json()) as HomeBody;
      assert.deepEqual(again.galaxy.map((t) => t.id), body.galaxy.map((t) => t.id));
    } finally {
      db.close();
    }
  });

  it('applies seen exclusions, always-avoid genres, and language personalisation', async () => {
    const db = openDatabase(':memory:');
    try {
      const memory = createMemory(db);
      memory.remember({ kind: 'language', value: 'Korean' });
      memory.remember({ kind: 'avoid', value: 'horror movies', strength: 'always' });
      const seenId = discoverItem('en', 'movie', false, 1).id;
      memory.remember({ kind: 'seen', value: 'Already Watched', titleRef: `movie:${seenId}` });

      const app = createApp({ config: loadConfig({ TMDB_API_TOKEN: 'tok' }), db, fetchImpl: makeFetch() });
      const body = (await (await app.request('http://127.0.0.1:8788/api/home')).json()) as HomeBody;
      assert.equal(body.personalised, true);
      assert.ok(body.galaxy.some((t) => t.language === 'ko'), 'Korean titles shifted in');
      assert.ok([...body.galaxy, ...body.vault].every((t) => !t.genreIds.includes(27)), 'horror avoided');
      assert.ok([...body.galaxy, ...body.vault].every((t) => t.id !== seenId), 'seen title excluded');
    } finally {
      db.close();
    }
  });

  it('survives partial TMDB failure and 503s on total outage', async () => {
    const db = openDatabase(':memory:');
    try {
      const partial = createApp({
        config: loadConfig({ TMDB_API_TOKEN: 'tok' }),
        db,
        fetchImpl: makeFetch({ failLanguage: 'de' }),
      });
      const res = await partial.request('http://127.0.0.1:8788/api/home');
      assert.equal(res.status, 200);
      const body = (await res.json()) as HomeBody;
      assert.ok(body.galaxy.length > 0);

      const down = createApp({
        config: loadConfig({ TMDB_API_TOKEN: 'tok' }),
        db: openDatabase(':memory:'),
        fetchImpl: async () => json({ status_message: 'down' }, 503),
      });
      const rel = await down.request('http://127.0.0.1:8788/api/home');
      assert.equal(rel.status, 503);
      assert.match(((await rel.json()) as { error: string }).error, /unavailable.*TMDB|TMDB.*unavailable/i);
    } finally {
      db.close();
    }
  });
});

describe('/api/title ratings + mood', () => {
  it('returns mood and ratings on success', async () => {
    const db = openDatabase(':memory:');
    try {
      const app = createApp({
        config: loadConfig({ TMDB_API_TOKEN: 'tok', MDBLIST_API_KEY: 'mdb' }),
        db,
        fetchImpl: makeFetch(),
      });
      const res = await app.request('http://127.0.0.1:8788/api/title/movie/27205');
      assert.equal(res.status, 200);
      const body = (await res.json()) as { mood: string; ratings: { provider: string; scores: unknown[] } | null };
      assert.equal(body.mood, 'wild');
      assert.equal(body.ratings?.provider, 'mdblist');
      assert.equal(body.ratings?.scores.length, 1);
    } finally {
      db.close();
    }
  });

  it('ratings failure does not fail the title; unknown title is a proper 404', async () => {
    const db = openDatabase(':memory:');
    try {
      const app = createApp({
        config: loadConfig({ TMDB_API_TOKEN: 'tok', MDBLIST_API_KEY: 'mdb' }),
        db,
        fetchImpl: makeFetch({ ratingsFail: true }),
      });
      const res = await app.request('http://127.0.0.1:8788/api/title/movie/27205');
      assert.equal(res.status, 200);
      const body = (await res.json()) as { mood: string; ratings: unknown; ratingsError?: string };
      assert.equal(body.mood, 'wild');
      assert.equal(body.ratings, null);
      assert.equal(typeof body.ratingsError, 'string');

      const missing = await app.request('http://127.0.0.1:8788/api/title/movie/999999');
      assert.equal(missing.status, 404);
      assert.equal(typeof ((await missing.json()) as { error: string }).error, 'string');
    } finally {
      db.close();
    }
  });
});

describe("children's franchises in the home feed", () => {
  const card = (over: Partial<TitleCard> & Pick<TitleCard, 'id' | 'type' | 'title'>): TitleCard => ({
    year: '2020',
    overview: 'Overview.',
    posterUrl: '/poster.jpg',
    backdropUrl: null,
    rating: 8.0,
    votes: 4000,
    language: 'en',
    genreIds: [18],
    ...over,
  });

  const POOL: TitleCard[] = [
    card({ id: 101, type: 'movie', title: 'Pokémon: The First Movie', genreIds: [16, 10751, 35], year: '1999' }),
    card({ id: 103, type: 'movie', title: 'Midnight Ronin', genreIds: [16, 28] }),
    card({ id: 104, type: 'movie', title: 'Quiet Harbour', genreIds: [18] }),
    card({ id: 105, type: 'tv', title: 'Rainbow Pup Academy', genreIds: [16, 10762] }),
    card({ id: 106, type: 'tv', title: 'Harbour Nights', genreIds: [18, 80] }),
    // Vault-range (low votes, old) copies.
    card({ id: 201, type: 'movie', title: 'Pokémon Forever', genreIds: [16, 10751], votes: 800, rating: 7.6, year: '2001' }),
    card({ id: 202, type: 'movie', title: 'Old Quiet Drama', genreIds: [18], votes: 800, rating: 7.6, year: '2001' }),
    card({ id: 203, type: 'tv', title: 'Old Harbour Series', genreIds: [18], votes: 800, rating: 7.6, year: '2001' }),
  ];

  function fakeDiscover() {
    return async (params: { type: string; withoutGenres?: string | number | readonly (string | number)[] }) => {
      const excluded = new Set(
        String(params.withoutGenres ?? '')
          .split(',')
          .map((v) => Number(v.trim()))
          .filter((n) => Number.isInteger(n)),
      );
      return POOL.filter(
        (c) => c.type === params.type && !c.genreIds.some((g) => excluded.has(g)),
      );
    };
  }

  const tasteEntry = (value: string, kind: TasteEntry['kind'] = 'like'): TasteEntry =>
    ({
      id: `t-${value}`,
      kind,
      value,
      strength: 'always',
      source: 'said',
      quote: value,
      createdAt: 0,
    }) as TasteEntry;

  it('detects children\'s franchises and kids-animation taste', () => {
    assert.equal(isChildrensFranchiseTitle('Pokémon: The First Movie'), true);
    assert.equal(isChildrensFranchiseTitle('Detective Pikachu'), true);
    assert.equal(isChildrensFranchiseTitle('PAW Patrol: The Movie'), true);
    assert.equal(isChildrensAnimatedTitle({ title: 'Generic Toons', genreIds: [16, 10751] }), true);
    assert.equal(isChildrensAnimatedTitle({ title: 'Midnight Ronin', genreIds: [16, 28] }), false);
    assert.equal(tasteLikesKidsAnimation([tasteEntry('animation for kids')]), true);
    assert.equal(tasteLikesKidsAnimation([tasteEntry('kids animation')]), true);
    assert.equal(tasteLikesKidsAnimation([tasteEntry("children's animated shows")]), true);
    assert.equal(tasteLikesKidsAnimation([tasteEntry('I love anime')]), false);
    assert.equal(tasteLikesKidsAnimation([tasteEntry('animation for kids', 'avoid')]), false);
  });

  it('drops Pokémon and other kids animation by default, but keeps adult animation', async () => {
    const feed = await buildHomeFeed({
      discover: fakeDiscover(),
      entries: [],
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    const all = [...feed.galaxy, ...feed.vault];
    assert.ok(all.length > 0);
    assert.ok(all.every((t) => !/pokémon/i.test(t.title)), 'no Pokémon in feed');
    assert.ok(all.every((t) => t.title !== 'Rainbow Pup Academy'), 'kids-genre show excluded');
    assert.ok(all.some((t) => t.title === 'Midnight Ronin'), 'adult animation kept');
    assert.ok(all.some((t) => t.title === 'Quiet Harbour'), 'drama kept');
  });

  it('allows kids animation when the stored taste likes animation for kids', async () => {
    const feed = await buildHomeFeed({
      discover: fakeDiscover(),
      entries: [tasteEntry('animation for kids')],
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    const titles = [...feed.galaxy, ...feed.vault].map((t) => t.title);
    assert.ok(titles.some((t) => /pokémon/i.test(t)), 'Pokémon allowed for this taste');
    assert.ok(titles.includes('Rainbow Pup Academy'), 'kids-genre animated show allowed');
  });
});
