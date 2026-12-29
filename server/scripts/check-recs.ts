/**
 * Offline + live proof script for the recommendation engine.
 * Reads /private/tmp/claude-501/s/057835235397/scratchpad/rec/taste.json and
 * home-before.json, populates a scratch DB (never touches server/data!), runs:
 *   1. Hold-out evaluation (NO leakage of the hidden title) comparing OLD vs NEW:
 *      Recall@24, Recall@50, Recall@100, and median rank.
 *   2. New Galaxy (24) & Vault (14) lists with `because`, score, and group.
 *   3. Disliked-anime check (checks whether any anime surfaces and shows penalty).
 *   4. Warm vs cold timing benchmark.
 *
 * Run from server/:
 *   node --env-file-if-exists=../.env scripts/check-recs.ts
 */
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { openDatabase } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { createTmdbClient } from '../src/tools/tmdb.ts';
import type { MediaType, TitleCard } from '../src/tools/tmdb.ts';
import { buildHomeFeed, moodFor, resolveTitleTasteWeights } from '../src/home.ts';
import type { TasteEntry } from '../src/memory.ts';
import {
  buildGalaxyAndVault,
  computeRecommendations,
  createRecommendCache,
  fetchSeedBundle,
  SEED_CACHE_TTL_MS,
} from '../src/recommend.ts';
import type { CachedSeedBundle } from '../src/recommend.ts';
import { buildDislikeClusters, clusterPenaltyForCard, scoreCandidates } from '../src/recommend-score.ts';
import type { SeedProfile } from '../src/recommend-score.ts';

type TasteJsonRow = {
  type: MediaType;
  id: number;
  title: string;
  year: string;
  loved: boolean;
  notForMe: boolean;
  watched: boolean;
};

const TASTE_PATH = '/private/tmp/claude-501/s/057835235397/scratchpad/rec/taste.json';
const DB_PATH = '/private/tmp/claude-501/s/057835235397/scratchpad/rec/check-recs.db';

function toEntries(rows: readonly TasteJsonRow[]): TasteEntry[] {
  const baseTime = 1700000000000;
  return rows.flatMap((r, i): TasteEntry[] => {
    const out: TasteEntry[] = [];
    if (r.loved) {
      out.push({
        id: `loved-${r.type}:${r.id}`,
        kind: 'loved',
        value: r.title,
        titleRef: `${r.type}:${r.id}`,
        strength: 'always',
        source: 'reaction',
        quote: r.title,
        createdAt: baseTime + i * 1000,
      });
    } else if (r.notForMe) {
      out.push({
        id: `nfm-${r.type}:${r.id}`,
        kind: 'not_for_me',
        value: r.title,
        titleRef: `${r.type}:${r.id}`,
        strength: 'always',
        source: 'reaction',
        quote: r.title,
        createdAt: baseTime + i * 1000,
      });
    }
    return out;
  });
}

function bundleToProfile(b: CachedSeedBundle): SeedProfile {
  return {
    ref: b.ref,
    type: b.type,
    id: b.id,
    title: b.title,
    year: b.year,
    language: b.language,
    genreIds: b.genreIds,
    genres: b.genres,
    castIds: b.castIds,
    directorIds: b.directorIds,
    keywords: b.keywords,
    vibes: null,
    recencyWeight: 1.0,
    recPage1: b.recPage1,
    recPage2: b.recPage2,
    similar: b.similar,
  };
}

function median(values: readonly number[]): number {
  if (values.length === 0) return Number.POSITIVE_INFINITY;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1]! + s[mid]!) / 2 : s[mid]!;
}

async function main() {
  const config = loadConfig();
  if (!config.tmdbApiToken) {
    console.error('TMDB_API_TOKEN is missing; cannot run check-recs.');
    process.exit(1);
  }
  const db = openDatabase(DB_PATH);
  const tmdb = createTmdbClient({ apiToken: config.tmdbApiToken, db });
  const cache = createRecommendCache(db);

  const rows = JSON.parse(readFileSync(TASTE_PATH, 'utf8')) as TasteJsonRow[];
  const entries = toEntries(rows);
  const lovedRows = rows.filter((r) => r.loved);
  const dislikedRows = rows.filter((r) => r.notForMe);

  console.log(`Loaded ${lovedRows.length} loved and ${dislikedRows.length} not_for_me titles.`);

  // ── 1) Cold vs Warm timing benchmark ────────────────────────────────────────
  const coldStart = performance.now();
  const fullRec = await computeRecommendations({
    entries,
    excludedRefs: new Set(rows.map((r) => `${r.type}:${r.id}`)),
    excludedNames: new Set(rows.map((r) => r.title.toLowerCase())),
    tmdb: {
      getTitleDetails: (t, id, s, ttl) => tmdb.getTitleDetails(t, id, s, ttl ?? SEED_CACHE_TTL_MS),
      getTitleRecommendations: (t, id, p, s, ttl) => tmdb.getTitleRecommendations(t, id, p, s, ttl ?? SEED_CACHE_TTL_MS),
      getTitleSimilar: (t, id, s, ttl) => tmdb.getTitleSimilar(t, id, s, ttl ?? SEED_CACHE_TTL_MS),
      getPersonCreditCards: (pid, s, ttl) => tmdb.getPersonCreditCards(pid, s, ttl ?? SEED_CACHE_TTL_MS),
    },
    cache,
    triggerAiRefresh: false,
  });
  const coldMs = performance.now() - coldStart;
  const built = buildGalaxyAndVault(fullRec, { galaxyLimit: 24, vaultLimit: 14 });

  const warmStart = performance.now();
  const warmRec = await computeRecommendations({
    entries,
    excludedRefs: new Set(rows.map((r) => `${r.type}:${r.id}`)),
    excludedNames: new Set(rows.map((r) => r.title.toLowerCase())),
    tmdb: {
      getTitleDetails: (t, id, s, ttl) => tmdb.getTitleDetails(t, id, s, ttl ?? SEED_CACHE_TTL_MS),
      getTitleRecommendations: (t, id, p, s, ttl) => tmdb.getTitleRecommendations(t, id, p, s, ttl ?? SEED_CACHE_TTL_MS),
      getTitleSimilar: (t, id, s, ttl) => tmdb.getTitleSimilar(t, id, s, ttl ?? SEED_CACHE_TTL_MS),
      getPersonCreditCards: (pid, s, ttl) => tmdb.getPersonCreditCards(pid, s, ttl ?? SEED_CACHE_TTL_MS),
    },
    cache,
    triggerAiRefresh: false,
  });
  buildGalaxyAndVault(warmRec, { galaxyLimit: 24, vaultLimit: 14 });
  const warmMs = performance.now() - warmStart;

  console.log(`\nTIMING: first-run=${coldMs.toFixed(1)}ms (fetchedSeeds=${fullRec.fetchedSeedCount}), warm=${warmMs.toFixed(1)}ms (fetchedSeeds=${warmRec.fetchedSeedCount})`);
  console.log(`POOL: ${fullRec.scoreResult.ranked.length} ranked candidates, ${fullRec.groups.length} taste groups, ${fullRec.directorWorks.length} repeated directors/creators.`);
  console.log('GROUPS:', fullRec.groups.map((g) => `${g.name}(${g.seedRefs.length})`).join(', '));
  console.log('REPEATED DIRECTORS:', fullRec.directorWorks.map((d) => `${d.name}(${d.lovedRefs.length})`).join(', '));

  // ── 2) Print new Galaxy and Vault ───────────────────────────────────────────
  const groupName = new Map(fullRec.groups.map((g) => [g.id, g.name]));
  console.log('\n=== NEW GALAXY (24) ===');
  built.galaxyPicked.forEach((p, i) => {
    const t = built.galaxy[i]!;
    console.log(
      `${String(i + 1).padStart(2)}. [${t.type}] ${t.title} (${t.year ?? '?'}) | lang=${t.language} r=${t.rating} v=${t.votes} | score=${p.score.toFixed(2)} recSeeds=${p.recSeedCount} | group="${groupName.get(p.groupId)}" | because="${t.because?.title ?? 'none'}"`,
    );
  });

  console.log('\n=== NEW VAULT (14) ===');
  built.vaultPicked.forEach((p, i) => {
    const t = built.vault[i]!;
    console.log(
      `${String(i + 1).padStart(2)}. [${t.type}] ${t.title} (${t.year ?? '?'}) | lang=${t.language} r=${t.rating} v=${t.votes} ignored=${t.ignored} | score=${p.score.toFixed(2)} recSeeds=${p.recSeedCount} | group="${groupName.get(p.groupId)}" | because="${t.because?.title ?? 'none'}"`,
    );
  });

  // ── 3) Disliked-anime check ─────────────────────────────────────────────────
  const animeInGalaxy = built.galaxy.filter((t) => t.language === 'ja' && t.genreIds.includes(16));
  const animeInVault = built.vault.filter((t) => t.language === 'ja' && t.genreIds.includes(16));
  const clusters = buildDislikeClusters(fullRec.lovedProfiles, fullRec.dislikedProfiles);
  const sampleAnimePenalty = clusterPenaltyForCard(
    { type: 'tv', language: 'ja', genreIds: [16, 10759, 10765] },
    ['anime'],
    clusters,
  );
  const sampleHindiDramaPenalty = clusterPenaltyForCard(
    { type: 'movie', language: 'hi', genreIds: [18, 35] },
    [],
    clusters,
  );
  const animeTop50 = fullRec.scoreResult.ranked.slice(0, 50).filter((r) => r.card.language === 'ja' && r.card.genreIds.includes(16));
  console.log('\n=== DISLIKED-ANIME CHECK ===');
  console.log(`Cluster penalty on sample anime (ja, tv, [16,10759,10765]): ${sampleAnimePenalty.toFixed(2)}`);
  console.log(`Cluster penalty on sample Hindi drama (hi, movie, [18,35]): ${sampleHindiDramaPenalty.toFixed(2)}`);
  console.log(`Anime in Galaxy: ${animeInGalaxy.length}, Vault: ${animeInVault.length}, Top 50: ${animeTop50.length}`);
  console.log(`Suppressed lang:genre clusters: ${[...clusters.langGenres].join(', ') || '(none)'}`);
  console.log(`Suppressed solo genres: ${[...clusters.soloGenres].join(', ') || '(none)'}`);

  // ── 4) Hold-out evaluation (NO leakage of hidden title) ─────────────────────
  console.log('\n=== HOLD-OUT EVALUATION (OLD vs NEW, zero leakage) ===');
  const allSeedBundles = new Map<string, CachedSeedBundle>();
  for (const r of [...lovedRows, ...dislikedRows]) {
    const b = await fetchSeedBundle(
      r.type,
      r.id,
      r.title,
      {
        getTitleDetails: (t, id, s, ttl) => tmdb.getTitleDetails(t, id, s, ttl ?? SEED_CACHE_TTL_MS),
        getTitleRecommendations: (t, id, p, s, ttl) => tmdb.getTitleRecommendations(t, id, p, s, ttl ?? SEED_CACHE_TTL_MS),
        getTitleSimilar: (t, id, s, ttl) => tmdb.getTitleSimilar(t, id, s, ttl ?? SEED_CACHE_TTL_MS),
      },
      cache,
    );
    if (b) allSeedBundles.set(b.ref, b);
  }

  // Also grab one discover pool (no hidden title) so OLD method has a realistic candidate universe.
  const oldFeedSample = await buildHomeFeed({
    discover: (params, s) => tmdb.discoverTitles(params, s),
    entries: [],
    excludedRefs: new Set(),
    excludedNames: new Set(),
  });
  const sharedCandidateUniverse = new Map<string, TitleCard>();
  for (const t of [...oldFeedSample.galaxy, ...oldFeedSample.vault]) {
    sharedCandidateUniverse.set(`${t.type}:${t.id}`, t);
  }
  // Union all rec/similar/director cards so OLD and NEW are evaluated over the exact same universe!
  for (const b of allSeedBundles.values()) {
    for (const c of [...b.recPage1, ...b.recPage2, ...b.similar]) {
      sharedCandidateUniverse.set(`${c.type}:${c.id}`, c);
    }
  }
  for (const dw of fullRec.directorWorks) {
    for (const c of dw.candidates) sharedCandidateUniverse.set(`${c.type}:${c.id}`, c);
  }
  // Make sure every loved title card itself is eligible as a hidden target (only when NOT in the kept set!).
  const cardByRef = new Map<string, TitleCard>();
  for (const b of allSeedBundles.values()) {
    const details = await tmdb.getTitleDetails(b.type, b.id);
    cardByRef.set(b.ref, {
      id: details.id,
      type: details.type,
      title: details.title,
      year: details.year,
      overview: '',
      posterUrl: details.posterUrl,
      backdropUrl: details.backdropUrl,
      rating: details.rating,
      votes: details.votes,
      language: details.language,
      genreIds: details.genreIds,
    });
  }

  const newRanks: number[] = [];
  const oldRanks: number[] = [];
  const universeList = [...sharedCandidateUniverse.values()];

  for (const hiddenRow of lovedRows) {
    const hiddenRef = `${hiddenRow.type}:${hiddenRow.id}`;
    const hiddenBundle = allSeedBundles.get(hiddenRef);
    const hiddenCard = cardByRef.get(hiddenRef);
    if (!hiddenBundle || !hiddenCard) continue;

    // Exclude ALL other loved + disliked titles (never the hidden one!).
    const keptLoved = lovedRows
      .filter((r) => `${r.type}:${r.id}` !== hiddenRef)
      .map((r) => allSeedBundles.get(`${r.type}:${r.id}`))
      .filter((b): b is CachedSeedBundle => Boolean(b));
    const keptDisliked = dislikedRows
      .map((r) => allSeedBundles.get(`${r.type}:${r.id}`))
      .filter((b): b is CachedSeedBundle => Boolean(b));

    const excludedRefs = new Set<string>([
      ...keptLoved.map((b) => b.ref),
      ...keptDisliked.map((b) => b.ref),
    ]);
    const excludedNames = new Set<string>([
      ...keptLoved.map((b) => b.title.toLowerCase()),
      ...keptDisliked.map((b) => b.title.toLowerCase()),
    ]);

    // Filter director works to ONLY directors loved >= 2 times in `keptLoved` (no leakage!).
    const dirCounts = new Map<number, string[]>();
    for (const b of keptLoved) {
      for (const d of b.directorNames) {
        const list = dirCounts.get(d.id) ?? [];
        if (!list.includes(b.ref)) list.push(b.ref);
        dirCounts.set(d.id, list);
      }
    }
    const keptDirectorWorks = fullRec.directorWorks
      .map((dw) => ({
        ...dw,
        lovedRefs: (dirCounts.get(dw.personId) ?? []).filter((r) => r !== hiddenRef),
      }))
      .filter((dw) => dw.lovedRefs.length >= 2);

    // Extra candidates = the shared universe (includes hiddenCard ONLY as an unscored candidate, zero signals from it).
    const evalExtras = [...universeList, hiddenCard];

    // NEW method score (zero AI plan to guarantee zero leakage!).
    const newScore = scoreCandidates({
      loved: keptLoved.map(bundleToProfile),
      disliked: keptDisliked.map(bundleToProfile),
      directorWorks: keptDirectorWorks,
      aiPlan: null,
      excludedRefs,
      excludedNames,
      extraCandidates: evalExtras,
    });
    const newIdx = newScore.ranked.findIndex((r) => r.ref === hiddenRef);
    newRanks.push(newIdx >= 0 ? newIdx + 1 : universeList.length + 1);

    // OLD method score: resolves at most 10 most recent entries, language + genre + mood weights only!
    const keptEntries = entries.filter((e) => e.titleRef !== hiddenRef);
    const oldWeights = await resolveTitleTasteWeights(
      keptEntries,
      async (type, id) => {
        const b = allSeedBundles.get(`${type}:${id}`);
        return { genreIds: b?.genreIds ?? [], language: b?.language ?? null };
      },
    );
    const oldScored = evalExtras
      .filter((c) => c.posterUrl && !excludedRefs.has(`${c.type}:${c.id}`) && !excludedNames.has(c.title.toLowerCase()))
      .reduce<TitleCard[]>((acc, c) => {
        if (!acc.some((x) => x.type === c.type && x.id === c.id)) acc.push(c);
        return acc;
      }, [])
      .map((c) => {
        let s = 0;
        const langW = c.language ? (oldWeights.languageWeights.get(c.language) ?? 0) : 0;
        s += Math.min(2, Math.max(0, langW));
        const gScore = c.genreIds.reduce((sum, g) => sum + (oldWeights.genreWeights.get(g) ?? 0), 0);
        s += Math.min(2, Math.max(-1, gScore));
        const mW = oldWeights.moodWeights.get(moodFor(c.genreIds)) ?? 0;
        if (mW > 0) s += Math.min(1, mW * 0.5);
        return { ref: `${c.type}:${c.id}`, s, rating: c.rating ?? 0 };
      })
      .sort((a, b) => b.s - a.s || b.rating - a.rating);
    const oldIdx = oldScored.findIndex((r) => r.ref === hiddenRef);
    oldRanks.push(oldIdx >= 0 ? oldIdx + 1 : oldScored.length + 1);
  }

  const report = (label: string, ranks: number[]) => {
    const n = ranks.length;
    const at = (k: number) => `${ranks.filter((r) => r <= k).length}/${n} (${((ranks.filter((r) => r <= k).length / n) * 100).toFixed(1)}%)`;
    console.log(`${label}: Recall@24=${at(24)}, Recall@50=${at(50)}, Recall@100=${at(100)}, MedianRank=${median(ranks)}`);
  };

  report('OLD (10-title genre/lang/mood)', oldRanks);
  report('NEW (multi-seed graph + dirs)', newRanks);

  console.log('\nPer-title hold-out ranks (OLD -> NEW):');
  lovedRows.forEach((r, i) => {
    if (oldRanks[i] === undefined || newRanks[i] === undefined) return;
    console.log(`  ${r.title.padEnd(34)} ${String(oldRanks[i]).padStart(4)} -> ${String(newRanks[i]).padStart(4)}`);
  });

  db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
