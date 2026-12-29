import { useCallback, useRef, useState } from 'react';
import type {
  LibraryItem,
  MediaType,
  MemoryChange,
  OpinionKind,
  ReactionUndoItem,
  TasteEntry,
  TitleReactionState,
} from '../types';
import { titleKey } from '../types';
import {
  clearAllTaste,
  deleteReaction,
  deleteTasteEntry,
  fetchLibrary,
  fetchTaste,
  postReaction,
  putReactionReason,
} from '../api';
import { logDebug } from '../debugLog';

export const EMPTY_REACTION: TitleReactionState = {
  loved: false,
  notForMe: false,
  watched: false,
};

/**
 * Derive per-title reaction flags from taste entries sorted oldest -> newest
 * so the newest opinion always wins (fixes rweb.md #2).
 */
export function buildReactionsFromEntries(
  entries: readonly TasteEntry[],
): Record<string, TitleReactionState> {
  const ordered = [...entries].sort((a, b) => a.createdAt - b.createdAt);
  const map: Record<string, TitleReactionState> = {};

  for (const entry of ordered) {
    const ref = entry.titleRef;
    if (!ref) continue;
    const isLoved = entry.kind === 'loved' || entry.kind === 'like';
    const isNotForMe = entry.kind === 'not_for_me';
    const isSeen = entry.kind === 'seen';
    if (!isLoved && !isNotForMe && !isSeen) continue;

    const cur = map[ref] ?? { loved: false, notForMe: false, watched: false };
    if (isLoved) {
      cur.loved = true;
      cur.notForMe = false;
    } else if (isNotForMe) {
      cur.notForMe = true;
      cur.loved = false;
    } else if (isSeen) {
      cur.watched = true;
    }
    cur.watched = cur.watched || cur.loved || cur.notForMe;
    map[ref] = cur;
  }

  return map;
}

/** Newest not_for_me reason for a title ref, or null. */
export function reasonForTitle(entries: readonly TasteEntry[], ref: string): string | null {
  let best: TasteEntry | null = null;
  for (const e of entries) {
    if (e.titleRef === ref && e.kind === 'not_for_me' && (!best || e.createdAt >= best.createdAt)) best = e;
  }
  return best?.reason ?? null;
}

export function isSeenOnlyRef(entries: readonly TasteEntry[], ref: string): boolean {
  let hasSeen = false;
  let hasOpinion = false;
  for (const e of entries) {
    if (e.titleRef !== ref) continue;
    if (e.kind === 'seen') hasSeen = true;
    if (e.kind === 'loved' || e.kind === 'like' || e.kind === 'not_for_me') hasOpinion = true;
  }
  return hasSeen && !hasOpinion;
}

export function useReactions(onTasteMutated: (reactionKey?: string | null) => void) {
  const [tasteEntries, setTasteEntries] = useState<TasteEntry[]>([]);
  const [reactions, setReactions] = useState<Record<string, TitleReactionState>>({});
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [tasteLoading, setTasteLoading] = useState(false);
  const [tasteError, setTasteError] = useState<string | null>(null);
  const [savingKeys, setSavingKeys] = useState<Record<string, boolean>>({});
  const [reactionError, setReactionError] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<ReactionUndoItem[]>([]);
  const [undoBusy, setUndoBusy] = useState(false);

  const tasteReqIdRef = useRef(0);
  const libraryReqIdRef = useRef(0);
  const tasteAbortRef = useRef<AbortController | null>(null);
  const libraryAbortRef = useRef<AbortController | null>(null);

  const loadTasteList = useCallback(async () => {
    tasteAbortRef.current?.abort();
    const ctrl = new AbortController();
    tasteAbortRef.current = ctrl;
    const reqId = ++tasteReqIdRef.current;

    setTasteLoading(true);
    setTasteError(null);
    try {
      const res = await fetchTaste(ctrl.signal);
      if (reqId !== tasteReqIdRef.current || ctrl.signal.aborted) return;
      setTasteEntries(res.entries);
      setReactions(buildReactionsFromEntries(res.entries));
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      if (reqId !== tasteReqIdRef.current) return;
      setTasteError(err instanceof Error ? err.message : 'Could not load your saved taste.');
    } finally {
      if (reqId === tasteReqIdRef.current) setTasteLoading(false);
    }
  }, []);

  const loadLibrary = useCallback(async () => {
    libraryAbortRef.current?.abort();
    const ctrl = new AbortController();
    libraryAbortRef.current = ctrl;
    const reqId = ++libraryReqIdRef.current;

    setLibraryLoading(true);
    setLibraryError(null);
    try {
      const res = await fetchLibrary(ctrl.signal);
      if (reqId !== libraryReqIdRef.current || ctrl.signal.aborted) return;
      setLibraryItems(res.items);
      // Sync reactions for any TMDB-backed library item cleanly
      setReactions((prev) => {
        const next = { ...prev };
        for (const item of res.items) {
          if (item.type && item.id !== null) {
            next[titleKey(item.type, item.id)] = {
              loved: item.loved,
              notForMe: item.notForMe,
              watched: item.watched,
            };
          }
        }
        return next;
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      if (reqId !== libraryReqIdRef.current) return;
      setLibraryError(err instanceof Error ? err.message : 'Could not load your library.');
    } finally {
      if (reqId === libraryReqIdRef.current) setLibraryLoading(false);
    }
  }, []);

  const seedFromEntries = useCallback((entries: TasteEntry[]) => {
    setTasteEntries(entries);
    setReactions(buildReactionsFromEntries(entries));
  }, []);

  /**
   * Apply one of the two opinions ("loved" or "not_for_me").
   * Clicking the active button clears every reaction (loved, not_for_me, seen) for the title.
   */
  const toggleOpinion = useCallback(
    async (
      target: { type: MediaType; id: number; title: string },
      kind: OpinionKind,
    ): Promise<TitleReactionState | null> => {
      const key = titleKey(target.type, target.id);
      if (savingKeys[key]) return null;

      const prevState = reactions[key] ?? EMPTY_REACTION;
      const prevSeenOnly = isSeenOnlyRef(tasteEntries, key);
      const prevReason = reasonForTitle(tasteEntries, key);
      const turningOff = (kind === 'loved' && prevState.loved) || (kind === 'not_for_me' && prevState.notForMe);

      setSavingKeys((prev) => ({ ...prev, [key]: true }));
      setReactionError(null);
      try {
        let newState: TitleReactionState;
        let createdEntryId: string | null = null;
        let resultReason: string | null = null;
        if (turningOff) {
          newState = await deleteReaction({ type: target.type, id: target.id });
          setTasteEntries((prev) => prev.filter((e) => e.titleRef !== key));
        } else {
          const res = await postReaction({
            type: target.type,
            id: target.id,
            title: target.title,
            reaction: kind,
          });
          newState = { loved: res.loved, notForMe: res.notForMe, watched: res.watched };
          createdEntryId = res.entry?.id ?? null;
          resultReason = res.entry?.reason ?? null;
          setTasteEntries((prev) => {
            const replaced = new Set(res.replacedIds ?? []);
            const filtered = prev.filter((e) => !replaced.has(e.id));
            return res.entry ? [res.entry, ...filtered.filter((e) => e.id !== res.entry!.id)] : filtered;
          });
        }

        setReactions((prev) => ({ ...prev, [key]: newState }));
        setLibraryItems((prev) =>
          prev
            .map((it) =>
              it.type === target.type && it.id === target.id
                ? {
                    ...it,
                    loved: newState.loved,
                    notForMe: newState.notForMe,
                    watched: newState.watched,
                    reason: newState.notForMe ? resultReason : null,
                    updatedAt: Date.now(),
                  }
                : it,
            )
            .filter((it) =>
              it.type === target.type && it.id === target.id
                ? newState.loved || newState.notForMe || newState.watched
                : true,
            ),
        );
        setUndoStack((prev) => [
          ...prev,
          {
            key,
            type: target.type,
            id: target.id,
            title: target.title,
            prevState,
            prevSeenOnly,
            newState,
            createdEntryId,
            prevReason,
          },
        ]);
        onTasteMutated(key);
        return newState;
      } catch (err) {
        setReactionError(err instanceof Error ? err.message : 'Could not save reaction.');
        return null;
      } finally {
        setSavingKeys((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    },
    [onTasteMutated, reactions, savingKeys, tasteEntries],
  );

  /** Remove all reactions for a TMDB-backed title (used in Library Remove button). */
  const clearTitleReactions = useCallback(
    async (target: { type: MediaType; id: number; title: string }) => {
      const key = titleKey(target.type, target.id);
      const prevState = reactions[key] ?? EMPTY_REACTION;
      const prevSeenOnly = isSeenOnlyRef(tasteEntries, key);
      if (savingKeys[key]) return;

      setSavingKeys((prev) => ({ ...prev, [key]: true }));
      setReactionError(null);
      try {
        const newState = await deleteReaction({ type: target.type, id: target.id });
        setReactions((prev) => ({ ...prev, [key]: newState }));
        setTasteEntries((prev) => prev.filter((e) => e.titleRef !== key));
        setLibraryItems((prev) =>
          prev.filter((it) => !(it.type === target.type && it.id === target.id)),
        );
        setUndoStack((prev) => [
          ...prev,
          {
            key,
            type: target.type,
            id: target.id,
            title: target.title,
            prevState,
            prevSeenOnly,
            newState,
            createdEntryId: null,
            prevReason: reasonForTitle(tasteEntries, key),
          },
        ]);
        onTasteMutated(key);
      } catch (err) {
        setReactionError(err instanceof Error ? err.message : 'Could not remove title.');
      } finally {
        setSavingKeys((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    },
    [onTasteMutated, reactions, savingKeys, tasteEntries],
  );

  /** Remove a library item that has no TMDB id using its entryIds. */
  const removeUnlinkedLibraryItem = useCallback(
    async (item: LibraryItem) => {
      setLibraryError(null);
      try {
        for (const eid of item.entryIds) {
          await deleteTasteEntry(eid);
        }
        const removedSet = new Set(item.entryIds);
        setTasteEntries((prev) => prev.filter((e) => !removedSet.has(e.id)));
        setLibraryItems((prev) => prev.filter((it) => it !== item));
        onTasteMutated(null);
      } catch (err) {
        setLibraryError(err instanceof Error ? err.message : 'Could not remove entry.');
      }
    },
    [onTasteMutated],
  );

  const undoLastReaction = useCallback(async () => {
    if (undoBusy) return;
    const last = undoStack[undoStack.length - 1];
    if (!last) return;

    setUndoBusy(true);
    setReactionError(null);
    setUndoStack((prev) => prev.slice(0, -1));
    try {
      // Restore exact previous state for this title
      let restored: TitleReactionState = await deleteReaction({
        type: last.type,
        id: last.id,
      });
      if (last.prevState.loved) {
        const res = await postReaction({
          type: last.type,
          id: last.id,
          title: last.title,
          reaction: 'loved',
        });
        restored = { loved: res.loved, notForMe: res.notForMe, watched: res.watched };
      } else if (last.prevState.notForMe) {
        const res = await postReaction({
          type: last.type,
          id: last.id,
          title: last.title,
          reaction: 'not_for_me',
        });
        restored = { loved: res.loved, notForMe: res.notForMe, watched: res.watched };
      } else if (last.prevSeenOnly || last.prevState.watched) {
        const res = await postReaction({
          type: last.type,
          id: last.id,
          title: last.title,
          reaction: 'seen',
        });
        restored = { loved: res.loved, notForMe: res.notForMe, watched: res.watched };
      }
      // Restore the not-for-me reason the undone change had removed (best
      // effort; the reaction itself is already restored above).
      if (restored.notForMe && last.prevReason) {
        try {
          await putReactionReason({ type: last.type, id: last.id, reason: last.prevReason });
        } catch {
          // Reason restore is decorative; keep the restored reaction.
        }
      }
      setReactions((prev) => ({ ...prev, [last.key]: restored }));
      await loadTasteList();
      void loadLibrary();
      onTasteMutated(last.key);
    } catch (err) {
      setReactionError(err instanceof Error ? err.message : 'Could not undo last change.');
      await loadTasteList();
    } finally {
      setUndoBusy(false);
    }
  }, [loadLibrary, loadTasteList, onTasteMutated, undoBusy, undoStack]);

  const applyMemoryChange = useCallback(
    (change: MemoryChange) => {
      setTasteEntries((prev) => {
        let next = prev;
        if (change.action === 'cleared') {
          next = [];
        } else {
          const removeIds = new Set<string>(change.replacedIds ?? []);
          if (change.action === 'forgot' && change.entry?.id) {
            removeIds.add(change.entry.id);
          }
          if (removeIds.size > 0) {
            next = next.filter((e) => !removeIds.has(e.id));
          }
          if ((change.action === 'added' || change.action === 'replaced') && change.entry) {
            next = [change.entry, ...next.filter((e) => e.id !== change.entry!.id)];
          }
        }
        setReactions(buildReactionsFromEntries(next));
        if (change.action === 'forgot' && change.entry?.titleRef) {
          const ref = change.entry.titleRef;
          setUndoStack((u) => u.filter((item) => item.key !== ref));
        }
        if (change.action === 'cleared') {
          setUndoStack([]);
        }
        return next;
      });
      onTasteMutated(null);
    },
    [onTasteMutated],
  );

  const deleteTasteOne = useCallback(
    async (id: string) => {
      setTasteError(null);
      try {
        await deleteTasteEntry(id);
        setTasteEntries((prev) => {
          const removed = prev.find((e) => e.id === id);
          const next = prev.filter((e) => e.id !== id);
          setReactions(buildReactionsFromEntries(next));
          if (removed?.titleRef) {
            const ref = removed.titleRef;
            setUndoStack((u) => u.filter((item) => item.key !== ref));
          }
          return next;
        });
        void loadLibrary();
        onTasteMutated(null);
      } catch (err) {
        setTasteError(err instanceof Error ? err.message : 'Could not remove that item.');
      }
    },
    [loadLibrary, onTasteMutated],
  );

  const forgetAllTaste = useCallback(async () => {
    setTasteError(null);
    try {
      await clearAllTaste();
      setTasteEntries([]);
      setReactions({});
      setLibraryItems([]);
      setUndoStack([]);
      onTasteMutated(null);
    } catch (err) {
      setTasteError(err instanceof Error ? err.message : 'Could not clear saved taste.');
    }
  }, [onTasteMutated]);

  /**
   * Save (or clear, with '') the optional reason on a not_for_me title.
   * Never logs the text — only that it was saved and its length.
   */
  const saveReason = useCallback(
    async (
      target: { type: MediaType; id: number; title: string },
      reasonRaw: string,
    ): Promise<{ ok: boolean; error?: string }> => {
      const key = titleKey(target.type, target.id);
      const reason = reasonRaw.trim().slice(0, 240);
      try {
        const res = await putReactionReason({ type: target.type, id: target.id, reason });
        setTasteEntries((prev) => prev.map((e) => (e.id === res.entry.id ? res.entry : e)));
        setLibraryItems((prev) =>
          prev.map((it) =>
            it.type === target.type && it.id === target.id ? { ...it, reason: res.reason } : it,
          ),
        );
        logDebug('reaction.reason.saved', { key, length: res.reason?.length ?? 0 });
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Could not save your reason.',
        };
      }
    },
    [],
  );

  return {
    tasteEntries,
    reactions,
    libraryItems,
    libraryLoading,
    libraryError,
    tasteLoading,
    tasteError,
    savingKeys,
    reactionError,
    setReactionError,
    undoStack,
    undoBusy,
    seedFromEntries,
    loadTasteList,
    loadLibrary,
    toggleOpinion,
    saveReason,
    clearTitleReactions,
    removeUnlinkedLibraryItem,
    undoLastReaction,
    applyMemoryChange,
    deleteTasteOne,
    forgetAllTaste,
  };
}
