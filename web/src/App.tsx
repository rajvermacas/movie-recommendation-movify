import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  HealthResponse,
  HomeResponse,
  HomeTitle,
  LibraryItem,
  LibraryTab,
  MoodName,
  SearchResult,
  ShownTitle,
  StageTitle,
  TasteEntry,
} from './types';
import { titleKey } from './types';
import { ApiError, fetchHealth, fetchHome, fetchTaste } from './api';
import { inferMoodFromGenres, moodController, resolveMoodName } from './moods';
import { useReactions, EMPTY_REACTION } from './hooks/useReactions';
import { useNavigation } from './hooks/useNavigation';
import { useChat } from './hooks/useChat';
import { StageCanvas } from './components/StageCanvas';
import { FallbackGrid } from './components/FallbackGrid';
import { TopBar } from './components/TopBar';
import { TitleCard } from './components/TitleCard';
import { ChatPanel } from './components/ChatPanel';
import { LibraryPanel } from './components/LibraryPanel';
import { SearchPanel } from './components/SearchPanel';
import { PromptDock } from './components/PromptDock';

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
    mood: item.mood ?? inferMoodFromGenres(item.genreIds),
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
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [activeMood, setActiveMood] = useState<MoodName>('daylight');

  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryTab, setLibraryTab] = useState<LibraryTab>('loved');
  const [searchOpen, setSearchOpen] = useState(false);
  const [chatFocusToken, setChatFocusToken] = useState(0);
  const [highlightKey, setHighlightKey] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const searchBtnRef = useRef<HTMLButtonElement | null>(null);
  const libraryBtnRef = useRef<HTMLButtonElement | null>(null);

  // Live home refresh (Part E): debounced, stale answers ignored, deferred when showing chat/person
  const homeReqSeqRef = useRef(0);
  const homeAbortRef = useRef<AbortController | null>(null);
  const homeTimerRef = useRef<number | null>(null);
  const pendingHomeRef = useRef<HomeResponse | null>(null);
  const inSubsetRef = useRef(false);

  const applyHomePayload = useCallback((homeRes: HomeResponse) => {
    setGalaxyTitles(homeRes.galaxy.slice(0, 24).map(homeToStage));
    setVaultTitles(homeRes.vault.slice(0, 14).map(homeToStage));
    setPersonalised(Boolean(homeRes.personalised));
  }, []);

  const scheduleHomeRefresh = useCallback(() => {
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
        if (inSubsetRef.current) {
          pendingHomeRef.current = res;
        } else {
          pendingHomeRef.current = null;
          applyHomePayload(res);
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
    setActiveMood(next);
    moodController.setMood(next);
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

  const nav = useNavigation({ setMood, closeChatOnMobile, focusStage });
  const rx = useReactions(scheduleHomeRefresh);

  inSubsetRef.current = nav.subset.kind !== 'none';

  // Apply deferred home refresh as soon as user returns from chat/person to Galaxy or Vault
  useEffect(() => {
    if (nav.subset.kind === 'none' && pendingHomeRef.current) {
      const deferred = pendingHomeRef.current;
      pendingHomeRef.current = null;
      applyHomePayload(deferred);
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
    return nav.activeView === 'vault' ? vaultTitles : galaxyTitles;
  }, [galaxyTitles, nav.activeView, nav.subset, vaultTitles]);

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
            const resolved = resolveMoodName(args.mood);
            if (resolved) setMood(resolved);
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
    if (isMobileWidth()) nav.closeDetail();
  }, [nav]);

  const chat = useChat({
    activeMood,
    activeView: nav.activeView,
    inPerson: nav.subset.kind === 'person',
    selectedItem: nav.selectedItem,
    stageTitles,
    onAction: dispatchAgentAction,
    onMemoryChange: rx.applyMemoryChange,
    onOpenChatPrep,
    onPulse: () => setPulseToken((n) => n + 1),
  });

  closeChatRef.current = () => chat.setChatOpen(false);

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
      setSearchOpen(false);
      setLibraryTab(tab);
      setLibraryOpen(true);
      void rx.loadLibrary();
      void rx.loadTasteList();
    },
    [rx.loadLibrary, rx.loadTasteList],
  );

  const closeLibrary = useCallback(() => {
    setLibraryOpen(false);
    libraryBtnRef.current?.focus({ preventScroll: true });
  }, []);

  const openSearch = useCallback(() => {
    setLibraryOpen(false);
    setSearchOpen(true);
  }, []);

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
      nav.cancelPendingPerson();
      nav.setSubset({ kind: 'none' });
      nav.setActiveView(view);
      nav.setPersonError(null);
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
        } else if (nav.selectedItem) {
          nav.closeDetail();
        } else if (nav.subset.kind === 'person' || nav.personLoading) {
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
  }, [chat, closeLibrary, closeSearch, libraryOpen, nav, openSearch, rx, searchOpen]);

  const currentPerson =
    nav.subset.kind === 'person' && nav.subset.stack.length > 0
      ? nav.subset.stack[nav.subset.stack.length - 1]
      : null;

  const statusPrefix = nav.personLoading
    ? null
    : currentPerson
      ? currentPerson.role === 'Cast'
        ? 'Movies with '
        : 'Movies by '
      : nav.subset.kind === 'chat'
        ? 'Showing: '
        : null;

  const statusLabel = nav.personLoading
    ? 'Loading filmography…'
    : currentPerson
      ? currentPerson.name
      : nav.subset.kind === 'chat'
        ? nav.subset.label
        : null;

  const bannerError = serverError ?? nav.personError;
  const showBanner = Boolean(
    bannerError &&
      !(chat.chatOpen && chat.latestChatError && bannerError === chat.latestChatError),
  );
  const lastUndo = rx.undoStack[rx.undoStack.length - 1] ?? null;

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
          canvasRef={canvasRef}
          getScrollContainer={() => nav.detailScrollRef.current}
          onSelectTitle={(item) => void nav.loadTitle(item)}
          onPrefetchTitle={nav.prefetchTitle}
          onBackgroundClick={nav.closeDetail}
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
            ) : (
              <button type="button" className="reset-btn" onClick={() => nav.setPersonError(null)}>
                Dismiss
              </button>
            )}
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
          personLoading={nav.personLoading}
          isPersonView={Boolean(currentPerson || nav.personLoading)}
          hasChatMessages={chat.chatMessages.length > 0}
          fallbackMode={webglUnavailable}
          personalised={personalised}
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
        />

        <div className="corner-notes">
          {lastUndo && (
            <button
              className="undo-btn"
              type="button"
              disabled={rx.undoBusy}
              aria-label={`Undo change for ${lastUndo.title}`}
              onClick={() => void rx.undoLastReaction()}
            >
              Undo
            </button>
          )}
          <div className="disclaimer">
            This product uses the TMDB API but is not endorsed or certified by TMDB.
          </div>
        </div>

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
        reaction={nav.selectedItem ? (rx.reactions[nav.selectedItem.key] ?? EMPTY_REACTION) : EMPTY_REACTION}
        savingReaction={Boolean(nav.selectedItem && rx.savingKeys[nav.selectedItem.key])}
        reactionError={rx.reactionError}
        scrollRef={nav.detailScrollRef}
        onClose={nav.closeDetail}
        onRetry={() => {
          if (nav.selectedItem) void nav.loadTitle(nav.selectedItem);
        }}
        onRetrySynopsis={nav.retrySynopsis}
        onSelectPerson={(id, name, role) => void nav.handleSelectPerson(id, name, role)}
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
    </>
  );
}
