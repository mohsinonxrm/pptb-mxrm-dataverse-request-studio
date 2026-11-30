// This session's response bodies, so two runs can be compared (#231).
//
// Run history never keeps a response body (#226): bodies hold record data,
// and history is written to localStorage. Comparing runs needs them, so
// they're kept here instead, in memory only, for this session: closing the
// tool forgets them, and clearing history clears them too.
//
// Bodies are keyed by environment, mode and run id, like the runs. Memory
// is bounded: at most MAX_BODIES bodies and about MAX_TOTAL_CHARS of JSON,
// the oldest going first. A body over MAX_BODY_CHARS isn't kept; its run
// is listed as too large to compare.

import { useSyncExternalStore } from 'react';
import { getOrgScope } from './savedRequests';

/** Bodies kept at most, across modes and environments. */
export const MAX_BODIES = 40;
/** About how much JSON the kept bodies may add up to. */
export const MAX_TOTAL_CHARS = 60_000_000;
/** A body larger than this (as JSON, estimated) isn't kept. */
export const MAX_BODY_CHARS = 20_000_000;

export type RunBody =
  | { body: unknown; tooLarge?: undefined }
  | { tooLarge: true; body?: undefined };

interface Entry {
  value: RunBody;
  size: number;
}

const entries = new Map<string, Entry>();
let total = 0;
let version = 0;
const listeners = new Set<() => void>();

const keyOf = (scope: string, modeId: string, runId: string) =>
  `${scope}\u0000${modeId}\u0000${runId}`;

const jsonLength = (v: unknown): number => {
  try {
    return JSON.stringify(v)?.length ?? 4;
  } catch {
    return Infinity;
  }
};

/** Rows a large list's size is estimated from. */
const SAMPLE_ROWS = 40;

/**
 * About how long `body` is as JSON. A large row list is sampled (rows spread
 * across it, times the row count) so a Retrieve all that updates its body on
 * every page doesn't serialize every row each time.
 */
export function estimateSize(body: unknown): number {
  const rows = Array.isArray(body)
    ? body
    : body && typeof body === 'object' && Array.isArray((body as { value?: unknown }).value)
      ? ((body as { value: unknown[] }).value as unknown[])
      : null;
  if (!rows || rows.length <= 50) return jsonLength(body);
  const step = rows.length / SAMPLE_ROWS;
  const sample = Array.from({ length: SAMPLE_ROWS }, (_, i) => rows[Math.floor(i * step)]);
  const per = jsonLength(sample) / sample.length;
  return Math.ceil(per * rows.length) + 64;
}

function changed(): void {
  version++;
  listeners.forEach((fn) => fn());
}

/** Keep (or replace) a run's body. */
export function putRunBody(
  modeId: string,
  runId: string,
  body: unknown,
  scope = getOrgScope(),
): void {
  const key = keyOf(scope, modeId, runId);
  const old = entries.get(key);
  if (old) {
    total -= old.size;
    entries.delete(key);
  }
  const size = estimateSize(body);
  const entry: Entry =
    size > MAX_BODY_CHARS ? { value: { tooLarge: true }, size: 0 } : { value: { body }, size };
  entries.set(key, entry);
  total += entry.size;
  // Oldest first, never the one just added.
  for (const [k, e] of entries) {
    if (entries.size <= MAX_BODIES && total <= MAX_TOTAL_CHARS) break;
    if (k === key) continue;
    entries.delete(k);
    total -= e.size;
  }
  changed();
}

/** A run's kept body; `undefined` when this session has none for it. */
export function getRunBody(
  modeId: string,
  runId: string,
  scope = getOrgScope(),
): RunBody | undefined {
  return entries.get(keyOf(scope, modeId, runId))?.value;
}

/** Forget every kept body (history cleared). */
export function clearRunBodies(): void {
  if (entries.size === 0) return;
  entries.clear();
  total = 0;
  changed();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Re-renders when a body is kept or forgotten; the value is a change counter. */
export function useRunBodiesVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  );
}

/** Tests: forget everything. */
export function __resetRunBodies(): void {
  entries.clear();
  total = 0;
  version = 0;
}
