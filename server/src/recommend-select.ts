import {
  genreIdsForType,
  ignoredForVotes,
  isChildrensAnimatedTitle,
  moodFor,
  normalizeTitleText,
  vaultVoteRange,
} from './home-helpers.ts';
import type { HomeTitle, Mood } from './home-helpers.ts';
import type { TasteGroup } from './recommend-clusters.ts';
import type { RankedCandidate } from './recommend-score.ts';
import type { MediaType, TitleCard } from './tools/tmdb.ts';
import type { TitleVibes, VibeId } from './vibes.ts';

export type SelectOptions = {
  section: 'galaxy' | 'vault';
  limit: number;
  tvRatio: number;
  groups: readonly TasteGroup[];
  alreadyTaken?: ReadonlySet<string>;
  category?: { genreId?: number | null; mood?: Mood | null; vibe?: VibeId | null };
  getCachedVibes?: (type: MediaType, id: number) => TitleVibes | null;
  /** Tags confirmed by tagging this request (checked before the cache). */
  confirmedVibes?: ReadonlyMap<string, TitleVibes>;
  cutoffYear: number;
  /** ISO YYYY-MM-DD today; titles releasing after today are never shown (Finding 5). */
  todayIso?: string;
  maxPerFranchise?: number;
  recycleRefs?: readonly string[];
  vaultMinScore?: number;
};

/**
 * Strict released-yet check (Finding 5):
 * Uses full ISO releaseDate (`YYYY-MM-DD <= todayIso`) when available;
 * falls back to release year (`year <= currentYear`). Missing date/year is
 * treated as NOT released yet so TBA/unreleased entries never appear.
 */
export function isTitleReleased(
  card: Pick<TitleCard, 'year' | 'releaseDate'>,
  todayIso: string,
): boolean {
  const rd = card.releaseDate?.trim();
  if (rd && /^\d{4}-\d{2}-\d{2}$/.test(rd)) {
    return rd <= todayIso;
  }
  const y = card.year?.trim();
  if (!y || !/^\d{4}$/.test(y)) return false;
  return Number(y) <= Number(todayIso.slice(0, 4));
}

export function vibeFitOf(tag: TitleVibes | null | undefined, vibe: VibeId): number {
  if (!tag) return 0;
  if (tag.lead === vibe) return 2;
  if (tag.supporting.some((s) => s.id === vibe && s.strength >= 0.5)) return 1;
  return 0;
}

function matchesCategory(
  card: TitleCard,
  category: SelectOptions['category'],
  getCachedVibes?: SelectOptions['getCachedVibes'],
  confirmedVibes?: ReadonlyMap<string, TitleVibes>,
): boolean {
  if (!category) return true;
  if (category.genreId != null) {
    const ids = genreIdsForType(category.genreId, card.type);
    if (!ids || !card.genreIds.some((g) => ids.includes(g))) return false;
  }
  if (category.mood && moodFor(card.genreIds) !== category.mood) return false;
  if (category.vibe) {
    // Unknown is NOT a match: only a real tag containing this vibe passes.
    const tag = confirmedVibes?.get(`${card.type}:${card.id}`) ?? getCachedVibes?.(card.type, card.id);
    if (vibeFitOf(tag, category.vibe) === 0) return false;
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
    const val = totalSlots >= groups.length ? Math.max(1, r.floor) : r.floor;
    quotas.set(r.id, val);
    used += val;
  }
  if (used > totalSlots) {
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
  const todayIso = opts.todayIso ?? new Date().toISOString().slice(0, 10);
  const taken = new Set<string>(opts.alreadyTaken ?? []);
  const recycleIndex = new Map<string, number>();
  opts.recycleRefs?.forEach((ref, i) => {
    if (!recycleIndex.has(ref)) recycleIndex.set(ref, i);
  });

  // Released-yet is ALWAYS enforced for both Galaxy and Vault (Finding 5).
  // No hard `clusterPenalty >= 3.0` filter (Finding 2): soft penalties already sink disliked kinds.
  const filtered = ranked.filter((c) => {
    if (taken.has(c.ref)) return false;
    if (!c.card.posterUrl) return false;
    if (c.card.rating === null) return false;
    if (!isTitleReleased(c.card, todayIso)) return false;
    if (opts.section === 'vault' && isChildrensAnimatedTitle(c.card)) return false;
    if (!matchesCategory(c.card, opts.category, opts.getCachedVibes, opts.confirmedVibes)) return false;
    return true;
  });

  // Vibe-fit first (lead matches before supporting-only), taste score after.
  if (opts.category?.vibe) {
    const vibe = opts.category.vibe;
    const fit = (c: RankedCandidate) =>
      vibeFitOf(
        opts.confirmedVibes?.get(c.ref) ?? opts.getCachedVibes?.(c.card.type, c.card.id),
        vibe,
      );
    filtered.sort((a, b) => fit(b) - fit(a));
  }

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
      const topScore = Math.max(...poolItems.map((c) => c.score), 0);
      const tightTasteFloor =
        opts.vaultMinScore ?? Math.max(2.0, Math.min(4.0, topScore * 0.35));
      const mediumTasteFloor = Math.max(1.0, tightTasteFloor * 0.6);

      const releasedTwoYearsAgo = (c: RankedCandidate) =>
        c.card.year !== null && /^\d{4}$/.test(c.card.year) && Number(c.card.year) <= opts.cutoffYear;

      const stages: Array<{
        minRating: number;
        hiMax: number;
        hiMin: number;
        otherMax: number;
        otherMin: number;
        minScore: number;
        requireCutoff: boolean;
      }> = [
        { minRating: 7.2, hiMin: 40, hiMax: 250, otherMin: 120, otherMax: 1200, minScore: tightTasteFloor, requireCutoff: true },
        { minRating: 7.0, hiMin: 20, hiMax: 900, otherMin: 50, otherMax: 3500, minScore: tightTasteFloor, requireCutoff: true },
        { minRating: 6.8, hiMin: 10, hiMax: 2500, otherMin: 20, otherMax: 8000, minScore: tightTasteFloor, requireCutoff: false },
        { minRating: 6.8, hiMin: 10, hiMax: 2500, otherMin: 20, otherMax: 8000, minScore: mediumTasteFloor, requireCutoff: false },
        { minRating: 6.5, hiMin: 1, hiMax: 15000, otherMin: 1, otherMax: 20000, minScore: 0.2, requireCutoff: false },
      ];

      const groupQuotas = allocateGroupQuotas(opts.groups, opts.limit);
      for (const stage of stages) {
        if (picked.length >= opts.limit) break;
        const eligible = poolItems.filter((c) => {
          if (pickedRefs.has(c.ref)) return false;
          if (c.score < stage.minScore) return false;
          if ((c.card.rating ?? 0) < stage.minRating) return false;
          if (stage.requireCutoff && !releasedTwoYearsAgo(c)) return false;
          const isHi = c.card.language === 'hi';
          const minV = isHi ? stage.hiMin : stage.otherMin;
          const maxV = isHi ? stage.hiMax : stage.otherMax;
          return c.card.votes >= minV && c.card.votes <= maxV;
        });

        for (const c of eligible) {
          if (picked.length >= opts.limit) break;
          if (canPick(c, true, true, true, groupQuotas)) commit(c);
        }
        for (const c of eligible) {
          if (picked.length >= opts.limit) break;
          if (canPick(c, true, false, false, groupQuotas)) commit(c);
        }
      }
      return;
    }

    // Galaxy: require strong quality AND meaningful connection (prevents a single
    // weak edge or low-vote obscurity from surfacing weak picks).
    const isStrongGalaxyQuality = (c: RankedCandidate) => {
      if (c.score <= 0) return false;
      const r = c.card.rating ?? 0;
      const v = c.card.votes;
      const isHi = c.card.language === 'hi';
      if (r < 7.2) return false;
      if (isHi) return v >= 80 || (r >= 7.5 && v >= 50);
      if (c.card.language === 'en') return v >= 450 || (r >= 7.6 && v >= 200);
      return v >= 150;
    };
    const isSolidSupport = (c: RankedCandidate) =>
      c.signals.multiSeed >= 1.2 ||
      c.aiGroupName !== null ||
      c.signals.people >= 1.5 ||
      c.signals.vibe >= 1.0 ||
      c.signals.genre >= 1.6 ||
      (c.recSeedCount >= 1 && (c.card.rating ?? 0) >= 7.6);

    const eligible = poolItems.filter((c) => isStrongGalaxyQuality(c) && isSolidSupport(c));
    const secondaryEligible = poolItems.filter(isStrongGalaxyQuality);
    const fallbackEligible = poolItems.filter((c) => (c.card.rating ?? 0) >= 6.8 && c.score > 0);

    const discoveryReserve = Math.max(0, Math.min(Math.round(opts.limit * 0.1), 3));
    const coreTarget = opts.limit - discoveryReserve;
    const groupQuotas = allocateGroupQuotas(opts.groups, coreTarget);

    for (const c of eligible) {
      if (picked.length >= coreTarget) break;
      if (canPick(c, true, true, true, groupQuotas)) commit(c);
    }
    for (const c of eligible) {
      if (picked.length >= coreTarget) break;
      if (canPick(c, true, false, true, groupQuotas)) commit(c);
    }
    for (const c of eligible) {
      if (picked.length >= coreTarget) break;
      if (canPick(c, true, true, false, groupQuotas)) commit(c);
    }
    // Discovery reserve (~10%): strong picks that still touch at least one taste group.
    const discoveryCandidates = eligible.filter((c) => c.isDiscoveryCandidate);
    for (const c of discoveryCandidates) {
      if (picked.length >= opts.limit) break;
      if (canPick(c, true, true, false, groupQuotas)) commit(c);
    }
    for (const c of discoveryCandidates) {
      if (picked.length >= opts.limit) break;
      if (canPick(c, true, false, false, groupQuotas)) commit(c);
    }
    for (const c of eligible) {
      if (picked.length >= opts.limit) break;
      if (canPick(c, true, false, false, groupQuotas)) commit(c);
    }
    for (const c of secondaryEligible) {
      if (picked.length >= opts.limit) break;
      if (canPick(c, true, false, false, groupQuotas)) commit(c);
    }
    for (const c of fallbackEligible) {
      if (picked.length >= opts.limit) break;
      if (canPick(c, true, false, false, groupQuotas)) commit(c);
    }
    for (const c of poolItems) {
      if (picked.length >= opts.limit) break;
      if (c.score <= 0) continue;
      if (canPick(c, false, false, false, groupQuotas)) commit(c);
    }
  };

  runSelectionOnPool(primaryPool);
  const usedPrimaryCount = picked.length;
  if (picked.length < opts.limit && recycledPool.length > 0) {
    runSelectionOnPool(recycledPool);
  }
  const recycled = picked.length > usedPrimaryCount;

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
