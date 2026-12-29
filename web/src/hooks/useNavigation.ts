import { useCallback, useRef, useState } from 'react';
import type {
  MoodName,
  StageTitle,
  TitleDetailsResponse,
} from '../types';
import { titleKey } from '../types';
import { fetchPerson, fetchSynopsis } from '../api';
import { inferMoodFromGenres } from '../moods';
import { prefetchTitleDetails, requestTitleDetails } from '../titleCache';

export type SubsetMode =
  | { kind: 'none' }
  | { kind: 'chat'; label: string; titles: StageTitle[] }
  | { kind: 'person'; stack: PersonFrame[] };

export type PersonFrame = {
  id: number;
  name: string;
  role: string;
  titles: StageTitle[];
  originItem: StageTitle | null;
  prevSubset: SubsetMode;
};

type Params = {
  setMood: (m: MoodName) => void;
  closeChatOnMobile: () => void;
  focusStage: () => void;
};

export function useNavigation({ setMood, closeChatOnMobile, focusStage }: Params) {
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

  const detailReqRef = useRef<AbortController | null>(null);
  const detailSeqRef = useRef(0);
  const synopsisReqRef = useRef<AbortController | null>(null);
  const synopsisSeqRef = useRef(0);
  const personReqRef = useRef<AbortController | null>(null);
  const personSeqRef = useRef(0);
  const detailScrollRef = useRef<HTMLDivElement | null>(null);
  const selectedItemRef = useRef<StageTitle | null>(null);
  selectedItemRef.current = selectedItem;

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
    personSeqRef.current += 1;
    setPersonLoading(false);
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
        const details = await requestTitleDetails(item.type, item.id, true);
        if (ctrl.signal.aborted || reqSeq !== detailSeqRef.current) return;
        setSelectedDetails(details);
        const serverMood = details.mood ?? inferMoodFromGenres(details.genreIds);
        setMood(serverMood);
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
    setMood('daylight');
    focusStage();
  }, [focusStage, setMood]);

  const handleSelectPerson = useCallback(
    async (id: number, name: string, role: string) => {
      // Abort any prior in-flight person request so double-clicks or stale answers never win (rweb.md #5)
      personReqRef.current?.abort();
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
        };

        setSubset((prev) =>
          prev.kind === 'person'
            ? { kind: 'person', stack: [...prev.stack, frame] }
            : { kind: 'person', stack: [frame] },
        );
        setSubsetFocusToken((n) => n + 1);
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
    if (personLoading) {
      cancelPendingPerson();
      return;
    }
    if (selectedItem) {
      closeDetail();
      return;
    }
    if (subset.kind !== 'person' || subset.stack.length === 0) return;
    const stack = subset.stack.slice();
    const popped = stack.pop()!;
    if (stack.length > 0) {
      setSubset({ kind: 'person', stack });
    } else {
      // Restore previous subset (e.g. chat picks) instead of losing it (rweb.md #12)
      setSubset(popped.prevSubset);
    }
    if (popped.originItem) {
      void loadTitle(popped.originItem);
    } else {
      setMood('daylight');
    }
  }, [cancelPendingPerson, closeDetail, loadTitle, personLoading, selectedItem, setMood, subset]);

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
    detailScrollRef,
    cancelPendingPerson,
    loadTitle,
    retrySynopsis,
    prefetchTitle,
    closeDetail,
    handleSelectPerson,
    handlePersonBack,
  };
}
