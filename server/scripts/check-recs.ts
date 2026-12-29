/**
 * Fair hold-out + live proof script for the recommendation engine.
 * Works on a COPY of movify-backup3.db inside /private/tmp/claude-501/s/057835235397/scratchpad/rec
 * (never touches server/data or the original backup!).
 *
 * Run from server/:
 *   node --env-file-if-exists=../.env scripts/check-recs.ts [--with-folds]
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { createModel, getReasoningProviderOptions } from '../src/ai.ts';
import { loadConfig } from '../src/config.ts';
import { openDatabase } from '../src/db.ts';
import {
  EXCLUDED_GENRE_ID_SET,
  moodFor,
  normalizeExclusionName,
} from '../src/home-helpers.ts';
import { buildHomeFeed, parsePreferences, resolveTitleTasteWeights } from '../src/home.ts';
import { createMemory } from '../src/memory.ts';
import type { TasteEntry } from '../src/memory.ts';
import { generateAiTastePlan } from '../src/recommend-ai.ts';
import type { AiTastePlan, TasteNoteSummary } from '../src/recommend-ai.ts';
import {
  buildGalaxyAndVault,
  computeRecommendations,
  createRecommendCache,
  extractTasteRefs,
  fetchSeedBundle,
  SEED_CACHE_TTL_MS,
} from '../src/recommend.ts';
import type { CachedSeedBundle } from '../src/recommend.ts';
import {
  buildDislikeClusters,
  clusterPenaltyForCard,
  isTitleReleased,
  scoreCandidates,
} from '../src/recommend-score.ts';
import type { SeedProfile } from '../src/recommend-score.ts';
import { createTmdbClient } from '../src/tools/tmdb.ts';
import type { TitleCard } from '../src/tools/tmdb.ts';

const BACKUP_DB = '/private/tmp/claude-501/s/057835235397/scratchpad/movify-backup3.db';
const EVAL_DB = '/private/tmp/claude-501/s/057835235397/scratchpad/rec/eval-backup3.db';
const FOLD_PLANS_FILE = '/private/tmp/claude-501/s/057835235397/scratchpad/rec/fold-ai-plans.json';
const NUM_FOLDS = 5;

function median(values: readonly number[]): number {
  if (values.length === 0) return Number.POSITIVE_INFINITY;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1]! + s[mid]!) / 2 : s[mid]!;
}

function bundleToProfile(b: CachedSeedBundle): SeedProfile {
  return {
    ref: b.ref,
    type: b.type,
    id: b.id,
    title: b.title,
    year: b.year,
    releaseDate: b.releaseDate ?? null,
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

function bundleToSummary(b: CachedSeedBundle) {
  return {
    ref: b.ref,
    type: b.type,
    id: b.id,
    title: b.title,
    year: b.year,
    language: b.language,
    genres: b.genres,
  };
}

async function main() {
  const withFolds = process.argv.includes('--with-folds');
  const config = loadConfig();
  if (!config.tmdbApiToken) {
    console.error('TMDB_API_TOKEN missing.');
    process.exit(1);
  }
  if (!existsSync(EVAL_DB)) {
    copyFileSync(BACKUP_DB, EVAL_DB);
  }
  const db = openDatabase(EVAL_DB);
  const memory = createMemory(db);
  const tmdb = createTmdbClient({ apiToken: config.tmdbApiToken, db });
  const cache = createRecommendCache(db);
  const entries = memory.list(); // real created_at DESC order
  const prefs = parsePreferences(entries);
  const { loved: lovedRefs, disliked: dislikedRefs, notes } = extractTasteRefs(entries);
  const todayIso = new Date().toISOString().slice(0, 10);

  console.log(`Loaded ${lovedRefs.length} loved, ${dislikedRefs.length} not_for_me, ${notes.length} written notes from copy of movify-backup3.db`);

  const recTmdb = {
    getTitleDetails: (t: 'movie' | 'tv', id: number, s?: AbortSignal, ttl?: number) =>
      tmdb.getTitleDetails(t, id, s, ttl ?? SEED_CACHE_TTL_MS),
    getTitleRecommendations: (t: 'movie' | 'tv', id: number, p?: number, s?: AbortSignal, ttl?: number) =>
      tmdb.getTitleRecommendations(t, id, p, s, ttl ?? SEED_CACHE_TTL_MS),
    getTitleSimilar: (t: 'movie' | 'tv', id: number, s?: AbortSignal, ttl?: number) =>
      tmdb.getTitleSimilar(t, id, s, ttl ?? SEED_CACHE_TTL_MS),
    getPersonCreditCards: (pid: number, s?: AbortSignal, ttl?: number) =>
      tmdb.getPersonCreditCards(pid, s, ttl ?? SEED_CACHE_TTL_MS),
  };

  // Warm bundles & repeated directors
  const coldStart = performance.now();
  const fullRec = await computeRecommendations({
    entries,
    excludedRefs: new Set([...lovedRefs, ...dislikedRefs].map((r) => r.ref)),
    excludedNames: new Set([...lovedRefs, ...dislikedRefs].map((r) => normalizeExclusionName(r.title))),
    tmdb: recTmdb,
    cache,
    avoidedGenreIds: prefs.avoidedGenreIds,
    explicitLanguages: prefs.languages,
    explicitGenres: prefs.genreIds,
    likesKidsAnimation: prefs.likesKidsAnimation,
    likedChildrensFranchises: prefs.likedChildrensFranchises,
    triggerAiRefresh: false,
  });
  const coldMs = performance.now() - coldStart;
  console.log(`Full rec fetch: ${coldMs.toFixed(1)}ms (fetchedSeeds=${fullRec.fetchedSeedCount}, candidates=${fullRec.scoreResult.ranked.length})`);

  // Fetch neutral discover baseline pool (no hidden title!)
  const discoverPool = new Map<string, TitleCard>();
  const oldFeedSample = await buildHomeFeed({
    discover: (params, s) => tmdb.discoverTitles(params, s),
    entries: [],
    excludedRefs: new Set(),
    excludedNames: new Set(),
  });
  for (const c of [...oldFeedSample.galaxy, ...oldFeedSample.vault]) {
    discoverPool.set(`${c.type}:${c.id}`, c);
  }
  // Grab raw discover cards per language/type directly (richer neutral pool).
  for (const lang of ['en', 'hi', 'it', 'fr', 'es', 'ko', 'ja', 'de']) {
    for (const type of ['movie', 'tv'] as const) {
      try {
        const page = await tmdb.discoverTitles({
          type,
          originalLanguage: lang,
          minRating: 7.0,
          minVotes: lang === 'en' ? 1000 : lang === 'hi' ? 100 : 300,
          sortBy: 'vote_average.desc',
          dateTo: todayIso,
          limit: 20,
        });
        for (const c of page) discoverPool.set(`${c.type}:${c.id}`, c);
      } catch {
        // ignore partial discover failure
      }
    }
  }

  // Fetch all seed bundles + card objects for hold-out target evaluation
  const seedBundles = new Map<string, CachedSeedBundle>();
  const cardByRef = new Map<string, TitleCard>();
  for (const item of [...lovedRefs, ...dislikedRefs]) {
    const b = await fetchSeedBundle(item.type, item.id, item.title, recTmdb, cache);
    if (!b) continue;
    seedBundles.set(b.ref, b);
    const details = await tmdb.getTitleDetails(b.type, b.id);
    cardByRef.set(b.ref, {
      id: details.id,
      type: details.type,
      title: details.title,
      year: details.year,
      releaseDate: details.releaseDate ?? null,
      overview: '',
      posterUrl: details.posterUrl,
      backdropUrl: details.backdropUrl,
      rating: details.rating,
      votes: details.votes,
      language: details.language,
      genreIds: details.genreIds,
    });
  }

  // Assign loved titles deterministically across 5 folds.
  const orderedLoved = [...lovedRefs].sort((a, b) => a.ref.localeCompare(b.ref));
  const folds: string[][] = Array.from({ length: NUM_FOLDS }, () => []);
  orderedLoved.forEach((item, idx) => folds[idx % NUM_FOLDS]!.push(item.ref));

  // Load or generate 5 fold AI plans (each strictly excluding its fold's held-out titles!).
  let foldPlans: Array<AiTastePlan | null> = Array.from({ length: NUM_FOLDS }, () => null);
  if (existsSync(FOLD_PLANS_FILE)) {
    foldPlans = JSON.parse(readFileSync(FOLD_PLANS_FILE, 'utf8')) as Array<AiTastePlan | null>;
    console.log(`Loaded ${foldPlans.filter(Boolean).length}/${NUM_FOLDS} cached fold AI plans from ${FOLD_PLANS_FILE}`);
  }
  const missingFolds = foldPlans.map((p, i) => (p ? -1 : i)).filter((i) => i >= 0);
  if (withFolds && config.openCodeApiKey && missingFolds.length > 0) {
    console.log(`Generating ${missingFolds.length} missing leak-free fold AI plans (cached to ${FOLD_PLANS_FILE})...`);
    const reasoning = getReasoningProviderOptions(config);
    const lowOpts = { ...reasoning, openai: { ...reasoning.openai, reasoningEffort: 'low' as const } };
    const modelFactory = (sid: string) => createModel(config, sid);
    for (const f of missingFolds) {
      const hiddenSet = new Set(folds[f]!);
      const keptLovedBundles = lovedRefs
        .filter((r) => !hiddenSet.has(r.ref))
        .map((r) => seedBundles.get(r.ref))
        .filter((b): b is CachedSeedBundle => Boolean(b));
      const keptDislikedBundles = dislikedRefs
        .map((r) => seedBundles.get(r.ref))
        .filter((b): b is CachedSeedBundle => Boolean(b));
      const exclRefs = new Set([...keptLovedBundles, ...keptDislikedBundles].map((b) => b.ref));
      const exclNames = new Set([...keptLovedBundles, ...keptDislikedBundles].map((b) => normalizeExclusionName(b.title)));
      console.log(`  Fold ${f + 1}/${NUM_FOLDS}: hiding ${hiddenSet.size} titles, keeping ${keptLovedBundles.length}...`);
      try {
        const plan = await generateAiTastePlan({
          loved: keptLovedBundles.map(bundleToSummary),
          disliked: keptDislikedBundles.map(bundleToSummary),
          notes,
          excludedRefs: exclRefs,
          excludedNames: exclNames,
          modelFactory,
          providerOptions: lowOpts,
          searchTitles: (q, opts) => tmdb.searchTitles(q, opts),
        });
        foldPlans[f] = plan;
        console.log(`    -> ${plan.groups.length} groups, ${plan.groups.reduce((s, g) => s + g.candidates.length, 0)} verified candidates`);
      } catch (err) {
        console.error(`    -> Fold ${f + 1} AI failed:`, err instanceof Error ? err.message : err);
      }
    }
    writeFileSync(FOLD_PLANS_FILE, JSON.stringify(foldPlans));
  }

  // Fair hold-out evaluation:
  // For each fold's hidden title h:
  // - NO hidden-title rec/similar/director lists ever enter the candidate pool!
  // - OLD, NEW(no AI), and NEW(with fold AI) get the EXACT SAME pool, exclusions, and quality/release filters.
  const oldRanks: number[] = [];
  const newNoAiRanks: number[] = [];
  const newAiRanks: number[] = [];
  const poolSizes: number[] = [];
  const rowsDetail: Array<{ title: string; fold: number; oldR: number; noAiR: number; aiR: number | null; inRecs: boolean; inAi: boolean }> = [];

  for (let f = 0; f < NUM_FOLDS; f += 1) {
    const foldHiddenSet = new Set(folds[f]!);
    const foldAiPlan = foldPlans[f] ?? null;

    // For strict 5-fold evaluation with zero leakage, hide the whole fold when using fold AI plan,
    // and evaluate each title in the fold against the kept complement of the fold.
    const keptLovedBundles = lovedRefs
      .filter((r) => !foldHiddenSet.has(r.ref))
      .map((r) => seedBundles.get(r.ref))
      .filter((b): b is CachedSeedBundle => Boolean(b));
    const keptDislikedBundles = dislikedRefs
      .map((r) => seedBundles.get(r.ref))
      .filter((b): b is CachedSeedBundle => Boolean(b));

    const excludedRefs = new Set<string>([
      ...keptLovedBundles.map((b) => b.ref),
      ...keptDislikedBundles.map((b) => b.ref),
    ]);
    const excludedNames = new Set<string>([
      ...keptLovedBundles.map((b) => normalizeExclusionName(b.title)),
      ...keptDislikedBundles.map((b) => normalizeExclusionName(b.title)),
    ]);

    // Kept repeated directors (no hidden title contributes!).
    const dirCounts = new Map<number, string[]>();
    for (const b of keptLovedBundles) {
      for (const d of b.directorNames) {
        const list = dirCounts.get(d.id) ?? [];
        if (!list.includes(b.ref)) list.push(b.ref);
        dirCounts.set(d.id, list);
      }
    }
    const keptDirectorWorks = fullRec.directorWorks
      .map((dw) => ({
        ...dw,
        lovedRefs: (dirCounts.get(dw.personId) ?? []).filter((r) => !foldHiddenSet.has(r)),
      }))
      .filter((dw) => dw.lovedRefs.length >= 2);

    // Strictly leak-free pool built ONLY from discoverPool + kept loved/disliked recs + kept directors (+ fold AI candidates if present).
    const leakFreePool = new Map<string, TitleCard>(discoverPool);
    const recHitRefs = new Set<string>();
    for (const b of keptLovedBundles) {
      for (const c of [...b.recPage1, ...b.recPage2, ...b.similar]) {
        const ref = `${c.type}:${c.id}`;
        recHitRefs.add(ref);
        if (!leakFreePool.has(ref)) leakFreePool.set(ref, c);
      }
    }
    for (const dw of keptDirectorWorks) {
      for (const c of dw.candidates) {
        const ref = `${c.type}:${c.id}`;
        recHitRefs.add(ref);
        if (!leakFreePool.has(ref)) leakFreePool.set(ref, c);
      }
    }
    const aiHitRefs = new Set<string>();
    if (foldAiPlan) {
      for (const g of foldAiPlan.groups) {
        for (const c of g.candidates) {
          const ref = `${c.type}:${c.id}`;
          aiHitRefs.add(ref);
          if (!leakFreePool.has(ref)) leakFreePool.set(ref, c);
        }
      }
    }

    // OLD uses the real old input slice: first 10 entries of `entries` (created_at DESC) minus hidden fold.
    const oldEntries = entries.filter((e) => !e.titleRef || !foldHiddenSet.has(e.titleRef));
    const oldWeights = await resolveTitleTasteWeights(oldEntries, async (type, id) => {
      const b = seedBundles.get(`${type}:${id}`);
      return { genreIds: b?.genreIds ?? [], language: b?.language ?? null };
    });

    const passesSharedFilter = (c: TitleCard) => {
      const ref = `${c.type}:${c.id}`;
      if (excludedRefs.has(ref)) return false;
      if (excludedNames.has(normalizeExclusionName(c.title))) return false;
      if (!c.posterUrl || c.rating === null) return false;
      if (c.genreIds.some((g) => EXCLUDED_GENRE_ID_SET.has(g))) return false;
      if (!isTitleReleased(c, todayIso)) return false;
      return true;
    };

    for (const hiddenRef of folds[f]!) {
      const hiddenCard = cardByRef.get(hiddenRef);
      if (!hiddenCard || !passesSharedFilter(hiddenCard)) continue;

      const evalMap = new Map<string, TitleCard>(leakFreePool);
      evalMap.set(hiddenRef, hiddenCard); // appended solely as neutral target
      const evalCards = [...evalMap.values()].filter(passesSharedFilter);
      poolSizes.push(evalCards.length);

      // 1) OLD score (same pool, same filters)
      const oldRanked = evalCards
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
        .sort((a, b) => b.s - a.s || b.rating - a.rating || a.ref.localeCompare(b.ref));
      const oldRank = oldRanked.findIndex((x) => x.ref === hiddenRef) + 1;
      oldRanks.push(oldRank);

      // 2) NEW without AI (same pool, same filters)
      const newNoAi = scoreCandidates({
        loved: keptLovedBundles.map(bundleToProfile),
        disliked: keptDislikedBundles.map(bundleToProfile),
        directorWorks: keptDirectorWorks,
        aiPlan: null,
        excludedRefs,
        excludedNames,
        extraCandidates: evalCards,
      }).ranked.filter((x) => isTitleReleased(x.card, todayIso) && x.card.rating !== null);
      const noAiRank = newNoAi.findIndex((x) => x.ref === hiddenRef) + 1;
      newNoAiRanks.push(noAiRank > 0 ? noAiRank : evalCards.length + 1);

      // 3) NEW with fold AI (same pool, same filters)
      let aiRank: number | null = null;
      if (foldAiPlan) {
        const newAi = scoreCandidates({
          loved: keptLovedBundles.map(bundleToProfile),
          disliked: keptDislikedBundles.map(bundleToProfile),
          directorWorks: keptDirectorWorks,
          aiPlan: foldAiPlan,
          excludedRefs,
          excludedNames,
          extraCandidates: evalCards,
        }).ranked.filter((x) => isTitleReleased(x.card, todayIso) && x.card.rating !== null);
        const found = newAi.findIndex((x) => x.ref === hiddenRef) + 1;
        aiRank = found > 0 ? found : evalCards.length + 1;
        newAiRanks.push(aiRank);
      }

      rowsDetail.push({
        title: hiddenCard.title,
        fold: f + 1,
        oldR: oldRank,
        noAiR: noAiRank > 0 ? noAiRank : evalCards.length + 1,
        aiR: aiRank,
        inRecs: recHitRefs.has(hiddenRef),
        inAi: aiHitRefs.has(hiddenRef),
      });
    }
  }

  const fmt = (label: string, ranks: number[]) => {
    const n = ranks.length;
    if (n === 0) return `${label}: (not run)`;
    const at = (k: number) => {
      const hits = ranks.filter((r) => r <= k).length;
      return `${hits}/${n} (${((hits / n) * 100).toFixed(1)}%)`;
    };
    return `${label}: Recall@24=${at(24)}, Recall@50=${at(50)}, Recall@100=${at(100)}, MedianRank=${median(ranks)}`;
  };

  console.log(`\n=== FAIR 5-FOLD HOLD-OUT (avg pool size=${Math.round(poolSizes.reduce((a, b) => a + b, 0) / Math.max(1, poolSizes.length))}, zero hidden-title leakage) ===`);
  console.log(fmt('OLD (10 recent, genre/lang/mood)', oldRanks));
  console.log(fmt('NEW (no AI, graph + attrs + dirs)', newNoAiRanks));
  console.log(fmt('NEW (with 5-fold leak-free AI)   ', newAiRanks));

  console.log('\nPer-title ranks (OLD -> NEW noAI -> NEW AI | inRecs/inAI):');
  for (const d of rowsDetail.sort((a, b) => a.title.localeCompare(b.title))) {
    console.log(
      `  [F${d.fold}] ${d.title.padEnd(34)} ${String(d.oldR).padStart(4)} -> ${String(d.noAiR).padStart(4)} -> ${String(d.aiR ?? '-').padStart(4)} | rec=${d.inRecs ? 'Y' : 'n'} ai=${d.inAi ? 'Y' : 'n'}`,
    );
  }

  // Disliked-anime & soft-cluster check
  const clusters = buildDislikeClusters(fullRec.lovedProfiles, fullRec.dislikedProfiles);
  const built = buildGalaxyAndVault(fullRec, { galaxyLimit: 24, vaultLimit: 14 });
  console.log('\n=== DISLIKE CLUSTER CHECK (soft penalties only, zero hard genre bans) ===');
  console.log('suppressAnime:', clusters.suppressAnime, 'suppressKidsAnimation:', clusters.suppressKidsAnimation);
  console.log('langGenres:', [...clusters.langGenres].join(', ') || '(none)');
  console.log('langGenrePairs:', [...clusters.langGenrePairs].join(', ') || '(none)');
  console.log('keywords:', [...clusters.keywords].join(', ') || '(none)');
  console.log('Anime penalty:', clusterPenaltyForCard({ type: 'tv', language: 'ja', genreIds: [16, 10759, 10765] }, ['anime'], clusters).toFixed(2));
  console.log('Hindi drama penalty:', clusterPenaltyForCard({ type: 'movie', language: 'hi', genreIds: [18, 35] }, [], clusters).toFixed(2));
  console.log('Anime in Galaxy/Vault/Top50:',
    built.galaxy.filter((t) => t.language === 'ja' && t.genreIds.includes(16)).length,
    built.vault.filter((t) => t.language === 'ja' && t.genreIds.includes(16)).length,
    fullRec.scoreResult.ranked.slice(0, 50).filter((r) => r.card.language === 'ja' && r.card.genreIds.includes(16)).length,
  );

  // Confirm unreleased titles are excluded
  const futureCount = [...built.galaxy, ...built.vault].filter((t) => !isTitleReleased(t, todayIso)).length;
  console.log('Future/unreleased titles in Galaxy+Vault:', futureCount);

  db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
