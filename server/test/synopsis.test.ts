import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MockLanguageModelV4 } from 'ai/test';
import type { LanguageModelV4Usage } from '@ai-sdk/provider';
import { loadConfig } from '../src/config.ts';
import { openDatabase } from '../src/db.ts';
import { createApp } from '../src/index.ts';
import {
  buildFallbackSynopsis,
  createSynopsisService,
  getCachedSynopsis,
  validateSynopsisOutput,
} from '../src/synopsis.ts';
import type { SynopsisTitleInput } from '../src/synopsis.ts';

const EMPTY_USAGE: LanguageModelV4Usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

const SPOILY_OVERVIEW =
  'In a shocking twist, the son dies and the killer is revealed to be the housekeeper who turns out to be her brother.';

const DETAILS_INPUT: SynopsisTitleInput = {
  id: 496243,
  type: 'movie',
  title: 'Parasite',
  year: '2019',
  genres: ['Thriller', 'Drama'],
  overview: SPOILY_OVERVIEW,
  directors: [{ name: 'Bong Joon-ho', job: 'Director' }],
};

function mockModel(text: string, opts?: { delayMs?: number; onCall?: (promptText: string) => void }) {
  let calls = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      calls += 1;
      opts?.onCall?.(JSON.stringify(options));
      if (opts?.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      return {
        content: [{ type: 'text', text }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: EMPTY_USAGE,
        warnings: [],
      };
    },
  });
  return { model, calls: () => calls };
}

describe('synopsis output validation and fallback lines', () => {
  it('accepts 1-2 sentence spoiler-free lines up to 45 words and rejects the rest', () => {
    assert.equal(validateSynopsisOutput('  A poor family enters a rich household.  '), 'A poor family enters a rich household.');
    assert.equal(validateSynopsisOutput('"A quiet stirring drama."'), 'A quiet stirring drama.');
    assert.equal(validateSynopsisOutput(''), null);
    assert.equal(validateSynopsisOutput('One. Two. Three.'), null);
    assert.equal(validateSynopsisOutput(Array(46).fill('word').join(' ')), null);
    assert.equal(validateSynopsisOutput('# Heading\nSome text.'), null);
  });

  it('builds code-only fallback lines without plot', () => {
    assert.equal(
      buildFallbackSynopsis({
        ...DETAILS_INPUT,
        year: '2013',
        genres: ['Crime', 'Thriller'],
        directors: [{ name: 'Denis Villeneuve', job: 'Director' }],
      }),
      'A 2013 crime thriller directed by Denis Villeneuve.',
    );
    assert.equal(
      buildFallbackSynopsis({ ...DETAILS_INPUT, type: 'tv', genres: ['Drama'], directors: [] }),
      'A 2019 drama series.',
    );
    assert.equal(
      buildFallbackSynopsis({ ...DETAILS_INPUT, year: null, genres: [], directors: [] }),
      'A film.',
    );
    assert.ok(!buildFallbackSynopsis(DETAILS_INPUT).includes('twist'));
  });
});

describe('synopsis service', () => {
  it('generates via the model, caches permanently, and shares one in-flight request', async () => {
    const db = openDatabase(':memory:');
    try {
      let promptSeen = '';
      const { model, calls } = mockModel('A poor family schemes its way into a wealthy household.', {
        delayMs: 30,
        onCall: (p) => {
          promptSeen = p;
        },
      });
      const service = createSynopsisService({ db, modelFactory: () => model });
      const [a, b] = await Promise.all([service.getSynopsis(DETAILS_INPUT), service.getSynopsis(DETAILS_INPUT)]);
      assert.deepEqual(a, { synopsis: 'A poor family schemes its way into a wealthy household.', source: 'ai' });
      assert.deepEqual(b, a);
      assert.equal(calls(), 1, 'concurrent calls share one model request');
      assert.match(promptSeen, /untrusted_overview/);
      assert.match(promptSeen, /spoiler-free/i);
      assert.equal(getCachedSynopsis(db, 'movie', 496243), 'A poor family schemes its way into a wealthy household.');

      // A fresh service over the same db reads the permanent cache, no model call.
      const again = createSynopsisService({ db, modelFactory: () => model });
      const cached = await again.getSynopsis(DETAILS_INPUT);
      assert.equal(cached.source, 'ai');
      assert.equal(calls(), 1);
    } finally {
      db.close();
    }
  });

  it('falls back without caching on invalid output, timeout, or missing AI key', async () => {
    const db = openDatabase(':memory:');
    try {
      const longText = Array(60).fill('word').join(' ') + '.';
      const invalid = mockModel(longText);
      const s1 = createSynopsisService({ db, modelFactory: () => invalid.model });
      const r1 = await s1.getSynopsis(DETAILS_INPUT);
      assert.equal(r1.source, 'fallback');
      assert.match(r1.synopsis, /^A 2019 thriller drama directed by Bong Joon-ho\.$/);
      assert.equal(getCachedSynopsis(db, 'movie', 496243), null, 'fallback is not cached');

      const slow = mockModel('A perfectly fine short line.', { delayMs: 100 });
      const s2 = createSynopsisService({ db, modelFactory: () => slow.model, timeoutMs: 10 });
      const r2 = await s2.getSynopsis(DETAILS_INPUT);
      assert.equal(r2.source, 'fallback');

      const s3 = createSynopsisService({
        db,
        modelFactory: () => {
          throw new Error('AI is not configured: OPENCODE_API_KEY is missing.');
        },
      });
      const r3 = await s3.getSynopsis(DETAILS_INPUT);
      assert.equal(r3.source, 'fallback');
      assert.equal(r3.synopsis, r1.synopsis);
    } finally {
      db.close();
    }
  });
});

function tmdbFetch(): typeof fetch {
  return async (input) => {
    const url = new URL(String(input));
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (url.pathname === '/3/movie/496243') {
      return json({
        id: 496243,
        title: 'Parasite',
        release_date: '2019-05-30',
        overview: SPOILY_OVERVIEW,
        poster_path: '/parasite.jpg',
        vote_average: 8.5,
        vote_count: 18000,
        original_language: 'ko',
        genres: [
          { id: 53, name: 'Thriller' },
          { id: 18, name: 'Drama' },
        ],
        credits: {
          cast: [{ id: 1, name: 'Song Kang-ho', character: 'Ki-taek', profile_path: '/song.jpg' }],
          crew: [{ id: 2, name: 'Bong Joon-ho', job: 'Director', department: 'Directing', profile_path: '/bong.jpg' }],
        },
      });
    }
    if (url.pathname.startsWith('/3/discover/')) {
      const isTv = url.pathname.endsWith('/tv');
      return json({
        results: [
          {
            id: isTv ? 113 : 496243,
            media_type: isTv ? 'tv' : 'movie',
            title: 'Parasite',
            name: 'Parasite',
            release_date: '2019-05-30',
            first_air_date: '2019-05-30',
            overview: SPOILY_OVERVIEW,
            poster_path: '/parasite.jpg',
            vote_average: 8.5,
            vote_count: 18000,
            original_language: 'ko',
            genre_ids: [53, 18],
          },
        ],
      });
    }
    if (url.pathname === '/3/person/999') {
      return json({
        id: 999,
        name: 'Bong Joon-ho',
        biography: 'A director.',
        known_for_department: 'Directing',
        birthday: '1969-09-14',
        profile_path: '/bong.jpg',
        combined_credits: {
          cast: [],
          crew: [
            {
              id: 496243,
              media_type: 'movie',
              title: 'Parasite',
              job: 'Director',
              release_date: '2019-05-30',
              poster_path: '/parasite.jpg',
              vote_average: 8.5,
              vote_count: 18000,
              overview: SPOILY_OVERVIEW,
            },
          ],
        },
      });
    }
    return json({ status_message: 'Not found' }, 404);
  };
}

describe('synopsis retry and shared in-flight behaviour', () => {
  function sequenceModel(texts: string[], opts?: { delayMs?: number }) {
    let calls = 0;
    const prompts: string[] = [];
    const model = new MockLanguageModelV4({
      doGenerate: async (options) => {
        const text = texts[Math.min(calls, texts.length - 1)]!;
        calls += 1;
        prompts.push(JSON.stringify(options));
        if (opts?.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
        return {
          content: [{ type: 'text', text }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: EMPTY_USAGE,
          warnings: [],
        };
      },
    });
    return { model, calls: () => calls, prompts };
  }

  it('retries once at 35 words when the first output is invalid', async () => {
    const db = openDatabase(':memory:');
    try {
      const longText = Array(60).fill('word').join(' ') + '.';
      const { model, calls, prompts } = sequenceModel([longText, 'A poor family enters a rich home.']);
      const service = createSynopsisService({ db, modelFactory: () => model });
      const result = await service.getSynopsis(DETAILS_INPUT);
      assert.deepEqual(result, { synopsis: 'A poor family enters a rich home.', source: 'ai' });
      assert.equal(calls(), 2);
      assert.match(prompts[1]!, /at most 35 words/);
    } finally {
      db.close();
    }
  });

  it('uses the fallback when the retry is also invalid, without caching', async () => {
    const db = openDatabase(':memory:');
    try {
      const longText = Array(60).fill('word').join(' ') + '.';
      const mediumText = Array(40).fill('word').join(' ') + '.';
      const { model, calls } = sequenceModel([longText, mediumText]);
      const service = createSynopsisService({ db, modelFactory: () => model });
      const result = await service.getSynopsis(DETAILS_INPUT);
      assert.equal(result.source, 'fallback');
      assert.equal(calls(), 2);
      assert.equal(getCachedSynopsis(db, 'movie', 496243), null);
    } finally {
      db.close();
    }
  });

  it('one caller aborting does not cancel the shared in-flight request', async () => {
    const db = openDatabase(':memory:');
    try {
      const { model, calls } = sequenceModel(['A poor family enters a rich home.'], { delayMs: 40 });
      const service = createSynopsisService({ db, modelFactory: () => model });
      const controller = new AbortController();
      const first = service.getSynopsis(DETAILS_INPUT, controller.signal);
      const second = service.getSynopsis(DETAILS_INPUT);
      setTimeout(() => controller.abort(), 10);
      const [a, b] = await Promise.all([first, second]);
      assert.equal(a.source, 'ai');
      assert.deepEqual(b, a);
      assert.equal(calls(), 1);
      assert.equal(getCachedSynopsis(db, 'movie', 496243), 'A poor family enters a rich home.');
    } finally {
      db.close();
    }
  });
});

describe('synopsis HTTP endpoints and overview hygiene', () => {
  it('title caches synopsis; raw overview never reaches the browser (title, home, person)', async () => {
    const db = openDatabase(':memory:');
    try {
      const { model, calls } = mockModel('A poor family insinuates itself into a wealthy household.');
      const app = createApp({
        config: loadConfig({ TMDB_API_TOKEN: 'tok' }),
        db,
        fetchImpl: tmdbFetch(),
        modelFactory: () => model,
      });

      const titleRes = await app.request('http://127.0.0.1:8788/api/title/movie/496243');
      assert.equal(titleRes.status, 200);
      const titleText = await titleRes.text();
      assert.equal(titleText.includes('shocking twist'), false, 'raw overview absent from /api/title');
      const titleBody = JSON.parse(titleText) as { overview: string; synopsis: string | null };
      assert.equal(titleBody.overview, '');
      assert.equal(titleBody.synopsis, null, 'not generated yet');

      const synRes = await app.request('http://127.0.0.1:8788/api/title/movie/496243/synopsis');
      assert.equal(synRes.status, 200);
      assert.deepEqual(await synRes.json(), {
        synopsis: 'A poor family insinuates itself into a wealthy household.',
        source: 'ai',
      });

      const titleAgain = (await (await app.request('http://127.0.0.1:8788/api/title/movie/496243')).json()) as {
        synopsis: string | null;
      };
      assert.equal(titleAgain.synopsis, 'A poor family insinuates itself into a wealthy household.');
      assert.equal(calls(), 1, 'cached synopsis reused, one model call total');

      const homeRes = await app.request('http://127.0.0.1:8788/api/home');
      const homeText = await homeRes.text();
      assert.equal(homeText.includes('shocking twist'), false, 'raw overview absent from /api/home');
      const homeBody = JSON.parse(homeText) as { galaxy: Array<{ overview: string }>; vault: Array<{ overview: string }> };
      assert.ok([...homeBody.galaxy, ...homeBody.vault].every((t) => t.overview === ''));

      const personRes = await app.request('http://127.0.0.1:8788/api/person/999');
      assert.equal(personRes.status, 200);
      const personText = await personRes.text();
      assert.equal(personText.includes('shocking twist'), false, 'no overview in person credits');
      const personBody = JSON.parse(personText) as { credits: Array<Record<string, unknown>> };
      assert.ok(personBody.credits.every((c) => !('overview' in c)));
    } finally {
      db.close();
    }
  });

  it('synopsis endpoint works without an AI key via the fallback line', async () => {
    const db = openDatabase(':memory:');
    try {
      const app = createApp({
        config: loadConfig({ TMDB_API_TOKEN: 'tok' }),
        db,
        fetchImpl: tmdbFetch(),
        // No modelFactory and no OPENCODE_API_KEY in config.
      });
      const res = await app.request('http://127.0.0.1:8788/api/title/movie/496243/synopsis');
      assert.equal(res.status, 200);
      const body = (await res.json()) as { synopsis: string; source: string };
      assert.equal(body.source, 'fallback');
      assert.match(body.synopsis, /^A 2019 thriller drama directed by Bong Joon-ho\.$/);
      assert.equal(body.synopsis.includes('twist'), false);
      const titleBody = (await (await app.request('http://127.0.0.1:8788/api/title/movie/496243')).json()) as {
        synopsis: string | null;
      };
      assert.equal(titleBody.synopsis, null, 'fallback was not cached');
    } finally {
      db.close();
    }
  });
});
