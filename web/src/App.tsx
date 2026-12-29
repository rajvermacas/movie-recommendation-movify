import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  HealthResponse,
  HomeResponse,
  HomeTitle,
  LibraryItem,
  LibraryTab,
  MoodName,
  ReactionUndoItem,
  SearchResult,
  ShownTitle,
  StageTitle,
  TasteEntry,
} from './types';
import { titleKey } from './types';
import { ApiError, fetchFreshHome, fetchHealth, fetchHome, fetchTaste } from './api';
import type { FreshResponse } from './types';
import {
  SPIN_EXCLUDE_CAP,
  SPIN_PREVIOUS_BUTTON_MS,
  SPIN_PREVIOUS_SETS_KEPT,
} from './spinRefresh';
import { inferMoodFromGenres, moodController, moodToTheme, resolveMoodName } from './moods';
import { blend, resolveVibeDef, themeFor, withEra, type Theme } from './themes';
import {
  categoryStateToken,
  type BecauseRef,
  type HomeTitleWithExtras,
} from './categories';
import {
  cancelBackgroundVibes,
  getCachedVibes,
  isVibeSettled,
  scheduleBackgroundVibes,
  subscribeVibes,
} from './vibeCache';
import { useReactions, EMPTY_REACTION, reasonForTitle } from './hooks/useReactions';
import { useNavigation } from './hooks/useNavigation';
import { useChat } from './hooks/useChat';
import { StageCanvas, type StageSceneApi } from './components/StageCanvas';
import { FallbackGrid } from './components/FallbackGrid';
import { TopBar } from './components/TopBar';
import { TitleCard } from './components/TitleCard';
import { ChatPanel } from './components/ChatPanel';
import { LibraryPanel } from './components/LibraryPanel';
import { SearchPanel } from './components/SearchPanel';
import { PromptDock } from './components/PromptDock';
import { BrowseSheet } from './components/BrowseSheet';
import { DebugDownload } from './components/DebugDownload';
import { logDebug } from './debugLog';

function homeToStage(item: HomeTitle): StageTitle {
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

function shownToStage(item: ShownTitle): StageTitle {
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
    ignored: null,
    reason: item.reason,
  };
}

function undoNoticeLabel(item: ReactionUndoItem): string {
  if (item.newState.loved && !item.prevState.loved) return 'Added to Loved';
  if (item.newState.notForMe && !item.prevState.notForMe) return 'Marked Not for me';
  if (item.newState.loved) return 'Added to Loved';
  if (item.newState.notForMe) return 'Marked Not for me';
  if (item.newState.watched && !item.prevState.watched) return 'Marked watched';
  return 'Removed your rating';
}

function isMobileWidth(): boolean {
  return typeof window !== 'undefined' && window.innerWidth <= 720;
}

function isTextFocused(): boolean {
  const a = document.activeElement;
  return Boolean(
    a &&
      (a.tagName === 'INPUT' ||
        a.tagName === 'TEXTAREA' ||
        a.tagName === 'SELECT' ||
        (a as HTMLElement).isContentEditable),
  );
}

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [homeLoading, setHomeLoading] = useState(true);
  const [galaxyTitles, setGalaxyTitles] = useState<StageTitle[]>([]);
  const [vaultTitles, setVaultTitles] = useState<StageTitle[]>([]);
  const [personalised, setPersonalised] = useState<boolean | null>(null);
  const [pulseToken, setPulseToken] = useState(0);
  const [moodOpen, setMoodOpen] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [activeMood, setActiveMood] = useState<MoodName>('daylight');

  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryTab, setLibraryTab] = useState<LibraryTab>('loved');
  const [searchOpen, setSearchOpen] = useState(false);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [chatFocusToken, setChatFocusToken] = useState(0);
  const [highlightKey, setHighlightKey] = useState<string | null>(null);
  const [vibeRev, setVibeRev] = useState(0);
  const becauseMapRef = useRef<Map<string, BecauseRef>>(new Map());

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // First visit only: one gentle pulse of the mood ball a few seconds in.
  useEffect(() => {
    let seen = false;
    try {
      seen = window.localStorage.getItem('movify-moodball-seen') === '1';
    } catch {
      seen = true;
    }
    if (seen) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = window.setTimeout(() => {
      sceneApiRef.current?.pulse(0.55);
      try {
        window.localStorage.setItem('movify-moodball-seen', '1');
      } catch {
        // storage unavailable: pulse again next visit is acceptable
      }
    }, 3500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const searchBtnRef = useRef<HTMLButtonElement | null>(null);
  const libraryBtnRef = useRef<HTMLButtonElement | null>(null);

  // Below ~1200px the chat panel and title card never show together:
  // opening one collapses the other (the prompt pill / posters reopen it).
  const [narrowLayout, setNarrowLayout] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 1200,
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1199px)');
    const onChange = () => setNarrowLayout(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Live home refresh (Part E): debounced, stale answers ignored, deferred when showing chat/person
  const homeReqSeqRef = useRef(0);
  const homeAbortRef = useRef<AbortController | null>(null);
  const homeTimerRef = useRef<number | null>(null);
  const pendingHomeRef = useRef<{
    res: HomeResponse;
    kind: 'reaction' | 'home';
    reactionKey: string | null;
  } | null>(null);
  const [setChangeToken, setSetChangeToken] = useState(0);
  const setChangeRef = useRef<{ kind: 'reaction' | 'home'; reactionKey: string | null }>({
    kind: 'home',
    reactionKey: null,
  });
  const inSubsetRef = useRef(false);

  // Spin-to-refresh session state (separate lists per view).
  const [waveSwapToken, setWaveSwapToken] = useState(0);
  const [spinStatus, setSpinStatus] = useState<string | null>(null);
  const [showPreviousPicks, setShowPreviousPicks] = useState(false);
  const [spinRefreshing, setSpinRefreshing] = useState(false);
  const shownRef = useRef<{ galaxy: string[]; vault: string[] }>({ galaxy: [], vault: [] });
  const roundRef = useRef<{ galaxy: number; vault: number }>({ galaxy: 0, vault: 0 });
  const previousSetsRef = useRef<{ galaxy: StageTitle[][]; vault: StageTitle[][] }>({
    galaxy: [],
    vault: [],
  });
  const prefetchRef = useRef<{
    view: 'galaxy' | 'vault';
    promise: Promise<FreshResponse>;
    round: number;
  } | null>(null);
  const spinRefreshingRef = useRef(false);
  const spinEnabledRef = useRef(false);
  const inCategoryRef = useRef(false);
  const sceneApiRef = useRef<StageSceneApi | null>(null);
  const spinStatusTimerRef = useRef<number | null>(null);
  const previousTimerRef = useRef<number | null>(null);
  const galaxyTitlesRef = useRef<StageTitle[]>([]);
  const vaultTitlesRef = useRef<StageTitle[]>([]);
  const activeViewRef = useRef<'galaxy' | 'vault'>('galaxy');
  galaxyTitlesRef.current = galaxyTitles;
  vaultTitlesRef.current = vaultTitles;

  const addShown = useCallback((view: 'galaxy' | 'vault', titles: readonly StageTitle[]) => {
    const arr = shownRef.current[view];
    for (const t of titles) {
      if (!arr.includes(t.key)) arr.push(t.key);
    }
    while (arr.length > SPIN_EXCLUDE_CAP) arr.shift();
  }, []);

  const captureBecause = useCallback((items: readonly HomeTitleWithExtras[]) => {
    for (const item of items) {
      const k = titleKey(item.type, item.id);
      if (item.because) {
        becauseMapRef.current.set(k, item.because);
      } else {
        becauseMapRef.current.delete(k);
      }
    }
  }, []);

  const homeTintRef = useRef<Theme | null>(null);

  const applyHomePayload = useCallback(
    (
      homeRes: HomeResponse,
      opts?: { kind?: 'reaction' | 'home'; reactionKey?: string | null },
    ) => {
      captureBecause(homeRes.galaxy as HomeTitleWithExtras[]);
      captureBecause(homeRes.vault as HomeTitleWithExtras[]);
      const galaxy = homeRes.galaxy.slice(0, 24).map(homeToStage);
      const vault = homeRes.vault.slice(0, 14).map(homeToStage);
      // Home without a selection: Daylight, lightly tinted by dominant home genres.
      const counts = new Map<number, number>();
      for (const t of homeRes.galaxy) {
        for (const g of t.genreIds || []) counts.set(g, (counts.get(g) ?? 0) + 1);
      }
      const dominant = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([g]) => g);
      if (dominant.length) {
        homeTintRef.current = blend(
          moodToTheme('daylight'),
          themeFor({ vibe: null, genreIds: dominant, mood: { brightness: 0.82, warmth: 0.55, tension: 0.3, energy: 0.5, wonder: 0.5 } }),
          0.35,
        );
      }
      addShown('galaxy', galaxy);
      addShown('vault', vault);
      setGalaxyTitles(galaxy);
      setVaultTitles(vault);
      setPersonalised(Boolean(homeRes.personalised));
      if (opts?.kind) {
        setChangeRef.current = { kind: opts.kind, reactionKey: opts.reactionKey ?? null };
        setSetChangeToken((n) => n + 1);
      }
    },
    [addShown, captureBecause],
  );

  const scheduleHomeRefresh = useCallback((reactionKey?: string | null) => {
    if (homeTimerRef.current !== null) {
      window.clearTimeout(homeTimerRef.current);
    }
    homeTimerRef.current = window.setTimeout(async () => {
      homeTimerRef.current = null;
      homeAbortRef.current?.abort();
      const ctrl = new AbortController();
      homeAbortRef.current = ctrl;
      const seq = ++homeReqSeqRef.current;
      try {
        const res = await fetchHome(ctrl.signal);
        if (ctrl.signal.aborted || seq !== homeReqSeqRef.current) return;
        const kind = reactionKey ? 'reaction' : 'home';
        if (inSubsetRef.current) {
          pendingHomeRef.current = { res, kind, reactionKey: reactionKey ?? null };
        } else {
          pendingHomeRef.current = null;
          applyHomePayload(res, { kind, reactionKey: reactionKey ?? null });
        }
      } catch {
        // Keep current home silently if a background refresh fails
      }
    }, 350);
  }, [applyHomePayload]);

  useEffect(() => {
    return () => {
      if (homeTimerRef.current !== null) window.clearTimeout(homeTimerRef.current);
      homeAbortRef.current?.abort();
    };
  }, []);

  const setMood = useCallback((next: MoodName) => {
    logDebug('theme.chosen', { mood: next });
    setActiveMood(next);
    if (next === 'daylight' && homeTintRef.current) {
      moodController.setTheme(homeTintRef.current);
    } else {
      moodController.setMood(next);
    }
  }, []);

  useEffect(() => {
    moodController.init();
    return () => moodController.dispose();
  }, []);

  const closeChatRef = useRef<() => void>(() => undefined);
  const closeChatOnMobile = useCallback(() => {
    if (isMobileWidth()) closeChatRef.current();
  }, []);

  const focusStage = useCallback(() => {
    canvasRef.current?.focus({ preventScroll: true });
  }, []);

  const onCategoryWave = useCallback(() => {
    setWaveSwapToken((n) => n + 1);
  }, []);

  const nav = useNavigation({
    setMood,
    closeChatOnMobile,
    focusStage,
    onCaptureBecause: captureBecause,
    onCategoryWave,
  });
  const rx = useReactions(scheduleHomeRefresh);

  // "Added to Loved · Undo" notice near the prompt, shown for ~8s per change.
  const [undoNotice, setUndoNotice] = useState<{ title: string; label: string } | null>(null);
  const undoNoticeTimerRef = useRef<number | null>(null);
  const prevUndoLenRef = useRef(0);
  useEffect(() => {
    const len = rx.undoStack.length;
    if (len > prevUndoLenRef.current && len > 0) {
      const item = rx.undoStack[len - 1];
      setUndoNotice({ title: item.title, label: undoNoticeLabel(item) });
      if (undoNoticeTimerRef.current !== null) window.clearTimeout(undoNoticeTimerRef.current);
      undoNoticeTimerRef.current = window.setTimeout(() => setUndoNotice(null), 8000);
    } else if (len === 0) {
      setUndoNotice(null);
    }
    prevUndoLenRef.current = len;
  }, [rx.undoStack]);
  useEffect(() => {
    return () => {
      if (undoNoticeTimerRef.current !== null) window.clearTimeout(undoNoticeTimerRef.current);
    };
  }, []);

  inSubsetRef.current = nav.subset.kind !== 'none';
  activeViewRef.current = nav.activeView;
  const inCategoryNow = nav.subset.kind === 'category';
  inCategoryRef.current = inCategoryNow;
  // Spin-to-refresh also works inside a category and while the title card is
  // open; the scene protects the open poster's slot.
  const spinEnabledNow =
    (nav.subset.kind === 'none' || inCategoryNow) &&
    !searchOpen &&
    !libraryOpen &&
    !browseOpen;
  spinEnabledRef.current = spinEnabledNow;

  useEffect(() => {
    const unsub = subscribeVibes(() => setVibeRev((n) => n + 1));
    return () => {
      unsub();
      cancelBackgroundVibes();
    };
  }, []);

  const showSpinStatus = useCallback((message: string) => {
    setSpinStatus(message);
    if (spinStatusTimerRef.current !== null) window.clearTimeout(spinStatusTimerRef.current);
    spinStatusTimerRef.current = window.setTimeout(() => setSpinStatus(null), 4500);
  }, []);

  const startFreshFetch = useCallback((view: 'galaxy' | 'vault'): Promise<FreshResponse> => {
    roundRef.current[view] += 1;
    const round = roundRef.current[view];
    const exclude = [...shownRef.current[view]];
    return fetchFreshHome(view, round, exclude);
  }, []);

  const handleSpinPrefetch = useCallback(
    (view: 'galaxy' | 'vault') => {
      if (spinRefreshingRef.current || !spinEnabledRef.current || inCategoryRef.current) return;
      if (prefetchRef.current?.view === view) return;
      logDebug('spin.prefetch', { view });
      const promise = startFreshFetch(view);
      prefetchRef.current = { view, promise, round: roundRef.current[view] };
      promise.catch(() => {
        if (prefetchRef.current?.promise === promise) prefetchRef.current = null;
      });
    },
    [startFreshFetch],
  );

  const applySpinRefresh = useCallback(
    async (view: 'galaxy' | 'vault') => {
      logDebug('spin.refresh-start', { view, subset: nav.subset.kind });
      if (spinRefreshingRef.current || !spinEnabledRef.current) return;
      if (nav.subset.kind === 'category') {
        spinRefreshingRef.current = true;
        setSpinRefreshing(true);
        sceneApiRef.current?.resetSpinCharge();
        try {
          const res = await nav.refreshActiveCategory();
          if (res) {
            nav.setSubsetFocusToken((n) => n + 1);
            setWaveSwapToken((n) => n + 1);
            showSpinStatus(
              res.relaxed
                ? 'Broadened slightly to fill the globe'
                : res.recycled
                  ? "You've seen most of these; bringing some back"
                  : 'Fresh picks',
            );
          }
        } catch {
          showSpinStatus("Couldn't fetch fresh picks — your current posters stayed put.");
        } finally {
          spinRefreshingRef.current = false;
          setSpinRefreshing(false);
        }
        return;
      }
      spinRefreshingRef.current = true;
      setSpinRefreshing(true);
      sceneApiRef.current?.resetSpinCharge();
      const prefetched = prefetchRef.current?.view === view ? prefetchRef.current : null;
      prefetchRef.current = null;
      try {
        const data = await (prefetched?.promise ?? startFreshFetch(view));
        if (!data.titles || data.titles.length === 0) throw new Error('No fresh titles.');
        captureBecause(data.titles as HomeTitleWithExtras[]);
        const cap = view === 'galaxy' ? 24 : 14;
        const newTitles = data.titles.slice(0, cap).map(homeToStage);
        const prevTitles = view === 'galaxy' ? galaxyTitlesRef.current : vaultTitlesRef.current;
        if (prevTitles.length > 0) {
          previousSetsRef.current[view] = [
            ...previousSetsRef.current[view],
            prevTitles,
          ].slice(-SPIN_PREVIOUS_SETS_KEPT);
        }
        addShown(view, newTitles);
        setPersonalised(Boolean(data.personalised));
        if (view === 'galaxy') setGalaxyTitles(newTitles);
        else setVaultTitles(newTitles);
        setWaveSwapToken((n) => n + 1);
        showSpinStatus(
          data.recycled
            ? "You've seen most of these; bringing some back"
            : 'Fresh picks',
        );
        setShowPreviousPicks(true);
        if (previousTimerRef.current !== null) window.clearTimeout(previousTimerRef.current);
        previousTimerRef.current = window.setTimeout(
          () => setShowPreviousPicks(false),
          SPIN_PREVIOUS_BUTTON_MS,
        );
      } catch {
        // Keep the current cards; say so calmly. Charge has already reset.
        showSpinStatus("Couldn't fetch fresh picks — your current posters stayed put.");
      } finally {
        spinRefreshingRef.current = false;
        setSpinRefreshing(false);
        sceneApiRef.current?.resetSpinCharge();
      }
    },
    [addShown, captureBecause, nav, showSpinStatus, startFreshFetch],
  );

  const handlePreviousPicks = useCallback(() => {
    if (!spinEnabledRef.current) return;
    const view = activeViewRef.current;
    const stack = previousSetsRef.current[view];
    const prev = stack[stack.length - 1];
    if (!prev) return;
    previousSetsRef.current[view] = stack.slice(0, -1);
    addShown(view, prev);
    if (view === 'galaxy') setGalaxyTitles(prev);
    else setVaultTitles(prev);
    setWaveSwapToken((n) => n + 1);
    showSpinStatus('Previous picks');
    setShowPreviousPicks(false);
    if (previousTimerRef.current !== null) window.clearTimeout(previousTimerRef.current);
  }, [addShown, showSpinStatus]);

  const isSpinEnabled = useCallback(() => spinEnabledRef.current, []);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as Record<string, unknown>).__movifyAppDebug = () => ({
      shown: { galaxy: [...shownRef.current.galaxy], vault: [...shownRef.current.vault] },
      rounds: { ...roundRef.current },
      previous: {
        galaxy: previousSetsRef.current.galaxy.length,
        vault: previousSetsRef.current.vault.length,
      },
      refreshing: spinRefreshingRef.current,
      prefetch: prefetchRef.current
        ? { view: prefetchRef.current.view, round: prefetchRef.current.round }
        : null,
      enabled: spinEnabledRef.current,
      waveSwapToken,
    });
    return () => {
      delete (window as unknown as Record<string, unknown>).__movifyAppDebug;
    };
  }, [waveSwapToken]);

  useEffect(() => {
    return () => {
      if (spinStatusTimerRef.current !== null) window.clearTimeout(spinStatusTimerRef.current);
      if (previousTimerRef.current !== null) window.clearTimeout(previousTimerRef.current);
    };
  }, []);

  // Apply deferred home refresh as soon as user returns from chat/person to Galaxy or Vault
  useEffect(() => {
    if (nav.subset.kind === 'none' && pendingHomeRef.current) {
      const deferred = pendingHomeRef.current;
      pendingHomeRef.current = null;
      applyHomePayload(deferred.res, { kind: deferred.kind, reactionKey: deferred.reactionKey });
    }
  }, [applyHomePayload, nav.subset.kind]);

  // Keep body class synced for mobile bottom dock visibility
  useEffect(() => {
    document.body.classList.toggle('detail-open', Boolean(nav.selectedItem));
    return () => document.body.classList.remove('detail-open');
  }, [nav.selectedItem]);

  const stageTitles = useMemo<StageTitle[]>(() => {
    if (nav.subset.kind === 'chat') return nav.subset.titles;
    if (nav.subset.kind === 'person' && nav.subset.stack.length > 0) {
      return nav.subset.stack[nav.subset.stack.length - 1].titles;
    }
    if (nav.subset.kind === 'category' && nav.subset.stack.length > 0) {
      return nav.subset.stack[nav.subset.stack.length - 1].titles;
    }
    return nav.activeView === 'vault' ? vaultTitles : galaxyTitles;
  }, [galaxyTitles, nav.activeView, nav.subset, vaultTitles]);

  useEffect(() => {
    if (stageTitles.length > 0) {
      logDebug('globe.titles', {
        view: nav.activeView,
        subset: nav.subset.kind,
        count: stageTitles.length,
        titles: stageTitles.slice(0, 24).map((t) => t.key),
      });
      scheduleBackgroundVibes(stageTitles.map((t) => t.key));
    }
  }, [nav.activeView, nav.subset.kind, stageTitles]);

  const currentCategory =
    nav.subset.kind === 'category' && nav.subset.stack.length > 0
      ? nav.subset.stack[nav.subset.stack.length - 1]
      : null;

  const selectedVibes = useMemo(() => {
    void vibeRev;
    return nav.selectedItem ? getCachedVibes(nav.selectedItem.key) : null;
  }, [nav.selectedItem, vibeRev]);

  const selectedVibesSettled = useMemo(() => {
    void vibeRev;
    return nav.selectedItem ? isVibeSettled(nav.selectedItem.key) : false;
  }, [nav.selectedItem, vibeRev]);

  // When background AI vibes arrive for the open card, update the theme from lead + supporting vibes.
  useEffect(() => {
    if (!nav.selectedItem || !selectedVibes || selectedVibes.source !== 'ai') return;
    const t = withEra(
      themeFor({
        vibe: { lead: selectedVibes.lead, supporting: selectedVibes.supporting || [], mood: selectedVibes.mood },
        genreIds: nav.selectedDetails?.genreIds ?? [],
        mood: selectedVibes.mood,
      }),
      nav.selectedDetails?.year ?? nav.selectedItem.year,
    );
    const nextMood = resolveMoodName(t.mood);
    if (nextMood) setActiveMood(nextMood);
    moodController.setTheme(t);
  }, [nav.selectedDetails?.genreIds, nav.selectedDetails?.year, nav.selectedItem, selectedVibes]);

  const sceneMode = useMemo<'galaxy' | 'vault' | 'subset'>(() => {
    if (nav.subset.kind !== 'none') return 'subset';
    return nav.activeView;
  }, [nav.activeView, nav.subset.kind]);

  // Strict allowlisted dispatcher for agent actions
  const dispatchAgentAction = useCallback(
    (name: string, args: Record<string, unknown>) => {
      switch (name) {
        case 'show_titles': {
          if (!Array.isArray(args.titles)) return;
          const valid: StageTitle[] = [];
          for (const raw of args.titles) {
            if (!raw || typeof raw !== 'object') continue;
            const r = raw as Partial<ShownTitle>;
            if (
              typeof r.id === 'number' &&
              Number.isInteger(r.id) &&
              r.id > 0 &&
              (r.type === 'movie' || r.type === 'tv') &&
              typeof r.title === 'string'
            ) {
              valid.push(
                shownToStage({
                  id: r.id,
                  type: r.type,
                  title: r.title,
                  year: typeof r.year === 'string' ? r.year : null,
                  overview: '',
                  posterUrl: typeof r.posterUrl === 'string' ? r.posterUrl : null,
                  backdropUrl: typeof r.backdropUrl === 'string' ? r.backdropUrl : null,
                  rating: typeof r.rating === 'number' ? r.rating : null,
                  votes: typeof r.votes === 'number' ? r.votes : 0,
                  language: typeof r.language === 'string' ? r.language : null,
                  genreIds: Array.isArray(r.genreIds)
                    ? r.genreIds.filter((g): g is number => typeof g === 'number')
                    : [],
                  reason: typeof r.reason === 'string' ? r.reason : '',
                }),
              );
            }
          }
          if (valid.length > 0) {
            nav.setSubset({ kind: 'chat', label: 'Movify picks', titles: valid.slice(0, 12) });
            nav.setSubsetFocusToken((n) => n + 1);
            setPulseToken((n) => n + 1);
            // Category theme: args.vibe id if given, else the picks' dominant genres.
            const gCounts = new Map<number, number>();
            for (const raw of args.titles as Array<Partial<ShownTitle>>) {
              for (const g of Array.isArray(raw.genreIds) ? raw.genreIds : []) {
                if (typeof g === 'number') gCounts.set(g, (gCounts.get(g) ?? 0) + 1);
              }
            }
            const domGenres = [...gCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([g]) => g);
            const vibeId = typeof args.vibe === 'string' && resolveVibeDef(args.vibe) ? args.vibe : null;
            moodController.setTheme(
              withEra(
                themeFor({
                  vibe: vibeId ? { lead: vibeId, supporting: [] } : null,
                  genreIds: domGenres,
                  mood: vibeId ? undefined : { brightness: 0.5, warmth: 0.5, tension: 0.5, energy: 0.5, wonder: 0.5 },
                }),
                vibeId === 'retro-80s' ? '1985' : null,
              ),
            );
          }
          break;
        }
        case 'open_title': {
          const type = args.type;
          const id = args.id;
          if (
            (type === 'movie' || type === 'tv') &&
            typeof id === 'number' &&
            Number.isInteger(id) &&
            id > 0
          ) {
            void nav.loadTitle({
              key: titleKey(type, id),
              id,
              type,
              title: typeof args.title === 'string' ? args.title : 'Loading…',
              year: null,
              overview: '',
              posterUrl: null,
              rating: null,
              votes: 0,
              mood: 'daylight',
              ignored: null,
            });
          }
          break;
        }
        case 'show_person': {
          const id = args.id;
          const personName = args.name;
          if (
            typeof id === 'number' &&
            Number.isInteger(id) &&
            id > 0 &&
            typeof personName === 'string' &&
            personName.trim()
          ) {
            void nav.handleSelectPerson(id, personName.trim(), 'Credit');
          }
          break;
        }
        case 'open_vault': {
          nav.cancelPendingPerson();
          nav.setSubset({ kind: 'none' });
          nav.setActiveView('vault');
          nav.closeDetail();
          setMood('daylight');
          break;
        }
        case 'set_mood': {
          if (typeof args.mood === 'string') {
            if (resolveVibeDef(args.mood)) {
              moodController.setTheme(themeFor({ vibe: { lead: args.mood, supporting: [] }, genreIds: [] }));
            } else {
              const resolved = resolveMoodName(args.mood);
              if (resolved) setMood(resolved);
            }
          }
          break;
        }
        default:
          break;
      }
    },
    [nav, setMood],
  );

  const onOpenChatPrep = useCallback(() => {
    // Narrow layouts (incl. mobile): opening chat collapses the title card.
    if (isMobileWidth() || window.innerWidth < 1200) nav.closeDetail();
  }, [nav]);

  const activePerson =
    nav.subset.kind === 'person' && nav.subset.stack.length > 0
      ? nav.subset.stack[nav.subset.stack.length - 1]
      : null;

  const chat = useChat({
    activeMood,
    activeCategoryLabel: currentCategory ? categoryStateToken(currentCategory.filter) : null,
    activeView: nav.activeView,
    inPerson: nav.subset.kind === 'person',
    selectedPersonId: activePerson?.id ?? null,
    selectedPersonName: activePerson?.name ?? null,
    selectedItem: nav.selectedItem,
    stageTitles,
    onAction: dispatchAgentAction,
    onMemoryChange: rx.applyMemoryChange,
    onOpenChatPrep,
    onPulse: () => setPulseToken((n) => n + 1),
  });

  closeChatRef.current = () => chat.setChatOpen(false);

  // Narrow-layout panel mutex: opening the title card collapses chat (and
  // vice versa via onOpenChatPrep). Reopen chat from the prompt pill.
  useEffect(() => {
    if (narrowLayout && chat.chatOpen && nav.selectedItem) {
      chat.setChatOpen(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [narrowLayout, chat.chatOpen, nav.selectedItem]);

  // Initial load
  const loadInitialData = useCallback(async () => {
    setHomeLoading(true);
    setServerError(null);
    const controller = new AbortController();
    try {
      const [healthRes, tasteRes] = await Promise.all([
        fetchHealth(controller.signal),
        fetchTaste(controller.signal).catch(() => ({ entries: [] as TasteEntry[] })),
      ]);
      setHealth(healthRes);
      rx.seedFromEntries(tasteRes.entries);

      if (!healthRes.configured.tmdb) {
        setServerError('TMDB_API_TOKEN is missing on the server. Add it to load movies and posters.');
        setHomeLoading(false);
        return;
      }

      try {
        const homeRes = await fetchHome(controller.signal);
        applyHomePayload(homeRes);
      } catch (err) {
        if (import.meta.env.DEV && err instanceof ApiError && err.status === 404) {
          const { DEV_MOCK_HOME } = await import('./mockHome');
          applyHomePayload(DEV_MOCK_HOME);
          setServerError('Using temporary dev catalog because /api/home is not ready yet.');
        } else {
          setServerError(err instanceof Error ? err.message : 'Failed to load catalog.');
        }
      }
    } catch (err) {
      setServerError(
        err instanceof Error
          ? err.message
          : 'Cannot reach the Movify server. Start it on port 8788 and try again.',
      );
    } finally {
      setHomeLoading(false);
    }
  }, [applyHomePayload, rx.seedFromEntries]);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  const openLibrary = useCallback(
    (tab: LibraryTab = 'loved') => {
      nav.closeDetail();
      setSearchOpen(false);
      setLibraryTab(tab);
      setLibraryOpen(true);
      void rx.loadLibrary();
      void rx.loadTasteList();
    },
    [nav, rx.loadLibrary, rx.loadTasteList],
  );

  const closeLibrary = useCallback(() => {
    setLibraryOpen(false);
    libraryBtnRef.current?.focus({ preventScroll: true });
  }, []);

  const openSearch = useCallback(() => {
    nav.closeDetail();
    setLibraryOpen(false);
    setSearchOpen(true);
  }, [nav]);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    searchBtnRef.current?.focus({ preventScroll: true });
  }, []);

  const openFromSearch = useCallback(
    (r: SearchResult) => {
      setSearchOpen(false);
      void nav.loadTitle({
        key: titleKey(r.type, r.id),
        id: r.id,
        type: r.type,
        title: r.title,
        year: r.year,
        overview: '',
        posterUrl: r.posterUrl,
        rating: r.rating,
        votes: 0,
        mood: 'daylight',
        ignored: null,
      });
    },
    [nav],
  );

  const prefetchFromSearch = useCallback(
    (r: SearchResult) => {
      nav.prefetchTitle({
        key: titleKey(r.type, r.id),
        id: r.id,
        type: r.type,
        title: r.title,
        year: r.year,
        overview: '',
        posterUrl: r.posterUrl,
        rating: r.rating,
        votes: 0,
        mood: 'daylight',
        ignored: null,
      });
    },
    [nav],
  );

  const prefetchFromLibrary = useCallback(
    (item: LibraryItem) => {
      if (!item.type || item.id === null) return;
      nav.prefetchTitle({
        key: titleKey(item.type, item.id),
        id: item.id,
        type: item.type,
        title: item.title,
        year: item.year,
        overview: '',
        posterUrl: item.posterUrl,
        rating: null,
        votes: 0,
        mood: 'daylight',
        ignored: null,
      });
    },
    [nav],
  );

  const openFromLibrary = useCallback(
    (item: LibraryItem) => {
      if (!item.type || item.id === null) return;
      setLibraryOpen(false);
      void nav.loadTitle({
        key: titleKey(item.type, item.id),
        id: item.id,
        type: item.type,
        title: item.title,
        year: item.year,
        overview: '',
        posterUrl: item.posterUrl,
        rating: null,
        votes: 0,
        mood: 'daylight',
        ignored: null,
      });
    },
    [nav],
  );

  const switchTopView = useCallback(
    (view: 'galaxy' | 'vault') => {
      setBrowseOpen(false);
      nav.cancelPendingPerson();
      nav.setSubset({ kind: 'none' });
      nav.setActiveView(view);
      nav.setPersonError(null);
      nav.setCategoryError(null);
      nav.closeDetail();
      setMood('daylight');
    },
    [nav, setMood],
  );

  // Global keyboard shortcuts: '/' search, Escape cascade, Cmd/Ctrl+Z undo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isTextFocused()) {
        e.preventDefault();
        openSearch();
        return;
      }
      if (e.key === 'Escape') {
        if (searchOpen) {
          closeSearch();
        } else if (libraryOpen) {
          closeLibrary();
        } else if (browseOpen) {
          setBrowseOpen(false);
        } else if (moodOpen) {
          setMoodOpen(false);
        } else if (nav.selectedItem) {
          nav.closeDetail();
        } else if (
          nav.subset.kind === 'person' ||
          nav.subset.kind === 'category' ||
          nav.personLoading ||
          nav.categoryLoading
        ) {
          nav.handlePersonBack();
        } else if (chat.chatOpen) {
          chat.setChatOpen(false);
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && rx.undoStack.length > 0) {
        if (isTextFocused()) return;
        e.preventDefault();
        void rx.undoLastReaction();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [browseOpen, chat, closeLibrary, closeSearch, libraryOpen, moodOpen, nav, openSearch, rx, searchOpen]);

  const currentPerson =
    nav.subset.kind === 'person' && nav.subset.stack.length > 0
      ? nav.subset.stack[nav.subset.stack.length - 1]
      : null;

  const statusPrefix =
    nav.personLoading || nav.categoryLoading
      ? null
      : currentPerson
        ? currentPerson.role === 'Cast'
          ? 'Movies with '
          : 'Movies by '
        : currentCategory
          ? currentCategory.relaxed
            ? 'Showing (broadened): '
            : null
          : nav.subset.kind === 'chat'
            ? 'Showing: '
            : null;

  const statusLabel = nav.personLoading
    ? 'Loading filmography…'
    : nav.categoryLoading
      ? 'Loading category…'
      : currentPerson
        ? currentPerson.name
        : currentCategory
          ? currentCategory.label
          : nav.subset.kind === 'chat'
            ? nav.subset.label
            : null;

  const bannerError = serverError ?? nav.categoryError ?? nav.personError;
  const showBanner = Boolean(
    bannerError &&
      !(chat.chatOpen && chat.latestChatError && bannerError === chat.latestChatError),
  );
  const categoryEmpty =
    Boolean(currentCategory && !nav.categoryLoading && currentCategory.titles.length === 0);

  return (
    <>
      {webglUnavailable ? (
        <FallbackGrid
          titles={stageTitles}
          isVault={nav.activeView === 'vault' && nav.subset.kind === 'none'}
          reactions={rx.reactions}
          onSelectTitle={(item) => void nav.loadTitle(item)}
          onPrefetchTitle={nav.prefetchTitle}
        />
      ) : (
        <StageCanvas
          mode={sceneMode}
          titles={stageTitles}
          selectedKey={nav.selectedItem?.key ?? null}
          highlightKey={highlightKey}
          chatOpen={chat.chatOpen}
          reactions={rx.reactions}
          subsetFocusToken={nav.subsetFocusToken}
          pulseToken={pulseToken}
          waveSwapToken={waveSwapToken}
          setChangeToken={setChangeToken}
          setChangeKind={setChangeRef.current.kind}
          reactionKey={setChangeRef.current.reactionKey}
          isSpinEnabled={isSpinEnabled}
          onSpinPrefetch={handleSpinPrefetch}
          onSpinTrigger={(view) => void applySpinRefresh(view)}
          onSceneApi={(api) => {
            sceneApiRef.current = api;
          }}
          canvasRef={canvasRef}
          getScrollContainer={() => nav.detailScrollRef.current}
          onSelectTitle={(item) => {
            setMoodOpen(false);
            void nav.loadTitle(item);
          }}
          onPrefetchTitle={nav.prefetchTitle}
          onBackgroundClick={() => {
            if (moodOpen) setMoodOpen(false);
            else if (nav.selectedItem) nav.closeDetail();
          }}
          moodBubblesOpen={moodOpen}
          onMoodBallClick={() => {
            setMoodOpen((prev) => {
              if (!prev) logDebug('moodball.open');
              return !prev;
            });
          }}
          onMoodSpinStart={() => setMoodOpen(false)}
          onMoodPick={(bubble) => {
            logDebug('moodball.pick', { id: bubble.id });
            setMoodOpen(false);
            void nav.handleSelectCategory(bubble.filter);
          }}
          onMoodClose={() => setMoodOpen(false)}
          onWebGLUnavailable={() => setWebglUnavailable(true)}
        />
      )}

      <div id="ui">
        <TopBar
          activeView={nav.activeView}
          inSubset={nav.subset.kind !== 'none'}
          libraryOpen={libraryOpen}
          searchOpen={searchOpen}
          searchBtnRef={searchBtnRef}
          libraryBtnRef={libraryBtnRef}
          onLogoClick={() => switchTopView('galaxy')}
          onGalaxyClick={() => switchTopView('galaxy')}
          onVaultClick={() => switchTopView('vault')}
          onLibraryClick={() => openLibrary('loved')}
          onSearchClick={openSearch}
        />

        {showBanner && bannerError && (
          <div className="server-banner" role="alert">
            <span>{bannerError}</span>
            {serverError ? (
              <button type="button" className="reset-btn" onClick={() => void loadInitialData()}>
                Retry
              </button>
            ) : nav.categoryError ? (
              <>
                <button type="button" className="reset-btn" onClick={nav.retryLastCategory}>
                  Retry
                </button>
                <button type="button" className="reset-btn" onClick={() => nav.setCategoryError(null)}>
                  Dismiss
                </button>
              </>
            ) : (
              <button type="button" className="reset-btn" onClick={() => nav.setPersonError(null)}>
                Dismiss
              </button>
            )}
            <DebugDownload compact />
          </div>
        )}

        {categoryEmpty && currentCategory && (
          <div className="category-empty-card" role="status">
            <p>No titles found for this mix</p>
            <div className="category-empty-actions">
              {currentCategory.filter.vibeId && (
                <button
                  type="button"
                  className="reset-btn"
                  onClick={() => nav.dropCategoryPart('vibe')}
                >
                  Drop vibe
                </button>
              )}
              {currentCategory.filter.genreId != null && (
                <button
                  type="button"
                  className="reset-btn"
                  onClick={() => nav.dropCategoryPart('genre')}
                >
                  Drop genre
                </button>
              )}
              <button type="button" className="reset-btn" onClick={nav.handlePersonBack}>
                Back
              </button>
            </div>
          </div>
        )}

        {spinStatus && (
          <div className="spin-status" role="status" aria-live="polite">
            {spinStatus}
          </div>
        )}

        {homeLoading && stageTitles.length === 0 && (
          <div className="home-loading" role="status" aria-live="polite">
            Loading your galaxy…
          </div>
        )}

        <ChatPanel
          open={chat.chatOpen}
          focusInputToken={chatFocusToken}
          messages={chat.chatMessages}
          busy={chat.chatBusy}
          draft={chat.chatDraft}
          aiConfigured={health ? health.configured.ai : true}
          onDraftChange={chat.setChatDraft}
          onSend={(t) => void chat.sendChatMessage(t)}
          onStop={chat.handleStopChat}
          onCollapse={() => chat.setChatOpen(false)}
          onNewChat={chat.handleNewChat}
          onOpenTaste={() => openLibrary('taste')}
          onOpenTitle={(t) => void nav.loadTitle(shownToStage(t))}
          onPrefetchTitle={(t) => nav.prefetchTitle(shownToStage(t))}
          onHighlightTitle={setHighlightKey}
          onUndoMemory={(mid, entry) => void chat.handleUndoMemoryChip(mid, entry)}
          onRetry={(t) => void chat.sendChatMessage(t)}
        />

        <PromptDock
          chatOpen={chat.chatOpen}
          draft={chat.chatDraft}
          busy={chat.chatBusy}
          statusPrefix={statusPrefix}
          statusLabel={statusLabel}
          personLoading={nav.personLoading || nav.categoryLoading}
          isPersonView={Boolean(currentPerson || currentCategory || nav.personLoading || nav.categoryLoading)}
          browseOpen={browseOpen}
          hasChatMessages={chat.chatMessages.length > 0}
          fallbackMode={webglUnavailable}
          personalised={personalised}
          showNewPicks={spinEnabledNow}
          newPicksDisabled={spinRefreshing}
          showPreviousPicks={showPreviousPicks && spinEnabledNow && !inCategoryNow}
          onNewPicks={() => void applySpinRefresh(activeViewRef.current)}
          onPreviousPicks={handlePreviousPicks}
          onToggleBrowse={() => setBrowseOpen((o) => !o)}
          onDraftChange={chat.setChatDraft}
          onSubmit={(t) => void chat.sendChatMessage(t)}
          onOpenChat={() => {
            if (isMobileWidth()) nav.closeDetail();
            chat.setChatOpen(true);
            setChatFocusToken((n) => n + 1);
          }}
          onReset={() => {
            nav.cancelPendingPerson();
            nav.setSubset({ kind: 'none' });
            setMood('daylight');
          }}
          onBack={nav.handlePersonBack}
          undoNotice={
            undoNotice
              ? {
                  title: undoNotice.title,
                  label: undoNotice.label,
                  busy: rx.undoBusy,
                  onUndo: () => {
                    setUndoNotice(null);
                    void rx.undoLastReaction();
                  },
                }
              : null
          }
        />

        <nav className="sr-titles" aria-label="All titles">
          <p>Jump to a title</p>
          <div>
            {stageTitles.map((item) => (
              <button
                key={item.key}
                type="button"
                aria-label={`Open details for ${item.title}${item.year ? `, ${item.year}` : ''}, ${item.type === 'movie' ? 'Film' : 'Series'}`}
                onClick={() => void nav.loadTitle(item)}
              >
                {item.title}
                {item.year ? ` · ${item.year}` : ''}
              </button>
            ))}
          </div>
        </nav>
      </div>

      <TitleCard
        open={Boolean(nav.selectedItem)}
        stageItem={nav.selectedItem}
        details={nav.selectedDetails}
        loading={nav.detailLoading}
        error={nav.detailError}
        synopsis={nav.synopsis}
        synopsisLoading={nav.synopsisLoading}
        synopsisError={nav.synopsisError}
        mood={activeMood}
        vibes={selectedVibes}
        vibesSettled={selectedVibesSettled}
        because={nav.selectedItem ? (becauseMapRef.current.get(nav.selectedItem.key) ?? null) : null}
        activeGenreId={currentCategory?.filter.genreId ?? null}
        activeVibeId={currentCategory?.filter.vibeId ?? null}
        reaction={nav.selectedItem ? (rx.reactions[nav.selectedItem.key] ?? EMPTY_REACTION) : EMPTY_REACTION}
        savingReaction={Boolean(nav.selectedItem && rx.savingKeys[nav.selectedItem.key])}
        reactionError={rx.reactionError}
        userReason={nav.selectedItem ? reasonForTitle(rx.tasteEntries, nav.selectedItem.key) : null}
        onSaveReason={(target, reasonText) => rx.saveReason(target, reasonText)}
        scrollRef={nav.detailScrollRef}
        onClose={nav.closeDetail}
        onRetry={() => {
          if (nav.selectedItem) void nav.loadTitle(nav.selectedItem);
        }}
        onRetrySynopsis={nav.retrySynopsis}
        onSelectPerson={(id, name, role) => void nav.handleSelectPerson(id, name, role)}
        onSelectGenre={(genreId, genreName) =>
          void nav.handleSelectCategory({ genreId, genreName }, { combine: Boolean(currentCategory) })
        }
        onSelectVibe={(vibeId, vibeLabel) =>
          void nav.handleSelectCategory({ vibeId, vibeLabel }, { combine: Boolean(currentCategory) })
        }
        onSelectBecause={(ref) => nav.loadBecauseTitle(ref)}
        onToggleOpinion={(kind) => {
          if (!nav.selectedItem) return;
          void rx.toggleOpinion(
            { type: nav.selectedItem.type, id: nav.selectedItem.id, title: nav.selectedItem.title },
            kind,
          );
        }}
      />

      <LibraryPanel
        open={libraryOpen}
        tab={libraryTab}
        items={rx.libraryItems}
        tasteEntries={rx.tasteEntries}
        reactions={rx.reactions}
        savingKeys={rx.savingKeys}
        loading={rx.libraryLoading}
        error={rx.libraryError}
        tasteLoading={rx.tasteLoading}
        tasteError={rx.tasteError}
        canUndo={rx.undoStack.length > 0}
        undoBusy={rx.undoBusy}
        onTabChange={setLibraryTab}
        onClose={closeLibrary}
        onRetryLibrary={() => void rx.loadLibrary()}
        onRetryTaste={() => void rx.loadTasteList()}
        onOpenTitle={openFromLibrary}
        onPrefetchTitle={prefetchFromLibrary}
        onToggleOpinion={(target, kind) => void rx.toggleOpinion(target, kind)}
        onRemoveItem={(item) => {
          if (item.type && item.id !== null) {
            void rx.clearTitleReactions({ type: item.type, id: item.id, title: item.title });
          } else {
            void rx.removeUnlinkedLibraryItem(item);
          }
        }}
        onUndo={() => void rx.undoLastReaction()}
        onDeleteTasteOne={(id) => void rx.deleteTasteOne(id)}
        onForgetAllTaste={() => void rx.forgetAllTaste()}
        onSaveReason={(target, reasonText) => rx.saveReason(target, reasonText)}
      />

      <SearchPanel
        open={searchOpen}
        reactions={rx.reactions}
        savingKeys={rx.savingKeys}
        onClose={closeSearch}
        onOpenTitle={openFromSearch}
        onPrefetchTitle={prefetchFromSearch}
        onToggleOpinion={(target, kind) => void rx.toggleOpinion(target, kind)}
      />

      <BrowseSheet
        open={browseOpen}
        activeCategory={currentCategory?.filter ?? null}
        onClose={() => setBrowseOpen(false)}
        onSelectGenre={(genreId, genreName) =>
          void nav.handleSelectCategory({ genreId, genreName })
        }
        onSelectVibe={(vibeId, vibeLabel) =>
          void nav.handleSelectCategory({ vibeId, vibeLabel })
        }
      />
    </>
  );
}
