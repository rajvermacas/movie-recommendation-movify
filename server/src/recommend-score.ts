import {
  EXCLUDED_GENRE_ID_SET,
  genreIdsForType,
  ignoredForVotes,
  isChildrensAnimatedTitle,
  matchedChildrensFranchise,
  moodFor,
  normalizeExclusionName,
  normalizeTitleText,
  vaultVoteRange,
} from './home-helpers.ts';
import type { BecauseRef, HomeTitle, Mood } from './home-helpers.ts';
import type { AiTastePlan } from './recommend-ai.ts';
import type { MediaType, TitleCard } from './tools/tmdb.ts';
import type { TitleVibes, VibeId } from './vibes.ts';

export type SeedProfile = {
  ref: string;
  type: MediaType;
  id: number;
  title: string;
  year: string | null;
  language: string | null;
  genreIds: number[];
  genres: string[];
  castIds: number[];
  directorIds: number[];
  keywords: string[];
  vibes: TitleVibes | null;
  recencyWeight: number;
  recPage1: TitleCard[];
  recPage2: TitleCard[];
  similar: TitleCard[];
};

export type DirectorWorkGroup = {
  personId: number;
  name: string;
  lovedRefs: string[];
  candidates: TitleCard[];
};

export type TasteGroup = {
  id: string;
  name: string;
  seedRefs: string[];
};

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
  /** Read-only cached vibes lookup (must never trigger AI). */
  getCachedVibes?: (type: MediaType, id: number) => TitleVibes | null;
  /** Optional already-cached details for candidates (cast/director/keywords). */
  candidateDetails?: ReadonlyMap<string, Pick<SeedProfile, 'castIds' | 'directorIds' | 'keywords'>>;
  /** Optional explicit spoken genre avoids / language likes / kids animation flag. */
  avoidedGenreIds?: ReadonlySet<number>;
  explicitLanguages?: ReadonlySet<string>;
  explicitGenres?: ReadonlySet<number>;
  likesKidsAnimation?: boolean;
  likedChildrensFranchises?: ReadonlySet<string>;
  excludedRefs: ReadonlySet<string>;
  excludedNames: ReadonlySet<string>;
  /** Extra candidates (e.g. from discover fallback or fresh round page) to score alongside seed pool. */
  extraCandidates?: readonly TitleCard[];
};

export type ScoreResult = {
  ranked: RankedCandidate[];
  groups: TasteGroup[];
  languageShare: Map<string, number>;
  tvRatio: number;
};

// Genres that are so common across all titles that they carry less discriminative power.
const GENRE_IDF_WEIGHT: Record<number, number> = {
  18: 0.45, // Drama
  35: 0.75, // Comedy
  28: 0.85, // Action
  12: 0.85, // Adventure
  10759: 0.9, // Action & Adventure
  80: 1.25, // Crime
  53: 1.1, // Thriller
  9648: 1.15, // Mystery
  878: 1.3, // Sci-Fi
  10765: 1.2, // Sci-Fi & Fantasy
  37: 1.45, // Western
  10752: 1.25, // War
  10768: 1.25, // War & Politics
  10749: 1.0, // Romance
  10751: 1.05, // Family
  14: 1.15, // Fantasy
  27: 1.25, // Horror
  36: 1.1, // History
  16: 1.2, // Animation
};

function genreWeight(g: number): number {
  return GENRE_IDF_WEIGHT[g] ?? 0.9;
}

const SEQUEL_SUFFIX_RE =
  /\b(part\s*(?:one|two|three|four|five|six|i|ii|iii|iv|v|\d+)|volume\s*\d+|vol\.?\s*\d+|chapter\s*\d+|season\s*\d+|book\s*\d+|the\s+revenge|reloaded|revolutions|resurrections|returns|begins|forever|reborn|awakens|rising|the\s+origins|origins|redemption|retribution|finale|legacy|bloodline|trilogy|anthology|collection|complete|saga|movie|the\s+movie|special)\b/g;
const ROMAN_OR_NUM_END_RE = /\s+(?:ii|iii|iv|v|vi|vii|viii|ix|x|[2-9]|1[0-9])$/;

export function franchiseKeyFor(title: string): string {
  let s = normalizeTitleText(title)
    .replace(/^(the|a|an)\s+/, '')
    .replace(/\s*\([^)]*\)\s*/g, ' ');
  const colonIdx = s.indexOf(':');
  if (colonIdx >= 3) s = s.slice(0, colonIdx);
  const dashIdx = s.indexOf(' - ');
  if (dashIdx >= 3) s = s.slice(0, dashIdx);
  s = s.replace(SEQUEL_SUFFIX_RE, ' ');
  s = s.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(ROMAN_OR_NUM_END_RE, '').trim();
  if (s.length < 2) {
    s = normalizeTitleText(title).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return s;
}

function genreSetForCrossType(ids: readonly number[]): Set<number> {
  const out = new Set<number>();
  for (const id of ids) {
    // Unify equivalent movie/TV genre ids so Breaking Bad and Scarface share Crime+Drama,
    // and Dune (movie) shares Sci-Fi with TV sci-fi.
    if (id === 10759) {
      out.add(28);
      out.add(12);
    } else if (id === 10765) {
      out.add(878);
    } else if (id === 10768) {
      out.add(10752);
    } else {
      out.add(id);
    }
  }
  return out;
}

function weightedGenreJaccard(aIds: readonly number[], bIds: readonly number[]): number {
  const a = genreSetForCrossType(aIds);
  const b = genreSetForCrossType(bIds);
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  let union = 0;
  const all = new Set([...a, ...b]);
  for (const g of all) {
    const w = genreWeight(g);
    union += w;
    if (a.has(g) && b.has(g)) inter += w;
  }
  return union > 0 ? inter / union : 0;
}

export function vibeSimilarity(a: TitleVibes | null, b: TitleVibes | null): number {
  if (!a || !b) return 0;
  const vec = (v: TitleVibes) => {
    const m = new Map<string, number>();
    m.set(v.lead, 1.0);
    for (const s of v.supporting) {
      m.set(s.id, Math.max(m.get(s.id) ?? 0, s.strength * 0.7));
    }
    return m;
  };
  const va = vec(a);
  const vb = vec(b);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const v of va.values()) na += v * v;
  for (const v of vb.values()) nb += v * v;
  for (const [k, x] of va) {
    const y = vb.get(k);
    if (y) dot += x * y;
  }
  const tagSim = na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
  const md = a.mood;
  const nd = b.mood;
  const dist =
    Math.abs(md.brightness - nd.brightness) +
    Math.abs(md.warmth - nd.warmth) +
    Math.abs(md.tension - nd.tension) +
    Math.abs(md.energy - nd.energy) +
    Math.abs(md.wonder - nd.wonder);
  const moodSim = Math.max(0, 1 - dist / 5);
  return 0.75 * tagSim + 0.25 * moodSim;
}

/**
 * Compute kind/archetype clusters strongly disliked by the user (e.g. anime:
 * 2+ disliked Japanese animation titles and 0 loved). Never triggers on a
 * broad genre/language where the user also loves many titles (like Hindi drama).
 */
export type DislikeClusterProfile = {
  langGenres: Set<string>;
  langGenrePairs: Set<string>;
  typeGenres: Set<string>;
  soloGenres: Set<number>;
  keywords: Set<string>;
};

export function buildDislikeClusters(
  loved: readonly SeedProfile[],
  disliked: readonly SeedProfile[],
): DislikeClusterProfile {
  const out: DislikeClusterProfile = {
    langGenres: new Set(),
    langGenrePairs: new Set(),
    typeGenres: new Set(),
    soloGenres: new Set(),
    keywords: new Set(),
  };
  if (disliked.length < 2) return out;

  const inc = (map: Map<string, number>, key: string) => {
    map.set(key, (map.get(key) ?? 0) + 1);
  };
  const incNum = (map: Map<number, number>, key: number) => {
    map.set(key, (map.get(key) ?? 0) + 1);
  };

  const lgDis = new Map<string, number>();
  const lgLove = new Map<string, number>();
  const lgpDis = new Map<string, number>();
  const lgpLove = new Map<string, number>();
  const tgDis = new Map<string, number>();
  const tgLove = new Map<string, number>();
  const gDis = new Map<number, number>();
  const gLove = new Map<number, number>();
  const kwDis = new Map<string, number>();
  const kwLove = new Map<string, number>();

  const collect = (
    items: readonly SeedProfile[],
    lg: Map<string, number>,
    lgp: Map<string, number>,
    tg: Map<string, number>,
    gMap: Map<number, number>,
    kw: Map<string, number>,
  ) => {
    for (const s of items) {
      const gs = [...genreSetForCrossType(s.genreIds)].sort((a, b) => a - b);
      for (const g of gs) {
        incNum(gMap, g);
        if (s.language) inc(lg, `${s.language}:${g}`);
        inc(tg, `${s.type}:${g}`);
      }
      if (s.language && gs.length >= 2) {
        for (let i = 0; i < gs.length; i += 1) {
          for (let j = i + 1; j < gs.length; j += 1) {
            inc(lgp, `${s.language}:${gs[i]}:${gs[j]}`);
          }
        }
      }
      const seenKw = new Set<string>();
      for (const raw of s.keywords) {
        const k = raw.trim().toLowerCase();
        if (k.length < 3 || seenKw.has(k)) continue;
        seenKw.add(k);
        inc(kw, k);
      }
    }
  };

  collect(disliked, lgDis, lgpDis, tgDis, gDis, kwDis);
  collect(loved, lgLove, lgpLove, tgLove, gLove, kwLove);

  const isSuppressed = (disCount: number, loveCount: number) =>
    disCount >= 2 && (loveCount === 0 || (disCount >= 3 && disCount / Math.max(1, loveCount) >= 2.5));

  for (const [k, d] of lgDis) {
    if (isSuppressed(d, lgLove.get(k) ?? 0)) out.langGenres.add(k);
  }
  for (const [k, d] of lgpDis) {
    if (isSuppressed(d, lgpLove.get(k) ?? 0)) out.langGenrePairs.add(k);
  }
  for (const [k, d] of tgDis) {
    // Only suppress a (type, genre) cluster when the genre itself isn't loved in the other medium either
    // (e.g. disliking 2 anime TV shows should not suppress live-action sci-fi TV when the user loves Dune).
    const genreId = Number(k.split(':')[1]);
    if (isSuppressed(d, tgLove.get(k) ?? 0) && (gLove.get(genreId) ?? 0) === 0) {
      out.typeGenres.add(k);
    }
  }
  for (const [g, d] of gDis) {
    // Only suppress a solo genre when 2+ disliked and 0 loved (e.g. animation 16).
    if (d >= 2 && (gLove.get(g) ?? 0) === 0) out.soloGenres.add(g);
  }
  for (const [k, d] of kwDis) {
    if (d >= 2 && (kwLove.get(k) ?? 0) === 0) out.keywords.add(k);
  }

  return out;
}

export function clusterPenaltyForCard(
  card: Pick<TitleCard, 'type' | 'language' | 'genreIds'>,
  keywords: readonly string[],
  clusters: DislikeClusterProfile,
): number {
  let penalty = 0;
  const gs = [...genreSetForCrossType(card.genreIds)].sort((a, b) => a - b);

  let lgHits = 0;
  let tgHits = 0;
  let soloHits = 0;
  let lgpHits = 0;

  for (const g of gs) {
    if (clusters.soloGenres.has(g)) soloHits += 1;
    if (card.language && clusters.langGenres.has(`${card.language}:${g}`)) lgHits += 1;
    if (clusters.typeGenres.has(`${card.type}:${g}`)) tgHits += 1;
  }
  if (card.language && gs.length >= 2) {
    for (let i = 0; i < gs.length; i += 1) {
      for (let j = i + 1; j < gs.length; j += 1) {
        if (clusters.langGenrePairs.has(`${card.language}:${gs[i]}:${gs[j]}`)) lgpHits += 1;
      }
    }
  }
  let kwHits = 0;
  for (const raw of keywords) {
    if (clusters.keywords.has(raw.trim().toLowerCase())) kwHits += 1;
  }

  if (soloHits > 0) penalty += Math.min(5.0, soloHits * 3.5);
  if (lgHits > 0) penalty += Math.min(6.0, lgHits * 3.2);
  if (lgpHits > 0) penalty += Math.min(4.0, lgpHits * 2.5);
  if (tgHits > 0) penalty += Math.min(3.0, tgHits * 1.8);
  if (kwHits > 0) penalty += Math.min(4.5, kwHits * 2.5);
  return penalty;
}

/**
 * Deterministic taste clustering fallback (used when no AI plan is cached,
 * in hold-out tests, and in unit tests). Clusters loved titles using
 * co-recommendation graph edges, shared director/creator, language, and genres.
 */
export function buildTasteGroups(
  loved: readonly SeedProfile[],
  aiPlan: AiTastePlan | null,
): TasteGroup[] {
  if (loved.length === 0) return [];
  const lovedByRef = new Map(loved.map((s) => [s.ref, s]));

  // Precompute co-recommendation sets and seed-to-seed similarity for both
  // attaching new seeds to AI groups and fallback clustering.
  const recSets = new Map<string, Set<string>>();
  for (const s of loved) {
    const set = new Set<string>();
    for (const c of s.recPage1) set.add(`${c.type}:${c.id}`);
    for (const c of s.recPage2) set.add(`${c.type}:${c.id}`);
    recSets.set(s.ref, set);
  }

  const seedSimilarity = (a: SeedProfile, b: SeedProfile): number => {
    let sim = 0;
    const ra = recSets.get(a.ref)!;
    const rb = recSets.get(b.ref)!;
    if (ra.has(b.ref)) sim += 0.9;
    if (rb.has(a.ref)) sim += 0.9;
    // Co-rec overlap (shared recommended titles).
    let sharedRecs = 0;
    const smaller = ra.size <= rb.size ? ra : rb;
    const larger = ra.size <= rb.size ? rb : ra;
    for (const r of smaller) if (larger.has(r)) sharedRecs += 1;
    if (sharedRecs > 0) sim += Math.min(1.1, sharedRecs * 0.16);

    // Same franchise / director.
    const sameFranchise = franchiseKeyFor(a.title) === franchiseKeyFor(b.title);
    const sameDirector = a.directorIds.some((d) => b.directorIds.includes(d));
    if (sameFranchise) sim += 2.0;
    if (sameDirector) sim += 1.2;

    // Language + genre combination (keep distinct languages like Hindi vs English separate
    // unless they share a franchise or director, so each side of taste gets its own group).
    if (a.language && b.language) {
      if (a.language === b.language) sim += 0.65;
      else if (!sameFranchise && !sameDirector && (a.language === 'hi' || b.language === 'hi')) sim -= 0.75;
    }
    sim += weightedGenreJaccard(a.genreIds, b.genreIds) * 0.95;
    if (a.type === b.type) sim += 0.25;

    // Cached vibes.
    if (a.vibes && b.vibes) sim += vibeSimilarity(a.vibes, b.vibes) * 0.7;
    return sim;
  };

  // Prefer AI taste groups when cached and they cover a solid share of loved titles.
  if (aiPlan && aiPlan.groups.length >= 2) {
    const groups: TasteGroup[] = [];
    const covered = new Set<string>();
    aiPlan.groups.forEach((g, idx) => {
      const validSeeds = g.seedRefs.filter((r) => lovedByRef.has(r));
      if (validSeeds.length === 0) return;
      validSeeds.forEach((r) => covered.add(r));
      groups.push({ id: `ai-${idx}`, name: g.name, seedRefs: validSeeds });
    });
    if (covered.size >= Math.max(1, Math.floor(loved.length * 0.5)) && groups.length >= 2) {
      // Attach any newly-loved titles not yet in the cached AI plan to their closest group.
      for (const s of loved) {
        if (covered.has(s.ref)) continue;
        let best = groups[0]!;
        let bestSim = -1;
        for (const g of groups) {
          let sum = 0;
          for (const r of g.seedRefs) {
            const other = lovedByRef.get(r);
            if (other) sum += seedSimilarity(s, other);
          }
          const avg = sum / g.seedRefs.length;
          if (avg > bestSim) {
            bestSim = avg;
            best = g;
          }
        }
        best.seedRefs.push(s.ref);
      }
      return groups;
    }
  }

  if (loved.length <= 3) {
    return loved.map((s, i) => ({ id: `auto-${i}`, name: s.title, seedRefs: [s.ref] }));
  }

  type Cluster = { seedRefs: string[] };
  let clusters: Cluster[] = loved.map((s) => ({ seedRefs: [s.ref] }));
  const targetMax = Math.min(7, Math.max(3, Math.round(loved.length / 4)));
  const minSimToMerge = 0.55;

  const clusterSim = (ca: Cluster, cb: Cluster): number => {
    let sum = 0;
    let count = 0;
    for (const ra of ca.seedRefs) {
      for (const rb of cb.seedRefs) {
        sum += seedSimilarity(lovedByRef.get(ra)!, lovedByRef.get(rb)!);
        count += 1;
      }
    }
    return count > 0 ? sum / count : 0;
  };

  while (clusters.length > targetMax) {
    let bestI = 0;
    let bestJ = 1;
    let bestScore = -1;
    for (let i = 0; i < clusters.length; i += 1) {
      for (let j = i + 1; j < clusters.length; j += 1) {
        const sc = clusterSim(clusters[i]!, clusters[j]!);
        if (sc > bestScore) {
          bestScore = sc;
          bestI = i;
          bestJ = j;
        }
      }
    }
    if (bestScore < minSimToMerge && clusters.length <= 7) break;
    clusters[bestI] = { seedRefs: [...clusters[bestI]!.seedRefs, ...clusters[bestJ]!.seedRefs] };
    clusters.splice(bestJ, 1);
  }

  // Merge tiny singletons only if we still have > 5 clusters and a decent neighbour exists.
  while (clusters.length > 5) {
    const singleIdx = clusters.findIndex((c) => c.seedRefs.length === 1);
    if (singleIdx < 0) break;
    let bestTarget = -1;
    let bestScore = 0.35;
    for (let j = 0; j < clusters.length; j += 1) {
      if (j === singleIdx) continue;
      const sc = clusterSim(clusters[singleIdx]!, clusters[j]!);
      if (sc > bestScore) {
        bestScore = sc;
        bestTarget = j;
      }
    }
    if (bestTarget < 0) break;
    clusters[bestTarget] = {
      seedRefs: [...clusters[bestTarget]!.seedRefs, ...clusters[singleIdx]!.seedRefs],
    };
    clusters.splice(singleIdx, 1);
  }

  return clusters.map((c, idx) => {
    const members = c.seedRefs.map((r) => lovedByRef.get(r)!);
    const labelLang = members.every((m) => m.language === members[0]!.language) ? members[0]!.language : null;
    const genreCounts = new Map<string, number>();
    for (const m of members) {
      for (const g of m.genres) genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1);
    }
    const topGenre = [...genreCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const name = labelLang && topGenre
      ? `${labelLang.toUpperCase()} ${topGenre}`
      : topGenre
        ? `${topGenre} (${members.length})`
        : members[0]!.title;
    return { id: `auto-${idx}`, name, seedRefs: c.seedRefs };
  });
}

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

/**
 * Pure scoring engine: combines multi-seed co-recommendation, blockbuster
 * damping, cached vibes, director/creator/cast affinity, genre-combination
 * overlap, learned language share, AI taste suggestions, recency weighting,
 * quality tie-breaker, dislike near-neighbours, and dislike kind clusters.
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

  // Learned language share (recency-weighted).
  const langTotals = new Map<string, number>();
  let langWeightSum = 0;
  let tvWeight = 0;
  let totalTypeWeight = 0;
  const directorToLoved = new Map<number, SeedProfile[]>();
  const castToLoved = new Map<number, SeedProfile[]>();
  const directorToDislikedCount = new Map<number, number>();
  // Precompute seed genre sets and franchise keys once (avoids regex & Set allocs in inner loop).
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
    for (const c of s.castIds.slice(0, 8)) {
      const list = castToLoved.get(c) ?? [];
      list.push(s);
      castToLoved.set(c, list);
    }
  }
  const fastGenreJaccard = (aSet: ReadonlySet<number>, bSet: ReadonlySet<number>): number => {
    if (aSet.size === 0 || bSet.size === 0) return 0;
    let inter = 0;
    let union = 0;
    for (const g of aSet) {
      const w = genreWeight(g);
      union += w;
      if (bSet.has(g)) inter += w;
    }
    for (const g of bSet) {
      if (!aSet.has(g)) union += genreWeight(g);
    }
    return union > 0 ? inter / union : 0;
  };
  for (const d of disliked) {
    for (const pid of d.directorIds) {
      directorToDislikedCount.set(pid, (directorToDislikedCount.get(pid) ?? 0) + 1);
    }
  }

  const languageShare = new Map<string, number>();
  if (langWeightSum > 0) {
    for (const [lang, w] of langTotals) languageShare.set(lang, w / langWeightSum);
  }
  const tvRatio = totalTypeWeight > 0 ? tvWeight / totalTypeWeight : 0.4;

  const dislikeClusters = buildDislikeClusters(loved, disliked);

  // Build candidate pool + accumulate edge contributions from every seed.
  type EdgeAcc = {
    card: TitleCard;
    ref: string;
    recPage1Seeds: Map<string, number>; // seedRef -> edgeWeight
    recPage2Seeds: Map<string, number>;
    simSeeds: Map<string, number>;
    directorMatches: Array<{ personId: number; lovedRefs: string[] }>;
    aiMatches: Array<{ groupName: string; seedRefs: string[] }>;
    fromExtraOnly: boolean;
  };

  const pool = new Map<string, EdgeAcc>();
  const ensure = (card: TitleCard, fromExtraOnly = false): EdgeAcc | null => {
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
        fromExtraOnly,
      };
      pool.set(ref, existing);
    } else if (!fromExtraOnly) {
      existing.fromExtraOnly = false;
      // Keep richer card metadata (poster/genres/votes) when merged.
      if (!existing.card.posterUrl && card.posterUrl) existing.card = card;
      else if (existing.card.genreIds.length === 0 && card.genreIds.length > 0) existing.card = card;
      else if (card.votes > existing.card.votes) existing.card = { ...existing.card, votes: card.votes, rating: card.rating ?? existing.card.rating };
    }
    return existing;
  };

  // 1) Seed /recommendations pages 1-2 (strong) and /similar (weak).
  for (const seed of loved) {
    seed.recPage1.forEach((card, rank) => {
      const acc = ensure(card);
      if (!acc) return;
      const w = 1.0 * (1 - 0.024 * Math.min(rank, 19)) * seed.recencyWeight;
      acc.recPage1Seeds.set(seed.ref, Math.max(acc.recPage1Seeds.get(seed.ref) ?? 0, w));
    });
    seed.recPage2.forEach((card, rank) => {
      const acc = ensure(card);
      if (!acc) return;
      const w = 0.62 * (1 - 0.02 * Math.min(rank, 19)) * seed.recencyWeight;
      acc.recPage2Seeds.set(seed.ref, Math.max(acc.recPage2Seeds.get(seed.ref) ?? 0, w));
    });
    seed.similar.forEach((card, rank) => {
      const acc = ensure(card);
      if (!acc) return;
      const w = 0.28 * (1 - 0.022 * Math.min(rank, 19)) * seed.recencyWeight;
      acc.simSeeds.set(seed.ref, Math.max(acc.simSeeds.get(seed.ref) ?? 0, w));
    });
  }

  // 2) Works of directors & creators loved >= 2 times.
  for (const dw of directorWorks) {
    const validRefs = dw.lovedRefs.filter((r) => lovedByRef.has(r));
    if (validRefs.length < 2) continue;
    for (const card of dw.candidates) {
      const acc = ensure(card);
      if (!acc) continue;
      acc.directorMatches.push({ personId: dw.personId, lovedRefs: validRefs });
    }
  }

  // 3) AI taste-group suggestions (verified against TMDB).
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

  // 4) Extra candidates (e.g. discover fill for cold/fresh/category rounds).
  if (input.extraCandidates) {
    for (const card of input.extraCandidates) {
      ensure(card, true);
    }
  }

  // Index dislike near-neighbour edges.
  const dislikeRec1 = new Map<string, number>();
  const dislikeRec2 = new Map<string, number>();
  const dislikeSim = new Map<string, number>();
  for (const d of disliked) {
    d.recPage1.forEach((card, rank) => {
      const ref = `${card.type}:${card.id}`;
      const w = (1 - 0.025 * Math.min(rank, 19)) * d.recencyWeight;
      dislikeRec1.set(ref, (dislikeRec1.get(ref) ?? 0) + w);
    });
    d.recPage2.forEach((card, rank) => {
      const ref = `${card.type}:${card.id}`;
      const w = 0.65 * (1 - 0.02 * Math.min(rank, 19)) * d.recencyWeight;
      dislikeRec2.set(ref, (dislikeRec2.get(ref) ?? 0) + w);
    });
    d.similar.forEach((card, rank) => {
      const ref = `${card.type}:${card.id}`;
      const w = 0.45 * (1 - 0.02 * Math.min(rank, 19)) * d.recencyWeight;
      dislikeSim.set(ref, (dislikeSim.get(ref) ?? 0) + w);
    });
  }

  // Score every candidate in the pool.
  const ranked: RankedCandidate[] = [];

  for (const acc of pool.values()) {
    const card = acc.card;
    if (!card.posterUrl) continue;
    const candGenreSet = genreSetForCrossType(card.genreIds);
    const candFk = franchiseKeyFor(card.title);
    const perSeedScore = new Map<string, number>();
    const addSeed = (seedRef: string, val: number) => {
      if (val <= 0) return;
      perSeedScore.set(seedRef, (perSeedScore.get(seedRef) ?? 0) + val);
    };

    // Multi-seed recommendation signal: distinct loved seeds pointing here.
    // A seed counts once at its strongest tier (rec1 > rec2 > similar).
    const allSeedRefs = new Set<string>([
      ...acc.recPage1Seeds.keys(),
      ...acc.recPage2Seeds.keys(),
      ...acc.simSeeds.keys(),
    ]);
    let rawRecWeight = 0;
    let recSeedCount = 0;
    let weightedRecSeedCount = 0;
    let simSeedCount = 0;

    // Slight diminishing return when two seeds belong to the exact same franchise (e.g. Dune 1 + Dune 2).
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
            ? 1.65
            : card.language === 'en'
              ? 0.58
              : 0.9
          : 1.0;
      if (isRec) weightedRecSeedCount += langEdgeMult;
      const edgeScore = baseW * franchiseMult * langEdgeMult;
      rawRecWeight += edgeScore;
      addSeed(seedRef, edgeScore * 2.2);
    }

    const totalSeedCount = allSeedRefs.size;
    // Breadth bonus: many distinct loved titles pointing here is the strongest signal!
    const breadthBonus =
      weightedRecSeedCount >= 1.8
        ? Math.min(5.5, (weightedRecSeedCount - 1) * 1.15)
        : simSeedCount >= 3
          ? Math.min(2.0, (simSeedCount - 1) * 0.45)
          : 0;
    // Blockbuster damping: gentle penalty on huge movies recommended everywhere (> 12k votes)
    // unless strongly backed by distinct seeds.
    const voteDamp =
      card.votes > 12_000
        ? 1 / (1 + 0.1 * Math.log10(card.votes / 12_000))
        : 1.0;
    const multiSeed = (rawRecWeight * 2.15 + breadthBonus) * voteDamp;

    // Director / creator / cast affinity.
    let people = 0;
    const candDetails = input.candidateDetails?.get(acc.ref);
    const seenPeople = new Set<number>();
    for (const dm of acc.directorMatches) {
      if (seenPeople.has(dm.personId)) continue;
      seenPeople.add(dm.personId);
      // Verify the director's work actually shares at least a little genre/language DNA with their loved films.
      const genreFit = dm.lovedRefs.some((r) => {
        const sSet = seedGenreSet.get(r);
        return sSet ? fastGenreJaccard(candGenreSet, sSet) >= 0.25 : false;
      });
      const boost = genreFit
        ? Math.min(4.6, 2.2 + (dm.lovedRefs.length - 1) * 0.9)
        : 1.0;
      people += boost;
      for (const r of dm.lovedRefs) {
        addSeed(r, boost / dm.lovedRefs.length);
      }
    }
    if (candDetails) {
      for (const pid of candDetails.directorIds) {
        if (seenPeople.has(pid)) continue;
        const lovedList = directorToLoved.get(pid);
        if (!lovedList || lovedList.length === 0) continue;
        const boost = Math.min(4.2, 1.5 + (lovedList.length - 1) * 1.1);
        people += boost;
        for (const s of lovedList) addSeed(s.ref, boost / lovedList.length);
      }
      let castHits = 0;
      for (const cid of candDetails.castIds.slice(0, 8)) {
        const lovedList = castToLoved.get(cid);
        if (!lovedList || lovedList.length === 0) continue;
        castHits += 1;
        const perCast = Math.min(0.6, 0.35 + (lovedList.length - 1) * 0.12);
        people += perCast;
        addSeed(lovedList[0]!.ref, perCast);
        if (castHits >= 4) break;
      }
    }

    // AI group suggestion boost.
    let ai = 0;
    let aiGroupName: string | null = null;
    if (acc.aiMatches.length > 0) {
      aiGroupName = acc.aiMatches[0]!.groupName;
      ai = 3.8 + Math.min(0.8, (acc.aiMatches.length - 1) * 0.4);
      // Attribute to the closest seed in the AI group by genre+language similarity.
      let bestSeedRef = acc.aiMatches[0]!.seedRefs[0]!;
      let bestSeedSim = -1;
      for (const match of acc.aiMatches) {
        for (const sr of match.seedRefs) {
          const s = lovedByRef.get(sr);
          if (!s) continue;
          const sim =
            fastGenreJaccard(candGenreSet, seedGenreSet.get(sr)!) +
            (s.language && s.language === card.language ? 0.4 : 0) +
            (s.type === card.type ? 0.1 : 0);
          if (sim > bestSeedSim) {
            bestSeedSim = sim;
            bestSeedRef = sr;
          }
        }
      }
      addSeed(bestSeedRef, 2.2);
    }

    // Shared cached vibes (never calls AI).
    let vibe = 0;
    const candVibes = input.getCachedVibes?.(card.type, card.id) ?? null;
    if (candVibes) {
      let bestVS = 0;
      let bestSeedRef: string | null = null;
      let topSum = 0;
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
      for (const v of sims.slice(0, 3)) topSum += v;
      vibe = Math.min(2.4, bestVS * 1.3 + topSum * 0.35);
      if (bestSeedRef && bestVS >= 0.4) addSeed(bestSeedRef, bestVS * 1.1);
    }

    // Genre combination affinity (best matching seeds, IDF-weighted Jaccard).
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
    let genre = avgTopGenre * 1.45;
    if (input.explicitGenres && card.genreIds.some((g) => input.explicitGenres!.has(g))) {
      genre += 1.0;
    }

    // Language affinity as learned share (never penalizes a great rec in another language).
    const share = card.language ? (languageShare.get(card.language) ?? 0) : 0;
    let language = Math.sqrt(share) * 1.25;
    if (input.explicitLanguages && card.language && input.explicitLanguages.has(card.language)) {
      language = Math.max(language, 1.4);
    }

    // Quality as a gentle tie-breaker only.
    const r = card.rating ?? 6.5;
    const voteTrust = card.votes >= 50 ? 1 : card.votes >= 20 ? 0.7 : 0.4;
    const quality = (Math.min(9.5, Math.max(5.5, r)) - 6.5) * 0.42 * voteTrust;

    // Slight penalty for compilation/trilogy entries of an already-loved franchise
    // (e.g. "The Godfather Trilogy: 1901-1980").
    const isLovedCompilation =
      lovedFranchises.has(candFk) && /\b(trilogy|anthology|collection|complete)\b/i.test(card.title);
    const compilationPenalty = isLovedCompilation ? 20 : 0;

    // Dislike near-neighbour penalty (NOT global language/genre penalty!).
    let dislike = 0;
    const d1 = dislikeRec1.get(acc.ref) ?? 0;
    const d2 = dislikeRec2.get(acc.ref) ?? 0;
    const ds = dislikeSim.get(acc.ref) ?? 0;
    if (d1 > 0) dislike += Math.min(5.0, d1 * 3.0);
    if (d2 > 0) dislike += Math.min(3.5, d2 * 2.0);
    if (ds > 0) dislike += Math.min(2.2, ds * 1.5);
    if (candVibes) {
      let maxDisVibe = 0;
      for (const d of disliked) {
        if (!d.vibes) continue;
        const sim = vibeSimilarity(candVibes, d.vibes);
        if (sim > maxDisVibe) maxDisVibe = sim;
      }
      if (maxDisVibe >= 0.6) dislike += maxDisVibe * 1.8;
    }
    if (candDetails) {
      for (const pid of candDetails.directorIds) {
        const disCount = directorToDislikedCount.get(pid) ?? 0;
        const loveCount = directorToLoved.get(pid)?.length ?? 0;
        if (disCount > loveCount) {
          dislike += Math.min(2.6, (disCount - loveCount) * 1.6);
        }
      }
    }

    // Dislike kind cluster suppression (e.g. 2+ disliked anime & 0 loved anime).
    const cluster = clusterPenaltyForCard(card, candDetails?.keywords ?? [], dislikeClusters);

    const score = multiSeed + vibe + people + genre + language + ai + quality - dislike - cluster - compilationPenalty;

    // Pick best `because` loved title (strongest contributing loved seed).
    let bestBecauseRef: string | null = null;
    let bestBecauseWeight = 0;
    for (const [seedRef, w] of perSeedScore) {
      if (w > bestBecauseWeight) {
        bestBecauseWeight = w;
        bestBecauseRef = seedRef;
      }
    }
    const becauseSeed = bestBecauseRef ? lovedByRef.get(bestBecauseRef) : null;
    const because: BecauseRef | null = becauseSeed
      ? { type: becauseSeed.type, id: becauseSeed.id, title: becauseSeed.title }
      : null;

    // Assign to taste group (from best contributing seed, else closest seed by genre+lang).
    let groupId = bestBecauseRef ? seedToGroupId.get(bestBecauseRef) : undefined;
    if (!groupId) {
      const closestSeed = genreSims[0]?.ref;
      groupId = (closestSeed ? seedToGroupId.get(closestSeed) : undefined) ?? groups[0]!.id;
    }

    // A "discovery" pick still touches at least one taste group, while being less obvious
    // (single seed / director / AI / lower votes / not a mega-sequel of a loved franchise).
    const fk = franchiseKeyFor(card.title);
    const touchesGroup =
      totalSeedCount >= 1 || acc.directorMatches.length > 0 || acc.aiMatches.length > 0;
    const isDiscoveryCandidate =
      touchesGroup &&
      !lovedFranchises.has(fk) &&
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
      franchiseKey: fk,
      isDiscoveryCandidate,
      dislikePenalty: dislike,
      clusterPenalty: cluster,
      signals: { multiSeed, vibe, people, genre, language, ai, quality, dislike, cluster },
    });
  }

  ranked.sort((a, b) => b.score - a.score || (b.card.rating ?? 0) - (a.card.rating ?? 0) || a.card.id - b.card.id);
  return { ranked, groups, languageShare, tvRatio };
}

export type SelectOptions = {
  section: 'galaxy' | 'vault';
  limit: number;
  tvRatio: number;
  groups: readonly TasteGroup[];
  alreadyTaken?: ReadonlySet<string>;
  category?: { genreId?: number | null; mood?: Mood | null; vibe?: VibeId | null };
  getCachedVibes?: (type: MediaType, id: number) => TitleVibes | null;
  cutoffYear: number;
  maxPerFranchise?: number;
  /** Optional refs to deprioritize (shown previously in fresh rounds), oldest first. */
  recycleRefs?: readonly string[];
  /** Explicit override for vault minimum taste score. */
  vaultMinScore?: number;
};

function matchesCategory(
  card: TitleCard,
  category: SelectOptions['category'],
  getCachedVibes?: SelectOptions['getCachedVibes'],
): boolean {
  if (!category) return true;
  if (category.genreId != null) {
    const ids = genreIdsForType(category.genreId, card.type);
    if (!ids || !card.genreIds.some((g) => ids.includes(g))) return false;
  }
  if (category.mood && moodFor(card.genreIds) !== category.mood) return false;
  if (category.vibe && getCachedVibes) {
    const tag = getCachedVibes(card.type, card.id);
    if (tag && tag.lead !== category.vibe && !tag.supporting.some((s) => s.id === category.vibe && s.strength >= 0.5)) {
      return false;
    }
  }
  return true;
}

function isNearDuplicate(a: RankedCandidate, picked: readonly RankedCandidate[]): boolean {
  const normTitle = normalizeTitleText(a.card.title);
  for (const p of picked) {
    if (p.ref === a.ref) return true;
    if (normalizeTitleText(p.card.title) === normTitle && p.card.type === a.card.type) return true;
    if (p.franchiseKey === a.franchiseKey && p.card.year && p.card.year === a.card.year) return true;
  }
  return false;
}

/**
 * Largest-remainder (Hamilton) allocation so every taste group gets slots
 * proportional to its size in the user's loved titles.
 */
function allocateGroupQuotas(groups: readonly TasteGroup[], totalSlots: number): Map<string, number> {
  const quotas = new Map<string, number>();
  if (groups.length === 0 || totalSlots <= 0) return quotas;
  const totalSeeds = groups.reduce((s, g) => s + g.seedRefs.length, 0);
  if (totalSeeds === 0) return quotas;

  const raw = groups.map((g) => {
    const exact = (g.seedRefs.length / totalSeeds) * totalSlots;
    return { id: g.id, floor: Math.floor(exact), frac: exact - Math.floor(exact) };
  });
  let used = 0;
  for (const r of raw) {
    // Guarantee at least 1 slot for every group if we have enough total slots.
    const val = totalSlots >= groups.length ? Math.max(1, r.floor) : r.floor;
    quotas.set(r.id, val);
    used += val;
  }
  if (used > totalSlots) {
    // Trim from largest allocations first.
    const sorted = [...raw].sort((a, b) => (quotas.get(b.id) ?? 0) - (quotas.get(a.id) ?? 0));
    let i = 0;
    while (used > totalSlots && i < sorted.length * 4) {
      const id = sorted[i % sorted.length]!.id;
      const cur = quotas.get(id) ?? 0;
      if (cur > 1) {
        quotas.set(id, cur - 1);
        used -= 1;
      }
      i += 1;
    }
  } else if (used < totalSlots) {
    const sorted = [...raw].sort((a, b) => b.frac - a.frac);
    let i = 0;
    while (used < totalSlots) {
      const id = sorted[i % sorted.length]!.id;
      quotas.set(id, (quotas.get(id) ?? 0) + 1);
      used += 1;
      i += 1;
    }
  }
  return quotas;
}

export function selectFromRanked(
  ranked: readonly RankedCandidate[],
  opts: SelectOptions,
): { items: HomeTitle[]; picked: RankedCandidate[]; recycled: boolean } {
  const maxPerFranchise = opts.maxPerFranchise ?? 2;
  const taken = new Set<string>(opts.alreadyTaken ?? []);
  const recycleIndex = new Map<string, number>();
  opts.recycleRefs?.forEach((ref, i) => {
    if (!recycleIndex.has(ref)) recycleIndex.set(ref, i);
  });

  // Separate unshown vs recycled (oldest recycled first).
  const filtered = ranked.filter((c) => {
    if (taken.has(c.ref)) return false;
    if (!c.card.posterUrl) return false;
    if (c.card.rating === null) return false;
    if (opts.section === 'vault' && isChildrensAnimatedTitle(c.card)) return false;
    if (!matchesCategory(c.card, opts.category, opts.getCachedVibes)) return false;
    return true;
  });

  const primaryPool = filtered.filter((c) => !recycleIndex.has(c.ref));
  const recycledPool = filtered
    .filter((c) => recycleIndex.has(c.ref))
    .sort((a, b) => recycleIndex.get(a.ref)! - recycleIndex.get(b.ref)!);

  const picked: RankedCandidate[] = [];
  const pickedRefs = new Set<string>();
  const franchiseCounts = new Map<string, number>();
  const groupCounts = new Map<string, number>();
  const typeCounts: Record<MediaType, number> = { movie: 0, tv: 0 };

  const tvTarget =
    opts.groups.length > 0
      ? Math.round(
          opts.limit *
            (opts.tvRatio > 0 && opts.tvRatio < 1
              ? Math.min(0.75, Math.max(0.2, opts.tvRatio))
              : opts.tvRatio),
        )
      : Math.round(opts.limit * 0.4);
  const movieTarget = opts.limit - tvTarget;

  const canPick = (
    c: RankedCandidate,
    enforceFranchise: boolean,
    enforceType: boolean,
    enforceGroupCap: boolean,
    groupQuotas: Map<string, number>,
  ): boolean => {
    if (pickedRefs.has(c.ref)) return false;
    if (isNearDuplicate(c, picked)) return false;
    if (enforceFranchise && (franchiseCounts.get(c.franchiseKey) ?? 0) >= maxPerFranchise) return false;
    if (enforceType) {
      const cap = c.card.type === 'tv' ? tvTarget : movieTarget;
      if (typeCounts[c.card.type] >= cap) return false;
    }
    if (enforceGroupCap) {
      const q = groupQuotas.get(c.groupId) ?? 1;
      if ((groupCounts.get(c.groupId) ?? 0) >= q) return false;
    }
    return true;
  };

  const commit = (c: RankedCandidate) => {
    picked.push(c);
    pickedRefs.add(c.ref);
    franchiseCounts.set(c.franchiseKey, (franchiseCounts.get(c.franchiseKey) ?? 0) + 1);
    groupCounts.set(c.groupId, (groupCounts.get(c.groupId) ?? 0) + 1);
    typeCounts[c.card.type] += 1;
  };

  const runSelectionOnPool = (poolItems: readonly RankedCandidate[]) => {
    if (picked.length >= opts.limit || poolItems.length === 0) return;

    if (opts.section === 'vault') {
      // VAULT: fits the taste AND few votes. Relax the vote limits BEFORE relaxing the taste!
      const topScore = Math.max(...poolItems.map((c) => c.score), 0);
      const tightTasteFloor =
        opts.vaultMinScore ?? Math.max(2.0, Math.min(3.5, topScore * 0.35));
      const mediumTasteFloor = Math.max(1.0, tightTasteFloor * 0.6);

      const releasedOk = (c: RankedCandidate) =>
        c.card.year === null || !/^\d{4}$/.test(c.card.year) ? true : Number(c.card.year) <= opts.cutoffYear;

      const stages: Array<{
        minRating: number;
        hiMax: number;
        hiMin: number;
        otherMax: number;
        otherMin: number;
        minScore: number;
        requireYear: boolean;
      }> = [
        // Stage 1: strict vault vote limits + strong taste fit
        { minRating: 7.2, hiMin: 40, hiMax: 250, otherMin: 120, otherMax: 1200, minScore: tightTasteFloor, requireYear: true },
        // Stage 2: widen vote limits, KEEP strong taste fit
        { minRating: 7.0, hiMin: 20, hiMax: 900, otherMin: 50, otherMax: 3500, minScore: tightTasteFloor, requireYear: true },
        // Stage 3: widen vote limits further (still underrated-ish), KEEP strong taste fit
        { minRating: 6.8, hiMin: 10, hiMax: 2500, otherMin: 20, otherMax: 8000, minScore: tightTasteFloor, requireYear: false },
        // Stage 4: slightly relax taste floor inside wide vote range
        { minRating: 6.8, hiMin: 10, hiMax: 2500, otherMin: 20, otherMax: 8000, minScore: mediumTasteFloor, requireYear: false },
        // Stage 5: any positive-taste older/good title before giving up
        { minRating: 6.5, hiMin: 1, hiMax: 15000, otherMin: 1, otherMax: 20000, minScore: 0.2, requireYear: false },
      ];

      const groupQuotas = allocateGroupQuotas(opts.groups, opts.limit);
      for (const stage of stages) {
        if (picked.length >= opts.limit) break;
        const eligible = poolItems.filter((c) => {
          if (pickedRefs.has(c.ref)) return false;
          if (c.score < stage.minScore) return false;
          if ((c.card.rating ?? 0) < stage.minRating) return false;
          if (c.clusterPenalty >= 3.0) return false;
          if (stage.requireYear && !releasedOk(c)) return false;
          const isHi = c.card.language === 'hi';
          const minV = isHi ? stage.hiMin : stage.otherMin;
          const maxV = isHi ? stage.hiMax : stage.otherMax;
          return c.card.votes >= minV && c.card.votes <= maxV;
        });

        // Pass A: respect group quotas + franchise cap + type target
        for (const c of eligible) {
          if (picked.length >= opts.limit) break;
          if (canPick(c, true, true, true, groupQuotas)) commit(c);
        }
        // Pass B: respect franchise cap + relax type/group quotas
        for (const c of eligible) {
          if (picked.length >= opts.limit) break;
          if (canPick(c, true, false, false, groupQuotas)) commit(c);
        }
      }
      return;
    }

    // GALAXY: proportional to taste groups, film/series ratio matching user,
    // franchise cap <= 2, ~10% discovery that still touches a taste group.
    // Disallow future/unreleased compilations or low-quality filler in the primary Galaxy pass.
    const isStrongGalaxyQuality = (c: RankedCandidate) => {
      if (c.clusterPenalty >= 3.0 || c.score <= 0) return false;
      const r = c.card.rating ?? 0;
      const v = c.card.votes;
      const isHi = c.card.language === 'hi';
      if (r < 7.0) return false;
      if (isHi) return v >= 35;
      if (c.card.language === 'en') return v >= 350 || (r >= 7.5 && v >= 150);
      return v >= 120;
    };
    const eligible = poolItems.filter(isStrongGalaxyQuality);
    const fallbackEligible = poolItems.filter(
      (c) => (c.card.rating ?? 0) >= 6.8 && c.clusterPenalty < 3.0 && c.score > 0,
    );

    const discoveryReserve = Math.max(0, Math.min(Math.round(opts.limit * 0.1), 3));
    const coreTarget = opts.limit - discoveryReserve;
    const groupQuotas = allocateGroupQuotas(opts.groups, coreTarget);

    // Core Pass 1: group quotas + type quota + franchise cap.
    for (const c of eligible) {
      if (picked.length >= coreTarget) break;
      if (canPick(c, true, true, true, groupQuotas)) commit(c);
    }
    // Core Pass 2: group quotas + franchise cap (relax type quota if one type is thin).
    for (const c of eligible) {
      if (picked.length >= coreTarget) break;
      if (canPick(c, true, false, true, groupQuotas)) commit(c);
    }
    // Core Pass 3: type quota + franchise cap (relax group quota).
    for (const c of eligible) {
      if (picked.length >= coreTarget) break;
      if (canPick(c, true, true, false, groupQuotas)) commit(c);
    }
    // Discovery reserve (~10%): strong picks that STILL touch at least one taste group.
    const discoveryCandidates = eligible.filter((c) => c.isDiscoveryCandidate);
    for (const c of discoveryCandidates) {
      if (picked.length >= opts.limit) break;
      if (canPick(c, true, true, false, groupQuotas)) commit(c);
    }
    for (const c of discoveryCandidates) {
      if (picked.length >= opts.limit) break;
      if (canPick(c, true, false, false, groupQuotas)) commit(c);
    }
    // Final fill passes if still short.
    for (const c of eligible) {
      if (picked.length >= opts.limit) break;
      if (canPick(c, true, false, false, groupQuotas)) commit(c);
    }
    for (const c of fallbackEligible) {
      if (picked.length >= opts.limit) break;
      if (canPick(c, true, false, false, groupQuotas)) commit(c);
    }
    for (const c of poolItems) {
      if (picked.length >= opts.limit) break;
      if (c.clusterPenalty >= 3.0 || c.score <= 0) continue;
      if (canPick(c, false, false, false, groupQuotas)) commit(c);
    }
  };

  runSelectionOnPool(primaryPool);
  const usedPrimaryCount = picked.length;
  if (picked.length < opts.limit && recycledPool.length > 0) {
    runSelectionOnPool(recycledPool);
  }
  const recycled = picked.length > usedPrimaryCount;

  // Sort final galaxy picks gently so the top items stay prominent, while keeping variety interleaved.
  const items: HomeTitle[] = picked.map((c) => ({
    ...c.card,
    overview: '',
    mood: moodFor(c.card.genreIds),
    ignored: opts.section === 'vault' ? ignoredForVotes(c.card.votes, c.card.language) : null,
    because: c.because,
  }));

  return { items, picked, recycled };
}

export { vaultVoteRange };
