import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import type { LanguageModelV4StreamPart, LanguageModelV4Usage } from '@ai-sdk/provider';
import { openDatabase } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { createMemory } from '../src/memory.ts';
import { createTmdbClient } from '../src/tools/tmdb.ts';
import { createRatingsClient } from '../src/tools/ratings.ts';
import { createWebClient } from '../src/tools/web.ts';
import { runAgent } from '../src/agent.ts';
import type { AgentEvent } from '../src/agent.ts';
import { createApp } from '../src/index.ts';
import { sanitizeSuggestions } from '../src/suggestions.ts';

const EMPTY_USAGE: LanguageModelV4Usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

function godfatherFetch(): typeof fetch {
  return async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/3/movie/238') {
      return new Response(JSON.stringify({
        id: 238, title: 'The Godfather', release_date: '1972-03-24',
        overview: 'SPOILY_OVERVIEW_SECRET should never reach the model prompt.',
        vote_average: 8.7, vote_count: 20000, original_language: 'en', runtime: 175,
        genres: [{ id: 80, name: 'Crime' }, { id: 18, name: 'Drama' }],
        keywords: { keywords: [{ name: 'mafia' }, { name: 'family' }] },
        credits: {
          cast: [{ id: 1, name: 'Marlon Brando', character: 'Don Vito' }],
          crew: [{ id: 2, name: 'Francis Ford Coppola', job: 'Director', department: 'Directing' }],
        },
        'watch/providers': { results: { IN: { link: 'https://example.invalid/in', flatrate: [{ provider_name: 'Netflix' }] } } },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ status_message: 'Not found' }), { status: 404 });
  };
}

function toolStream(name: string, input: Record<string, unknown>): LanguageModelV4StreamPart[] {
  return [
    { type: 'stream-start', warnings: [] },
    { type: 'tool-call', toolCallId: 'tc1', toolName: name, input: JSON.stringify(input) },
    { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage: EMPTY_USAGE },
  ];
}
function textStream(text: string): LanguageModelV4StreamPart[] {
  return [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 't1' },
    { type: 'text-delta', id: 't1', delta: text },
    { type: 'text-end', id: 't1' },
    { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage: EMPTY_USAGE },
  ];
}

describe('open card context', () => {
  it('resolves the open title server-side into a delimited block and sanitizes model follow-ups', async () => {
    const db = openDatabase(':memory:');
    try {
      const memory = createMemory(db);
      memory.remember({ kind: 'loved', value: 'The Godfather', titleRef: 'movie:238' });
      const tmdb = createTmdbClient({ apiToken: 'tok', db, fetchImpl: godfatherFetch() });
      const ratings = createRatingsClient({ mdbListApiKey: undefined, omdbApiKey: undefined, db, fetchImpl: godfatherFetch() });
      const web = createWebClient({ apiKey: 'tav', db, fetchImpl: godfatherFetch() });
      let seenPrompt = '';
      let step = 0;
      const model = new MockLanguageModelV4({
        doStream: async ({ prompt }) => {
          step += 1;
          seenPrompt = JSON.stringify(prompt);
          if (step === 1) {
            return { stream: simulateReadableStream({ chunks: toolStream('follow_up_suggestions', { suggestions: [
              'Is it very violent and bloody?',
              'Is it very violent and bloody?',
              'Recommend The Godfather again tonight please',
              'Something similar but Hindi and less bloody please tonight ok',
            ] }) }) };
          }
          return { stream: simulateReadableStream({ chunks: textStream('Francis Ford Coppola directed it.') }) };
        },
      });
      const events: AgentEvent[] = [];
      await runAgent({ model, memory, tmdb, ratings, web }, {
        conversationId: 'conv-open',
        message: 'who directed it?',
        state: { view: 'title', selectedTitleType: 'movie', selectedTitleId: 238 },
        emit: (ev) => { events.push(ev); },
      });
      assert.match(seenPrompt, /open_title_data/);
      assert.match(seenPrompt, /The Godfather/);
      assert.match(seenPrompt, /Francis Ford Coppola/);
      assert.match(seenPrompt, /Marlon Brando/);
      assert.match(seenPrompt, /175/);
      assert.match(seenPrompt, /Crime/);
      assert.match(seenPrompt, /Netflix/);
      assert.match(seenPrompt, /loved/);
      assert.match(seenPrompt, /OPEN CARD RULE/);
      assert.equal(seenPrompt.includes('SPOILY_OVERVIEW_SECRET'), false);
      const msg = events.find((e) => e.type === 'message');
      assert.ok(msg && msg.type === 'message');
      assert.equal(msg.text, 'Francis Ford Coppola directed it.');
      assert.ok(msg.suggestions.length >= 1 && msg.suggestions.length <= 3);
      assert.ok(msg.suggestions.every((s) => s.length <= 45));
      assert.equal(new Set(msg.suggestions.map((s) => s.toLowerCase())).size, msg.suggestions.length);
      assert.equal(msg.suggestions.some((s) => /^Recommend The Godfather/i.test(s)), false);
      assert.equal(msg.suggestions.includes('Recommend an underrated thriller'), false);
    } finally { db.close(); }
  });

  it('a failed open-title lookup does not break the chat', async () => {
    const db = openDatabase(':memory:');
    try {
      const memory = createMemory(db);
      const tmdb = createTmdbClient({ apiToken: 'tok', db, fetchImpl: godfatherFetch() });
      const ratings = createRatingsClient({ mdbListApiKey: undefined, omdbApiKey: undefined, db, fetchImpl: godfatherFetch() });
      const web = createWebClient({ apiKey: 'tav', db, fetchImpl: godfatherFetch() });
      const model = new MockLanguageModelV4({
        doStream: async () => ({ stream: simulateReadableStream({ chunks: textStream('Still here.') }) }),
      });
      const events: AgentEvent[] = [];
      await runAgent({ model, memory, tmdb, ratings, web }, {
        conversationId: 'conv-open-fail',
        message: 'is it scary?',
        state: { view: 'title', selectedTitleType: 'movie', selectedTitleId: 999999 },
        emit: (ev) => { events.push(ev); },
      });
      const msg = events.find((e) => e.type === 'message');
      assert.ok(msg && msg.type === 'message' && msg.text === 'Still here.');
      assert.deepEqual(msg.suggestions, []);
    } finally { db.close(); }
  });

  it('sanitizeSuggestions caps length, dedupes, and drops loved-as-new', () => {
    const out = sanitizeSuggestions(['Show me cozy films', 'Show me cozy films', 'x'.repeat(80), 'Recommend Parasite tonight'], ['Parasite']);
    assert.equal(out.length, 2);
    assert.ok(out.every((s) => s.length <= 45));
    assert.equal(out.some((s) => /Parasite tonight/.test(s) && /^Recommend/.test(s)), false);
  });
});

describe('step budget, person-by-name, repeated calls', () => {
  function personFetch(counter: { searchPerson: number; person: number }): typeof fetch {
    return async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/3/search/person') {
        counter.searchPerson += 1;
        return new Response(JSON.stringify({ results: [{ id: 555, name: 'Anna Drijver', known_for_department: 'Acting', profile_path: null, popularity: 42 }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname === '/3/person/555') {
        counter.person += 1;
        return new Response(JSON.stringify({
          id: 555, name: 'Anna Drijver', biography: '', known_for_department: 'Acting',
          combined_credits: { cast: [{ id: 86942, media_type: 'tv', name: 'Undercover', character: 'Kim de Rooij', first_air_date: '2019-01-01', vote_average: 7.5, vote_count: 900 }], crew: [] },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname === '/3/search/multi') {
        return new Response(JSON.stringify({ results: [{ id: 86942, media_type: 'tv', name: 'Undercover', first_air_date: '2019-01-01', overview: '', vote_average: 7.5, vote_count: 900, genre_ids: [80] }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ status_message: 'Not found' }), { status: 404 });
    };
  }
  function makeDepsFor(model: MockLanguageModelV4, fetchImpl: typeof fetch) {
    const db = openDatabase(':memory:');
    const memory = createMemory(db);
    const deps = {
      model, memory,
      tmdb: createTmdbClient({ apiToken: 'tok', db, fetchImpl }),
      ratings: createRatingsClient({ mdbListApiKey: undefined, omdbApiKey: undefined, db, fetchImpl }),
      web: createWebClient({ apiKey: 'tav', db, fetchImpl }),
    };
    return { db, deps };
  }

  it('reserves the last step for text only (no tools, answer-now instruction)', async () => {
    const toolCounts: number[] = [];
    let call = 0;
    const model = new MockLanguageModelV4({
      doStream: async (options) => {
        call += 1;
        toolCounts.push(((options as { tools?: unknown[] }).tools ?? []).length);
        if (call <= 5) return { stream: simulateReadableStream({ chunks: toolStream('read_taste', {}) }) };
        return { stream: simulateReadableStream({ chunks: textStream('Final answer with what I know.') }) };
      },
    });
    const { db, deps } = makeDepsFor(model, personFetch({ searchPerson: 0, person: 0 }));
    try {
      const events: AgentEvent[] = [];
      const res = await runAgent(deps, { conversationId: 'conv-laststep', message: 'loop please', emit: (e) => { events.push(e); } });
      assert.equal(call, 6);
      assert.equal(toolCounts[5], 0, 'last step offers no tools');
      assert.ok(toolCounts[0]! > 0);
      assert.equal(res.text, 'Final answer with what I know.');
      assert.equal(events.some((e) => e.type === 'error'), false);
    } finally { db.close(); }
  });

  it('resolves a person by name for person_titles and show_person in a few steps', async () => {
    const counter = { searchPerson: 0, person: 0 };
    let call = 0;
    const model = new MockLanguageModelV4({
      doStream: async () => {
        call += 1;
        if (call === 1) return { stream: simulateReadableStream({ chunks: toolStream('person_titles', { name: 'Anna Drijver' }) }) };
        if (call === 2) return { stream: simulateReadableStream({ chunks: toolStream('show_person', { name: 'Anna Drijver' }) }) };
        return { stream: simulateReadableStream({ chunks: textStream("Showing Anna Drijver's movies, including **Undercover**.") }) };
      },
    });
    const { db, deps } = makeDepsFor(model, personFetch(counter));
    try {
      const events: AgentEvent[] = [];
      await runAgent(deps, { conversationId: 'conv-name', message: 'show her movies', emit: (e) => { events.push(e); } });
      const action = events.find((e) => e.type === 'action' && e.name === 'show_person');
      assert.ok(action && action.type === 'action');
      assert.deepEqual(action.args, { id: 555, name: 'Anna Drijver' });
      assert.equal(counter.searchPerson, 1, '/search/person served from cache after the first resolve');
      const msg = events.find((e) => e.type === 'message');
      assert.ok(msg && msg.type === 'message' && msg.text.includes('Anna Drijver'));
    } finally { db.close(); }
  });

  it('returns the earlier result for a repeated identical tool call without re-executing', async () => {
    let call = 0;
    const prompts: string[] = [];
    const model = new MockLanguageModelV4({
      doStream: async ({ prompt }) => {
        call += 1;
        prompts.push(JSON.stringify(prompt));
        if (call <= 2) return { stream: simulateReadableStream({ chunks: toolStream('find_titles', { query: 'Undercover' }) }) };
        return { stream: simulateReadableStream({ chunks: textStream('Done.') }) };
      },
    });
    const { db, deps } = makeDepsFor(model, personFetch({ searchPerson: 0, person: 0 }));
    try {
      const events: AgentEvent[] = [];
      await runAgent(deps, { conversationId: 'conv-repeat', message: 'find Undercover', emit: (e) => { events.push(e); } });
      const stepEvents = events.filter((e) => e.type === 'step' && e.tool === 'find_titles');
      assert.equal(stepEvents.length, 1, 'repeated call does not re-execute');
      assert.match(prompts[2] ?? '', /repeatedToolCall/);
    } finally { db.close(); }
  });

  it('carries recent person/title ids into the next turn as a refs block', async () => {
    const counter = { searchPerson: 0, person: 0 };
    let call = 0;
    const prompts: string[] = [];
    const model = new MockLanguageModelV4({
      doStream: async ({ prompt }) => {
        call += 1;
        prompts.push(JSON.stringify(prompt));
        if (call === 1) return { stream: simulateReadableStream({ chunks: toolStream('person_titles', { name: 'Anna Drijver' }) }) };
        return { stream: simulateReadableStream({ chunks: textStream('Anna Drijver plays Kim de Rooij in **Undercover**.') }) };
      },
    });
    const { db, deps } = makeDepsFor(model, personFetch(counter));
    try {
      await runAgent(deps, { conversationId: 'conv-refs', message: 'who is the actress?', emit: () => {} });
      const model2 = new MockLanguageModelV4({
        doStream: async ({ prompt }) => {
          prompts.push(JSON.stringify(prompt));
          return { stream: simulateReadableStream({ chunks: textStream('Showing her movies now.') }) };
        },
      });
      await runAgent({ ...deps, model: model2 }, { conversationId: 'conv-refs', message: 'show her movies', emit: () => {} });
      const last = prompts[prompts.length - 1] ?? '';
      assert.match(last, /recent_refs_data/);
      assert.match(last, /Anna Drijver/);
      assert.match(last, /555/);
      const stored = deps.memory.getMessages('conv-refs');
      assert.equal(stored.some((m) => m.content.includes('<recent_refs_data>')), true, 'refs persist in stored history');
      // Stripped from the visible history content sent to the model (block lives in system prompt instead).
      const historyHasInlineBlock = last.includes('Anna Drijver plays Kim de Rooij in **Undercover**.\\n<recent_refs_data>');
      assert.equal(historyHasInlineBlock, false);
    } finally { db.close(); }
  });
});

describe('GET /api/suggestions', () => {
  it('returns model-written openers, caches per context, and varies with the open title', async () => {
    const db = openDatabase(':memory:');
    try {
      const memory = createMemory(db);
      memory.remember({ kind: 'loved', value: 'Parasite', titleRef: 'movie:496243' });
      let calls = 0;
      const seenPrompts: string[] = [];
      const model = new MockLanguageModelV4({
        doGenerate: async (options) => {
          calls += 1;
          seenPrompts.push(JSON.stringify(options));
          const text = calls === 1
            ? JSON.stringify({ suggestions: ['Something like Parasite but one sitting', 'A cozy short film for tonight', 'Open my taste vault for a surprise'] })
            : JSON.stringify({ suggestions: ['Is The Godfather very violent?', 'A Hindi crime saga like The Godfather', 'Where can I stream The Godfather in India?'] });
          return { content: [{ type: 'text', text }], finishReason: { unified: 'stop', raw: 'stop' }, usage: EMPTY_USAGE, warnings: [] };
        },
      });
      const app = createApp({ config: loadConfig({ TMDB_API_TOKEN: 'tok' }), db, fetchImpl: godfatherFetch(), modelFactory: () => model });
      const state = encodeURIComponent(JSON.stringify({ view: 'stage' }));
      const r1 = await app.request(`http://127.0.0.1:18861/api/suggestions?state=${state}`);
      assert.equal(r1.status, 200);
      const b1 = (await r1.json()) as { suggestions: string[] };
      assert.equal(b1.suggestions.length, 3);
      assert.ok(b1.suggestions.every((s) => s.length <= 45));
      const r2 = await app.request(`http://127.0.0.1:18861/api/suggestions?state=${state}`);
      const b2 = (await r2.json()) as { suggestions: string[] };
      assert.deepEqual(b2.suggestions, b1.suggestions);
      assert.equal(calls, 1, 'second identical context is cached');

      const openState = encodeURIComponent(JSON.stringify({ view: 'title', selectedTitleType: 'movie', selectedTitleId: 238 }));
      const r3 = await app.request(`http://127.0.0.1:18861/api/suggestions?state=${openState}`);
      const b3 = (await r3.json()) as { suggestions: string[] };
      assert.equal(calls, 2, 'open-title change is a new context');
      assert.ok(b3.suggestions.some((s) => s.includes('Godfather')));
      assert.match(seenPrompts[1] ?? '', /The Godfather/);
    } finally { db.close(); }
  });
});
