// #456: a saved request's own variables and tests come along only when the
// mode accepts it.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSavedEntry } from './loadSavedEntry';
import {
  clearRequestVariables,
  getRequestVariables,
  setRequestVariables,
} from './requestScopedVariables';
import { clearRequestTests, getRequestTests, setRequestTests } from './requestTests';
import type { SavedRequest } from './savedRequests';

const entry: SavedRequest = {
  id: 'e',
  name: 'E',
  modeId: 'exec-action',
  orgScope: '',
  savedAt: 1,
  state: {},
  variables: [{ name: 'theirs', value: '1' }],
  tests: [{ id: 't', kind: 'assert', source: 'status', op: 'equals', value: '204' }],
};

beforeEach(() => {
  clearRequestVariables();
  clearRequestTests();
  setRequestVariables('exec-action', [{ name: 'mine', value: '0' }]);
  setRequestTests('exec-action', [
    { id: 'm', kind: 'assert', source: 'status', op: 'equals', value: '200' },
  ]);
});

describe('loadSavedEntry', () => {
  it('a refused entry (sync or async) leaves the current request’s variables and tests', async () => {
    expect(await loadSavedEntry(entry, 'exec-action', () => false)).toBe(false);
    expect(await loadSavedEntry(entry, 'exec-action', async () => false)).toBe(false);
    expect(getRequestVariables('exec-action')).toEqual([{ name: 'mine', value: '0' }]);
    expect(getRequestTests('exec-action').map((t) => t.id)).toEqual(['m']);
  });

  it('a load that throws changes nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await loadSavedEntry(entry, 'exec-action', async () => {
      throw new Error('boom');
    });
    expect(r).toBe(false);
    expect(getRequestVariables('exec-action')).toEqual([{ name: 'mine', value: '0' }]);
  });

  it('an accepted entry (true, or a mode that returns nothing) brings its own', async () => {
    const order: string[] = [];
    const accept = vi.fn(async () => {
      // The mode runs first: the entry's variables aren't in yet.
      order.push(getRequestVariables('exec-action')[0].name);
    });
    expect(await loadSavedEntry(entry, 'exec-action', accept)).toBe(true);
    expect(order).toEqual(['mine']);
    expect(getRequestVariables('exec-action')).toEqual([{ name: 'theirs', value: '1' }]);
    expect(getRequestTests('exec-action').map((t) => t.id)).toEqual(['t']);
    expect(
      await loadSavedEntry(
        { ...entry, variables: undefined, tests: undefined },
        'exec-action',
        () => true,
      ),
    ).toBe(true);
    expect(getRequestVariables('exec-action')).toEqual([]);
    expect(getRequestTests('exec-action')).toEqual([]);
  });
});
