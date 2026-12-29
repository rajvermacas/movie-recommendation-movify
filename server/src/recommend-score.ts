import {
  EXCLUDED_GENRE_ID_SET,
  genreIdsForType,
  isChildrensAnimatedTitle,
  matchedChildrensFranchise,
  normalizeExclusionName,
} from './home-helpers.ts';
import type { BecauseRef } from './home-helpers.ts';
import type { AiTastePlan } from './recommend-ai.ts';
import {
  buildDislikeClusters,
  buildTasteGroups,
  clusterPenaltyForCard,
  fastGenreJaccard,
  franchiseKeyFor,
  genreSetForCrossType,
  vibeSimilarity,
  weightedGenreJaccard,
} from './recommend-clusters.ts';
import type { DirectorWorkGroup, SeedProfile, TasteGroup } from './recommend-clusters.ts';
import { isTitleReleased, selectFromRanked, vaultVoteRange } from './recommend-select.ts';
import type { SelectOptions } from './recommend-select.ts';
import type { MediaType, TitleCard } from './tools/tmdb.ts';
import type { TitleVibes } from './vibes.ts';

export {
  buildDislikeClusters,
  buildTasteGroups,
  clusterPenaltyForCard,
  franchiseKeyFor,
  isTitleReleased,
  selectFromRanked,
  vaultVoteRange,
  vibeSimilarity,
};
export type { DirectorWorkGroup, SeedProfile, SelectOptions, TasteGroup };

export type RankedCandidate = {
  card: TitleCard;
  ref: string;
  score: number;
  recSeedCount: number;
  simSeedCount: number;
  totalSeedCount: number;
  aiGroupName: string | null;
  groupId: string;
  because: BecauseRef | null;
  franchiseKey: string;
  isDiscoveryCandidate: boolean;
  dislikePenalty: number;
  clusterPenalty: number;
  signals: {
    multiSeed: number;
    vibe: number;
    people: number;
    genre: number;
    language: number;
    ai: number;
    quality: number;
    dislike: number;
    cluster: number;
  };
};

export type ScoreInput = {
  loved: readonly SeedProfile[];
  disliked: readonly SeedProfile[];
  directorWorks: readonly DirectorWorkGroup[];
  aiPlan: AiTastePlan | null;
  getCachedVibes?: (type: MediaType, id: number) => TitleVibes | null;
  candidateDetails?: ReadonlyMap<string, Pick<SeedProfile, 'castIds' | 'directorIds' | 'keywords' | 'runtimeMinutes'>>;
  avoidedGenreIds?: ReadonlySet<number>;
  explicitLanguages?: ReadonlySet<string>;
  explicitGenres?: ReadonlySet<number>;
  likesKidsAnimation?: boolean;
  likedChildrensFranchises?: ReadonlySet<string>;
  excludedRefs: ReadonlySet<string>;
  excludedNames: ReadonlySet<string>;
  extraCandidates?: readonly TitleCard[];
};

export type ScoreResult = {
  ranked: RankedCandidate[];
  groups: TasteGroup[];
  languageShare: Map<string, number>;
  tvRatio: number;
};

function isExcludedByGenreOrKids(card: TitleCard, input: ScoreInput): boolean {
  if (card.genreIds.some((g) => EXCLUDED_GENRE_ID_SET.has(g))) {
    const excludedPresent = card.genreIds.filter((g) => EXCLUDED_GENRE_ID_SET.has(g));
    const onlyKids = excludedPresent.every((g) => g === 10762);
    if (!(input.likesKidsAnimation && onlyKids && card.genreIds.includes(16))) {
      return true;
    }
  }
  if (isChildrensAnimatedTitle(card) && !input.likesKidsAnimation) {
    const fr = matchedChildrensFranchise(card.title);
    if (!fr || !(input.likedChildrensFranchises?.has(fr) ?? false)) return true;
  }
  if (input.avoidedGenreIds && card.genreIds.some((g) => input.avoidedGenreIds!.has(g))) {
    return true;
  }
  return false;
}

function reasonHasTraits(d: SeedProfile): boolean {
  const t = d.reasonTraits;
  return Boolean(t && !t.unrelated && (t.vibes.length > 0 || t.keywords.length > 0 || t.pace || t.runtime));
}

/** How much of a disliked seed's blanket penalty survives its user's reason. */
function reasonFactor(d: SeedProfile): number {
  const t = d.reasonTraits;
  if (!t) return 1;
  if (t.unrelated || !reasonHasTraits(d)) return 0.15;
  if (
    t.genreExempt.length > 0 &&
    t.genreExempt.some((gid) => (genreIdsForType(gid, d.type) ?? []).some((g) => d.genreIds.includes(g)))
  ) {
    return 0.35;
  }
  return 0.6;
}

function vibeStrengthFor(tag: TitleVibes | null | undefined, vibeId: string): number {
  if (!tag) return 0;
  if (tag.lead === vibeId) return 1;
  return tag.supporting.find((s) => s.id === vibeId)?.strength ?? 0;
}

const REASON_VIBE_WEIGHT = 2;
const REASON_VIBE_CAP = 4;
const PACE_VIBE = { slow: 'slow-burn', fast: 'adrenaline' } as const;
const PACE_STRENGTH = 0.8;

/** How strongly a title has the traits the user complained about (0 to 1). */
function reasonVibeMatch(tag: TitleVibes, traits: NonNullable<SeedProfile['reasonTraits']>): number {
  if (traits.unrelated) return 0;
  let match = 0;
  for (const tv of traits.vibes) match = Math.max(match, vibeStrengthFor(tag, tv.id) * tv.strength);
  if (traits.pace) match = Math.max(match, vibeStrengthFor(tag, PACE_VIBE[traits.pace]) * PACE_STRENGTH);
  return match;
}

/**
 * Pure scoring engine:
 * - Multi-seed co-recommendations (page 1 strong, page 2 damped, /similar gated & weak)
 * - Balanced attribute baseline (genre combo, learned language share, quality) so a
 *   strong attribute match can beat a single weak edge
 * - Soft AI taste-group suggestion boost & optional soft-avoid term penalties from notes
 * - Direct-evidence-only `because` attribution with minimum threshold (otherwise null)
 * - Soft dislike near-neighbour & narrow cluster penalties (never bans whole genres)
 */
export function scoreCandidates(input: ScoreInput): ScoreResult {
  const { loved, disliked, directorWorks, aiPlan } = input;
  if (loved.length === 0) {
    return { ranked: [], groups: [], languageShare: new Map(), tvRatio: 0.4 };
  }

  const lovedByRef = new Map(loved.map((s) => [s.ref, s]));
  const groups = buildTasteGroups(loved, aiPlan);
  const seedToGroupId = new Map<string, string>();
  for (const g of groups) {
    for (const r of g.seedRefs) seedToGroupId.set(r, g.id);
  }

  const langTotals = new Map<string, number>();
  let langWeightSum = 0;
  let tvWeight = 0;
  let totalTypeWeight = 0;
  const directorToLoved = new Map<number, SeedProfile[]>();
  const castToLoved = new Map<number, SeedProfile[]>();
  const directorToDislikedCount = new Map<number, number>();
  const seedFranchiseKey = new Map<string, string>();
  const seedGenreSet = new Map<string, Set<number>>();
  const lovedFranchises = new Set<string>();

  for (const s of loved) {
    const sFk = franchiseKeyFor(s.title);
    seedFranchiseKey.set(s.ref, sFk);
    seedGenreSet.set(s.ref, genreSetForCrossType(s.genreIds));
    lovedFranchises.add(sFk);
    if (s.language) {
      langTotals.set(s.language, (langTotals.get(s.language) ?? 0) + s.recencyWeight);
      langWeightSum += s.recencyWeight;
    }
    if (s.type === 'tv') tvWeight += 1;
    totalTypeWeight += 1;
    for (const d of s.directorIds) {
      const list = directorToLoved.get(d) ?? [];
      list.push(s);
      directorToLoved.set(d, list);
    }
    for (const c of s.castIds.slice(0, 6)) {
      const list = castToLoved.get(c) ?? [];
      list.push(s);
      castToLoved.set(c, list);
    }
  }
  for (const d of disliked) {
    if (d.reasonTraits && !reasonHasTraits(d)) continue;
    for (const pid of d.directorIds) {
      directorToDislikedCount.set(pid, (directorToDislikedCount.get(pid) ?? 0) + 1);
    }
  }

  const languageShare = new Map<string, number>();
  if (langWeightSum > 0) {
    for (const [lang, w] of langTotals) languageShare.set(lang, w / langWeightSum);
  }
  const tvRatio = totalTypeWeight > 0 ? tvWeight / totalTypeWeight : 0.4;
  const dislikeClusters = buildDislikeClusters(loved, disliked.filter((d) => reasonHasTraits(d) || !d.reasonTraits));

  // Soft-avoid keywords derived by the AI plan from the user's written dislike notes (Finding 1).
  const softAvoidTerms = (aiPlan?.softAvoidKeywords ?? [])
    .map((k) => k.trim().toLowerCase())
    .filter((k) => k.length >= 3);

  type EdgeAcc = {
    card: TitleCard;
    ref: string;
    recPage1Seeds: Map<string, number>;
    recPage2Seeds: Map<string, number>;
    simSeeds: Map<string, number>;
    directorMatches: Array<{ personId: number; lovedRefs: string[] }>;
    aiMatches: Array<{ groupName: string; seedRefs: string[] }>;
  };

  const pool = new Map<string, EdgeAcc>();
  const ensure = (card: TitleCard): EdgeAcc | null => {
    const ref = `${card.type}:${card.id}`;
    if (input.excludedRefs.has(ref) || lovedByRef.has(ref)) return null;
    if (input.excludedNames.has(normalizeExclusionName(card.title))) return null;
    if (isExcludedByGenreOrKids(card, input)) return null;
    let existing = pool.get(ref);
    if (!existing) {
      existing = {
        card,
        ref,
        recPage1Seeds: new Map(),
        recPage2Seeds: new Map(),
        simSeeds: new Map(),
        directorMatches: [],
        aiMatches: [],
      };
      pool.set(ref, existing);
    } else {
      if (!existing.card.posterUrl && card.posterUrl) existing.card = card;
      else if (existing.card.genreIds.length === 0 && card.genreIds.length > 0) existing.card = card;
      else if (!existing.card.releaseDate && card.releaseDate) existing.card = { ...existing.card, releaseDate: card.releaseDate };
      else if (card.votes > existing.card.votes) {
        existing.card = {
          ...existing.card,
          votes: card.votes,
          rating: card.rating ?? existing.card.rating,
          releaseDate: existing.card.releaseDate ?? card.releaseDate,
        };
      }
    }
    return existing;
  };

  for (const seed of loved) {
    seed.recPage1.forEach((card, rank) => {
      const acc = ensure(card);
      if (!acc) return;
      const w = 1.0 * (1 - 0.028 * Math.min(rank, 19)) * seed.recencyWeight;
      acc.recPage1Seeds.set(seed.ref, Math.max(acc.recPage1Seeds.get(seed.ref) ?? 0, w));
    });
    seed.recPage2.forEach((card, rank) => {
      const acc = ensure(card);
      if (!acc) return;
      const w = 0.42 * (1 - 0.028 * Math.min(rank, 19)) * seed.recencyWeight;
      acc.recPage2Seeds.set(seed.ref, Math.max(acc.recPage2Seeds.get(seed.ref) ?? 0, w));
    });
    seed.similar.forEach((card, rank) => {
      // Gate weak /similar edges on meaningful genre overlap BEFORE adding to pool (Finding 3).
      const overlap = fastGenreJaccard(genreSetForCrossType(card.genreIds), seedGenreSet.get(seed.ref)!);
      if (overlap < 0.25) return;
      const acc = ensure(card);
      if (!acc) return;
      const w = 0.16 * (1 - 0.03 * Math.min(rank, 19)) * seed.recencyWeight;
      acc.simSeeds.set(seed.ref, Math.max(acc.simSeeds.get(seed.ref) ?? 0, w));
    });
  }

  for (const dw of directorWorks) {
    const validRefs = dw.lovedRefs.filter((r) => lovedByRef.has(r));
    if (validRefs.length < 2) continue;
    for (const card of dw.candidates) {
      const acc = ensure(card);
      if (!acc) continue;
      acc.directorMatches.push({ personId: dw.personId, lovedRefs: validRefs });
    }
  }

  if (aiPlan) {
    for (const g of aiPlan.groups) {
      const validSeedRefs = g.seedRefs.filter((r) => lovedByRef.has(r));
      if (validSeedRefs.length === 0) continue;
      for (const card of g.candidates) {
        const acc = ensure(card);
        if (!acc) continue;
        acc.aiMatches.push({ groupName: g.name, seedRefs: validSeedRefs });
      }
    }
  }

  if (input.extraCandidates) {
    for (const card of input.extraCandidates) ensure(card);
  }

  // Index dislike near-neighbour edges.
  const dislikeRec1 = new Map<string, number>();
  const dislikeRec2 = new Map<string, number>();
  const dislikeSim = new Map<string, number>();
  for (const d of disliked) {
    const factor = reasonFactor(d);
    d.recPage1.forEach((card, rank) => {
      const ref = `${card.type}:${card.id}`;
      dislikeRec1.set(ref, (dislikeRec1.get(ref) ?? 0) + (1 - 0.025 * Math.min(rank, 19)) * d.recencyWeight * factor);
    });
    d.recPage2.forEach((card, rank) => {
      const ref = `${card.type}:${card.id}`;
      dislikeRec2.set(ref, (dislikeRec2.get(ref) ?? 0) + 0.55 * (1 - 0.025 * Math.min(rank, 19)) * d.recencyWeight * factor);
    });
    d.similar.forEach((card, rank) => {
      const ref = `${card.type}:${card.id}`;
      dislikeSim.set(ref, (dislikeSim.get(ref) ?? 0) + 0.35 * (1 - 0.025 * Math.min(rank, 19)) * d.recencyWeight * factor);
    });
  }

  const ranked: RankedCandidate[] = [];

  for (const acc of pool.values()) {
    const card = acc.card;
    if (!card.posterUrl) continue;
    const candGenreSet = genreSetForCrossType(card.genreIds);
    const candFk = franchiseKeyFor(card.title);

    // Separate provenance tracking for `because` (Finding 4):
    // priority 3 = direct rec edge or direct director/creator match
    // priority 2 = strong vibe (>= 0.65) or high-similarity AI match (>= 0.55)
    // priority 1 = strong shared cast (2+ shared or top-3 billed)
    let bestBecauseRef: string | null = null;
    let bestBecausePriority = 0;
    let bestBecauseScore = 0;
    const offerBecause = (seedRef: string, priority: number, strength: number, minStrength: number) => {
      if (strength < minStrength) return;
      if (
        priority > bestBecausePriority ||
        (priority === bestBecausePriority && strength > bestBecauseScore)
      ) {
        bestBecauseRef = seedRef;
        bestBecausePriority = priority;
        bestBecauseScore = strength;
      }
    };

    const allSeedRefs = new Set<string>([
      ...acc.recPage1Seeds.keys(),
      ...acc.recPage2Seeds.keys(),
      ...acc.simSeeds.keys(),
    ]);
    let rawRecWeight = 0;
    let recSeedCount = 0;
    let weightedRecSeedCount = 0;
    let simSeedCount = 0;
    const franchiseSeen = new Map<string, number>();

    const orderedSeeds = [...allSeedRefs].sort((a, b) => {
      const wa = acc.recPage1Seeds.get(a) ?? acc.recPage2Seeds.get(a) ?? acc.simSeeds.get(a) ?? 0;
      const wb = acc.recPage1Seeds.get(b) ?? acc.recPage2Seeds.get(b) ?? acc.simSeeds.get(b) ?? 0;
      return wb - wa;
    });

    for (const seedRef of orderedSeeds) {
      const seed = lovedByRef.get(seedRef);
      if (!seed) continue;
      const w1 = acc.recPage1Seeds.get(seedRef);
      const w2 = acc.recPage2Seeds.get(seedRef);
      const ws = acc.simSeeds.get(seedRef);
      let baseW = 0;
      let isRec = false;
      if (w1 !== undefined) {
        baseW = w1;
        recSeedCount += 1;
        isRec = true;
      } else if (w2 !== undefined) {
        baseW = w2;
        recSeedCount += 1;
        isRec = true;
      } else if (ws !== undefined) {
        baseW = ws;
        simSeedCount += 1;
      }
      const fk = seedFranchiseKey.get(seed.ref) ?? seed.title;
      const priorFrCount = franchiseSeen.get(fk) ?? 0;
      franchiseSeen.set(fk, priorFrCount + 1);
      const franchiseMult = priorFrCount === 0 ? 1.0 : priorFrCount === 1 ? 0.65 : 0.4;
      const langEdgeMult =
        seed.language && seed.language !== 'en' && card.language
          ? card.language === seed.language
            ? 1.2
            : card.language === 'en'
              ? 0.58
              : 0.9
          : 1.0;
      if (isRec) weightedRecSeedCount += Math.min(1.0, langEdgeMult);
      const edgeScore = baseW * franchiseMult * langEdgeMult;
      rawRecWeight += edgeScore;

      // Only strong direct rec edges qualify for `because` (never weak /similar or distant page-2).
      if (w1 !== undefined) {
        offerBecause(seedRef, 3, edgeScore, 0.45);
      } else if (w2 !== undefined && w2 >= 0.32) {
        offerBecause(seedRef, 3, edgeScore, 0.36);
      }
    }

    const totalSeedCount = allSeedRefs.size;
    const breadthBonus =
      weightedRecSeedCount >= 1.8
        ? Math.min(4.0, (weightedRecSeedCount - 1) * 0.9)
        : simSeedCount >= 3
          ? Math.min(1.0, (simSeedCount - 1) * 0.25)
          : 0;
    const voteDamp =
      card.votes > 12_000
        ? 1 / (1 + 0.14 * Math.log10(card.votes / 12_000))
        : 1.0;
    const multiSeed = (rawRecWeight * 1.45 + breadthBonus) * voteDamp;

    // Director / creator / cast affinity.
    let people = 0;
    const candDetails = input.candidateDetails?.get(acc.ref);
    const seenPeople = new Set<number>();
    const pickBestDirectorSeed = (refs: readonly string[]): string => {
      let bestR = refs[0]!;
      let bestSim = -1;
      for (const r of refs) {
        const s = lovedByRef.get(r);
        if (!s) continue;
        const sim =
          fastGenreJaccard(candGenreSet, seedGenreSet.get(r)!) +
          (s.language && s.language === card.language ? 0.35 : 0) +
          (s.type === card.type ? 0.1 : 0);
        if (sim > bestSim) {
          bestSim = sim;
          bestR = r;
        }
      }
      return bestR;
    };

    for (const dm of acc.directorMatches) {
      if (seenPeople.has(dm.personId)) continue;
      seenPeople.add(dm.personId);
      const genreFit = dm.lovedRefs.some((r) => fastGenreJaccard(candGenreSet, seedGenreSet.get(r)!) >= 0.25);
      const boost = genreFit ? Math.min(4.2, 2.0 + (dm.lovedRefs.length - 1) * 0.85) : 0.8;
      people += boost;
      if (genreFit) {
        offerBecause(pickBestDirectorSeed(dm.lovedRefs), 3, boost * 0.45, 0.8);
      }
    }
    if (candDetails) {
      for (const pid of candDetails.directorIds) {
        if (seenPeople.has(pid)) continue;
        const lovedList = directorToLoved.get(pid);
        if (!lovedList || lovedList.length === 0) continue;
        const boost = Math.min(3.8, 1.5 + (lovedList.length - 1) * 1.0);
        people += boost;
        offerBecause(pickBestDirectorSeed(lovedList.map((s) => s.ref)), 3, boost * 0.45, 0.7);
      }
      const castBySeed = new Map<string, number>();
      let castHits = 0;
      candDetails.castIds.slice(0, 6).forEach((cid, billingIdx) => {
        const lovedList = castToLoved.get(cid);
        if (!lovedList || lovedList.length === 0 || castHits >= 4) return;
        castHits += 1;
        const perCast = billingIdx < 3 ? 0.5 : 0.3;
        people += perCast;
        const ref0 = lovedList[0]!.ref;
        castBySeed.set(ref0, (castBySeed.get(ref0) ?? 0) + (billingIdx < 3 ? 2 : 1));
      });
      for (const [sr, strength] of castBySeed) {
        if (strength >= 2) offerBecause(sr, 1, strength * 0.35, 0.65);
      }
    }

    // Soft AI taste-group boost (Finding 11: lower boost, tie-breaker with group fit).
    let ai = 0;
    let aiGroupName: string | null = null;
    if (acc.aiMatches.length > 0) {
      aiGroupName = acc.aiMatches[0]!.groupName;
      ai = 2.2 + Math.min(0.6, (acc.aiMatches.length - 1) * 0.3);
      let bestSeedRef: string | null = null;
      let bestSeedSim = -1;
      for (const match of acc.aiMatches) {
        for (const sr of match.seedRefs) {
          const s = lovedByRef.get(sr);
          if (!s) continue;
          const jacc = fastGenreJaccard(candGenreSet, seedGenreSet.get(sr)!);
          const sim =
            jacc +
            (s.language && s.language === card.language ? 0.4 : 0) +
            (s.type === card.type ? 0.1 : 0);
          if (sim > bestSeedSim) {
            bestSeedSim = sim;
            bestSeedRef = sr;
          }
        }
      }
      // Only attribute AI picks to a seed when similarity is genuinely meaningful.
      if (bestSeedRef && bestSeedSim >= 0.65) {
        offerBecause(bestSeedRef, 2, bestSeedSim, 0.65);
      }
    }

    // Shared cached vibes (read-only).
    let vibe = 0;
    const candVibes = input.getCachedVibes?.(card.type, card.id) ?? null;
    if (candVibes) {
      let bestVS = 0;
      let bestSeedRef: string | null = null;
      const sims: number[] = [];
      for (const s of loved) {
        if (!s.vibes) continue;
        const sim = vibeSimilarity(candVibes, s.vibes) * s.recencyWeight;
        if (sim > 0.25) sims.push(sim);
        if (sim > bestVS) {
          bestVS = sim;
          bestSeedRef = s.ref;
        }
      }
      sims.sort((a, b) => b - a);
      const topSum = sims.slice(0, 3).reduce((a, b) => a + b, 0);
      vibe = Math.min(2.4, bestVS * 1.3 + topSum * 0.35);
      if (bestSeedRef && bestVS >= 0.65) offerBecause(bestSeedRef, 2, bestVS, 0.65);
    }

    // Strong attribute baseline (Finding 3): genre combination + learned language share + quality.
    const genreSims: Array<{ ref: string; sim: number }> = [];
    for (const s of loved) {
      const sim = fastGenreJaccard(candGenreSet, seedGenreSet.get(s.ref)!) * s.recencyWeight;
      if (sim > 0) genreSims.push({ ref: s.ref, sim });
    }
    genreSims.sort((a, b) => b.sim - a.sim);
    const topGenreSims = genreSims.slice(0, 4);
    const avgTopGenre =
      topGenreSims.length > 0
        ? topGenreSims.reduce((sum, x) => sum + x.sim, 0) / topGenreSims.length
        : 0;
    const strongExactCombo = (genreSims[0]?.sim ?? 0) >= 0.85 ? 0.85 : 0;
    let genre = avgTopGenre * 2.2 + strongExactCombo;
    if (input.explicitGenres && card.genreIds.some((g) => input.explicitGenres!.has(g))) {
      genre += 1.0;
    }

    const share = card.language ? (languageShare.get(card.language) ?? 0) : 0;
    let language = Math.sqrt(share) * 1.9;
    if (input.explicitLanguages && card.language && input.explicitLanguages.has(card.language)) {
      language = Math.max(language, 2.0);
    }

    const r = card.rating ?? 6.5;
    const voteTrust = card.votes >= 50 ? 1 : card.votes >= 20 ? 0.7 : 0.4;
    const quality = (Math.min(9.5, Math.max(5.5, r)) - 6.5) * 0.85 * voteTrust;

    const isLovedCompilation =
      lovedFranchises.has(candFk) && /\b(trilogy|anthology|collection|complete)\b/i.test(card.title);
    const compilationPenalty = isLovedCompilation ? 20 : 0;

    // Soft dislike near-neighbour penalty + optional note-derived soft-avoid keyword match.
    let dislike = 0;
    const d1 = dislikeRec1.get(acc.ref) ?? 0;
    const d2 = dislikeRec2.get(acc.ref) ?? 0;
    const ds = dislikeSim.get(acc.ref) ?? 0;
    if (d1 > 0) dislike += Math.min(5.0, d1 * 3.0);
    if (d2 > 0) dislike += Math.min(3.5, d2 * 2.0);
    if (ds > 0) dislike += Math.min(2.2, ds * 1.4);
    if (candVibes) {
      let maxDisVibe = 0;
      let reasonVibePenalty = 0;
      for (const d of disliked) {
        if (d.reasonTraits) {
          // With an interpreted reason, only the complained-about traits count.
          reasonVibePenalty += reasonVibeMatch(candVibes, d.reasonTraits) * REASON_VIBE_WEIGHT;
          continue;
        }
        if (!d.vibes) continue;
        const sim = vibeSimilarity(candVibes, d.vibes);
        if (sim > maxDisVibe) maxDisVibe = sim;
      }
      if (maxDisVibe >= 0.6) dislike += maxDisVibe * 1.8;
      // Several reasons naming the same trait add up, but never become a ban.
      dislike += Math.min(REASON_VIBE_CAP, reasonVibePenalty);
    }
    if (candDetails) {
      for (const pid of candDetails.directorIds) {
        const disCount = directorToDislikedCount.get(pid) ?? 0;
        const loveCount = directorToLoved.get(pid)?.length ?? 0;
        if (disCount > loveCount) {
          dislike += Math.min(2.6, (disCount - loveCount) * 1.6);
        }
      }
      if (softAvoidTerms.length > 0 && candDetails.keywords.length > 0) {
        let softHits = 0;
        for (const kw of candDetails.keywords) {
          const lk = kw.toLowerCase();
          if (softAvoidTerms.some((term) => lk.includes(term))) softHits += 1;
        }
        // Soft nudge only (never bans a loved-style crime show like The Family Man).
        if (softHits > 0) dislike += Math.min(1.8, softHits * 0.8);
      }
      // Reason-keyword penalty: titles whose keywords match what the user
      // complained about in a titled reason (several reasons add up).
      let reasonKeywordPenalty = 0;
      for (const d of disliked) {
        const terms = d.reasonTraits?.keywords ?? [];
        if (terms.length === 0) continue;
        let hits = 0;
        for (const kw of candDetails.keywords) {
          const lk = kw.toLowerCase();
          if (terms.some((term) => lk.includes(term))) hits += 1;
        }
        reasonKeywordPenalty += Math.min(1.8, hits * 0.9);
      }
      dislike += Math.min(3.5, reasonKeywordPenalty);
    }

    // Runtime trait: use the already-cached runtime when present; when it
    // is unknown, fold "too long" into pace via the candidate's slow-burn vibe.
    {
      let runtimePenalty = 0;
      for (const d of disliked) {
        const rt = d.reasonTraits;
        if (!rt?.runtime) continue;
        const minutes = candDetails?.runtimeMinutes;
        if (typeof minutes === 'number' && minutes > 0) {
          const long = card.type === 'movie' ? minutes >= 150 : minutes >= 65;
          const short = card.type === 'movie' ? minutes <= 85 : minutes <= 35;
          if ((rt.runtime === 'long' && long) || (rt.runtime === 'short' && short)) runtimePenalty += 1.2;
        } else if (rt.runtime === 'long' && candVibes) {
          runtimePenalty += vibeStrengthFor(candVibes, 'slow-burn') * 0.8;
        }
      }
      dislike += Math.min(2.4, runtimePenalty);
    }

    const cluster = clusterPenaltyForCard(card, candDetails?.keywords ?? [], dislikeClusters);
    const score = multiSeed + vibe + people + genre + language + ai + quality - dislike - cluster - compilationPenalty;

    const becauseSeed = bestBecauseRef ? lovedByRef.get(bestBecauseRef) : null;
    const because: BecauseRef | null = becauseSeed
      ? { type: becauseSeed.type, id: becauseSeed.id, title: becauseSeed.title }
      : null;

    let groupId = bestBecauseRef ? seedToGroupId.get(bestBecauseRef) : undefined;
    if (!groupId) {
      const closestSeed = genreSims[0]?.ref;
      groupId = (closestSeed ? seedToGroupId.get(closestSeed) : undefined) ?? groups[0]!.id;
    }

    const touchesGroup =
      totalSeedCount >= 1 || acc.directorMatches.length > 0 || acc.aiMatches.length > 0;
    const isDiscoveryCandidate =
      touchesGroup &&
      !lovedFranchises.has(candFk) &&
      (recSeedCount <= 1 || card.votes < (card.language === 'hi' ? 400 : 3000));

    ranked.push({
      card,
      ref: acc.ref,
      score,
      recSeedCount,
      simSeedCount,
      totalSeedCount,
      aiGroupName,
      groupId,
      because,
      franchiseKey: candFk,
      isDiscoveryCandidate,
      dislikePenalty: dislike,
      clusterPenalty: cluster,
      signals: { multiSeed, vibe, people, genre, language, ai, quality, dislike, cluster },
    });
  }

  ranked.sort((a, b) => b.score - a.score || (b.card.rating ?? 0) - (a.card.rating ?? 0) || a.card.id - b.card.id);
  return { ranked, groups, languageShare, tvRatio };
}

export { weightedGenreJaccard };
