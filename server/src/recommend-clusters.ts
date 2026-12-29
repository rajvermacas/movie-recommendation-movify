import { normalizeTitleText } from './home-helpers.ts';
import type { AiTastePlan } from './recommend-ai.ts';
import type { MediaType, TitleCard } from './tools/tmdb.ts';
import type { TitleVibes } from './vibes.ts';
import type { ReasonTraits } from './reason.ts';

export type SeedProfile = {
  ref: string;
  type: MediaType;
  id: number;
  title: string;
  year: string | null;
  releaseDate?: string | null;
  language: string | null;
  genreIds: number[];
  genres: string[];
  castIds: number[];
  directorIds: number[];
  keywords: string[];
  runtimeMinutes?: number | null;
  vibes: TitleVibes | null;
  /** Interpreted user reason for disliking this seed, when available. */
  reasonTraits?: ReasonTraits | null;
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

export type DislikeClusterProfile = {
  /** Narrow (language, genre) clusters such as anime (`ja:16`), never whole genres. */
  langGenres: Set<string>;
  /** Specific (language, genreA, genreB) combinations with 3+ dislikes & 0 loves (or animation pairs with 2+). */
  langGenrePairs: Set<string>;
  /** Narrow anime/kids-animation style flags (never bans standalone genres globally). */
  suppressAnime: boolean;
  suppressKidsAnimation: boolean;
  /** Very specific keywords (multi-word or anime-specific) shared by 2+ dislikes and 0 loves. */
  keywords: Set<string>;
};

// Genres that are common across all titles carry less discriminative power.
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

export function genreWeight(g: number): number {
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

export function genreSetForCrossType(ids: readonly number[]): Set<number> {
  const out = new Set<number>();
  for (const id of ids) {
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

export function fastGenreJaccard(aSet: ReadonlySet<number>, bSet: ReadonlySet<number>): number {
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
}

export function weightedGenreJaccard(aIds: readonly number[], bIds: readonly number[]): number {
  return fastGenreJaccard(genreSetForCrossType(aIds), genreSetForCrossType(bIds));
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

// Generic plot keywords that must NEVER trigger dislike cluster suppression on their own.
const BROAD_KEYWORDS = new Set([
  'based on novel',
  'based on novel or book',
  'based on true story',
  'based on comic',
  'based on manga',
  'murder',
  'death',
  'revenge',
  'love',
  'friendship',
  'family',
  'police',
  'detective',
  'crime',
  'thriller',
  'violence',
  'gun',
  'fight',
  'superhero',
  'war',
  'drama',
  'comedy',
  'woman director',
  'aftercreditsstinger',
  'duringcreditsstinger',
  'sequel',
  'remake',
  'new york city',
  'london',
  'los angeles',
  'india',
  'bollywood',
  'flashback',
  'coming of age',
  'teenager',
  'high school',
]);

/**
 * Computes narrow dislike clusters (Finding 2):
 * - NEVER bans a standalone genre (e.g. Horror) across all types/languages.
 * - NEVER suppresses broad plot keywords (e.g. "murder", "based on novel").
 * - Strongly lowers clear narrow kinds with multiple dislikes and zero loves,
 *   such as anime (`ja` + Animation `16`) or kids animation (`10762` + `16`).
 * - All penalties returned by `clusterPenaltyForCard` are SOFT scoring penalties,
 *   never hard exclusions.
 */
export function buildDislikeClusters(
  loved: readonly SeedProfile[],
  disliked: readonly SeedProfile[],
): DislikeClusterProfile {
  const out: DislikeClusterProfile = {
    langGenres: new Set(),
    langGenrePairs: new Set(),
    suppressAnime: false,
    suppressKidsAnimation: false,
    keywords: new Set(),
  };
  if (disliked.length < 2) return out;

  const isAnime = (s: Pick<SeedProfile, 'language' | 'genreIds'>) =>
    s.language === 'ja' && s.genreIds.includes(16);
  const isKidsAnim = (s: Pick<SeedProfile, 'genreIds'>) =>
    s.genreIds.includes(16) && (s.genreIds.includes(10762) || s.genreIds.includes(10751));

  if (disliked.filter(isAnime).length >= 2 && loved.filter(isAnime).length === 0) {
    out.suppressAnime = true;
    out.langGenres.add('ja:16');
  }
  if (disliked.filter(isKidsAnim).length >= 2 && loved.filter(isKidsAnim).length === 0) {
    out.suppressKidsAnimation = true;
  }

  const inc = (map: Map<string, number>, key: string) => {
    map.set(key, (map.get(key) ?? 0) + 1);
  };

  const lgDis = new Map<string, number>();
  const lgLove = new Map<string, number>();
  const lgpDis = new Map<string, number>();
  const lgpLove = new Map<string, number>();
  const kwDis = new Map<string, number>();
  const kwLove = new Map<string, number>();
  const loveLangCount = new Map<string, number>();

  for (const s of loved) {
    if (s.language) loveLangCount.set(s.language, (loveLangCount.get(s.language) ?? 0) + 1);
  }

  const collect = (
    items: readonly SeedProfile[],
    lg: Map<string, number>,
    lgp: Map<string, number>,
    kw: Map<string, number>,
  ) => {
    for (const s of items) {
      const gs = [...genreSetForCrossType(s.genreIds)].sort((a, b) => a - b);
      if (s.language) {
        for (const g of gs) inc(lg, `${s.language}:${g}`);
        if (gs.length >= 2) {
          for (let i = 0; i < gs.length; i += 1) {
            for (let j = i + 1; j < gs.length; j += 1) {
              inc(lgp, `${s.language}:${gs[i]}:${gs[j]}`);
            }
          }
        }
      }
      const seenKw = new Set<string>();
      for (const raw of s.keywords) {
        const k = raw.trim().toLowerCase();
        if (k.length < 4 || BROAD_KEYWORDS.has(k) || seenKw.has(k)) continue;
        seenKw.add(k);
        inc(kw, k);
      }
    }
  };

  collect(disliked, lgDis, lgpDis, kwDis);
  collect(loved, lgLove, lgpLove, kwLove);

  // Narrow (lang, genre) cluster: only when 3+ dislikes with 0 loves in that pair
  // AND the user does NOT love that language broadly — except ja:16 handled above.
  for (const [k, d] of lgDis) {
    const lang = k.split(':')[0]!;
    const loveInLang = loveLangCount.get(lang) ?? 0;
    if (d >= 3 && (lgLove.get(k) ?? 0) === 0 && loveInLang === 0) {
      out.langGenres.add(k);
    }
  }
  // Specific (lang, genreA, genreB) pair: 3+ dislikes and 0 loves (or 2+ when animation `16` is part of the pair).
  for (const [k, d] of lgpDis) {
    const hasAnim = k.split(':').includes('16');
    const minDis = hasAnim ? 2 : 3;
    if (d >= minDis && (lgpLove.get(k) ?? 0) === 0) {
      out.langGenrePairs.add(k);
    }
  }
  // Only very specific repeated keywords (3+ dislikes & 0 loves, or anime-specific keywords with 2+).
  for (const [k, d] of kwDis) {
    const isNarrowFormatKw = /\b(anime|shounen|shonen|seinen|isekai|mecha|hentai|yaoi)\b/.test(k);
    if ((isNarrowFormatKw && d >= 2 || d >= 3) && (kwLove.get(k) ?? 0) === 0) {
      out.keywords.add(k);
    }
  }

  return out;
}

export function clusterPenaltyForCard(
  card: Pick<TitleCard, 'type' | 'language' | 'genreIds'>,
  keywords: readonly string[],
  clusters: DislikeClusterProfile,
): number {
  let penalty = 0;

  // Strong lowering for clearly disliked narrow kinds (e.g. anime: ja + animation 16).
  if (clusters.suppressAnime && card.language === 'ja' && card.genreIds.includes(16)) {
    penalty += 9.5;
  }
  if (
    clusters.suppressKidsAnimation &&
    card.genreIds.includes(16) &&
    (card.genreIds.includes(10762) || card.genreIds.includes(10751))
  ) {
    penalty += 6.0;
  }

  const gs = [...genreSetForCrossType(card.genreIds)].sort((a, b) => a - b);
  if (card.language) {
    let lgHits = 0;
    for (const g of gs) {
      const key = `${card.language}:${g}`;
      if (key === 'ja:16' && clusters.suppressAnime) continue;
      if (clusters.langGenres.has(key)) lgHits += 1;
    }
    if (lgHits > 0) penalty += Math.min(4.0, lgHits * 2.0);

    if (gs.length >= 2) {
      let pairHits = 0;
      for (let i = 0; i < gs.length; i += 1) {
        for (let j = i + 1; j < gs.length; j += 1) {
          if (clusters.langGenrePairs.has(`${card.language}:${gs[i]}:${gs[j]}`)) pairHits += 1;
        }
      }
      if (pairHits > 0) penalty += Math.min(3.5, pairHits * 1.75);
    }
  }

  let kwHits = 0;
  for (const raw of keywords) {
    if (clusters.keywords.has(raw.trim().toLowerCase())) kwHits += 1;
  }
  if (kwHits > 0) penalty += Math.min(4.0, kwHits * 2.0);

  return penalty;
}

/**
 * Taste group clustering: prefers cached AI groups when they cover >= 50% of loved titles;
 * otherwise clusters deterministically by co-rec overlap, franchise, director, language,
 * genre combination, and cached vibes.
 */
export function buildTasteGroups(
  loved: readonly SeedProfile[],
  aiPlan: AiTastePlan | null,
): TasteGroup[] {
  if (loved.length === 0) return [];
  const lovedByRef = new Map(loved.map((s) => [s.ref, s]));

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
    let sharedRecs = 0;
    const smaller = ra.size <= rb.size ? ra : rb;
    const larger = ra.size <= rb.size ? rb : ra;
    for (const r of smaller) if (larger.has(r)) sharedRecs += 1;
    if (sharedRecs > 0) sim += Math.min(1.1, sharedRecs * 0.16);

    const sameFranchise = franchiseKeyFor(a.title) === franchiseKeyFor(b.title);
    const sameDirector = a.directorIds.some((d) => b.directorIds.includes(d));
    if (sameFranchise) sim += 2.0;
    if (sameDirector) sim += 1.2;

    if (a.language && b.language) {
      if (a.language === b.language) sim += 0.65;
      else if (!sameFranchise && !sameDirector && (a.language === 'hi' || b.language === 'hi')) sim -= 0.75;
    }
    sim += weightedGenreJaccard(a.genreIds, b.genreIds) * 0.95;
    if (a.type === b.type) sim += 0.25;
    if (a.vibes && b.vibes) sim += vibeSimilarity(a.vibes, b.vibes) * 0.7;
    return sim;
  };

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
