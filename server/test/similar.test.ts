import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import type { LanguageModelV4StreamPart, LanguageModelV4Usage } from '@ai-sdk/provider';
import { openDatabase } from '../src/db.ts';
import { createMemory } from '../src/memory.ts';
import { createTmdbClient } from '../src/tools/tmdb.ts';
import { createRatingsClient } from '../src/tools/ratings.ts';
import { createWebClient } from '../src/tools/web.ts';
import { findSimilarTitles } from '../src/similar.ts';
import { parseRefsFromMessages } from '../src/refs.ts';
import { runAgent } from '../src/agent.ts';
import type { TitleCard, TitleDetails } from '../src/tools/tmdb.ts';
import type { TasteEntry } from '../src/memory.ts';

const MOOD = { brightness: 0.5, warmth: 0.5, tension: 0.5, energy: 0.5, wonder: 0.5 };
const EMPTY_USAGE: LanguageModelV4Usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

function mkCard(id: number, title: string, year: string, genreIds = [18]): TitleCard {
  return {
    id, type: 'movie', title, year, overview: '', posterUrl: `/p-${id}.jpg`,
    backdropUrl: null, rating: 8.0, votes: 5000, language: 'en', genreIds,
  };
}

const LEGENDS = mkCard(100, 'Legends of the Fall', '1994', [18, 10749, 37]);
const RIVER = mkCard(300, 'A River Runs Through It', '1992', [18]);
const TWBB = mkCard(999, 'There Will Be Blood', '2007', [18, 80]);

function makeDetails(card: TitleCard, over: Partial<TitleDetails> = {}): TitleDetails {
  return {
    ...card,
    imdbId: null, runtimeMinutes: 133, seasons: null,
    genres: ['Drama'], keywords: [], cast: [], directors: [],
    watchProvidersIN: { link: null, flatrate: [], rent: [], buy: [] },
    ...over,
  };
}

function makeTmdb(overrides: Record<string, unknown> = {}) {
  const detailsById: Record<number, TitleDetails> = {
    100: makeDetails(LEGENDS, {
      cast: [
        { id: 287, name: 'Brad Pitt', character: 'Tristan', profileUrl: null },
        { id: 288, name: 'Aidan Quinn', character: 'Alfred', profileUrl: null },
      ],
      directors: [{ id: 900, name: 'Edward Zwick', job: 'Director', department: 'Directing', profileUrl: null }],
      keywords: ['brothers', 'family saga', 'montana'],
      genres: ['Drama', 'Romance', 'Western'],
    }),
    999: makeDetails(TWBB, {
      cast: [{ id: 555, name: 'Daniel Day-Lewis', character: 'Plainview', profileUrl: null }],
      keywords: ['family', 'oil'],
      genres: ['Drama', 'Crime'],
    }),
  };
  const credit = (card: TitleCard, role: string) => ({
    id: card.id, type: card.type, title: card.title, year: card.year, role,
    posterUrl: card.posterUrl, rating: card.rating, votes: card.votes,
  });
  const base = {
    getTitleDetails: async (type: string, id: number) => {
      const found = detailsById[id];
      if (!found) return makeDetails(mkCard(id, `Title ${id}`, '2000'));
      return found;
    },
    getTitleRecommendations: async () => [
      mkCard(200, 'Giant', '1956', [18, 37]),
      mkCard(201, 'Dances with Wolves', '1990', [18, 37]),
      mkCard(202, 'Once Upon a Time in the West', '1968', [37]),
      mkCard(777, 'Already Seen Rec', '2001'),
      mkCard(888, 'Hated Rec', '2002'),
    ],
    getTitleSimilar: async () => [
      mkCard(203, 'Django Unchained', '2012', [37, 18]),
      mkCard(204, 'Butch Cassidy and the Sundance Kid', '1969', [37]),
    ],
    getPersonFilmography: async (personId: number) => ({
      id: personId,
      name: personId === 287 ? 'Brad Pitt' : 'Aidan Quinn',
      biography: '', knownForDepartment: 'Acting', birthday: null, profileUrl: null,
      credits: [credit(RIVER, 'Norman'), credit(LEGENDS, 'Tristan'), credit(mkCard(301, 'Twelve Monkeys', '1995'), 'Ludwig')],
    }),
    getPersonCreditCards: async () => ({
      id: 900, name: 'Edward Zwick',
      directingCredits: [mkCard(302, 'Glory', '1989', [18, 36])],
    }),
    searchTitles: async (query: string) => {
      if (query === 'Legends of the Fall') return [LEGENDS];
      return [];
    },
    searchPeople: async (q: string) =>
      q === 'Brad Peter'
        ? [{ id: 287, name: 'Brad Pitt', knownForDepartment: 'Acting', profileUrl: null, popularity: 90 }]
        : [],
    searchKeywords: async (term: string) => [{ id: term === 'brothers' ? 11 : 12, name: term }],
    discoverTitles: async (params: { withKeywords?: string }) =>
      params.withKeywords?.includes('11') ? [mkCard(303, 'East of Eden', '1955', [18]), RIVER] : [],
    verifyTitleById: async (type: string, id: number) => mkCard(id, `Title ${id}`, '2000'),
  };
  return { ...base, ...overrides } as never;
}

function makeMemory(entries: TasteEntry[]) {
  const db = openDatabase(':memory:');
  const memory = createMemory(db);
  for (const e of entries) memory.remember(e);
  return { db, memory };
}

const entry = (kind: TasteEntry['kind'], value: string, titleRef?: string): TasteEntry =>
  ({ id: `${kind}-${value}`, kind, value, titleRef, strength: 'always', source: 'said', quote: value, createdAt: 1 }) as TasteEntry;

describe('findSimilarTitles (Legends of the Fall case)', () => {
  it('mixes cast, director and theme picks; loved-not-picked; excluded never appear', async () => {
    const { db, memory } = makeMemory([
      entry('loved', 'There Will Be Blood', 'movie:999'),
      entry('seen', 'Already Seen Rec', 'movie:777'),
      entry('not_for_me', 'Hated Rec', 'movie:888'),
    ]);
    try {
      const deps = {
        tmdb: makeTmdb(),
        memory,
        getCachedVibes: (type: string, id: number) =>
          id === 100
            ? { lead: 'wild' as const, supporting: [{ id: 'family-bonds' as const, strength: 0.7 }], mood: MOOD, source: 'ai' as const }
            : id === 999
              ? { lead: 'psychological' as const, supporting: [{ id: 'family-bonds' as const, strength: 0.6 }], mood: MOOD, source: 'ai' as const }
              : null,
        seedCardsForVibe: () => [mkCard(303, 'East of Eden', '1955', [18])],
        forYou: async () => ({
          picks: [{ id: 301, type: 'movie', title: 'Twelve Monkeys', year: '1995', posterUrl: '/p.jpg', rating: 8.0, votes: 4000, language: 'en', genreIds: [878, 53], because: null }],
        }),
      } as never;
      const res = await findSimilarTitles(deps, { title: 'Legends of the Fall', limit: 8 });
      assert.equal(res.seed?.id, 100);
      const pickIds = res.picks.map((p) => p.id);
      assert.ok(pickIds.includes(300), 'A River Runs Through It via Brad Pitt cast axis');
      assert.ok(pickIds.includes(302), 'Glory via director axis');
      assert.ok(pickIds.includes(303), 'East of Eden via brothers keyword theme');
      assert.ok(pickIds.includes(1) === false);
      assert.ok(!pickIds.includes(999), 'loved title never a pick');
      assert.ok(!pickIds.includes(777) && !pickIds.includes(888), 'seen/not_for_me excluded');
      assert.ok(res.alreadyLoved.some((l) => l.id === 999), 'There Will Be Blood in alreadyLoved');
      const river = res.picks.find((p) => p.id === 300)!;
      assert.ok(river.why.some((w) => w.includes('Brad Pitt')), `why names the actor: ${river.why.join(' | ')}`);
      const genreEraOnly = res.picks.filter((p) => p.axes.every((a) => ['genre', 'era', 'mood'].includes(a)));
      assert.ok(genreEraOnly.length <= Math.ceil(8 / 2), 'at most half genre/era-only');
    } finally {
      db.close();
    }
  });

  it('resolves imprecise dictated names via person + title words', async () => {
    const { db, memory } = makeMemory([]);
    try {
      const res = await findSimilarTitles(
        { tmdb: makeTmdb(), memory } as never,
        {
          title: 'The Legends Fall',
          userMessage: 'The movie by Brad Peter, I think The Legends Fall',
          limit: 4,
        },
      );
      assert.equal(res.seed?.id, 100);
      assert.match(res.resolvedBy ?? '', /person/);
    } finally {
      db.close();
    }
  });

  it('a failing source is skipped, picks still returned', async () => {
    const { db, memory } = makeMemory([]);
    try {
      const tmdb = makeTmdb({
        getTitleSimilar: async () => { throw new Error('down'); },
        getPersonCreditCards: async () => { throw new Error('down'); },
      });
      const res = await findSimilarTitles({ tmdb, memory } as never, { title: 'Legends of the Fall', limit: 6 });
      assert.ok(res.picks.some((p) => p.id === 300), 'cast pick survives source failures');
      assert.ok(res.picks.length > 0);
    } finally {
      db.close();
    }
  });
});

describe('recent refs only keep shown/opened/named titles', () => {
  it('search dumps do not pollute refs; shown and named titles do', async () => {
    const db = openDatabase(':memory:');
    try {
      const memory = createMemory(db);
      const junk = [1, 2, 3, 4].map((i) => ({
        id: 900 + i, media_type: 'movie', title: `Where The Shadows Fall ${i}`,
        release_date: '2001-01-01', poster_path: '/j.jpg', vote_average: 7.0, vote_count: 500,
        original_language: 'en', genre_ids: [80],
      }));
      const fetchImpl: typeof fetch = async (input) => {
        const url = new URL(String(input));
        const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
        if (url.pathname === '/3/search/multi') return json({ results: [...junk, { id: 100, media_type: 'movie', title: 'Legends of the Fall', release_date: '1994-01-01', poster_path: '/l.jpg', vote_average: 8.0, vote_count: 4000, original_language: 'en', genre_ids: [18] }] });
        if (url.pathname === '/3/movie/100') {
          return json({ id: 100, title: 'Legends of the Fall', release_date: '1994-01-01', overview: 'x', poster_path: '/l.jpg', vote_average: 8.0, vote_count: 4000, original_language: 'en', genres: [{ id: 18, name: 'Drama' }] });
        }
        if (url.pathname === '/3/movie/999') {
          return json({ id: 999, title: 'There Will Be Blood', release_date: '2007-01-01', overview: 'x', poster_path: '/t.jpg', vote_average: 8.2, vote_count: 6000, original_language: 'en', genres: [{ id: 18, name: 'Drama' }] });
        }
        return json({ status_message: 'Not found' }, 404);
      };
      memory.remember({ kind: 'loved', value: 'There Will Be Blood', titleRef: 'movie:999' });
      const tmdb = createTmdbClient({ apiToken: 'tok', db, fetchImpl });
      const ratings = createRatingsClient({ mdbListApiKey: 'x', omdbApiKey: undefined, db, fetchImpl });
      const web = createWebClient({ apiKey: 'x', db, fetchImpl });

      const toolStream = (calls: Array<{ id: string; name: string; input: Record<string, unknown> }>): LanguageModelV4StreamPart[] => [
        { type: 'stream-start', warnings: [] },
        ...calls.map((c) => ({ type: 'tool-call' as const, toolCallId: c.id, toolName: c.name, input: JSON.stringify(c.input) })),
        { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage: EMPTY_USAGE },
      ];
      const textStream = (text: string): LanguageModelV4StreamPart[] => [
        { type: 'stream-start', warnings: [] },
        { type: 'text-start', id: 't1' },
        { type: 'text-delta', id: 't1', delta: text },
        { type: 'text-end', id: 't1' },
        { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage: EMPTY_USAGE },
      ];
      let step = 0;
      const model = new MockLanguageModelV4({
        doStream: async () => {
          step += 1;
          if (step === 1) return { stream: simulateReadableStream({ chunks: toolStream([{ id: 'a', name: 'find_titles', input: { query: 'westerns' } }]) }) };
          if (step === 2) return { stream: simulateReadableStream({ chunks: toolStream([{ id: 'b', name: 'show_titles', input: { items: [{ id: 100, type: 'movie', reason: 'Epic western' }] } }]) }) };
          return { stream: simulateReadableStream({ chunks: textStream('**Legends of the Fall** sits well next to **There Will Be Blood** for you.') }) };
        },
      });
      const res = await runAgent(
        { model, memory, tmdb, ratings, web },
        { conversationId: 'conv-refs', message: 'westerns please', emit: () => {} },
      );
      assert.ok(res.titles.some((t) => t.id === 100));
      const stored = memory.getMessages('conv-refs', 5).filter((m) => m.role === 'assistant');
      const refs = parseRefsFromMessages(stored.map((m) => m.content));
      const refIds = refs.titles.map((t) => t.ref);
      assert.ok(refIds.includes('movie:100'), 'shown title kept');
      assert.ok(refIds.includes('movie:999'), 'named-in-answer title kept');
      assert.ok(!refIds.some((r) => r.startsWith('movie:90')), 'search junk titles not in refs');
    } finally {
      db.close();
    }
  });
});
