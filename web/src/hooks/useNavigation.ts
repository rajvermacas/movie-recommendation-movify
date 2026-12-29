import { useCallback, useRef, useState } from 'react';
import type {
  MoodName,
  StageTitle,
  TitleDetailsResponse,
} from '../types';
import { titleKey } from '../types';
import { fetchFreshHome, fetchPerson, fetchSynopsis, fetchVibesBatch } from '../api';
import {
  formatCategoryLabel,
  hasActiveCategory,
  type BecauseRef,
  type CategoryFilter,
  type HomeTitleWithExtras,
  type TitleVibes,
} from '../categories';
import { inferMoodFromGenres, moodController, moodToTheme, resolveMoodName } from '../moods';
import { themeFor, withEra, type Theme } from '../themes';
import { getCachedVibes, requestSingleVibes, setCachedVibes } from '../vibeCache';
import { prefetchTitleDetails, requestTitleDetails } from '../titleCache';

const NEUTRAL_MOOD = { brightness: 0.5, warmth: 0.5, tension: 0.5, energy: 0.5, wonder: 0.5 };
const BRIGHT_MOOD = { brightness: 0.75, warmth: 0.65, tension: 0.15, energy: 0.7, wonder: 0.55 };
/** Light-hearted genres open on a light page: comedy, family, animation, kids, romance, music, reality, talk. */
const BRIGHT_GENRES = new Set([35, 10751, 16, 10762, 10749, 10402, 10764, 10767]);

function themeForTitle(
  vibes: TitleVibes | null | undefined,
  genreIds: readonly number[],
  year?: string | null,
): Theme {
  return withEra(
    themeFor({
      vibe: vibes && typeof vibes.lead === 'string'
        ? { lead: vibes.lead, supporting: vibes.supporting || [], mood: vibes.mood }
        : null,
      genreIds: genreIds || [],
      mood: vibes?.mood,
    }),
    year ?? null,
  );
}

function themeForCategory(filter: CategoryFilter): Theme {
  if (filter.vibeId) {
    const t = themeFor({
      vibe: { lead: filter.vibeId, supporting: [] },
      genreIds: filter.genreId != null ? [filter.genreId] : [],
    });
    return filter.vibeId === 'retro-80s' ? withEra(t, '1985') : t;
  }
  if (filter.genreId != null) {
    return themeFor({
      vibe: null,
      genreIds: [filter.genreId],
      mood: BRIGHT_GENRES.has(filter.genreId) ? BRIGHT_MOOD : NEUTRAL_MOOD,
    });
  }
  if (filter.mood) {
    return moodToTheme(filter.mood);
  }
  return moodToTheme('daylight');
}

export type SubsetMode =
  | { kind: 'none' }
  | { kind: 'chat'; label: string; titles: StageTitle[] }
  | { kind: 'person'; stack: PersonFrame[] }
  | { kind: 'category'; stack: CategoryFrame[] };

export type PersonFrame = {
  id: number;
  name: string;
  role: string;
  titles: StageTitle[];
  originItem: StageTitle | null;
  prevSubset: SubsetMode;
  theme?: Theme | null;
};

export type CategoryFrame = {
  filter: CategoryFilter;
  label: string;
  view: 'galaxy' | 'vault';
  round: number;
  relaxed: boolean;
  recycled: boolean;
  shownRefs: string[];
  titles: StageTitle[];
  originItem: StageTitle | null;
  prevSubset: SubsetMode;
  paletteMood: MoodName;
  theme: Theme;
};

type TitleDetailsWithVibes = TitleDetailsResponse & {
  vibes?: TitleVibes | null;
};

type Params = {
  setMood: (m: MoodName) => void;
  closeChatOnMobile: () => void;
  focusStage: () => void;
  onCaptureBecause?: (items: readonly HomeTitleWithExtras[]) => void;
  onCategoryWave?: () => void;
};

const SPIN_EXCLUDE_CAP_CAT = 120;

function homeTitleToStageForCategory(item: HomeTitleWithExtras): StageTitle {
  return {
    key: titleKey(item.type, item.id),
    id: item.id,
    type: item.type,
    title: item.title,
    year: item.year,
    overview: '',
    posterUrl: item.posterUrl,
    rating: item.rating,
    votes: item.votes,
    mood: inferMoodFromGenres(item.genreIds),
    ignored: item.ignored,
  };
}

function getRestingMood(subset: SubsetMode): MoodName {
  if (subset.kind === 'category' && subset.stack.length > 0) {
    return subset.stack[subset.stack.length - 1].paletteMood;
  }
  if (subset.kind === 'person' && subset.stack.length > 0) {
    const t = subset.stack[subset.stack.length - 1].theme;
    return t ? (resolveMoodName(t.mood) ?? 'daylight') : 'daylight';
  }
  return 'daylight';
}

function restoreRestingTheme(subset: SubsetMode, setMood: (m: MoodName) => void): void {
  if (subset.kind === 'category' && subset.stack.length > 0) {
    const top = subset.stack[subset.stack.length - 1];
    moodController.setTheme(top.theme);
    return;
  }
  if (subset.kind === 'person' && subset.stack.length > 0) {
    const top = subset.stack[subset.stack.length - 1];
    if (top.theme) {
      moodController.setTheme(top.theme);
      return;
    }
  }
  setMood(getRestingMood(subset));
}

export function useNavigation({
  setMood,
  closeChatOnMobile,
  focusStage,
  onCaptureBecause,
  onCategoryWave,
}: Params) {
  const [activeView, setActiveView] = useState<'galaxy' | 'vault'>('galaxy');
  const [subset, setSubset] = useState<SubsetMode>({ kind: 'none' });
  const [subsetFocusToken, setSubsetFocusToken] = useState(0);

  const [selectedItem, setSelectedItem] = useState<StageTitle | null>(null);
  const [selectedDetails, setSelectedDetails] = useState<TitleDetailsResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [synopsis, setSynopsis] = useState<string | null>(null);
  const [synopsisLoading, setSynopsisLoading] = useState(false);
  const [synopsisError, setSynopsisError] = useState<string | null>(null);

  const [personLoading, setPersonLoading] = useState(false);
  const [personError, setPersonError] = useState<string | null>(null);
  const [categoryLoading, setCategoryLoading] = useState(false);
  const [categoryError, setCategoryError] = useState<string | null>(null);

  const detailReqRef = useRef<AbortController | null>(null);
  const detailSeqRef = useRef(0);
  const synopsisReqRef = useRef<AbortController | null>(null);
  const synopsisSeqRef = useRef(0);
  const personReqRef = useRef<AbortController | null>(null);
  const personVibeReqRef = useRef<AbortController | null>(null);
  const personSeqRef = useRef(0);
  const categoryReqRef = useRef<AbortController | null>(null);
  const categorySeqRef = useRef(0);
  const lastCategoryReqRef = useRef<{ filter: CategoryFilter; combine: boolean } | null>(null);
  const detailScrollRef = useRef<HTMLDivElement | null>(null);
  const selectedItemRef = useRef<StageTitle | null>(null);
  selectedItemRef.current = selectedItem;
  const subsetRef = useRef<SubsetMode>(subset);
  subsetRef.current = subset;
  const activeViewRef = useRef<'galaxy' | 'vault'>(activeView);
  activeViewRef.current = activeView;

  const loadSynopsisFor = useCallback(async (item: StageTitle) => {
    const sCtrl = new AbortController();
    synopsisReqRef.current = sCtrl;
    const sSeq = ++synopsisSeqRef.current;
    setSynopsisLoading(true);
    setSynopsisError(null);
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      sCtrl.abort();
    }, 15_000);
    try {
      const sRes = await fetchSynopsis(item.type, item.id, sCtrl.signal);
      if (sCtrl.signal.aborted || sSeq !== synopsisSeqRef.current) return;
      setSynopsis(sRes.synopsis);
    } catch (sErr) {
      if (sSeq !== synopsisSeqRef.current) return;
      if (!timedOut && (sErr as Error)?.name === 'AbortError') return;
      setSynopsisError(
        timedOut
          ? 'Could not load the summary.'
          : sErr instanceof Error
            ? sErr.message
            : 'Could not load description.',
      );
    } finally {
      window.clearTimeout(timer);
      if (sSeq === synopsisSeqRef.current) setSynopsisLoading(false);
    }
  }, []);

  const retrySynopsis = useCallback(() => {
    const item = selectedItemRef.current;
    if (item) void loadSynopsisFor(item);
  }, [loadSynopsisFor]);

  const prefetchTitle = useCallback((item: StageTitle) => {
    void prefetchTitleDetails(item.type, item.id).catch(() => undefined);
  }, []);

  const cancelPendingPerson = useCallback(() => {
    personReqRef.current?.abort();
    personReqRef.current = null;
    personVibeReqRef.current?.abort();
    personVibeReqRef.current = null;
    personSeqRef.current += 1;
    setPersonLoading(false);
    categoryReqRef.current?.abort();
    categoryReqRef.current = null;
    categorySeqRef.current += 1;
    setCategoryLoading(false);
  }, []);

  const loadTitle = useCallback(
    async (item: StageTitle) => {
      detailReqRef.current?.abort();
      synopsisReqRef.current?.abort();
      // Invalidate any synopsis still in flight for the previous title so its
      // late answer can never overwrite the new title's About section.
      synopsisSeqRef.current += 1;
      const ctrl = new AbortController();
      detailReqRef.current = ctrl;
      const reqSeq = ++detailSeqRef.current;

      setSelectedItem(item);
      setSelectedDetails(null);
      setDetailLoading(true);
      setDetailError(null);
      setSynopsis(null);
      setSynopsisLoading(false);
      setSynopsisError(null);
      setMood(item.mood);
      closeChatOnMobile();

      if (detailScrollRef.current) {
        detailScrollRef.current.scrollTop = 0;
      }

      try {
        const details = (await requestTitleDetails(item.type, item.id, true)) as TitleDetailsWithVibes;
        if (ctrl.signal.aborted || reqSeq !== detailSeqRef.current) return;
        setSelectedDetails(details);
        if (details.vibes) {
          setCachedVibes(item.key, details.vibes);
        } else if (!getCachedVibes(item.key)) {
          requestSingleVibes(item.key);
        }
        const effectiveVibe = details.vibes ?? getCachedVibes(item.key);
        const titleTheme = themeForTitle(effectiveVibe, details.genreIds, details.year ?? item.year);
        const serverMood = resolveMoodName(titleTheme.mood) ?? inferMoodFromGenres(details.genreIds);
        moodController.setTheme(titleTheme);
        setSelectedItem((prev) =>
          prev && prev.key === item.key
            ? {
                ...prev,
                title: details.title,
                year: details.year,
                overview: '',
                posterUrl: details.posterUrl ?? prev.posterUrl,
                mood: serverMood,
              }
            : prev,
        );

        // Spoiler-free synopsis handling (Part C). Never prefetched; fetched
        // only after the title itself is open (or via its section Retry).
        if (typeof details.synopsis === 'string' && details.synopsis.trim()) {
          setSynopsis(details.synopsis);
          setSynopsisLoading(false);
        } else {
          await loadSynopsisFor(item);
        }
      } catch (err) {
        if (ctrl.signal.aborted) return;
        if (reqSeq !== detailSeqRef.current) return;
        setDetailError(err instanceof Error ? err.message : 'Could not load title details.');
      } finally {
        if (reqSeq === detailSeqRef.current && !ctrl.signal.aborted) {
          setDetailLoading(false);
        }
      }
    },
    [closeChatOnMobile, loadSynopsisFor, setMood],
  );

  const closeDetail = useCallback(() => {
    detailReqRef.current?.abort();
    synopsisReqRef.current?.abort();
    detailSeqRef.current += 1;
    synopsisSeqRef.current += 1;
    setSelectedItem(null);
    setSelectedDetails(null);
    setDetailError(null);
    setSynopsis(null);
    setSynopsisLoading(false);
    setSynopsisError(null);
    restoreRestingTheme(subsetRef.current, setMood);
    focusStage();
  }, [focusStage, setMood]);

  const handleSelectCategory = useCallback(
    async (
      incoming: CategoryFilter,
      opts?: { combine?: boolean; replaceTop?: boolean },
    ) => {
      const combine = Boolean(opts?.combine);
      const replaceTop = Boolean(opts?.replaceTop);
      const currentSubset = subsetRef.current;
      const topCategory =
        currentSubset.kind === 'category' && currentSubset.stack.length > 0
          ? currentSubset.stack[currentSubset.stack.length - 1]
          : null;

      let mergedFilter: CategoryFilter = { ...incoming };
      if (combine && topCategory) {
        const base = topCategory.filter;
        const hasIncomingGenre = incoming.genreId != null;
        const hasIncomingVibe = Boolean(incoming.vibeId);
        const hasIncomingMood = Boolean(incoming.mood);
        mergedFilter = {
          genreId: hasIncomingGenre ? incoming.genreId : (base.genreId ?? null),
          genreName: hasIncomingGenre ? incoming.genreName : (base.genreName ?? null),
          vibeId: hasIncomingVibe ? incoming.vibeId : (base.vibeId ?? null),
          vibeLabel: hasIncomingVibe ? incoming.vibeLabel : (base.vibeLabel ?? null),
          mood: hasIncomingMood ? incoming.mood : (base.mood ?? null),
        };
      }
      if (!hasActiveCategory(mergedFilter)) return;

      personReqRef.current?.abort();
      personReqRef.current = null;
      personSeqRef.current += 1;
      setPersonLoading(false);

      categoryReqRef.current?.abort();
      const ctrl = new AbortController();
      categoryReqRef.current = ctrl;
      const reqSeq = ++categorySeqRef.current;
      lastCategoryReqRef.current = { filter: mergedFilter, combine: false };

      const originItem = replaceTop ? (topCategory?.originItem ?? null) : selectedItemRef.current;
      const prevSubset = replaceTop ? (topCategory?.prevSubset ?? { kind: 'none' }) : currentSubset;
      const view = topCategory?.view ?? activeViewRef.current;

      setCategoryLoading(true);
      setCategoryError(null);
      setPersonError(null);
      closeDetail();

      const categoryTheme = themeForCategory(mergedFilter);
      const paletteMood = resolveMoodName(categoryTheme.mood) ?? 'daylight';
      let timedOut = false;
      const timer = window.setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, 20_000);

      try {
        const data = await fetchFreshHome(view, 1, [], ctrl.signal, mergedFilter);
        if (ctrl.signal.aborted || reqSeq !== categorySeqRef.current) return;
        const cap = view === 'galaxy' ? 24 : 14;
        const rawItems = (data.titles ?? []).slice(0, cap) as HomeTitleWithExtras[];
        onCaptureBecause?.(rawItems);
        const titles = rawItems.map(homeTitleToStageForCategory);
        const resolvedFilter: CategoryFilter = {
          ...mergedFilter,
          genreName: data.category?.genre?.name ?? mergedFilter.genreName ?? null,
        };
        const label = formatCategoryLabel(resolvedFilter);
        const frame: CategoryFrame = {
          filter: resolvedFilter,
          label,
          view,
          round: 1,
          relaxed: Boolean(data.relaxed),
          recycled: Boolean(data.recycled),
          shownRefs: titles.map((t) => t.key),
          titles,
          originItem,
          prevSubset,
          paletteMood,
          theme: categoryTheme,
        };
        setMood(paletteMood);
        moodController.setTheme(categoryTheme);
        setSubset((prev) => {
          if (replaceTop && prev.kind === 'category' && prev.stack.length > 0) {
            return { kind: 'category', stack: [...prev.stack.slice(0, -1), frame] };
          }
          if (prev.kind === 'category') {
            return { kind: 'category', stack: [...prev.stack, frame] };
          }
          return { kind: 'category', stack: [frame] };
        });
        setSubsetFocusToken((n) => n + 1);
        onCategoryWave?.();
      } catch (err) {
        if (!timedOut && (err as Error)?.name === 'AbortError') return;
        if (reqSeq !== categorySeqRef.current) return;
        const label = formatCategoryLabel(mergedFilter);
        setCategoryError(
          timedOut
            ? `Could not load ${label} titles.`
            : err instanceof Error
              ? err.message
              : `Could not load ${label} titles.`,
        );
        if (originItem && !replaceTop) void loadTitle(originItem);
      } finally {
        window.clearTimeout(timer);
        if (reqSeq === categorySeqRef.current) {
          setCategoryLoading(false);
          categoryReqRef.current = null;
        }
      }
    },
    [closeDetail, loadTitle, onCaptureBecause, onCategoryWave, setMood],
  );

  const retryLastCategory = useCallback(() => {
    const last = lastCategoryReqRef.current;
    if (last) void handleSelectCategory(last.filter, { combine: last.combine });
  }, [handleSelectCategory]);

  const dropCategoryPart = useCallback(
    (part: 'genre' | 'vibe' | 'mood') => {
      const currentSubset = subsetRef.current;
      if (currentSubset.kind !== 'category' || currentSubset.stack.length === 0) return;
      const top = currentSubset.stack[currentSubset.stack.length - 1];
      const nextFilter: CategoryFilter = {
        ...top.filter,
        ...(part === 'genre' ? { genreId: null, genreName: null } : {}),
        ...(part === 'vibe' ? { vibeId: null, vibeLabel: null } : {}),
        ...(part === 'mood' ? { mood: null } : {}),
      };
      if (!hasActiveCategory(nextFilter)) {
        setSubset(top.prevSubset);
        restoreRestingTheme(top.prevSubset, setMood);
        return;
      }
      void handleSelectCategory(nextFilter, { replaceTop: true });
    },
    [handleSelectCategory, setMood],
  );

  const refreshActiveCategory = useCallback(async (): Promise<{
    relaxed: boolean;
    recycled: boolean;
  } | null> => {
    const currentSubset = subsetRef.current;
    if (currentSubset.kind !== 'category' || currentSubset.stack.length === 0) return null;
    const top = currentSubset.stack[currentSubset.stack.length - 1];
    const nextRound = top.round + 1;
    const data = await fetchFreshHome(
      top.view,
      nextRound,
      top.shownRefs,
      undefined,
      top.filter,
    );
    const cap = top.view === 'galaxy' ? 24 : 14;
    const rawItems = (data.titles ?? []).slice(0, cap) as HomeTitleWithExtras[];
    if (rawItems.length === 0) throw new Error('No fresh titles.');
    onCaptureBecause?.(rawItems);
    const titles = rawItems.map(homeTitleToStageForCategory);
    const nextShown = [...top.shownRefs];
    for (const t of titles) {
      if (!nextShown.includes(t.key)) nextShown.push(t.key);
    }
    while (nextShown.length > SPIN_EXCLUDE_CAP_CAT) nextShown.shift();

    setSubset((prev) => {
      if (prev.kind !== 'category' || prev.stack.length === 0) return prev;
      const curTop = prev.stack[prev.stack.length - 1];
      if (curTop.label !== top.label || curTop.view !== top.view) return prev;
      const updated: CategoryFrame = {
        ...curTop,
        round: nextRound,
        relaxed: Boolean(data.relaxed),
        recycled: Boolean(data.recycled),
        shownRefs: nextShown,
        titles,
      };
      return { kind: 'category', stack: [...prev.stack.slice(0, -1), updated] };
    });
    return { relaxed: Boolean(data.relaxed), recycled: Boolean(data.recycled) };
  }, [onCaptureBecause]);

  const loadBecauseTitle = useCallback(
    (ref: BecauseRef) => {
      void loadTitle({
        key: titleKey(ref.type, ref.id),
        id: ref.id,
        type: ref.type,
        title: ref.title,
        year: null,
        overview: '',
        posterUrl: null,
        rating: null,
        votes: 0,
        mood: 'daylight',
        ignored: null,
      });
    },
    [loadTitle],
  );

  const handleSelectPerson = useCallback(
    async (id: number, name: string, role: string) => {
      // Abort any prior in-flight person request so double-clicks or stale answers never win (rweb.md #5)
      personReqRef.current?.abort();
      personVibeReqRef.current?.abort();
      personVibeReqRef.current = null;
      const ctrl = new AbortController();
      personReqRef.current = ctrl;
      const reqSeq = ++personSeqRef.current;

      const originItem = selectedItem;
      const prevSubset = subset;
      setPersonLoading(true);
      setPersonError(null);
      closeDetail();
      setMood('daylight');

      let personTimedOut = false;
      const personTimer = window.setTimeout(() => {
        personTimedOut = true;
        ctrl.abort();
      }, 15_000);
      try {
        const person = await fetchPerson(id, ctrl.signal);
        if (ctrl.signal.aborted || reqSeq !== personSeqRef.current) return;
        const isLeadRole = role !== 'Cast';
        const sortedCredits = [...person.credits]
          .sort((a, b) => {
            const posterDiff = (b.posterUrl ? 1 : 0) - (a.posterUrl ? 1 : 0);
            if (posterDiff !== 0) return posterDiff;
            if (isLeadRole) {
              const aLead =
                a.role === 'Director' || a.role === 'Creator' || a.role === 'Writer' ? 1 : 0;
              const bLead =
                b.role === 'Director' || b.role === 'Creator' || b.role === 'Writer' ? 1 : 0;
              if (bLead !== aLead) return bLead - aLead;
            }
            return b.votes - a.votes;
          })
          .slice(0, 24);

        const titles: StageTitle[] = sortedCredits.map((c) => ({
          key: titleKey(c.type, c.id),
          id: c.id,
          type: c.type,
          title: c.title,
          year: c.year,
          overview: '',
          posterUrl: c.posterUrl,
          rating: c.rating,
          votes: c.votes,
          mood: 'daylight',
          ignored: null,
          role: c.role,
        }));

        const frame: PersonFrame = {
          id: person.id,
          name: person.name || name,
          role,
          titles,
          originItem,
          prevSubset,
          theme: null,
        };

        setSubset((prev) =>
          prev.kind === 'person'
            ? { kind: 'person', stack: [...prev.stack, frame] }
            : { kind: 'person', stack: [frame] },
        );
        setSubsetFocusToken((n) => n + 1);
        setPersonLoading(false);
        personReqRef.current = null;
        window.clearTimeout(personTimer);

        // Person view theme loads asynchronously so credits appear immediately and Back always works.
        const vibeCtrl = new AbortController();
        personVibeReqRef.current = vibeCtrl;
        void (async () => {
          try {
            const refs = titles.slice(0, 24).map((t) => t.key);
            const byRef = await fetchVibesBatch(refs, vibeCtrl.signal);
            if (vibeCtrl.signal.aborted || reqSeq !== personSeqRef.current) return;
            const leadCounts = new Map<string, number>();
            const supportCounts = new Map<string, number>();
            const moodSum = { brightness: 0, warmth: 0, tension: 0, energy: 0, wonder: 0 };
            let moodN = 0;
            for (const t of titles) {
              const v = byRef[t.key];
              if (!v) continue;
              const wgt = 1 + Math.log10(1 + Math.max(0, t.votes));
              leadCounts.set(v.lead, (leadCounts.get(v.lead) ?? 0) + wgt);
              for (const s of v.supporting || []) {
                supportCounts.set(s.id, (supportCounts.get(s.id) ?? 0) + wgt * s.strength);
              }
              if (v.mood) {
                moodN++;
                moodSum.brightness += v.mood.brightness;
                moodSum.warmth += v.mood.warmth;
                moodSum.tension += v.mood.tension;
                moodSum.energy += v.mood.energy;
                moodSum.wonder += v.mood.wonder;
              }
            }
            const ranked = [...leadCounts.entries()].sort((a, b) => b[1] - a[1]);
            if (ranked.length) {
              const lead = ranked[0][0];
              const supporting = [...supportCounts.entries()]
                .filter(([sid]) => sid !== lead)
                .sort((a, b) => b[1] - a[1])
                .slice(0, 2)
                .map(([sid, w2]) => ({ id: sid, strength: Math.min(1, w2 / Math.max(1, ranked[0][1])) }));
              const mood = moodN
                ? {
                    brightness: moodSum.brightness / moodN,
                    warmth: moodSum.warmth / moodN,
                    tension: moodSum.tension / moodN,
                    energy: moodSum.energy / moodN,
                    wonder: moodSum.wonder / moodN,
                  }
                : undefined;
              const personTheme = themeFor({ vibe: { lead, supporting, mood }, genreIds: [], mood });
              frame.theme = personTheme;
              // Only apply immediately if user is still viewing this person without a title card open.
              const cur = subsetRef.current;
              if (
                !selectedItemRef.current &&
                cur.kind === 'person' &&
                cur.stack.length > 0 &&
                cur.stack[cur.stack.length - 1].id === frame.id
              ) {
                moodController.setTheme(personTheme);
              }
            }
          } catch {
            // Person theme is decorative; keep Daylight on failure.
          } finally {
            if (personVibeReqRef.current === vibeCtrl) personVibeReqRef.current = null;
          }
        })();
      } catch (err) {
        if (!personTimedOut && (err as Error)?.name === 'AbortError') return;
        if (reqSeq !== personSeqRef.current) return;
        setPersonError(
          personTimedOut
            ? `Could not load ${name}'s titles.`
            : err instanceof Error
              ? err.message
              : `Could not load ${name}'s titles.`,
        );
        if (originItem) void loadTitle(originItem);
      } finally {
        window.clearTimeout(personTimer);
        if (reqSeq === personSeqRef.current) {
          setPersonLoading(false);
          personReqRef.current = null;
        }
      }
    },
    [closeDetail, loadTitle, selectedItem, setMood, subset],
  );

  const handlePersonBack = useCallback(() => {
    personVibeReqRef.current?.abort();
    personVibeReqRef.current = null;
    if (personLoading || categoryLoading) {
      cancelPendingPerson();
      return;
    }
    if (selectedItem) {
      closeDetail();
      return;
    }
    if (subset.kind === 'category' && subset.stack.length > 0) {
      const stack = subset.stack.slice();
      const popped = stack.pop()!;
      const nextSubset: SubsetMode = stack.length > 0 ? { kind: 'category', stack } : popped.prevSubset;
      setSubset(nextSubset);
      if (popped.originItem) {
        void loadTitle(popped.originItem);
      } else {
        restoreRestingTheme(nextSubset, setMood);
      }
      return;
    }
    if (subset.kind !== 'person' || subset.stack.length === 0) return;
    const stack = subset.stack.slice();
    const popped = stack.pop()!;
    const nextSubset: SubsetMode = stack.length > 0 ? { kind: 'person', stack } : popped.prevSubset;
    setSubset(nextSubset);
    if (popped.originItem) {
      void loadTitle(popped.originItem);
    } else {
      restoreRestingTheme(nextSubset, setMood);
    }
  }, [
    cancelPendingPerson,
    categoryLoading,
    closeDetail,
    loadTitle,
    personLoading,
    selectedItem,
    setMood,
    subset,
  ]);

  return {
    activeView,
    setActiveView,
    subset,
    setSubset,
    subsetFocusToken,
    setSubsetFocusToken,
    selectedItem,
    selectedDetails,
    detailLoading,
    detailError,
    synopsis,
    synopsisLoading,
    synopsisError,
    personLoading,
    personError,
    setPersonError,
    categoryLoading,
    categoryError,
    setCategoryError,
    detailScrollRef,
    cancelPendingPerson,
    loadTitle,
    loadBecauseTitle,
    retrySynopsis,
    prefetchTitle,
    closeDetail,
    handleSelectPerson,
    handleSelectCategory,
    retryLastCategory,
    dropCategoryPart,
    refreshActiveCategory,
    handlePersonBack,
  };
}
