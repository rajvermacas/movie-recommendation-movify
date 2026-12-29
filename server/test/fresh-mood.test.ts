import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { openDatabase } from '../src/db.ts';
import { createApp } from '../src/index.ts';
import type { HomeTitle } from '../src/home.ts';

/**
 * Regression for the live bug: mood=dark returned 1 title, mood=dreamy 2.
 * Cause: TMDB discover treats comma-separated with_genres as AND and
 * pipe-separated as OR. The mood mixes joined OR lists with commas, so
 * "dark" required horror AND crime AND thriller AND war in one title.
 * This mock implements TMDB's real separator semantics.
 */
function makeTmdbFetch(): typeof fetch {
  const langs = ['hi', 'en', 'ko', 'ja', 'fr', 'de', 'es', 'it'];
  const movieCycle: number[][] = [
    [27], [80], [53], [10752], [16], [14], [35], [18], [878, 9648], [28],
  ];
  const tvCycle: number[][] = [
    [80], [10768], [16], [10765], [35], [18], [10765, 9648], [10759],
  ];
  return async (input) => {
    const url = new URL(String(input));
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    const m = /^\/3\/discover\/(movie|tv)$/.exec(url.pathname);
    if (!m) return json({ status_message: 'Not found' }, 404);
    const type = m[1] as 'movie' | 'tv';
    const lang = url.searchParams.get('with_original_language') ?? 'en';
    const langIdx = Math.max(0, langs.indexOf(lang));
    const vaultLike = url.searchParams.has('vote_count.lte');
    const cycle = type === 'movie' ? movieCycle : tvCycle;
    let items = Array.from({ length: 80 }, (_, idx) => {
      const genreIds = cycle[idx % cycle.length]!;
      const rating = Math.round((9 - (idx % 10) * 0.05) * 10) / 10;
      return {
        id: 1000 + langIdx * 100000 + (type === 'tv' ? 5000 : 0) + idx * 10,
        media_type: type,
        title: `Title ${lang} ${type} ${idx}`,
        name: `Title ${lang} ${type} ${idx}`,
        release_date: '2020-01-01',
        first_air_date: '2020-01-01',
        overview: 'SPOILYOVERVIEW',
        poster_path: `/p-${idx}.jpg`,
        vote_average: rating,
        vote_count: vaultLike ? 800 : 5000,
        original_language: lang,
        genre_ids: genreIds,
      };
    });

    const matchesWith = (genres: string | null, titleGenres: number[]): boolean => {
      if (!genres) return true;
      if (genres.includes('|')) {
        return genres.split('|').some((g) => titleGenres.includes(Number(g)));
      }
      return genres.split(',').every((g) => titleGenres.includes(Number(g)));
    };
    items = items.filter((it) => matchesWith(url.searchParams.get('with_genres'), it.genre_ids));
    const without = url.searchParams.get('without_genres');
    if (without) {
      items = items.filter((it) => {
        if (without.includes('|')) {
          return !without.split('|').some((g) => it.genre_ids.includes(Number(g)));
        }
        return !without.split(',').every((g) => it.genre_ids.includes(Number(g)));
      });
    }
    const num = (k: string) => {
      const v = url.searchParams.get(k);
      return v === null ? null : Number(v);
    };
    const ratingGte = num('vote_average.gte');
    const votesGte = num('vote_count.gte');
    const votesLte = num('vote_count.lte');
    if (ratingGte !== null) items = items.filter((it) => it.vote_average >= ratingGte);
    if (votesGte !== null) items = items.filter((it) => it.vote_count >= votesGte);
    if (votesLte !== null) items = items.filter((it) => it.vote_count <= votesLte);

    const sortBy = url.searchParams.get('sort_by') ?? '';
    items.sort((a, b) =>
      sortBy.startsWith('popularity') ? b.vote_count - a.vote_count || b.vote_average - a.vote_average : b.vote_average - a.vote_average,
    );
    const page = Math.max(1, Number(url.searchParams.get('page') ?? '1'));
    return json({ results: items.slice((page - 1) * 20, page * 20) });
  };
}

describe('fresh mood filters against TMDB separator semantics', () => {
  function makeApp() {
    const db = openDatabase(':memory:');
    const app = createApp({ config: loadConfig({ TMDB_API_TOKEN: 'tok' }), db, fetchImpl: makeTmdbFetch() });
    return { app, db };
  }

  it('mood=dark returns a full galaxy of dark titles (regression: was 1)', async () => {
    const { app, db } = makeApp();
    try {
      const res = await app.request('http://127.0.0.1:8788/api/home/fresh?view=galaxy&round=1&mood=dark');
      assert.equal(res.status, 200);
      const body = (await res.json()) as { titles: HomeTitle[]; recycled: boolean };
      assert.equal(body.titles.length, 24);
      assert.ok(body.titles.every((t) => t.mood === 'dark'));
    } finally {
      db.close();
    }
  });

  it('mood=dreamy returns a full galaxy of dreamy titles (regression: was 2)', async () => {
    const { app, db } = makeApp();
    try {
      const res = await app.request('http://127.0.0.1:8788/api/home/fresh?view=galaxy&round=1&mood=dreamy');
      assert.equal(res.status, 200);
      const body = (await res.json()) as { titles: HomeTitle[] };
      assert.equal(body.titles.length, 24);
      assert.ok(body.titles.every((t) => t.mood === 'dreamy'));
    } finally {
      db.close();
    }
  });

  it('mood filters fill the vault too, and mind mixes (comma=AND) work', async () => {
    const { app, db } = makeApp();
    try {
      const vault = await app.request('http://127.0.0.1:8788/api/home/fresh?view=vault&round=1&mood=dark');
      assert.equal(vault.status, 200);
      const vaultBody = (await vault.json()) as { titles: HomeTitle[] };
      assert.equal(vaultBody.titles.length, 14);
      assert.ok(vaultBody.titles.every((t) => t.mood === 'dark' && t.ignored !== null));

      const mind = await app.request('http://127.0.0.1:8788/api/home/fresh?view=galaxy&round=1&mood=mind');
      assert.equal(mind.status, 200);
      const mindBody = (await mind.json()) as { titles: HomeTitle[] };
      assert.ok(mindBody.titles.length >= 8);
      assert.ok(mindBody.titles.every((t) => t.mood === 'mind'));
    } finally {
      db.close();
    }
  });
});
