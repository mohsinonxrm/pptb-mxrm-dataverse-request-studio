// This session's response bodies, kept to compare runs (#231).
import { beforeEach, describe, expect, it } from 'vitest';
import {
  __resetRunBodies,
  clearRunBodies,
  estimateSize,
  getRunBody,
  MAX_BODIES,
  MAX_BODY_CHARS,
  putRunBody,
} from './runBodies';
import { __resetHistoryCache, addRun, clearAllHistory } from './runHistory';

beforeEach(() => {
  __resetRunBodies();
  __resetHistoryCache();
  localStorage.clear();
});

describe('runBodies', () => {
  it('keeps a body per environment, mode and run', () => {
    putRunBody('retrieve-single', 'r-1', { name: 'A' }, 'org1');
    expect(getRunBody('retrieve-single', 'r-1', 'org1')).toEqual({ body: { name: 'A' } });
    expect(getRunBody('retrieve-single', 'r-1', 'org2')).toBeUndefined();
    expect(getRunBody('retrieve-multiple', 'r-1', 'org1')).toBeUndefined();
  });

  it('replaces a run’s body (a later page)', () => {
    putRunBody('m', 'r-1', { value: [1] }, 's');
    putRunBody('m', 'r-1', { value: [1, 2] }, 's');
    expect(getRunBody('m', 'r-1', 's')).toEqual({ body: { value: [1, 2] } });
  });

  it(`keeps at most ${MAX_BODIES}, the oldest going first`, () => {
    for (let i = 0; i <= MAX_BODIES; i++) putRunBody('m', `r-${i}`, i, 's');
    expect(getRunBody('m', 'r-0', 's')).toBeUndefined();
    expect(getRunBody('m', 'r-1', 's')).toEqual({ body: 1 });
    expect(getRunBody('m', `r-${MAX_BODIES}`, 's')).toEqual({ body: MAX_BODIES });
  });

  it('marks a body over the limit as too large instead of keeping it', () => {
    const rows = Array.from({ length: 60 }, () => ({ x: 'y'.repeat(MAX_BODY_CHARS / 50) }));
    putRunBody('m', 'big', { value: rows }, 's');
    expect(getRunBody('m', 'big', 's')).toEqual({ tooLarge: true });
  });

  it('estimates a long row list from a sample', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ id: i % 10 }));
    const exact = JSON.stringify({ value: rows }).length;
    expect(Math.abs(estimateSize({ value: rows }) - exact)).toBeLessThan(exact * 0.1);
  });

  it('samples rows from across a long list, not just its start', () => {
    const big = 'z'.repeat(100_000);
    const rows = Array.from({ length: 60 }, (_, i) => (i < 20 ? { id: i } : { id: i, big }));
    expect(estimateSize({ value: rows })).toBeGreaterThan(40 * 100_000 * 0.5);
  });

  it('clearing history clears the bodies', () => {
    putRunBody('m', 'r-1', 1);
    clearAllHistory();
    expect(getRunBody('m', 'r-1')).toBeUndefined();
    putRunBody('m', 'r-2', 2);
    clearRunBodies();
    expect(getRunBody('m', 'r-2')).toBeUndefined();
  });
});

describe('addRun with a body', () => {
  const run = {
    modeId: 'retrieve-single',
    url: '/api/data/v9.2/accounts(1)',
    method: 'GET',
    status: 200,
    ms: 3,
  };

  // The setter keeps it (useRecentRuns, in runHistory.test), under the
  // environment it records the run in.
  it('carries the body for the setter, never in the run', () => {
    const u = addRun({ ...run, id: 'r-9', body: { name: 'secret row' } });
    const [r] = u([]);
    expect(r).not.toHaveProperty('body');
    expect(u.runBody).toEqual({
      modeId: 'retrieve-single',
      id: 'r-9',
      body: { name: 'secret row' },
    });
    expect(getRunBody('retrieve-single', 'r-9')).toBeUndefined();
  });

  it('the id it stamps is the one the body goes with', () => {
    const u = addRun({ ...run, body: 1 });
    expect(u.runBody?.id).toBe(u([])[0].id);
  });

  it('a run without a body, or with a null one (a 204), carries none', () => {
    expect(addRun({ ...run, id: 'r-7' }).runBody).toBeUndefined();
    expect(addRun({ ...run, id: 'r-8', body: null }).runBody).toBeUndefined();
  });
});
