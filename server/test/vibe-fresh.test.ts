import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MockLanguageModelV4 } from 'ai/test';
import type { LanguageModelV4Usage } from '@ai-sdk/provider';
import { openDatabase } from '../src/db.ts';
import { buildFreshHomeFeed } from '../src/home.ts';
import { selectFromRanked } from '../src/recommend-select.ts';
import type { RankedCandidate } from '../src/recommend-score.ts';
import { createVibesService } from '../src/vibes.ts';
import type { TitleVibes, VibeTagInput } from '../src/vibes.ts';
import type { TitleCard } from '../src/tools/tmdb.ts';

const MOOD = { brightness: 0.5, warmth: 0.5, tension: 0.5, energy: 0.5, wonder: 0.5 };

function mk(id: number, title: string, genreIds: number[], type: 'movie' | 'tv' = 'movie'): TitleCard {
  return {
    id,
    type,
    title,
    year: '2020',
    overview: '',
    posterUrl: '/p.jpg',
    backdropUrl: null,
    rating: 8.0,
    votes: 5000,
    language: 'en',
    genreIds,
  };
}

function tag(lead: string, supporting: Array<{ id: string; strength: number }> = []): TitleVibes {
  return { lead: lead as TitleVibes['lead'], supporting: supporting as TitleVibes['supporting'], mood: MOOD, source: 'ai' };
}

const discoverPool = (pool: TitleCard[]) => async (params: { type: string }) =>
  pool.filter((c) => c.type === params.type);

describe('fresh vibe filter is strict', () => {
  const pool = [
    mk(1, 'Mystery One', [9648]),
    mk(2, 'Mystery Two', [9648]),
    mk(3, 'Wild One', [37]),
    mk(4, 'Wild Two', [37]),
    mk(5, 'Supporting Mystery', [9648]),
    mk(6, 'Weak Wild', [37]),
  ];
  const tagsById: Record<number, TitleVibes> = {
    1: tag('mystery'),
    2: tag('mystery'),
    3: tag('wild'),
    4: tag('wild'),
    5: tag('crime', [{ id: 'mystery', strength: 0.5 }]),
    6: tag('crime', [{ id: 'wild', strength: 0.4 }]),
  };
  const tagVibes = async (cards: readonly TitleCard[]) => {
    const map = new Map<string, TitleVibes>();
    for (const c of cards) {
      const t = tagsById[c.id];
      if (t) map.set(`${c.type}:${c.id}`, t);
    }
    return map;
  };
  const base = {
    entries: [],
    excludedRefs: new Set<string>(),
    excludedNames: new Set<string>(),
  };

  it('unknown vibes never pass: untagged titles are left out', async () => {
    const noTags = await buildFreshHomeFeed({
      ...base,
      discover: discoverPool(pool),
      view: 'galaxy',
      round: 1,
      excludeRefs: [],
      category: { vibe: 'mystery' },
      tagVibes: async () => new Map(),
      getCachedVibes: () => null,
    });
    assert.equal(noTags.titles.length, 0);

    const noTagger = await buildFreshHomeFeed({
      ...base,
      discover: discoverPool(pool),
      view: 'galaxy',
      round: 1,
      excludeRefs: [],
      category: { vibe: 'mystery' },
      getCachedVibes: () => null,
    });
    assert.equal(noTagger.titles.length, 0, 'no tagger and no cache means no matches');
  });

  it('two different vibes give different lists', async () => {
    const mystery = await buildFreshHomeFeed({
      ...base,
      discover: discoverPool(pool),
      view: 'galaxy',
      round: 1,
      excludeRefs: [],
      category: { vibe: 'mystery' },
      tagVibes,
      getCachedVibes: (type, id) => tagsById[id] ?? null,
    });
    const wild = await buildFreshHomeFeed({
      ...base,
      discover: discoverPool(pool),
      view: 'galaxy',
      round: 1,
      excludeRefs: [],
      category: { vibe: 'wild' },
      tagVibes,
      getCachedVibes: (type, id) => tagsById[id] ?? null,
    });
    assert.deepEqual(new Set(mystery.titles.map((t) => t.id)), new Set([1, 2, 5]));
    assert.deepEqual(new Set(wild.titles.map((t) => t.id)), new Set([3, 4]));
    assert.equal(mystery.category.vibe, 'mystery');
    assert.equal(wild.category.vibe, 'wild');
  });

  it('catalogue examples appear when TMDB resolves them', async () => {
    const se7en = mk(777, 'Se7en', [80, 9648]);
    const res = await buildFreshHomeFeed({
      ...base,
      discover: discoverPool(pool),
      view: 'galaxy',
      round: 1,
      excludeRefs: [],
      category: { vibe: 'mystery' },
      tagVibes: async (cards) => {
        const map = new Map<string, TitleVibes>();
        for (const c of cards) {
          if (c.id === 777) map.set(`movie:777`, tag('serial-killer', [{ id: 'mystery', strength: 0.9 }]));
          else if (tagsById[c.id]) map.set(`${c.type}:${c.id}`, tagsById[c.id]!);
        }
        return map;
      },
      searchTitles: async (q: string) => (q === 'Se7en' ? [se7en] : []),
      getCachedVibes: () => null,
    });
    assert.ok(res.titles.some((t) => t.id === 777), 'Se7en example appears for mystery');
  });

  it('slow tagging returns partial cached-confirmed results inside the deadline', async () => {
    const started = Date.now();
    const res = await buildFreshHomeFeed({
      ...base,
      discover: discoverPool(pool),
      view: 'galaxy',
      round: 1,
      excludeRefs: [],
      category: { vibe: 'mystery' },
      vibeDeadlineMs: 60,
      tagVibes: async (cards) => {
        await new Promise((r) => setTimeout(r, 250));
        const map = new Map<string, TitleVibes>();
        for (const c of cards) if (tagsById[c.id]) map.set(`${c.type}:${c.id}`, tagsById[c.id]!);
        return map;
      },
      getCachedVibes: (type, id) => (id === 1 || id === 2 ? tagsById[id]! : null),
    });
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 250, `returned on deadline, not after slow tagging (${elapsed}ms)`);
    assert.deepEqual(new Set(res.titles.map((t) => t.id)), new Set([1, 2]), 'only pre-cached confirmed titles');
  });

  it('lead vibe matches rank before supporting-only matches regardless of taste score', () => {
    const candidate = (id: number, score: number): RankedCandidate =>
      ({
        card: mk(id, `Candidate ${id}`, [9648]),
        ref: `movie:${id}`,
        score,
        recSeedCount: 1,
        simSeedCount: 0,
        totalSeedCount: 1,
        aiGroupName: null,
        groupId: 'g1',
        because: null,
        franchiseKey: `f${id}`,
        isDiscoveryCandidate: false,
        dislikePenalty: 0,
        clusterPenalty: 0,
        signals: { multiSeed: 2, vibe: 0, people: 0, genre: 0, language: 0, ai: 0, quality: 1, dislike: 0, cluster: 0 },
      }) as RankedCandidate;
    const { items } = selectFromRanked([candidate(2, 100), candidate(1, 1)], {
      section: 'galaxy',
      limit: 2,
      tvRatio: 0.4,
      groups: [],
      category: { vibe: 'mystery' },
      confirmedVibes: new Map([
        ['movie:1', tag('mystery')],
        ['movie:2', tag('crime', [{ id: 'mystery', strength: 0.6 }])],
      ]),
      cutoffYear: 2024,
    });
    assert.deepEqual(items.map((t) => t.id), [1, 2], 'lead match first despite lower taste score');
  });

  it('genre=80 and mood=dark are not the same list', async () => {
    const genrePool = [
      mk(11, 'Crime Sci-Fi Mystery', [80, 878, 9648]),
      mk(12, 'Plain Crime', [80]),
      mk(13, 'Horror', [27]),
      mk(14, 'Drama', [18]),
    ];
    const byGenre = await buildFreshHomeFeed({
      ...base,
      discover: discoverPool(genrePool),
      view: 'galaxy',
      round: 1,
      excludeRefs: [],
      category: { genreId: 80 },
    });
    const byMood = await buildFreshHomeFeed({
      ...base,
      discover: discoverPool(genrePool),
      view: 'galaxy',
      round: 1,
      excludeRefs: [],
      category: { mood: 'dark' },
    });
    assert.deepEqual(new Set(byGenre.titles.map((t) => t.id)), new Set([11, 12]));
    assert.deepEqual(new Set(byMood.titles.map((t) => t.id)), new Set([12, 13]));
    assert.ok(byGenre.titles.every((t) => t.genreIds.includes(80)));
  });
});

describe('vibe suggestions are verified against TMDB', () => {
  it('only exact title+year matches are returned, suggestions cached', async () => {
    const db = openDatabase(':memory:');
    try {
      const EMPTY_USAGE: LanguageModelV4Usage = {
        inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 5, text: 5, reasoning: 0 },
      };
      let calls = 0;
      const model = new MockLanguageModelV4({
        doGenerate: async () => {
          calls += 1;
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify([
                  { title: 'Alpha', year: 2020, type: 'movie' },
                  { title: 'Beta', year: 2021, type: 'movie' },
                  { title: 'Gamma', year: 2019, type: 'tv' },
                ]),
              },
            ],
            finishReason: { unified: 'stop', raw: 'stop' },
            usage: EMPTY_USAGE,
            warnings: [],
          };
        },
      });
      const service = createVibesService({ db, modelFactory: () => model });
      const verify = async (title: string, year: number, type: string) => {
        if (title === 'Alpha' && year === 2020 && type === 'movie') return mk(42, 'Alpha', [53]);
        if (title === 'Beta' && year === 9999) return mk(43, 'Beta', [53]);
        return null;
      };
      const first = await service.suggestTitlesForVibe('heist', verify as never);
      assert.deepEqual(first.map((c) => c.id), [42]);
      const second = await service.suggestTitlesForVibe('heist', verify as never);
      assert.equal(second.length, 1);
      assert.equal(calls, 1, 'suggestion list cached permanently');
    } finally {
      db.close();
    }
  });
});
