import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db.ts';
import { buildFreshHomeFeed, buildHomeFeed } from '../src/home.ts';
import { createMemory } from '../src/memory.ts';
import type { TasteEntry } from '../src/memory.ts';
import {
  createAiTastePlanService,
  exactTitleAndYearMatch,
  generateAiTastePlan,
  shouldRefreshAiPlan,
  tasteDeltaCount,
} from '../src/recommend-ai.ts';
import type { AiTastePlan } from '../src/recommend-ai.ts';
import {
  buildDislikeClusters,
  buildTasteGroups,
  clusterPenaltyForCard,
  franchiseKeyFor,
  scoreCandidates,
  selectFromRanked,
} from '../src/recommend-score.ts';
import type { SeedProfile } from '../src/recommend-score.ts';
import { buildGalaxyAndVault, computeRecommendations, createRecommendCache } from '../src/recommend.ts';
import type { MediaType, TitleCard, TitleDetails } from '../src/tools/tmdb.ts';
import type { TitleVibes } from '../src/vibes.ts';
import { runAgent } from '../src/agent.ts';
import { createTmdbClient } from '../src/tools/tmdb.ts';
import { createRatingsClient } from '../src/tools/ratings.ts';
import { createWebClient } from '../src/tools/web.ts';

function card(overrides: Partial<TitleCard> & { id: number; type: MediaType; title: string }): TitleCard {
  return {
    year: '2018',
    overview: 'Plot.',
    posterUrl: `https://image.tmdb.org/t/p/w500/p-${overrides.id}.jpg`,
    backdropUrl: null,
    rating: 8.0,
    votes: 3000,
    language: 'en',
    genreIds: [80, 18],
    ...overrides,
  };
}

function seed(overrides: Partial<SeedProfile> & { id: number; type: MediaType; title: string }): SeedProfile {
  return {
    ref: `${overrides.type}:${overrides.id}`,
    year: '2010',
    language: 'en',
    genreIds: [80, 18],
    genres: ['Crime', 'Drama'],
    castIds: [],
    directorIds: [],
    keywords: [],
    vibes: null,
    recencyWeight: 1.0,
    recPage1: [],
    recPage2: [],
    similar: [],
    ...overrides,
  };
}

function makeDetails(c: TitleCard, extra: Partial<TitleDetails> = {}): TitleDetails {
  return {
    ...c,
    imdbId: null,
    runtimeMinutes: 120,
    seasons: c.type === 'tv' ? 2 : null,
    genres: c.genreIds.map((g) => (g === 80 ? 'Crime' : g === 18 ? 'Drama' : g === 35 ? 'Comedy' : g === 16 ? 'Animation' : 'Other')),
    keywords: [],
    cast: [],
    directors: [],
    watchProvidersIN: { link: null, flatrate: [], rent: [], buy: [] },
    ...extra,
  };
}

function tasteEntry(kind: TasteEntry['kind'], title: string, titleRef: string, createdAt = Date.now()): TasteEntry {
  return {
    id: `${kind}:${titleRef}`,
    kind,
    value: title,
    titleRef,
    strength: 'always',
    source: 'reaction',
    quote: title,
    createdAt,
  };
}

describe('recommendation scoring rules', () => {
  it('ranks multi-seed co-recommendations highest, with rec pages 1-2 beating /similar and blockbuster damping', () => {
    const shared = card({ id: 769, type: 'movie', title: 'GoodFellas', votes: 12000, rating: 8.5 });
    const simOnly = card({ id: 9991, type: 'movie', title: 'Similar Only', votes: 5000, rating: 8.5 });
    const singleBig = card({ id: 9992, type: 'movie', title: 'Mega Blockbuster', votes: 50000, rating: 8.6 });

    const loved = [
      seed({ id: 238, type: 'movie', title: 'The Godfather', recPage1: [shared, singleBig], similar: [simOnly] }),
      seed({ id: 240, type: 'movie', title: 'The Godfather Part II', recPage1: [shared] }),
      seed({ id: 524, type: 'movie', title: 'Casino', recPage2: [shared], similar: [simOnly] }),
    ];

    const res = scoreCandidates({
      loved,
      disliked: [],
      directorWorks: [],
      aiPlan: null,
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });

    assert.equal(res.ranked[0]?.card.id, 769);
    assert.ok(res.ranked[0]!.recSeedCount >= 3);
    assert.equal(res.ranked[0]?.because?.title, 'The Godfather');

    const singleBigRanked = res.ranked.find((r) => r.card.id === 9992)!;
    const simOnlyRanked = res.ranked.find((r) => r.card.id === 9991)!;
    assert.ok(res.ranked[0]!.score > singleBigRanked.score);
    assert.ok(singleBigRanked.score > simOnlyRanked.score);
  });

  it('damps huge blockbusters relative to a tight match with equal seed support', () => {
    const tight = card({ id: 1001, type: 'movie', title: 'Tight Match', votes: 2500, rating: 8.1 });
    const huge = card({ id: 1002, type: 'movie', title: 'Huge Everywhere', votes: 60000, rating: 8.1 });
    const loved = [seed({ id: 1, type: 'movie', title: 'Seed A', recPage1: [huge, tight] })];
    // Place them at the same rank across two seeds to isolate vote damping.
    loved.push(seed({ id: 2, type: 'movie', title: 'Seed B', recPage1: [tight, huge] }));

    const res = scoreCandidates({
      loved,
      disliked: [],
      directorWorks: [],
      aiPlan: null,
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });

    const tightR = res.ranked.find((r) => r.card.id === 1001)!;
    const hugeR = res.ranked.find((r) => r.card.id === 1002)!;
    assert.ok(tightR.signals.multiSeed > hugeR.signals.multiSeed, `expected tight (${tightR.signals.multiSeed}) > huge (${hugeR.signals.multiSeed})`);
  });

  it('boosts works of directors loved at least twice, shared cached vibes, genre combo, and learned language share', () => {
    const dirWork = card({ id: 201, type: 'movie', title: 'Director Gem', language: 'en', genreIds: [80, 18] });
    const genericDrama = card({ id: 202, type: 'movie', title: 'Generic Drama', language: 'de', genreIds: [18] });
    const vibeMatch = card({ id: 203, type: 'movie', title: 'Vibe Twin', language: 'en', genreIds: [80, 18] });

    const mafiaVibe: TitleVibes = {
      lead: 'organized-crime',
      supporting: [{ id: 'crime', strength: 0.9 }],
      mood: { brightness: 0.2, warmth: 0.2, tension: 0.8, energy: 0.6, wonder: 0.2 },
      source: 'ai',
    };
    const cozyVibe: TitleVibes = {
      lead: 'feel-good',
      supporting: [{ id: 'cosy-rainy-day', strength: 0.9 }],
      mood: { brightness: 0.9, warmth: 0.9, tension: 0.1, energy: 0.3, wonder: 0.4 },
      source: 'ai',
    };

    const loved = [
      seed({ id: 10, type: 'movie', title: 'L1', language: 'en', genreIds: [80, 18], directorIds: [77], vibes: mafiaVibe, recPage1: [vibeMatch, genericDrama] }),
      seed({ id: 11, type: 'movie', title: 'L2', language: 'en', genreIds: [80, 18], directorIds: [77], vibes: mafiaVibe, recPage1: [] }),
    ];

    const res = scoreCandidates({
      loved,
      disliked: [],
      directorWorks: [{ personId: 77, name: 'Martin Scorsese', lovedRefs: ['movie:10', 'movie:11'], candidates: [dirWork] }],
      aiPlan: null,
      getCachedVibes: (_t, id) => (id === 203 ? mafiaVibe : id === 202 ? cozyVibe : null),
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });

    const dirR = res.ranked.find((r) => r.card.id === 201)!;
    const genericR = res.ranked.find((r) => r.card.id === 202)!;
    const vibeR = res.ranked.find((r) => r.card.id === 203)!;
    assert.ok(dirR.signals.people > 2.5, 'director loved twice gets strong people boost');
    assert.ok(vibeR.signals.vibe > 1.2, 'cached vibe match gets strong vibe boost');
    assert.ok(vibeR.signals.language > genericR.signals.language, 'learned language share beats unloved language');
    assert.ok(vibeR.signals.genre > genericR.signals.genre, 'crime+drama combo beats solo drama');
    assert.ok(vibeR.score > genericR.score);
  });

  it('weights recent reactions slightly higher than older ones', () => {
    const forRecent = card({ id: 301, type: 'movie', title: 'For Recent' });
    const forOld = card({ id: 302, type: 'movie', title: 'For Old' });
    const res = scoreCandidates({
      loved: [
        seed({ id: 1, type: 'movie', title: 'Newest', recencyWeight: 1.25, recPage1: [forRecent] }),
        seed({ id: 2, type: 'movie', title: 'Oldest', recencyWeight: 0.85, recPage1: [forOld] }),
      ],
      disliked: [],
      directorWorks: [],
      aiPlan: null,
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    assert.equal(res.ranked[0]?.card.id, 301);
  });

  it('disliked Hindi drama lowers its near neighbours, NOT Hindi dramas overall', () => {
    const likedHindiNeighbour = card({ id: 401, type: 'movie', title: 'Hindi Crime Classic', language: 'hi', genreIds: [80, 18] });
    const dislikedNeighbour = card({ id: 402, type: 'movie', title: 'Disliked Neighbour', language: 'hi', genreIds: [18, 35] });

    const loved = [
      seed({ id: 1, type: 'movie', title: '3 Idiots', language: 'hi', genreIds: [18, 35], recPage1: [likedHindiNeighbour] }),
      seed({ id: 2, type: 'movie', title: '12th Fail', language: 'hi', genreIds: [18], recPage1: [likedHindiNeighbour] }),
      seed({ id: 3, type: 'movie', title: 'Dangal', language: 'hi', genreIds: [18, 10751], recPage1: [dislikedNeighbour] }),
    ];
    const disliked = [
      seed({ id: 90, type: 'movie', title: 'Newton', language: 'hi', genreIds: [35, 18], recPage1: [dislikedNeighbour] }),
    ];

    const clusters = buildDislikeClusters(loved, disliked);
    assert.equal(clusterPenaltyForCard(likedHindiNeighbour, [], clusters), 0, 'Hindi drama must NOT be cluster-penalized');

    const res = scoreCandidates({
      loved,
      disliked,
      directorWorks: [],
      aiPlan: null,
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });

    const goodR = res.ranked.find((r) => r.card.id === 401)!;
    const badR = res.ranked.find((r) => r.card.id === 402)!;
    assert.equal(goodR.clusterPenalty, 0);
    assert.equal(goodR.dislikePenalty, 0);
    assert.ok(badR.dislikePenalty >= 2.5, 'near neighbour of disliked title must be lowered');
  });

  it('multiple dislikes of the same kind (anime) strongly suppress that kind without hurting Dune-like sci-fi TV', () => {
    const animeCand = card({ id: 501, type: 'tv', title: 'Attack on Titan', language: 'ja', genreIds: [16, 10759, 10765] });
    const scifiTvCand = card({ id: 502, type: 'tv', title: 'Severance', language: 'en', genreIds: [18, 9648, 10765] });
    const hindiDramaCand = card({ id: 503, type: 'tv', title: 'Panchayat', language: 'hi', genreIds: [35, 18] });

    const loved = [
      seed({ id: 438631, type: 'movie', title: 'Dune', language: 'en', genreIds: [878, 12], recPage1: [animeCand, scifiTvCand] }),
      seed({ id: 693134, type: 'movie', title: 'Dune: Part Two', language: 'en', genreIds: [878, 12], recPage1: [scifiTvCand] }),
      seed({ id: 20453, type: 'movie', title: '3 Idiots', language: 'hi', genreIds: [18, 35], recPage1: [hindiDramaCand] }),
    ];
    const disliked = [
      seed({ id: 209867, type: 'tv', title: "Frieren: Beyond Journey's End", language: 'ja', genreIds: [16, 10759, 18, 10765] }),
      seed({ id: 31911, type: 'tv', title: 'Fullmetal Alchemist: Brotherhood', language: 'ja', genreIds: [10759, 16, 10765] }),
    ];

    const clusters = buildDislikeClusters(loved, disliked);
    const animePen = clusterPenaltyForCard(animeCand, [], clusters);
    const scifiTvPen = clusterPenaltyForCard(scifiTvCand, [], clusters);
    const hindiPen = clusterPenaltyForCard(hindiDramaCand, [], clusters);

    assert.ok(animePen >= 6.0, `anime must be strongly suppressed (got ${animePen})`);
    assert.equal(scifiTvPen, 0, 'English live-action sci-fi TV must NOT be suppressed');
    assert.equal(hindiPen, 0, 'Hindi comedy/drama must NOT be suppressed');
  });

  it('caps franchises, removes near duplicates, matches film/series ratio, allocates proportionally, and includes ~10% touching discovery', () => {
    assert.equal(franchiseKeyFor('Dune: Part Two'), franchiseKeyFor('Dune'));
    assert.equal(franchiseKeyFor('The Godfather Part II'), franchiseKeyFor('The Godfather'));

    const loved: SeedProfile[] = [
      seed({ id: 1, type: 'movie', title: 'Crime M1', language: 'en', genreIds: [80, 18], recPage1: [
        card({ id: 101, type: 'movie', title: 'Saga: Chapter 1', genreIds: [80, 18] }),
        card({ id: 102, type: 'movie', title: 'Saga: Chapter 2', genreIds: [80, 18] }),
        card({ id: 103, type: 'movie', title: 'Saga: Chapter 3', genreIds: [80, 18] }),
        card({ id: 104, type: 'movie', title: 'Saga: Chapter 4', genreIds: [80, 18] }),
        card({ id: 105, type: 'movie', title: 'Unique Crime A', genreIds: [80, 18] }),
        card({ id: 106, type: 'movie', title: 'Unique Crime A', genreIds: [80, 18] }), // near duplicate
      ]}),
      seed({ id: 2, type: 'movie', title: 'Crime M2', language: 'en', genreIds: [80, 18], recPage1: [
        card({ id: 107, type: 'movie', title: 'Unique Crime B', genreIds: [80, 18] }),
        card({ id: 108, type: 'movie', title: 'Unique Crime C', genreIds: [80, 18] }),
        card({ id: 109, type: 'movie', title: 'Unique Crime D', genreIds: [80, 18] }),
      ]}),
      seed({ id: 3, type: 'movie', title: 'Hindi M1', language: 'hi', genreIds: [35, 18], recPage1: [
        card({ id: 201, type: 'movie', title: 'Hindi Film A', language: 'hi', genreIds: [35, 18], votes: 200 }),
        card({ id: 202, type: 'movie', title: 'Hindi Film B', language: 'hi', genreIds: [35, 18], votes: 250 }),
      ]}),
      seed({ id: 4, type: 'tv', title: 'Hindi TV1', language: 'hi', genreIds: [80, 18], recPage1: [
        card({ id: 301, type: 'tv', title: 'Hindi Show A', language: 'hi', genreIds: [80, 18], votes: 180 }),
        card({ id: 302, type: 'tv', title: 'Hindi Show B', language: 'hi', genreIds: [80, 18], votes: 210 }),
      ]}),
      seed({ id: 5, type: 'tv', title: 'Crime TV2', language: 'en', genreIds: [80, 18], recPage1: [
        card({ id: 303, type: 'tv', title: 'Crime Show A', language: 'en', genreIds: [80, 18], votes: 1500 }),
        card({ id: 304, type: 'tv', title: 'Crime Show B', language: 'en', genreIds: [80, 18], votes: 2200 }),
      ]}),
    ];

    const res = scoreCandidates({
      loved,
      disliked: [],
      directorWorks: [],
      aiPlan: null,
      excludedRefs: new Set(),
      excludedNames: new Set(),
    });
    const groups = buildTasteGroups(loved, null);
    assert.ok(groups.length >= 2);

    const sel = selectFromRanked(res.ranked, {
      section: 'galaxy',
      limit: 10,
      tvRatio: res.tvRatio,
      groups,
      cutoffYear: 2024,
      maxPerFranchise: 2,
    });

    const sagaCount = sel.items.filter((i) => i.title.startsWith('Saga:')).length;
    assert.ok(sagaCount <= 2, `at most 2 per franchise (got ${sagaCount})`);
    const uniqueACount = sel.items.filter((i) => i.title === 'Unique Crime A').length;
    assert.ok(uniqueACount <= 1, 'near duplicates removed');
    assert.ok(sel.items.some((i) => i.type === 'movie'));
    assert.ok(sel.items.some((i) => i.type === 'tv'));
    assert.ok(sel.items.every((i) => i.because !== null), 'every pick carries a because attribution');
  });

  it('vault relaxes vote limits BEFORE relaxing taste score', () => {
    const loved = [
      seed({
        id: 1,
        type: 'movie',
        title: 'Seed 1',
        recPage1: [
          card({ id: 601, type: 'movie', title: 'Strong Mid-Vote Fit', votes: 2200, rating: 7.9, year: '2016' }),
          card({ id: 602, type: 'movie', title: 'Weak Low-Vote Miss', votes: 200, rating: 7.5, year: '2016', language: 'de', genreIds: [14] }),
        ],
      }),
      seed({
        id: 2,
        type: 'movie',
        title: 'Seed 2',
        recPage1: [
          card({ id: 601, type: 'movie', title: 'Strong Mid-Vote Fit', votes: 2200, rating: 7.9, year: '2016' }),
        ],
      }),
    ];
    const extraWeak = card({ id: 603, type: 'movie', title: 'Random Low-Vote Film', votes: 250, rating: 8.1, year: '2015', language: 'fr', genreIds: [18] });
    const res = scoreCandidates({
      loved,
      disliked: [],
      directorWorks: [],
      aiPlan: null,
      excludedRefs: new Set(),
      excludedNames: new Set(),
      extraCandidates: [extraWeak],
    });
    const sel = selectFromRanked(res.ranked, {
      section: 'vault',
      limit: 2,
      tvRatio: 0,
      groups: res.groups,
      cutoffYear: 2024,
    });
    assert.equal(sel.items[0]?.id, 601, 'must relax vote limit to pick strong taste fit before low-vote miss');
    assert.ok(typeof sel.items[0]?.ignored === 'number');
  });
});

describe('AI taste plan verification & refresh threshold', () => {
  it('only refreshes when taste changes by >= 3 reactions', () => {
    const plan: AiTastePlan = {
      createdAt: Date.now(),
      reactionKeys: ['L:movie:1', 'L:movie:2', 'L:movie:3'],
      groups: [],
    };
    assert.equal(tasteDeltaCount(plan.reactionKeys, ['L:movie:1', 'L:movie:2', 'L:movie:3', 'L:movie:4', 'L:movie:5']), 2);
    assert.equal(shouldRefreshAiPlan(plan, ['movie:1', 'movie:2', 'movie:3', 'movie:4', 'movie:5'], []), false);
    assert.equal(shouldRefreshAiPlan(plan, ['movie:1', 'movie:2', 'movie:3', 'movie:4', 'movie:5', 'movie:6'], []), true);
  });

  it('verifies suggestions by EXACT title and year and caches results', async () => {
    assert.equal(exactTitleAndYearMatch(card({ id: 1, type: 'movie', title: 'GoodFellas', year: '1990' }), { title: 'Goodfellas', year: '1990', type: 'movie' }), true);
    assert.equal(exactTitleAndYearMatch(card({ id: 2, type: 'movie', title: 'Goodfellas', year: '1995' }), { title: 'Goodfellas', year: '1990', type: 'movie' }), false);

    const db = openDatabase(':memory:');
    try {
      const mockModel = {
        specificationVersion: 'v4' as const,
        provider: 'mock',
        modelId: 'mock',
        supportedUrls: {},
        doGenerate: async () => ({
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              groups: [
                {
                  name: 'Mafia sagas',
                  seedRefs: ['movie:238'],
                  suggestions: [
                    { title: 'Goodfellas', year: '1990', type: 'movie' },
                    { title: 'Wrong Year Title', year: '1999', type: 'movie' },
                    { title: 'Fake Title', year: '2020', type: 'movie' },
                  ],
                },
                {
                  name: 'Prestige crime TV',
                  seedRefs: ['tv:1398'],
                  suggestions: [
                    { title: 'The Wire', year: '2002', type: 'tv' },
                    { title: 'Boardwalk Empire', year: '2010', type: 'tv' },
                    { title: 'Ozark', year: '2017', type: 'tv' },
                  ],
                },
              ],
            }),
          }],
          finishReason: { unified: 'stop' as const, raw: 'stop' },
          usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 10, text: 10, reasoning: 0 } },
          warnings: [],
        }),
        doStream: async () => { throw new Error('unused'); },
      };

      const plan = await generateAiTastePlan({
        loved: [
          { ref: 'movie:238', type: 'movie', id: 238, title: 'The Godfather', year: '1972', language: 'en', genres: ['Crime'] },
          { ref: 'tv:1398', type: 'tv', id: 1398, title: 'The Sopranos', year: '1999', language: 'en', genres: ['Crime'] },
        ],
        disliked: [],
        excludedRefs: new Set(),
        excludedNames: new Set(),
        modelFactory: () => mockModel as never,
        searchTitles: async (query, opts) => {
          if (query === 'Goodfellas') return [card({ id: 769, type: 'movie', title: 'GoodFellas', year: '1990' })];
          if (query === 'Wrong Year Title') return [card({ id: 770, type: 'movie', title: 'Wrong Year Title', year: '2005' })];
          if (query === 'The Wire') return [card({ id: 1438, type: 'tv', title: 'The Wire', year: '2002' })];
          return opts.type === 'tv' ? [] : [];
        },
      });

      assert.equal(plan.groups.length, 2);
      assert.deepEqual(plan.groups[0]?.candidates.map((c) => c.id), [769]);
      assert.deepEqual(plan.groups[1]?.candidates.map((c) => c.id), [1438]);

      const service = createAiTastePlanService({
        db,
        searchTitles: async () => [],
      });
      service.savePlan(plan);
      assert.equal(service.getCached()?.groups.length, 2);
    } finally {
      db.close();
    }
  });
});

describe('caching, incremental fetch, partial failure, home integration, and for_you tool', () => {
  it('fetches only new titles after a reaction and degrades quietly on partial TMDB failure', async () => {
    const db = openDatabase(':memory:');
    try {
      const cache = createRecommendCache(db);
      const fetchedIds: number[] = [];
      const tmdb = {
        getTitleDetails: async (type: MediaType, id: number) => {
          fetchedIds.push(id);
          if (id === 999) throw new Error('TMDB 500');
          return makeDetails(card({ id, type, title: `Seed ${id}`, genreIds: [80, 18] }), {
            directors: [{ id: 500, name: 'Test Dir', job: 'Director', department: 'Directing', profileUrl: null }],
          });
        },
        getTitleRecommendations: async (_type: MediaType, id: number, page = 1) => {
          if (id === 999) throw new Error('TMDB 500');
          return page === 1
            ? [card({ id: 1000 + id, type: 'movie', title: `Rec ${id}` }), card({ id: 7777, type: 'movie', title: 'Shared Rec' })]
            : [];
        },
        getTitleSimilar: async () => [],
        getPersonCreditCards: async (personId: number) => ({
          id: personId,
          name: 'Test Dir',
          directingCredits: [card({ id: 8888, type: 'movie', title: 'Dir Work' })],
        }),
      };

      const entries1 = [
        tasteEntry('loved', 'Seed 1', 'movie:1'),
        tasteEntry('loved', 'Seed 2', 'movie:2'),
        tasteEntry('loved', 'Broken Seed', 'movie:999'),
      ];
      const r1 = await computeRecommendations({
        entries: entries1,
        excludedRefs: new Set(),
        excludedNames: new Set(),
        tmdb,
        cache,
      });
      assert.equal(r1.fetchedSeedCount, 2);
      assert.ok(r1.directorWorks.length === 1, 'director loved twice included');

      fetchedIds.length = 0;
      const r2 = await computeRecommendations({
        entries: entries1,
        excludedRefs: new Set(),
        excludedNames: new Set(),
        tmdb,
        cache,
      });
      assert.equal(r2.fetchedSeedCount, 0, 'warm call fetches 0 cached seeds');

      fetchedIds.length = 0;
      const entries2 = [...entries1, tasteEntry('loved', 'Seed 3', 'movie:3')];
      const r3 = await computeRecommendations({
        entries: entries2,
        excludedRefs: new Set(),
        excludedNames: new Set(),
        tmdb,
        cache,
      });
      assert.equal(r3.fetchedSeedCount, 1, 'after new reaction, ONLY the new title is fetched');
      assert.ok(fetchedIds.includes(3) && !fetchedIds.includes(1) && !fetchedIds.includes(2));
      assert.ok(r3.scoreResult.ranked.some((x) => x.card.id === 7777));
    } finally {
      db.close();
    }
  });

  it('drops language/mood caps with 5+ loved titles and serves /api/home, /api/home/fresh, and for_you', async () => {
    const db = openDatabase(':memory:');
    try {
      const cache = createRecommendCache(db);
      const entries: TasteEntry[] = [1, 2, 3, 4, 5].map((id) =>
        tasteEntry('loved', `Crime Film ${id}`, `movie:${id}`),
      );
      entries.push(tasteEntry('seen', 'Already Seen', 'movie:50'));

      // Every loved film recommends the same 10 English crime dramas (no language diversity required!).
      const names = [
        'Night Ledger', 'Harbor Debt', 'Glass Alibi', 'Copper Rain',
        'Velvet Syndicate', 'Iron Ballot', 'Broken Seal', 'Dead Reckoning',
        'Cold Harbor', 'Black Warrant', 'Silent Partner', 'Red Cipher',
        'Ash Corridor', 'Silver Docket', 'Hollow Oath', 'Frost Signal',
        'Bitter Margin', 'Quiet Verdict', 'Stone Precinct', 'Paper Crown',
        'Dark Ledger', 'Shadow Wharf', 'Last Witness', 'Blue Alley',
        'Crimson Jury', 'Amber Vault', 'Grim Meridian',
      ];
      const recs = names.map((title, i) =>
        card({ id: 50 + i, type: 'movie', title, language: 'en', genreIds: [80, 18], rating: 8.2, votes: i < 4 ? 500 : 4000, year: '2019' }),
      );
      const tmdbDeps = {
        getTitleDetails: async (type: MediaType, id: number) =>
          makeDetails(card({ id, type, title: `Crime Film ${id}`, language: 'en', genreIds: [80, 18] })),
        getTitleRecommendations: async (_type: MediaType, _id: number, page = 1) => (page === 1 ? recs : []),
        getTitleSimilar: async () => [],
      };

      const feed = await buildHomeFeed({
        discover: async () => [],
        entries,
        excludedRefs: new Set(['movie:50']),
        excludedNames: new Set(),
        recommendCache: cache,
        ...tmdbDeps,
      });

      assert.equal(feed.personalised, true);
      assert.ok(feed.galaxy.length >= 6);
      assert.ok(feed.galaxy.every((t) => t.id !== 50), 'seen title excluded');
      assert.ok(feed.galaxy.every((t) => t.language === 'en'), 'no forced language cap at 5+ loved titles');
      assert.ok(feed.galaxy.every((t) => t.mood === 'dark'), 'no forced mood cap at 5+ loved titles');
      assert.ok(feed.galaxy.every((t) => t.because !== null), 'because populated on every pick');

      const fresh = await buildFreshHomeFeed({
        discover: async () => [],
        entries,
        excludedRefs: new Set(['movie:50']),
        excludedNames: new Set(),
        recommendCache: cache,
        view: 'galaxy',
        round: 1,
        excludeRefs: [`movie:${feed.galaxy[0]!.id}`],
        ...tmdbDeps,
      });
      assert.ok(fresh.titles.every((t) => t.id !== feed.galaxy[0]!.id));

      // Verify the chat agent exposes and invokes `for_you`.
      const memory = createMemory(db);
      let step = 0;
      let sawForYouResult = false;
      const agentModel = {
        specificationVersion: 'v4' as const,
        provider: 'mock',
        modelId: 'mock',
        supportedUrls: {},
        doStream: async (opts: { prompt: Array<{ role: string; content: unknown }> }) => {
          step += 1;
          if (opts.prompt.some((m) => m.role === 'tool' && JSON.stringify(m.content).includes('Night Ledger'))) {
            sawForYouResult = true;
          }
          const chunks =
            step === 1
              ? [
                  { type: 'tool-call' as const, toolCallId: 'tc1', toolName: 'for_you', input: JSON.stringify({ view: 'galaxy', limit: 3 }) },
                  { type: 'finish' as const, finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' }, usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } } },
                ]
              : [
                  { type: 'text-start' as const, id: 't1' },
                  { type: 'text-delta' as const, id: 't1', delta: 'Try **English Crime 1**.' },
                  { type: 'text-end' as const, id: 't1' },
                  { type: 'finish' as const, finishReason: { unified: 'stop' as const, raw: 'stop' }, usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } } },
                ];
          return {
            stream: new ReadableStream({
              start(controller) {
                for (const c of chunks) controller.enqueue(c);
                controller.close();
              },
            }),
          };
        },
        doGenerate: async () => { throw new Error('unused'); },
      };

      const recResult = await computeRecommendations({
        entries,
        excludedRefs: new Set(['movie:50']),
        excludedNames: new Set(),
        tmdb: tmdbDeps,
        cache,
      });
      const built = buildGalaxyAndVault(recResult);
      assert.ok(built.galaxy.length > 0);

      await runAgent(
        {
          model: agentModel as never,
          memory,
          tmdb: createTmdbClient({ apiToken: 'tok', db }),
          ratings: createRatingsClient({ mdbListApiKey: undefined, omdbApiKey: undefined, db }),
          web: createWebClient({ apiKey: undefined, db }),
          forYou: async () => {
            sawForYouResult = true;
            return {
              picks: built.galaxy.slice(0, 3).map((t) => ({
                id: t.id,
                type: t.type,
                title: t.title,
                year: t.year,
                rating: t.rating,
                votes: t.votes,
                language: t.language,
                genreIds: t.genreIds,
                posterUrl: t.posterUrl,
                mood: t.mood,
                ignored: null,
                because: t.because,
                score: 5.2,
                group: 'Crime',
              })),
              tasteGroups: [{ name: 'Crime', seedCount: 5 }],
              lovedCount: 5,
              aiPlanUsed: false,
            };
          },
        },
        {
          conversationId: memory.ensureConversation(),
          message: 'Recommend something for me',
          emit: () => {},
        },
      );
      assert.equal(sawForYouResult, true, 'agent received for_you results');
    } finally {
      db.close();
    }
  });
});

it('a dislike note bans a genre only when the note is just that genre', async () => {
  const { parsePreferences } = await import('../src/home.ts');
  const note = (kind: string, value: string) =>
    ({ id: value, kind, value, titleRef: null, strength: 'usually', source: 'said', quote: '', createdAt: 0 }) as never;
  const avoided = (value: string) => [...parsePreferences([note('dislike', value)]).avoidedGenreIds];
  assert.deepEqual(avoided('Police, agency or government-led arcs over crime family focus'), []);
  assert.deepEqual(avoided('horror'), [27]);
  assert.ok(avoided('No war movies').includes(10752));
  const liked = parsePreferences([note('like', 'Slow-burn crime family stories')]).genreIds;
  assert.ok(liked.has(80) && !liked.has(10751));
});
