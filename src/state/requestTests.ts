// Request tests (#267) while a request is being edited: one list per mode,
// for this session, like its own variables (state/requestScopedVariables):
// kept across mode switches, dropped when the connection changes. Saving
// writes the list onto the saved entry (`SavedRequest.tests`); loading an
// entry puts its list back.

import { useSyncExternalStore } from 'react';
import { getOrgScope } from './savedRequests';
import { normalizeTests, type TestRule } from '../engine/tests/requestTests';

let org: string | null = null;
const byMode = new Map<string, TestRule[]>();
const listeners = new Set<() => void>();
const EMPTY: TestRule[] = [];

function syncOrg() {
  const current = getOrgScope();
  if (org === current) return;
  org = current;
  byMode.clear();
}

export function getRequestTests(modeId: string): TestRule[] {
  syncOrg();
  return byMode.get(modeId) ?? EMPTY;
}

export function setRequestTests(modeId: string, list: readonly TestRule[] | undefined): void {
  syncOrg();
  const clean = normalizeTests(list ?? []);
  if (clean.length) byMode.set(modeId, clean);
  else byMode.delete(modeId);
  for (const l of listeners) l();
}

/** Test helper. */
export function clearRequestTests(): void {
  byMode.clear();
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The mode's tests, re-rendering when they change. */
export function useRequestTests(modeId: string | null): TestRule[] {
  return useSyncExternalStore(
    subscribe,
    () => (modeId ? getRequestTests(modeId) : EMPTY),
    () => EMPTY,
  );
}
