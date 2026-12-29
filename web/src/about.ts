import { useSyncExternalStore } from 'react';
import type { MediaType, MoodName } from './types';

export type AboutState = {
  title: string | null;
  titleType: MediaType | null;
  titleId: number | null;
  personName: string | null;
  personId: number | null;
  cleared: boolean;
  clearedForTitle: string | null;
  clearedForPerson: number | null;
  tasteVersion: number;
  view: 'stage' | 'title' | 'person' | 'vault';
  activeMood: MoodName;
  activeView: 'galaxy' | 'vault';
  inPerson: boolean;
};

let state: AboutState = {
  title: null, titleType: null, titleId: null, personName: null, personId: null,
  cleared: false, clearedForTitle: null, clearedForPerson: null,
  tasteVersion: 0, view: 'stage', activeMood: 'daylight', activeView: 'galaxy', inPerson: false,
};
const listeners = new Set<() => void>();
function emit() { listeners.forEach((l) => l()); }
function subscribe(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }
function getSnapshot(): AboutState { return state; }
function getServerSnapshot(): AboutState { return state; }

export function useAbout(): AboutState {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
export function getAboutState(): AboutState { return state; }

function titleKeyOf(s: { titleType: MediaType | null; titleId: number | null }): string | null {
  return s.titleId != null && s.titleType ? `${s.titleType}:${s.titleId}` : null;
}

/**
 * "Ask generally" stays in effect for the title (and underlying person) it
 * was cleared on — including when that title closes back to the same
 * person — until the user opens a different title or person.
 */
function effectiveCleared(s: AboutState): boolean {
  const tk = titleKeyOf(s);
  if (tk) return s.clearedForTitle === tk;
  return s.clearedForPerson != null && s.personId === s.clearedForPerson;
}

/** Single writer (useChat): title > real person > nothing, never a category. */
export function setAboutContext(patch: Partial<AboutState>): void {
  const next: AboutState = { ...state, ...patch };
  // Opening a different person expires a title-clear, and vice versa.
  if (next.personId !== state.personId && next.personId != null && next.personId !== state.clearedForPerson) {
    next.clearedForTitle = null;
  }
  const nextTk = titleKeyOf(next);
  if (nextTk && nextTk !== titleKeyOf(state) && nextTk !== state.clearedForTitle) {
    next.clearedForPerson = null;
  }
  next.cleared = effectiveCleared(next);
  // Avoid churn when nothing substantive changed.
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  state = next;
  emit();
}

export function clearAbout(): void {
  const next: AboutState = {
    ...state,
    clearedForTitle: titleKeyOf(state),
    clearedForPerson: state.personId,
    cleared: true,
  };
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  state = next;
  emit();
}
export function bumpTasteVersion(): void {
  state = { ...state, tasteVersion: state.tasteVersion + 1 };
  emit();
}
