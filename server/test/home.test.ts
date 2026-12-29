import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { openDatabase } from '../src/db.ts';
import { createApp } from '../src/index.ts';
import {
  MAX_RESOLVED_TITLE_REFS,
  buildFreshHomeFeed,
  buildHomeFeed,
  ignoredForVotes,
  isChildrensAnimatedTitle,
  isChildrensFranchiseTitle,
  moodFor,
  parsePreferences,
  resolveTitleTasteWeights,
  tasteLikesKidsAnimation,
} from '../src/home.ts';
import { createMemory } from '../src/memory.ts';
import type { HomeTitle } from '../src/home.ts';
import { UpstreamError } from '../src/http.ts';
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
    assert.equal(moodFor([12, 878, 18], 7.0), 'mind'); // sci-fi adventure is not wild
    assert.equal(moodFor([18, 37], 8.2), 'wild'); // western
    assert.equal(moodFor([12, 18, 10749, 10752, 37], 7.5), 'wild');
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
      assert.ok(
        [...body.galaxy, ...body.vault].every((t) => t.overview === ''),
        'raw TMDB overviews are blanked in /api/home',
      );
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
      const body = (await res.json()) as {
        mood: string;
        overview: string;
        synopsis: string | null;
        ratings: { provider: string; scores: unknown[] } | null;
      };
      assert.equal(body.mood, 'wild');
      assert.equal(body.overview, '', 'raw TMDB overview is blanked in /api/title');
      assert.equal(body.synopsis, null, 'no cached synopsis yet');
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

  it('allows kids animation in the galaxy only when the taste asks for it; the vault never shows them', async () => {
    const feed = await buildHomeFeed({
      discover: fakeDiscover(),
      entries: [tasteEntry('animation for kids')],
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    const galaxyTitles = feed.galaxy.map((t) => t.title);
    const vaultTitles = feed.vault.map((t) => t.title);
    assert.ok(galaxyTitles.some((t) => /pokémon/i.test(t)), 'Pokémon allowed in galaxy for this taste');
    assert.ok(galaxyTitles.includes('Rainbow Pup Academy'), 'kids-genre animated show allowed in galaxy');
    assert.ok(vaultTitles.every((t) => !/pokémon/i.test(t)), 'vault never shows Pokémon');
    assert.ok(vaultTitles.every((t) => t !== 'Rainbow Pup Academy'), 'vault never shows kids-genre shows');
  });
});

describe('loved titles feed home recommendations by real attributes', () => {
  const entry = (value: string, kind: TasteEntry['kind'], titleRef?: string): TasteEntry =>
    ({
      id: `e-${kind}-${value}`,
      kind,
      value,
      ...(titleRef ? { titleRef } : {}),
      strength: 'always',
      source: 'said',
      quote: value,
      createdAt: 0,
    }) as TasteEntry;

  const LOVED_DETAILS: Record<string, { genreIds: number[]; language: string }> = {
    'movie:496243': { genreIds: [18, 53, 35], language: 'ko' }, // Parasite: Drama, Thriller, Comedy
    'tv:95396': { genreIds: [18, 9648, 10765], language: 'en' }, // Severance: Drama, Mystery, Sci-Fi & Fantasy
    'movie:155': { genreIds: [28, 80, 18, 9648], language: 'en' }, // The Dark Knight: Action, Crime, Drama, Mystery
    'movie:372058': { genreIds: [16, 18, 14, 10749], language: 'ja' }, // Your Name: Animation, Drama, Fantasy, Romance
  };
  const lovedEntries: TasteEntry[] = [
    entry('Parasite', 'loved', 'movie:496243'),
    entry('Severance', 'loved', 'tv:95396'),
    entry('The Dark Knight', 'loved', 'movie:155'),
    entry('Your Name', 'loved', 'movie:372058'),
  ];
  const resolver = async (type: string, id: number) => {
    const found = LOVED_DETAILS[`${type}:${id}`];
    if (!found) throw new Error(`no details for ${type}:${id}`);
    return { genreIds: found.genreIds, language: found.language };
  };

  it('never keyword-matches title entries on their names', async () => {
    const fromTitle = parsePreferences([entry('The Dark Knight', 'loved', 'movie:155')]);
    assert.equal(fromTitle.moods.size, 0, 'title words are not a mood');
    assert.equal(fromTitle.genreIds.size, 0);
    assert.equal(fromTitle.languages.size, 0);

    const fromSpeech = parsePreferences([
      entry('dark thrillers', 'like'),
      entry('Korean slow-burn', 'like'),
    ]);
    assert.ok(fromSpeech.moods.has('dark'));
    assert.ok(fromSpeech.genreIds.has(53));
    assert.ok(fromSpeech.languages.has('ko'));

    // A candidate title containing "Dark" gains nothing from its name.
    const weights = await resolveTitleTasteWeights(
      [entry('Dark Waters', 'loved', 'movie:999')],
      async () => ({ genreIds: [18], language: 'en' }),
    );
    assert.equal(weights.genreWeights.get(18), 1);
    assert.equal(weights.moodWeights.get('daylight'), 1);
    assert.equal(weights.moodWeights.get('dark') ?? 0, 0);

    // not_for_me: smaller negative genre weight, never language.
    const negative = await resolveTitleTasteWeights(
      [entry('Some Film', 'not_for_me', 'movie:998')],
      async () => ({ genreIds: [53, 18], language: 'ko' }),
    );
    assert.equal(negative.genreWeights.get(53), -0.5);
    assert.equal(negative.languageWeights.size, 0);
  });

  function makePool() {
    const langs = ['hi', 'en', 'ko', 'ja', 'fr', 'de', 'es', 'it'];
    const base = (over: Partial<TitleCard> & Pick<TitleCard, 'id' | 'type' | 'title'>): TitleCard => ({
      year: '2020',
      overview: 'Overview.',
      posterUrl: '/poster.jpg',
      backdropUrl: null,
      rating: 8.0,
      votes: 5000,
      language: 'en',
      genreIds: [18],
      ...over,
    });
    const galaxyPool: TitleCard[] = [];
    langs.forEach((lang, langIdx) => {
      const movieGenres: number[][] = [[53, 18], [80, 18], [35, 18], [37]];
      const tvGenres: number[][] = [[10765, 9648, 18], [80, 9648], [18], [37]];
      movieGenres.forEach((genreIds, i) => {
        galaxyPool.push(
          base({
            id: 100000 + langIdx * 1000 + i * 17 + 1,
            type: 'movie',
            title: i === 0 ? `Dark Harbor ${lang}` : `${lang} movie ${i}`,
            language: lang,
            genreIds,
          }),
        );
      });
      tvGenres.forEach((genreIds, i) => {
        galaxyPool.push(
          base({
            id: 100000 + langIdx * 1000 + 500 + i * 17 + 1,
            type: 'tv',
            title: `${lang} series ${i}`,
            language: lang,
            genreIds,
          }),
        );
      });
    });
    // The beloved titles themselves are in the discover pool.
    galaxyPool.push(
      base({ id: 496243, type: 'movie', title: 'Parasite', language: 'ko', genreIds: [18, 53, 35], rating: 8.5 }),
      base({ id: 95396, type: 'tv', title: 'Severance', language: 'en', genreIds: [18, 9648, 10765], rating: 8.7 }),
      base({ id: 155, type: 'movie', title: 'The Dark Knight', language: 'en', genreIds: [28, 80, 18, 9648], rating: 9.0 }),
      base({ id: 372058, type: 'movie', title: 'Your Name', language: 'ja', genreIds: [16, 18, 14, 10749], rating: 8.4 }),
      base({ id: 777, type: 'movie', title: 'Seen Film', language: 'en', genreIds: [18] }),
    );
    const vaultPool: TitleCard[] = [];
    langs.forEach((lang, langIdx) => {
      vaultPool.push(
        base({ id: 200000 + langIdx * 1000 + 1, type: 'movie', title: `${lang} vault movie`, language: lang, genreIds: [18, 53], votes: 800, rating: 7.6, year: '2001' }),
        base({ id: 200000 + langIdx * 1000 + 501, type: 'tv', title: `${lang} vault series`, language: lang, genreIds: [18], votes: 800, rating: 7.6, year: '2001' }),
      );
    });
    const discover = async (params: { type: string; originalLanguage?: string; maxVotes?: number }) => {
      const pool = params.maxVotes !== undefined ? vaultPool : galaxyPool;
      return pool.filter(
        (c) => c.type === params.type && c.language === (params.originalLanguage ?? c.language),
      );
    };
    return { discover, galaxyPool };
  }

  function moodCounts(feed: { galaxy: HomeTitle[] }): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const t of feed.galaxy) counts[t.mood] = (counts[t.mood] ?? 0) + 1;
    return counts;
  }

  it('caps moods/languages, excludes the loved titles, and keeps discovery picks', async () => {
    const { discover } = makePool();
    const entries = [...lovedEntries, entry('Seen Film', 'seen', 'movie:777')];
    const feed = await buildHomeFeed({
      discover,
      getTitleDetails: resolver,
      entries,
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    const all = [...feed.galaxy, ...feed.vault];
    for (const id of [496243, 95396, 155, 372058, 777]) {
      assert.ok(all.every((t) => t.id !== id), `title ${id} excluded`);
    }
    assert.equal(feed.galaxy.length, 24);
    const moods = moodCounts(feed);
    for (const [mood, count] of Object.entries(moods)) {
      assert.ok(count <= 9, `mood ${mood} at most 40% of 24 (got ${count})`);
    }
    const langCounts: Record<string, number> = {};
    for (const t of feed.galaxy) langCounts[t.language ?? '?'] = (langCounts[t.language ?? '?'] ?? 0) + 1;
    for (const [lang, count] of Object.entries(langCounts)) {
      assert.ok(count <= 8, `language ${lang} at most about 35% of 24 (got ${count})`);
    }
    // Discovery reserve: at least ~20% of the galaxy matches none of the
    // learned taste (not a loved language, genre, or mood).
    const lovedGenres = new Set([18, 53, 35, 9648, 10765, 28, 80, 16, 14, 10749]);
    const discovery = feed.galaxy.filter(
      (t) =>
        !['ko', 'en', 'ja'].includes(t.language ?? '') &&
        !t.genreIds.some((g) => lovedGenres.has(g)) &&
        !['dark', 'mind', 'dreamy'].includes(t.mood),
    );
    assert.ok(discovery.length >= 5, `at least 5 discovery picks (got ${discovery.length})`);
    assert.equal(feed.personalised, true);
  });

  it('Korean and thriller presence rise after loving Parasite', async () => {
    const { discover } = makePool();
    const before = await buildHomeFeed({
      discover,
      getTitleDetails: resolver,
      entries: [],
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    const after = await buildHomeFeed({
      discover,
      getTitleDetails: resolver,
      entries: [entry('Parasite', 'loved', 'movie:496243')],
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    const koBefore = before.galaxy.filter((t) => t.language === 'ko').length;
    const koAfter = after.galaxy.filter((t) => t.language === 'ko').length;
    const thrBefore = before.galaxy.filter((t) => t.genreIds.includes(53)).length;
    const thrAfter = after.galaxy.filter((t) => t.genreIds.includes(53)).length;
    assert.ok(koAfter > koBefore, `Korean picks rose (${koBefore} -> ${koAfter})`);
    assert.ok(thrAfter >= thrBefore, `thriller picks did not fall (${thrBefore} -> ${thrAfter})`);
    assert.ok(after.galaxy.every((t) => t.id !== 496243), 'Parasite itself excluded');
  });

  it('details failure still returns a feed with loved titles excluded', async () => {
    const { discover } = makePool();
    const feed = await buildHomeFeed({
      discover,
      getTitleDetails: async () => {
        throw new Error('TMDB down');
      },
      entries: lovedEntries,
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    assert.ok(feed.galaxy.length > 0);
    assert.ok([...feed.galaxy, ...feed.vault].every((t) => ![496243, 95396, 155, 372058].includes(t.id)));
    assert.equal(feed.personalised, false);
  });

  it('no taste gives personalised false and resolves nothing', async () => {
    const { discover } = makePool();
    let calls = 0;
    const feed = await buildHomeFeed({
      discover,
      getTitleDetails: async (type: string, id: number) => {
        calls += 1;
        return resolver(type, id);
      },
      entries: [],
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    assert.equal(feed.personalised, false);
    assert.equal(calls, 0);
  });

  it('limits how many recent title refs are resolved', async () => {
    const { discover } = makePool();
    let calls = 0;
    const entries = Array.from({ length: 15 }, (_, i) => entry(`Film ${i}`, 'loved', `movie:${9000 + i}`));
    await buildHomeFeed({
      discover,
      getTitleDetails: async () => {
        calls += 1;
        return { genreIds: [18], language: 'en' };
      },
      entries,
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    assert.equal(calls, MAX_RESOLVED_TITLE_REFS);
  });

  it('malformed or missing titleRef falls back to name exclusion with no guessing', async () => {
    const { discover } = makePool();
    let resolveCalls = 0;
    const countingResolver = async (type: string, id: number) => {
      resolveCalls += 1;
      return resolver(type, id);
    };
    const malformed = await buildHomeFeed({
      discover,
      getTitleDetails: countingResolver,
      entries: [entry('Parasite', 'loved', 'movie/496243')],
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    assert.ok(
      [...malformed.galaxy, ...malformed.vault].every((t) => t.title !== 'Parasite'),
      'malformed ref: Parasite excluded by name',
    );
    assert.equal(resolveCalls, 0, 'malformed ref is not resolved/guessed');

    const missing = await buildHomeFeed({
      discover,
      getTitleDetails: countingResolver,
      entries: [entry('Parasite', 'loved')],
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    assert.ok(
      [...missing.galaxy, ...missing.vault].every((t) => t.title !== 'Parasite'),
      'missing ref: Parasite excluded by name',
    );
    assert.equal(resolveCalls, 0);
  });

  it('thin and one-language pools still fill the feed (caps relax stepwise)', async () => {
    const mk = (id: number, genreIds: number[]): TitleCard => ({
      id,
      type: id % 2 === 0 ? 'movie' : 'tv',
      title: `Pool Title ${id}`,
      year: '2020',
      overview: 'Overview.',
      posterUrl: '/poster.jpg',
      backdropUrl: null,
      rating: 8.0,
      votes: 5000,
      language: 'en',
      genreIds,
    });
    // Thin pool: 12 candidates, one language, mostly one mood.
    const thinPool = [
      ...Array.from({ length: 8 }, (_, i) => mk(1000 + i * 2, [53, 18])),
      ...Array.from({ length: 4 }, (_, i) => mk(2000 + i * 2 + 1, [18])),
    ];
    const thinDiscover = async (params: { type: string; maxVotes?: number }) =>
      params.maxVotes !== undefined ? [] : thinPool.filter((c) => c.type === params.type);
    const thin = await buildHomeFeed({
      discover: thinDiscover,
      entries: [],
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    assert.equal(thin.galaxy.length, 12, 'all thin-pool candidates returned, not a nearly empty feed');

    // One-language pool: 30 candidates, all English.
    const oneLangPool = Array.from({ length: 30 }, (_, i) =>
      mk(3000 + i * 2, [[53, 18], [18], [35, 18], [10765, 9648]][i % 4]!),
    );
    const oneLangDiscover = async (params: { type: string; maxVotes?: number }) =>
      params.maxVotes !== undefined ? [] : oneLangPool.filter((c) => c.type === params.type);
    const oneLang = await buildHomeFeed({
      discover: oneLangDiscover,
      entries: [],
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    assert.equal(oneLang.galaxy.length, 24, 'one-language pool fills the galaxy');
    assert.ok(oneLang.galaxy.every((t) => t.language === 'en'));
  });

  it('spoken like/dislike/avoid/language entries shape both galaxy and vault', async () => {
    const mk = (id: number, type: 'movie' | 'tv', lang: string, genreIds: number[], votes: number, year: string): TitleCard => ({
      id,
      type,
      title: `Spoken Pool ${id}`,
      year,
      overview: '',
      posterUrl: '/poster.jpg',
      backdropUrl: null,
      rating: 8.0,
      votes,
      language: lang,
      genreIds,
    });
    const galaxyPool: TitleCard[] = [
      mk(1, 'movie', 'ko', [53, 18], 5000, '2020'),
      mk(2, 'movie', 'ja', [18], 5000, '2020'),
      mk(3, 'movie', 'en', [27], 5000, '2020'),
      mk(4, 'tv', 'en', [35], 5000, '2020'),
      mk(5, 'tv', 'fr', [18], 5000, '2020'),
    ];
    const vaultPool: TitleCard[] = [
      mk(101, 'movie', 'ko', [53, 18], 800, '2001'),
      mk(102, 'movie', 'ja', [18], 800, '2001'),
      mk(103, 'movie', 'en', [27], 800, '2001'),
      mk(104, 'tv', 'en', [35], 800, '2001'),
      mk(105, 'tv', 'fr', [18], 800, '2001'),
    ];
    const discover = async (params: { type: string; maxVotes?: number }) =>
      (params.maxVotes !== undefined ? vaultPool : galaxyPool).filter((c) => c.type === params.type);
    const feed = await buildHomeFeed({
      discover,
      entries: [
        entry('Korean thrillers', 'like'),
        entry('horror', 'dislike'),
        entry('comedy movies', 'avoid'),
        entry('Japanese', 'language'),
      ],
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    const all = [...feed.galaxy, ...feed.vault];
    assert.ok(all.every((t) => !t.genreIds.includes(27)), 'disliked horror excluded everywhere');
    assert.ok(all.every((t) => !t.genreIds.includes(35)), 'avoided comedy excluded everywhere');
    assert.ok(all.some((t) => t.language === 'ko'), 'spoken like brings Korean in');
    assert.ok(all.some((t) => t.language === 'ja'), 'spoken language brings Japanese in');
    assert.equal(feed.personalised, true);
  });

  it('a new reaction is reflected at once while discover results stay cached', async () => {
    const db = openDatabase(':memory:');
    try {
      let discoverCalls = 0;
      const item = (id: number, title: string, lang: string, genreIds: number[]) => ({
        id,
        title,
        name: title,
        media_type: 'movie',
        release_date: '2019-01-01',
        first_air_date: '2019-01-01',
        overview: 'Overview.',
        poster_path: `/p-${id}.jpg`,
        backdrop_path: null,
        vote_average: 8.5,
        vote_count: 18000,
        original_language: lang,
        genre_ids: genreIds,
      });
      const fetchImpl: typeof fetch = async (input) => {
        const url = new URL(String(input));
        if (url.pathname.startsWith('/3/discover/')) {
          discoverCalls += 1;
          const isTv = url.pathname.endsWith('/tv');
          return json({
            results: isTv
              ? [item(113, 'Orbital Series', 'en', [18, 9648])]
              : [
                  item(496243, 'Parasite', 'ko', [18, 53, 35]),
                  item(111, 'Seoul Signal', 'ko', [18, 53]),
                  item(112, 'Harbour Drama', 'en', [18]),
                ],
          });
        }
        const m = /^\/3\/(movie|tv)\/(\d+)$/.exec(url.pathname);
        if (m) {
          const id = Number(m[2]);
          return json({
            id,
            title: id === 496243 ? 'Parasite' : `Title ${id}`,
            name: id === 496243 ? 'Parasite' : `Title ${id}`,
            release_date: '2019-01-01',
            first_air_date: '2019-01-01',
            overview: 'Overview.',
            poster_path: `/p-${id}.jpg`,
            vote_average: 8.5,
            vote_count: 18000,
            original_language: id === 496243 ? 'ko' : 'en',
            genres: id === 496243
              ? [{ id: 18, name: 'Drama' }, { id: 53, name: 'Thriller' }, { id: 35, name: 'Comedy' }]
              : [{ id: 18, name: 'Drama' }],
          });
        }
        return json({ status_message: 'Not found' }, 404);
      };
      const app = createApp({ config: loadConfig({ TMDB_API_TOKEN: 'tok' }), db, fetchImpl });

      const first = (await (await app.request('http://127.0.0.1:8788/api/home')).json()) as HomeTitle[] & {
        galaxy: HomeTitle[];
        vault: HomeTitle[];
      };
      assert.ok([...first.galaxy, ...first.vault].some((t) => t.title === 'Parasite'), 'Parasite present before reaction');
      const discoverCallsAfterFirst = discoverCalls;
      assert.ok(discoverCallsAfterFirst > 0);

      const react = await app.request('http://127.0.0.1:8788/api/reactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'movie', id: 496243, title: 'Parasite', reaction: 'loved' }),
      });
      assert.equal(react.status, 201);

      const second = (await (await app.request('http://127.0.0.1:8788/api/home')).json()) as {
        galaxy: HomeTitle[];
        vault: HomeTitle[];
        personalised: boolean;
      };
      assert.ok(
        [...second.galaxy, ...second.vault].every((t) => t.title !== 'Parasite'),
        'Parasite excluded immediately after the reaction',
      );
      assert.equal(discoverCalls, discoverCallsAfterFirst, 'discover results served from cache, list recomputed');
    } finally {
      db.close();
    }
  });
});

describe('/api/home/fresh', () => {
  const freshEntry = (value: string, kind: TasteEntry['kind'], titleRef?: string): TasteEntry =>
    ({
      id: `f-${kind}-${value}`,
      kind,
      value,
      ...(titleRef ? { titleRef } : {}),
      strength: 'always',
      source: 'said',
      quote: value,
      createdAt: 0,
    }) as TasteEntry;

  const refOf = (t: { type: string; id: number }) => `${t.type}:${t.id}`;

  // Page-aware mock discover: each TMDB page yields disjoint ids.
  function pageAwareDiscover(failLang?: string) {
    const langs = ['hi', 'en', 'ko', 'ja', 'fr', 'de', 'es', 'it'];
    const genreCycle = [[53, 18], [18], [35, 18], [80, 9648], [37], [10765, 9648]];
    return async (params: { type: string; originalLanguage?: string; maxVotes?: number; page?: number }) => {
      if (failLang && params.originalLanguage === failLang) throw new Error('TMDB down for lang');
      const page = params.page ?? 1;
      const vault = params.maxVotes !== undefined;
      const langIdx = Math.max(0, langs.indexOf(params.originalLanguage ?? 'en'));
      return Array.from({ length: vault ? 4 : 10 }, (_, i) => ({
        id: page * 1_000_000 + (vault ? 500_000 : 0) + langIdx * 10_000 + (params.type === 'tv' ? 5_000 : 0) + i * 13 + 7,
        type: params.type as 'movie' | 'tv',
        title: `Fresh ${params.originalLanguage} ${params.type} p${page} ${i}`,
        year: vault ? '2001' : '2020',
        overview: 'Overview.',
        posterUrl: '/poster.jpg',
        backdropUrl: null,
        rating: vault ? 7.6 : 8.0,
        votes: vault ? 800 : 5000,
        language: params.originalLanguage ?? 'en',
        genreIds: genreCycle[i % genreCycle.length]!,
      })) as TitleCard[];
    };
  }

  it('serves 10 galaxy rounds (240 titles) with no repeats, then vault rounds', async () => {
    const discover = pageAwareDiscover();
    const shown: string[] = [];
    const seenAll = new Set<string>();
    for (let round = 1; round <= 10; round += 1) {
      const res = await buildFreshHomeFeed({
        discover,
        entries: [],
        excludedRefs: new Set(),
        excludedNames: new Set(),
        view: 'galaxy',
        round,
        excludeRefs: shown,
      });
      assert.equal(res.titles.length, 24, `round ${round} fills galaxy`);
      assert.equal(res.recycled, false, `round ${round} not recycled`);
      assert.equal(res.personalised, false);
      for (const t of res.titles) {
        const ref = refOf(t);
        assert.ok(!seenAll.has(ref), `round ${round} repeats ${ref}`);
        seenAll.add(ref);
        shown.push(ref);
      }
    }
    assert.equal(seenAll.size, 240);

    const vaultShown: string[] = [];
    for (let round = 1; round <= 3; round += 1) {
      const res = await buildFreshHomeFeed({
        discover,
        entries: [],
        excludedRefs: new Set(),
        excludedNames: new Set(),
        view: 'vault',
        round,
        excludeRefs: vaultShown,
      });
      assert.equal(res.titles.length, 14, `vault round ${round} fills`);
      assert.ok(res.titles.every((t) => t.ignored !== null && t.ignored >= 50 && t.ignored <= 99));
      for (const t of res.titles) vaultShown.push(refOf(t));
    }
    assert.equal(new Set(vaultShown).size, 42);
  });

  it('excludes shown refs while candidates exist, then recycles oldest first', async () => {
    const langs = ['hi', 'en', 'ko', 'ja', 'fr', 'de', 'es', 'it'];
    const pool: TitleCard[] = Array.from({ length: 30 }, (_, i) => ({
      id: 7000 + i * 2,
      type: i % 2 === 0 ? 'movie' : 'tv',
      title: `Pool Film ${i}`,
      year: '2020',
      overview: 'Overview.',
      posterUrl: '/poster.jpg',
      backdropUrl: null,
      rating: 8.0,
      votes: 5000,
      language: langs[i % langs.length],
      genreIds: [18],
    }));
    const discover = async (params: { type: string; maxVotes?: number }) =>
      params.maxVotes !== undefined ? [] : pool.filter((c) => c.type === params.type);

    const first = await buildFreshHomeFeed({
      discover,
      entries: [],
      excludedRefs: new Set(),
      excludedNames: new Set(),
      view: 'galaxy',
      round: 1,
      excludeRefs: [],
    });
    assert.equal(first.titles.length, 24);
    const firstRefs = first.titles.map(refOf);
    const remainingRefs = pool.map(refOf).filter((r) => !firstRefs.includes(r));
    assert.equal(remainingRefs.length, 6);

    const second = await buildFreshHomeFeed({
      discover,
      entries: [],
      excludedRefs: new Set(),
      excludedNames: new Set(),
      view: 'galaxy',
      round: 1,
      excludeRefs: firstRefs,
    });
    assert.equal(second.titles.length, 24, 'never empty while candidates exist');
    assert.equal(second.recycled, true);
    const secondRefs = second.titles.map(refOf);
    assert.deepEqual(new Set(secondRefs.slice(0, 6)), new Set(remainingRefs), 'unshown six come first');
    assert.deepEqual(secondRefs.slice(6), firstRefs.slice(0, 18), 'then oldest shown recycled first');
  });

  it('never returns loved/seen/not_for_me titles in fresh rounds', async () => {
    const discover = pageAwareDiscover();
    const res = await buildFreshHomeFeed({
      discover,
      entries: [freshEntry('Parasite', 'loved', 'movie:496243'), freshEntry('Old Film', 'seen', 'movie:123')],
      excludedRefs: new Set(['movie:496243', 'movie:123', 'tv:456']),
      excludedNames: new Set(),
      view: 'galaxy',
      round: 2,
      excludeRefs: [],
    });
    // Page-aware pool ids are >= 2,000,007, so also check with the pool's own first pick excluded.
    assert.ok(res.titles.every((t) => t.id !== 496243 && t.id !== 123 && t.id !== 456));
    const firstTaken = new Set([refOf(res.titles[0]!)]);
    const again = await buildFreshHomeFeed({
      discover,
      entries: [],
      excludedRefs: firstTaken,
      excludedNames: new Set(),
      view: 'galaxy',
      round: 2,
      excludeRefs: [],
    });
    assert.ok(again.titles.every((t) => !firstTaken.has(refOf(t))), 'excludedRef title absent');
  });

  it('partial TMDB failure still returns titles; total failure rejects 503-style', async () => {
    const partial = await buildFreshHomeFeed({
      discover: pageAwareDiscover('de'),
      entries: [],
      excludedRefs: new Set(),
      excludedNames: new Set(),
      view: 'galaxy',
      round: 1,
      excludeRefs: [],
    });
    assert.equal(partial.titles.length, 24);

    await assert.rejects(
      () =>
        buildFreshHomeFeed({
          discover: async () => {
            throw new Error('down');
          },
          entries: [],
          excludedRefs: new Set(),
          excludedNames: new Set(),
          view: 'galaxy',
          round: 1,
          excludeRefs: [],
        }),
      (err: unknown) => err instanceof UpstreamError && err.status === 503,
    );
  });

  it('genre mapping between film and TV ids, films-only where TV has no equal', async () => {
    const { genreIdsForType, isKnownGenreId } = await import('../src/home.ts');
    assert.deepEqual(genreIdsForType(28, 'tv'), [10759]);
    assert.deepEqual(genreIdsForType(12, 'tv'), [10759]);
    assert.deepEqual(genreIdsForType(10759, 'movie'), [28]);
    assert.deepEqual(genreIdsForType(878, 'tv'), [10765]);
    assert.deepEqual(genreIdsForType(14, 'tv'), [10765]);
    assert.deepEqual(genreIdsForType(10765, 'movie'), [878, 14]);
    assert.deepEqual(genreIdsForType(10752, 'tv'), [10768]);
    assert.deepEqual(genreIdsForType(10768, 'movie'), [10752]);
    assert.deepEqual(genreIdsForType(18, 'tv'), [18]);
    assert.equal(genreIdsForType(53, 'tv'), null, 'thriller is film-only');
    assert.equal(genreIdsForType(27, 'tv'), null, 'horror is film-only');
    assert.equal(genreIdsForType(10749, 'tv'), null, 'romance is film-only');
    assert.deepEqual(genreIdsForType(10762, 'movie'), [10751]);
    assert.ok(isKnownGenreId(53));
    assert.equal(isKnownGenreId(9999), false);
  });

  function categoryPoolDiscover() {
    const langs = ['en', 'ko', 'ja', 'fr', 'de', 'hi', 'es', 'it'];
    let seq = 0;
    const mk = (type: 'movie' | 'tv', genreIds: number[], title: string, lang = 'en'): TitleCard => ({
      id: 8000 + seq++ * 3,
      type,
      title,
      year: '2020',
      overview: 'Overview.',
      posterUrl: '/poster.jpg',
      backdropUrl: null,
      rating: 8.0,
      votes: 5000,
      language: lang,
      genreIds,
    });
    const galaxy: TitleCard[] = [
      // Thriller-dark movies (both-match candidates for genre53+dark)
      ...Array.from({ length: 10 }, (_, i) => mk('movie', [53, 18], `Thriller Dark ${i}`)),
      // Thriller-mind movies (genre fill when dark match is scarce)
      ...Array.from({ length: 12 }, (_, i) => mk('movie', [878, 53], `Orbit Thriller ${i}`)),
      mk('movie', [27], 'Horror Film'),
      mk('movie', [16, 10751], 'Family Animation Film'),
      mk('movie', [16, 35], 'Pokémon Movie'),
      mk('movie', [99], 'Documentary Film'),
      mk('movie', [28, 878], 'Action Orbit Film'),
      mk('tv', [10759, 80], 'Action Crime Series'),
      mk('tv', [10765, 9648], 'Orbit Mystery Series'),
      mk('tv', [16, 10762], 'Rainbow Pup Academy'),
      mk('tv', [14], 'Fantasy Series'),
      ...Array.from({ length: 15 }, (_, i) => mk(i % 2 ? 'tv' : 'movie', [18], `Ko Drama ${i}`, 'ko')),
      ...Array.from({ length: 20 }, (_, i) => mk(i % 2 ? 'tv' : 'movie', [18], `World Drama ${i}`, langs[i % langs.length]!)),
    ];
    const vault: TitleCard[] = galaxy
      .filter((c) => c.title.includes('Family Animation') || c.title.includes('Thriller Dark'))
      .map((c) => ({ ...c, id: c.id + 500000, votes: 800, rating: 7.6, year: '2001' }));
    return async (params: { type: string; maxVotes?: number }) =>
      (params.maxVotes !== undefined ? vault : galaxy).filter((c) => c.type === params.type);
  }

  it('genre filter really matches the mapped genre on films and series', async () => {
    const discover = categoryPoolDiscover();
    const action = await buildFreshHomeFeed({
      discover, entries: [], excludedRefs: new Set(), excludedNames: new Set(),
      view: 'galaxy', round: 1, excludeRefs: [], category: { genreId: 28 },
    });
    assert.ok(action.titles.length > 0);
    assert.ok(action.titles.every((t) => t.genreIds.includes(t.type === 'tv' ? 10759 : 28)));
    assert.ok(action.titles.some((t) => t.type === 'movie') && action.titles.some((t) => t.type === 'tv'));
    assert.deepEqual(action.category, { genre: { id: 28, name: 'Action' }, mood: null, vibe: null });
    assert.equal(action.relaxed, false);

    const thriller = await buildFreshHomeFeed({
      discover, entries: [], excludedRefs: new Set(), excludedNames: new Set(),
      view: 'galaxy', round: 1, excludeRefs: [], category: { genreId: 53 },
    });
    assert.ok(thriller.titles.length > 0);
    assert.ok(thriller.titles.every((t) => t.type === 'movie' && t.genreIds.includes(53)), 'thriller is films-only, never guessed on TV');
  });

  it('mood filter checks moodFor exactly; both filter relaxes to genre fill under 8', async () => {
    const discover = categoryPoolDiscover();
    const dark = await buildFreshHomeFeed({
      discover, entries: [], excludedRefs: new Set(), excludedNames: new Set(),
      view: 'galaxy', round: 1, excludeRefs: [], category: { mood: 'dark' },
    });
    assert.ok(dark.titles.length >= 8);
    assert.ok(dark.titles.every((t) => t.mood === 'dark'));
    assert.deepEqual(dark.category, { genre: null, mood: 'dark', vibe: null });

    const both = await buildFreshHomeFeed({
      discover, entries: [], excludedRefs: new Set(), excludedNames: new Set(),
      view: 'galaxy', round: 1, excludeRefs: [], category: { genreId: 53, mood: 'dark' },
    });
    assert.equal(both.relaxed, false, '10 thriller-dark titles exist, no relaxation');
    assert.equal(both.titles.length, 10);
    assert.ok(both.titles.every((t) => t.mood === 'dark' && t.genreIds.includes(53)));

    const scarceDiscover = async (params: { type: string; maxVotes?: number }) => {
      const all = categoryPoolDiscover();
      const pool = await all(params);
      return pool.filter((c) => !c.title.startsWith('Thriller Dark') || c.title.endsWith('0') || c.title.endsWith('1') || c.title.endsWith('2'));
    };
    const relaxed = await buildFreshHomeFeed({
      discover: scarceDiscover, entries: [], excludedRefs: new Set(), excludedNames: new Set(),
      view: 'galaxy', round: 1, excludeRefs: [], category: { genreId: 53, mood: 'dark' },
    });
    assert.equal(relaxed.relaxed, true);
    assert.ok(relaxed.titles.length >= 8, 'filled with genre matches');
    assert.ok(relaxed.titles.slice(0, 3).every((t) => t.mood === 'dark' && t.genreIds.includes(53)));
    assert.ok(relaxed.titles.every((t) => t.genreIds.includes(53)), 'fill is genre-only, still thriller');
  });

  it('explicit genre overrides avoid; children only for explicit Family/Animation/Kids and never in vault', async () => {
    const discover = categoryPoolDiscover();
    const horror = await buildFreshHomeFeed({
      discover,
      entries: [freshEntry('horror movies', 'avoid')],
      excludedRefs: new Set(), excludedNames: new Set(),
      view: 'galaxy', round: 1, excludeRefs: [], category: { genreId: 27 },
    });
    assert.ok(horror.titles.some((t) => t.genreIds.includes(27)), 'explicitly chosen avoided genre is allowed');
    const horrorBlocked = await buildFreshHomeFeed({
      discover,
      entries: [freshEntry('horror movies', 'avoid')],
      excludedRefs: new Set(), excludedNames: new Set(),
      view: 'galaxy', round: 1, excludeRefs: [],
    });
    assert.ok(horrorBlocked.titles.every((t) => !t.genreIds.includes(27)));

    const family = await buildFreshHomeFeed({
      discover, entries: [], excludedRefs: new Set(), excludedNames: new Set(),
      view: 'galaxy', round: 1, excludeRefs: [], category: { genreId: 10751 },
    });
    assert.ok(family.titles.some((t) => t.title === 'Family Animation Film'), 'explicit Family allows kids animation in galaxy');

    const animation = await buildFreshHomeFeed({
      discover, entries: [], excludedRefs: new Set(), excludedNames: new Set(),
      view: 'galaxy', round: 1, excludeRefs: [], category: { genreId: 16 },
    });
    assert.ok(animation.titles.some((t) => t.title === 'Pokémon Movie'), 'explicit Animation allows franchise in galaxy');
    assert.ok(animation.titles.some((t) => t.title === 'Rainbow Pup Academy'), 'explicit Animation allows kids show in galaxy');

    const dreamy = await buildFreshHomeFeed({
      discover, entries: [], excludedRefs: new Set(), excludedNames: new Set(),
      view: 'galaxy', round: 1, excludeRefs: [], category: { mood: 'dreamy' },
    });
    assert.ok(dreamy.titles.every((t) => t.title !== 'Pokémon Movie' && t.title !== 'Family Animation Film' && t.title !== 'Rainbow Pup Academy'),
      'mood-only category does not unlock children (explicit genre required)');
    assert.ok(dreamy.titles.every((t) => t.mood === 'dreamy'));

    const vaultFamily = await buildFreshHomeFeed({
      discover, entries: [], excludedRefs: new Set(), excludedNames: new Set(),
      view: 'vault', round: 1, excludeRefs: [], category: { genreId: 10751 },
    });
    assert.ok(vaultFamily.titles.every((t) => t.title !== 'Family Animation Film'), 'vault never shows children even for explicit Family');
  });

  it('language cap stays under a category while mood cap is bypassed', async () => {
    const discover = categoryPoolDiscover();
    const drama = await buildFreshHomeFeed({
      discover, entries: [], excludedRefs: new Set(), excludedNames: new Set(),
      view: 'galaxy', round: 1, excludeRefs: [], category: { genreId: 18 },
    });
    const koCount = drama.titles.filter((t) => t.language === 'ko').length;
    assert.ok(drama.titles.length === 24);
    assert.ok(koCount <= 8, `language cap respected (ko=${koCount})`);
    assert.ok(drama.titles.every((t) => t.genreIds.includes(18)));
  });

  it('HTTP validation and shape', async () => {
    const db = openDatabase(':memory:');
    try {
      const app = createApp({ config: loadConfig({ TMDB_API_TOKEN: 'tok' }), db, fetchImpl: makeFetch() });
      const ok = await app.request('http://127.0.0.1:8788/api/home/fresh?view=galaxy&round=1');
      assert.equal(ok.status, 200);
      const body = (await ok.json()) as {
        titles: HomeTitle[];
        personalised: boolean;
        recycled: boolean;
        relaxed: boolean;
        category: { genre: { id: number; name: string } | null; mood: string | null };
      };
      assert.equal(body.titles.length, 24);
      assert.equal(body.recycled, false);
      assert.equal(body.personalised, false);
      assert.ok(body.titles.every((t) => t.overview === '' && typeof t.mood === 'string'));
      assert.deepEqual(Object.keys(body).sort(), ['category', 'personalised', 'recycled', 'relaxed', 'titles']);
      assert.deepEqual(body.category, { genre: null, mood: null, vibe: null });
      assert.equal(body.relaxed, false);

      const vault = await app.request('http://127.0.0.1:8788/api/home/fresh?view=vault&round=1');
      assert.equal(vault.status, 200);
      const vaultBody = (await vault.json()) as { titles: HomeTitle[] };
      assert.equal(vaultBody.titles.length, 14);
      assert.ok(vaultBody.titles.every((t) => t.ignored !== null));

      // A second call excluding the first round's refs returns a full list.
      const excluded = body.titles.map(refOf).join(',');
      const second = await app.request(`http://127.0.0.1:8788/api/home/fresh?view=galaxy&round=1&exclude=${excluded}`);
      assert.equal(second.status, 200);
      const secondBody = (await second.json()) as { titles: HomeTitle[]; recycled: boolean };
      assert.equal(secondBody.titles.length, 24);

      // Category filters over HTTP.
      const byGenre = await app.request('http://127.0.0.1:8788/api/home/fresh?view=galaxy&round=1&genre=28');
      assert.equal(byGenre.status, 200);
      const byGenreBody = (await byGenre.json()) as {
        titles: HomeTitle[];
        category: { genre: { id: number; name: string } | null; mood: string | null };
        relaxed: boolean;
      };
      assert.deepEqual(byGenreBody.category, { genre: { id: 28, name: 'Action' }, mood: null, vibe: null });
      assert.ok(byGenreBody.titles.length > 0);
      assert.ok(byGenreBody.titles.every((t) => t.genreIds.includes(t.type === 'tv' ? 10759 : 28)));

      const byMood = await app.request('http://127.0.0.1:8788/api/home/fresh?view=galaxy&round=1&mood=DARK');
      assert.equal(byMood.status, 200);
      const byMoodBody = (await byMood.json()) as { titles: HomeTitle[]; category: { mood: string | null } };
      assert.equal(byMoodBody.category.mood, 'dark');
      assert.ok(byMoodBody.titles.length > 0 && byMoodBody.titles.every((t) => t.mood === 'dark'));

      const both = await app.request('http://127.0.0.1:8788/api/home/fresh?view=galaxy&round=1&genre=28&mood=dark');
      assert.equal(both.status, 200);
      const bothBody = (await both.json()) as { titles: HomeTitle[]; relaxed: boolean };
      assert.equal(typeof bothBody.relaxed, 'boolean');
      assert.ok(bothBody.titles.every((t) => t.genreIds.includes(t.type === 'tv' ? 10759 : 28)));

      for (const bad of [
        'view=foo&round=1',
        'view=galaxy&round=1&genre=9999',
        'view=galaxy&round=1&genre=abc',
        'view=galaxy&round=1&mood=romantic',
        'view=galaxy&round=0',
        'view=galaxy&round=501',
        'view=galaxy&round=abc',
        'view=galaxy&round=1.5',
        'view=galaxy&round=1&exclude=movie:abc',
        'view=galaxy&round=1&exclude=movie:1,',
        `view=galaxy&round=1&exclude=${Array.from({ length: 401 }, (_, i) => `movie:${i + 1}`).join(',')}`,
      ]) {
        const res = await app.request(`http://127.0.0.1:8788/api/home/fresh?${bad}`);
        assert.equal(res.status, 400, bad.slice(0, 60));
      }
      const noRound = await app.request('http://127.0.0.1:8788/api/home/fresh?view=galaxy');
      assert.equal(noRound.status, 200, 'missing round defaults to 1');
    } finally {
      db.close();
    }
  });
});
