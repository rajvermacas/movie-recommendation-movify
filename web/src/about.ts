import { useSyncExternalStore } from 'react';
import type { MediaType, MoodName } from './types';

export type AboutState = {
  title: string | null;
  titleType: MediaType | null;
  titleId: number | null;
  personName: string | null;
  personId: number | null;
  cleared: boolean;
  tasteVersion: number;
  view: 'stage' | 'title' | 'person' | 'vault';
  activeMood: MoodName;
  activeView: 'galaxy' | 'vault';
  inPerson: boolean;
};

let state: AboutState = {
  title: null, titleType: null, titleId: null, personName: null, personId: null,
  cleared: false, tasteVersion: 0, view: 'stage', activeMood: 'daylight', activeView: 'galaxy', inPerson: false,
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

export function setAboutContext(patch: Partial<AboutState>): void {
  const nextKey = patch.titleId != null && patch.titleType ? `${patch.titleType}:${patch.titleId}` : patch.personId != null ? `person:${patch.personId}` : patch.personName ? `person:${patch.personName}` : null;
  const curKey = state.titleId != null && state.titleType ? `${state.titleType}:${state.titleId}` : state.personId != null ? `person:${state.personId}` : state.personName ? `person:${state.personName}` : null;
  const cleared = nextKey && nextKey !== curKey ? false : state.cleared;
  const next = { ...state, ...patch, cleared };
  // Avoid churn when nothing substantive changed.
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  state = next;
  emit();
}

export function clearAbout(): void {
  if (state.cleared) return;
  state = { ...state, cleared: true };
  emit();
}
export function bumpTasteVersion(): void {
  state = { ...state, tasteVersion: state.tasteVersion + 1 };
  emit();
}
