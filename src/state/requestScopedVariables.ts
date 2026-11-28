// Request variables (#227 PR 3): `{{name}}` values that belong to one
// request, saved with it and used before the environment's.
//
// While a request is being edited they live here, one list per mode, for
// this session, like the mode drafts (state/modeDrafts): kept across mode
// switches, dropped when the connection changes. Saving writes the list onto
// the saved entry (`SavedRequest.variables`); loading an entry puts its list
// back. They're never secret: a secret belongs to the environment.

import { useSyncExternalStore } from 'react';
import { getOrgScope } from './savedRequests';
import { normalizeRequestVariables, type RequestVariable } from '../engine/variables';

export { normalizeRequestVariables };

let org: string | null = null;
const byMode = new Map<string, RequestVariable[]>();
const listeners = new Set<() => void>();
const EMPTY: RequestVariable[] = [];

function syncOrg() {
  const current = getOrgScope();
  if (org === current) return;
  org = current;
  byMode.clear();
}

export function getRequestVariables(modeId: string): RequestVariable[] {
  syncOrg();
  return byMode.get(modeId) ?? EMPTY;
}

export function setRequestVariables(modeId: string, list: readonly RequestVariable[]): void {
  syncOrg();
  const clean = normalizeRequestVariables(list);
  if (clean.length) byMode.set(modeId, clean);
  else byMode.delete(modeId);
  for (const l of listeners) l();
}

/** Test helper. */
export function clearRequestVariables(): void {
  byMode.clear();
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The mode's request variables, re-rendering when they change. */
export function useRequestVariables(modeId: string): RequestVariable[] {
  return useSyncExternalStore(
    subscribe,
    () => getRequestVariables(modeId),
    () => EMPTY,
  );
}

/** Same names and values, in the same order. */
export function sameVariables(
  a: readonly RequestVariable[] | undefined,
  b: readonly RequestVariable[] | undefined,
): boolean {
  const x = a ?? EMPTY;
  const y = b ?? EMPTY;
  return x.length === y.length && x.every((v, i) => v.name === y[i].name && v.value === y[i].value);
}
