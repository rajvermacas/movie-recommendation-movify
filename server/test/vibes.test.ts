import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MockLanguageModelV4 } from 'ai/test';
import type { LanguageModelV4Usage } from '@ai-sdk/provider';
import { loadConfig } from '../src/config.ts';
import { openDatabase } from '../src/db.ts';
import { createApp } from '../src/index.ts';
import {
  VIBES,
  createVibesService,
  fallbackTagTitle,
  getCachedVibes,
  isVibeId,
  vibeLabel,
} from '../src/vibes.ts';
import type { VibeTagInput } from '../src/vibes.ts';
import { buildFreshHomeFeed } from '../src/home.ts';
import { createTmdbClient } from '../src/tools/tmdb.ts';
import type { TitleCard } from '../src/tools/tmdb.ts';

const EMPTY_USAGE: LanguageModelV4Usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

const MOOD_OK = { brightness: 0.4, warmth: 0.5, tension: 0.7, energy: 0.6, wonder: 0.5 };

function input(over: Partial<VibeTagInput> & Pick<VibeTagInput, 'id'>): VibeTagInput {
  return {
    type: 'movie',
    title: `Title ${over.id}`,
    year: '2020',
    genres: ['Thriller'],
    language: 'en',
    keywords: [],
    overview: 'An opening setup.',
    ...over,
  };
}

function aiModel(
  tagForRef: (ref: string) => { lead: string; supporting?: Array<{ id: string; strength: number }>; mood?: Record<string, number> },
  opts?: { delayMs?: number },
) {
  let calls = 0;
  let active = 0;
  let peak = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      calls += 1;
      active += 1;
      peak = Math.max(peak, active);
      try {
        if (opts?.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
        const promptText = JSON.stringify(options.prompt ?? '');
        const refs = [...new Set(promptText.match(/(movie|tv):\d+/g) ?? [])];
        const results = refs.map((ref) => ({ ref, supporting: [], mood: MOOD_OK, ...tagForRef(ref) }));
        return {
          content: [{ type: 'text', text: JSON.stringify(results) }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: EMPTY_USAGE,
          warnings: [],
        };
      } finally {
        active -= 1;
      }
    },
  });
  return { model, calls: () => calls, peak: () => peak };
}

describe('vibe catalogue', () => {
  it('has 68 unique kebab ids, each with a definition and two examples', () => {
    assert.equal(VIBES.length, 68);
    assert.equal(new Set(VIBES.map((v) => v.id)).size, 68);
    for (const v of VIBES) {
      assert.match(v.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      assert.ok(v.definition.length > 10, v.id);
      assert.equal(v.examples.length, 2, v.id);
    }
    assert.equal(vibeLabel('retro-80s'), 'Retro 80s');
    assert.equal(vibeLabel('mind-bending'), 'Mind bending');
    assert.ok(isVibeId('heist'));
    assert.equal(isVibeId('western-dreams'), false);
  });

  it('fallback tagging works from keywords and genres without AI', () => {
    const tagged = fallbackTagTitle(input({ id: 1, keywords: ['heist', 'bank robbery'], genres: ['Crime'] }));
    assert.equal(tagged.lead, 'heist', 'specific keyword vibe beats general crime');
    assert.equal(tagged.source, 'fallback');
    const horror = fallbackTagTitle(input({ id: 2, genres: ['Horror'] }));
    assert.ok(['body-horror', 'supernatural'].includes(horror.lead));
    assert.ok(horror.mood.tension >= 0.8);
  });
});

describe('vibes service (mocked model)', () => {
  it('batches, validates, caches permanently, and shares results', async () => {
    const db = openDatabase(':memory:');
    try {
      const { model, calls } = aiModel((ref) =>
        ref === 'movie:1'
          ? { lead: 'heist', supporting: [{ id: 'crime', strength: 0.7 }] }
          : { lead: 'mystery' },
      );
      const service = createVibesService({ db, modelFactory: () => model });
      const tags = await service.tagBatch([input({ id: 1 }), input({ id: 2 })]);
      assert.equal(calls(), 1, 'one batched call for two titles');
      assert.deepEqual(tags.get('movie:1'), {
        lead: 'heist',
        supporting: [{ id: 'crime', strength: 0.7 }],
        mood: MOOD_OK,
        source: 'ai',
      });
      assert.equal(tags.get('movie:2')?.lead, 'mystery');
      assert.deepEqual(getCachedVibes(db, 'movie', 1)?.lead, 'heist');

      const again = createVibesService({ db, modelFactory: () => model });
      const cached = await again.tagBatch([input({ id: 1 })]);
      assert.equal(cached.get('movie:1')?.source, 'ai');
      assert.equal(calls(), 1, 'permanent cache: no second model call');
    } finally {
      db.close();
    }
  });

  it('invalid AI output falls back per title and is not cached', async () => {
    const db = openDatabase(':memory:');
    try {
      const model = new MockLanguageModelV4({
        doGenerate: async () => ({
          content: [{ type: 'text', text: 'not json at all' }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: EMPTY_USAGE,
          warnings: [],
        }),
      });
      const service = createVibesService({ db, modelFactory: () => model });
      const tags = await service.tagBatch([input({ id: 5, keywords: ['heist'] })]);
      assert.equal(tags.get('movie:5')?.source, 'fallback');
      assert.equal(tags.get('movie:5')?.lead, 'heist');
      assert.equal(getCachedVibes(db, 'movie', 5), null);
    } finally {
      db.close();
    }
  });

  it('never gives a skipped title the label of another title', async () => {
    const db = openDatabase(':memory:');
    try {
      const reply = JSON.stringify([
        { ref: 'movie:2', lead: 'heist', supporting: [], mood: MOOD_OK },
        { ref: 'movie:3', lead: 'winter', supporting: [], mood: MOOD_OK },
      ]);
      const model = new MockLanguageModelV4({
        doGenerate: async () => ({
          content: [{ type: 'text' as const, text: reply }],
          finishReason: { unified: 'stop' as const, raw: 'stop' },
          usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 1, text: 1, reasoning: 0 },
          },
          warnings: [],
        }),
      });
      const service = createVibesService({ db, modelFactory: () => model });
      const tags = await service.tagBatch([input({ id: 1 }), input({ id: 2 }), input({ id: 3 })]);
      assert.equal(tags.get('movie:1')?.source, 'fallback');
      assert.equal(getCachedVibes(db, 'movie', 1), null);
      assert.equal(tags.get('movie:2')?.lead, 'heist');
      assert.equal(tags.get('movie:3')?.lead, 'winter');
    } finally {
      db.close();
    }
  });

  it('rejects unknown lead vibes and out-of-range strengths', async () => {
    const db = openDatabase(':memory:');
    try {
      const { model } = aiModel(() => ({
        lead: 'totally-made-up',
        supporting: [{ id: 'crime', strength: 7 }],
      }));
      const service = createVibesService({ db, modelFactory: () => model });
      const tags = await service.tagBatch([input({ id: 6, genres: ['Drama'] })]);
      assert.equal(tags.get('movie:6')?.source, 'fallback', 'unknown lead is invalid');
    } finally {
      db.close();
    }
  });

  it('runs at most 2 model calls concurrently', async () => {
    const db = openDatabase(':memory:');
    try {
      const { model, peak } = aiModel(() => ({ lead: 'mystery' }), { delayMs: 25 });
      const service = createVibesService({ db, modelFactory: () => model });
      const inputs = Array.from({ length: 25 }, (_, i) => input({ id: 100 + i }));
      const tags = await service.tagBatch(inputs);
      assert.equal(tags.size, 25);
      assert.ok(peak() <= 2, `peak concurrency ${peak()} <= 2`);
    } finally {
      db.close();
    }
  });

  it('modelFactory throwing (no AI key) yields fallback tags', async () => {
    const db = openDatabase(':memory:');
    try {
      const service = createVibesService({
        db,
        modelFactory: () => {
          throw new Error('AI is not configured');
        },
      });
      const tag = await service.tagTitle(input({ id: 7, keywords: ['revenge'] }));
      assert.equal(tag.source, 'fallback');
      assert.equal(tag.lead, 'revenge');
    } finally {
      db.close();
    }
  });
});

function tmdbDetailsFetch(): typeof fetch {
  const details: Record<number, { title: string; keywords: unknown }> = {
    496243: {
      title: 'Parasite',
      keywords: { keywords: [{ name: 'heist' }, { name: 'satire' }] },
    },
    42424242: {
      title: 'Fake Film',
      keywords: { keywords: [{ name: 'heist' }] },
    },
    27205: {
      title: 'Inception',
      keywords: { keywords: [{ name: 'dream' }] },
    },
  };
  return async (input) => {
    const url = new URL(String(input));
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    const m = /^\/3\/(movie|tv)\/(\d+)$/.exec(url.pathname);
    if (m) {
      const found = details[Number(m[2])];
      if (!found) return json({ status_message: 'Not found' }, 404);
      return json({
        id: Number(m[2]),
        title: found.title,
        name: found.title,
        release_date: '2019-01-01',
        first_air_date: '2019-01-01',
        overview: 'An opening setup with a shocking twist ending reveal.',
        poster_path: '/p.jpg',
        vote_average: 8.0,
        vote_count: 5000,
        original_language: 'ko',
        genres: [{ id: 53, name: 'Thriller' }],
        keywords: found.keywords,
      });
    }
    return json({ status_message: 'Not found' }, 404);
  };
}

describe('vibes API and TMDB keywords', () => {
  it('parses TMDB keywords for both movie and tv detail shapes', async () => {
    const db = openDatabase(':memory:');
    try {
      const tmdb = createTmdbClient({ apiToken: 'tok', db, fetchImpl: tmdbDetailsFetch() });
      const details = await tmdb.getTitleDetails('movie', 496243);
      assert.deepEqual(details.keywords, ['heist', 'satire']);
    } finally {
      db.close();
    }
  });

  it('title vibes are null until tagged, then cached; list and refs validation', async () => {
    const db = openDatabase(':memory:');
    try {
      const { model } = aiModel(() => ({ lead: 'heist', supporting: [{ id: 'satire', strength: 0.6 }] }));
      const app = createApp({
        config: loadConfig({ TMDB_API_TOKEN: 'tok' }),
        db,
        fetchImpl: tmdbDetailsFetch(),
        modelFactory: () => model,
      });

      const before = (await (await app.request('http://127.0.0.1:8788/api/title/movie/42424242')).json()) as {
        vibes: unknown;
      };
      assert.equal(before.vibes, null);

      const list = (await (await app.request('http://127.0.0.1:8788/api/vibes/list')).json()) as {
        vibes: Array<{ id: string; label: string; definition: string; examples: string[] }>;
      };
      assert.equal(list.vibes.length, 68);
      assert.equal(list.vibes[0]!.id, 'mystery');
      assert.ok(list.vibes.every((v) => v.label && v.definition && v.examples.length === 2));

      const tagged = await app.request('http://127.0.0.1:8788/api/vibes?refs=movie:42424242,tv:999999');
      assert.equal(tagged.status, 200);
      const taggedBody = (await tagged.json()) as { vibes: Record<string, { lead: string; source: string }> };
      assert.equal(taggedBody.vibes['movie:42424242']?.lead, 'heist');
      assert.equal(taggedBody.vibes['movie:42424242']?.source, 'ai');
      assert.equal(taggedBody.vibes['tv:999999'], undefined, 'unknown title omitted, not guessed');

      const after = (await (await app.request('http://127.0.0.1:8788/api/title/movie/42424242')).json()) as {
        vibes: { lead: string; source: string } | null;
      };
      assert.equal(after.vibes?.lead, 'heist');

      const tooMany = `http://127.0.0.1:8788/api/vibes?refs=${Array.from({ length: 25 }, (_, i) => `movie:${i + 1}`).join(',')}`;
      assert.equal((await app.request(tooMany)).status, 400);
      assert.equal((await app.request('http://127.0.0.1:8788/api/vibes?refs=bad-ref')).status, 400);
      assert.equal((await app.request('http://127.0.0.1:8788/api/vibes')).status, 400);
      const badVibe = await app.request('http://127.0.0.1:8788/api/home/fresh?view=galaxy&round=1&vibe=not-a-vibe');
      assert.equal(badVibe.status, 400);
      assert.match(((await badVibe.json()) as { error: string }).error, /Unknown vibe/);
    } finally {
      db.close();
    }
  });

  it('fresh vibe filter confirms by tag (lead or supporting >= 0.5) and validates the id', async () => {
    const mk = (id: number, title: string): TitleCard => ({
      id,
      type: 'movie',
      title,
      year: '2020',
      overview: '',
      posterUrl: '/p.jpg',
      backdropUrl: null,
      rating: 8.0,
      votes: 5000,
      language: 'en',
      genreIds: [53],
    });
    const pool = [mk(1, 'Lead Heist'), mk(2, 'Supporting Heist'), mk(3, 'Weak Heist'), mk(4, 'Crime Only'), mk(5, 'Another Heist')];
    const discover = async () => pool;
    const tagVibes = async (cards: readonly TitleCard[]) => {
      const map = new Map();
      for (const c of cards) {
        if (c.id === 1 || c.id === 5) map.set(`movie:${c.id}`, { lead: 'heist', supporting: [], mood: MOOD_OK, source: 'ai' as const });
        else if (c.id === 2) map.set(`movie:${c.id}`, { lead: 'crime', supporting: [{ id: 'heist', strength: 0.5 }], mood: MOOD_OK, source: 'ai' as const });
        else if (c.id === 3) map.set(`movie:${c.id}`, { lead: 'crime', supporting: [{ id: 'heist', strength: 0.4 }], mood: MOOD_OK, source: 'ai' as const });
        else map.set(`movie:${c.id}`, { lead: 'crime', supporting: [], mood: MOOD_OK, source: 'ai' as const });
      }
      return map;
    };
    const res = await buildFreshHomeFeed({
      discover: discover as never,
      entries: [],
      excludedRefs: new Set(),
      excludedNames: new Set(),
      view: 'galaxy',
      round: 1,
      excludeRefs: [],
      category: { vibe: 'heist' },
      tagVibes,
    });
    assert.deepEqual(new Set(res.titles.map((t) => t.id)), new Set([1, 2, 5]));
    assert.equal(res.category.vibe, 'heist');
    assert.equal(res.relaxed, false);
  });
});
