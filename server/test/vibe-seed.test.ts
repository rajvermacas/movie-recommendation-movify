import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildFreshHomeFeed } from '../src/home.ts';
import { loadVibeSeedFrom, seedCardsForVibe, seedTag } from '../src/vibe-category.ts';
import type { TitleCard } from '../src/tools/tmdb.ts';

const MOOD = { brightness: 0.5, warmth: 0.5, tension: 0.5, energy: 0.5, wonder: 0.5 };

function seedFile(entries: unknown[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'vibe-seed-'));
  const path = join(dir, 'vibes.json');
  writeFileSync(path, JSON.stringify({ version: 1, promptVersion: 'vibes-v2', entries }));
  return path;
}

function entry(id: number, lead: string, supporting: Array<{ id: string; strength: number }> = []) {
  return {
    type: 'movie',
    id,
    title: `Seed Title ${id}`,
    year: '2020',
    language: 'en',
    genreIds: [9648],
    genres: ['Mystery'],
    posterPath: `/p-${id}.jpg`,
    rating: 8.0,
    votes: 5000,
    lead,
    supporting,
    mood: MOOD,
  };
}

describe('vibe seed loading', () => {
  it('loads valid entries, skips invalid ones, and orders lead matches first', () => {
    const path = seedFile([
      entry(1, 'crime', [{ id: 'mystery', strength: 0.6 }]),
      entry(2, 'mystery'),
      entry(3, 'no-such-vibe'),
      entry(4, 'wild'),
    ]);
    const seed = loadVibeSeedFrom(path);
    assert.equal(seed.entries.length, 3, 'invalid lead skipped');
    assert.equal(seedTag(seed, 'movie', 2)?.lead, 'mystery');
    assert.equal(seedTag(seed, 'movie', 3), null);
    const cards = seedCardsForVibe(seed, 'mystery');
    assert.deepEqual(cards.map((c) => c.id), [2, 1], 'lead before supporting');
    assert.equal(cards[0]!.posterUrl, 'https://image.tmdb.org/t/p/w500/p-2.jpg');
  });

  it('fresh vibe rounds answer from the seed without calling discover (>=12 seed titles)', async () => {
    const entries = Array.from({ length: 14 }, (_, i) => entry(100 + i, 'mystery'));
    const seed = loadVibeSeedFrom(seedFile(entries));
    let discoverCalls = 0;
    const res = await buildFreshHomeFeed({
      discover: async () => {
        discoverCalls += 1;
        throw new Error('discover must not be called on the seed path');
      },
      entries: [],
      excludedRefs: new Set(),
      excludedNames: new Set(),
      view: 'galaxy',
      round: 1,
      excludeRefs: [],
      category: { vibe: 'mystery' },
      seedCardsForVibe: (vibe) => seedCardsForVibe(seed, vibe),
      getCachedVibes: (type, id) => seedTag(seed, type, id),
    });
    assert.equal(discoverCalls, 0);
    assert.equal(res.titles.length, 14);
    assert.ok(res.titles.every((t) => t.posterUrl !== null));
    assert.equal(res.category.vibe, 'mystery');
  });

  it('falls back to discover when the seed has fewer than 12 for the vibe', async () => {
    const seed = loadVibeSeedFrom(seedFile([entry(1, 'mystery'), entry(2, 'mystery')]));
    const pool: TitleCard[] = Array.from({ length: 6 }, (_, i) => ({
      id: 200 + i,
      type: 'movie',
      title: `Pool Mystery ${i}`,
      year: '2020',
      overview: '',
      posterUrl: '/p.jpg',
      backdropUrl: null,
      rating: 8.0,
      votes: 5000,
      language: 'en',
      genreIds: [9648],
    }));
    let discoverCalls = 0;
    const res = await buildFreshHomeFeed({
      discover: async () => {
        discoverCalls += 1;
        return pool;
      },
      entries: [],
      excludedRefs: new Set(),
      excludedNames: new Set(),
      view: 'galaxy',
      round: 1,
      excludeRefs: [],
      category: { vibe: 'mystery' },
      seedCardsForVibe: (vibe) => seedCardsForVibe(seed, vibe),
      tagVibes: async (cards) => {
        const map = new Map();
        for (const c of cards) map.set(`${c.type}:${c.id}`, { lead: 'mystery', supporting: [], mood: MOOD, source: 'ai' });
        return map;
      },
      getCachedVibes: (type, id) => seedTag(seed, type, id),
    });
    assert.ok(discoverCalls > 0);
    assert.ok(res.titles.length > 0);
    assert.ok(res.titles.every((t) => t.id >= 200), 'discover pool titles, not just the 2 seed ones');
  });
});
