// The per-org variable store (#227): what's read back from storage, what's
// written, and that each org has its own list.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const org = vi.hoisted(() => ({ current: 'org1.crm.dynamics.com' }));
vi.mock('./activeOrg', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./activeOrg')>()),
  useActiveOrg: () => org.current,
}));

import {
  parseStoredVariables,
  resolveState,
  useVariables,
  VariablesProvider,
  VARIABLES_KEY,
  variableNameProblem,
} from './requestVariables';
import { variableMap } from '../engine/variables';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLDivElement | null = null;
let api: ReturnType<typeof useVariables> | null = null;
const store = new Map<string, unknown>();
const set = vi.fn(async (k: string, v: unknown) => {
  store.set(k, v);
});

function Probe() {
  api = useVariables();
  return null;
}

beforeEach(() => {
  store.clear();
  set.mockClear();
  org.current = 'org1.crm.dynamics.com';
  (window as unknown as { toolboxAPI: unknown }).toolboxAPI = {
    settings: { get: async (k: string) => store.get(k), set },
  };
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  delete (window as unknown as { toolboxAPI?: unknown }).toolboxAPI;
});

async function mount() {
  await act(async () => {
    root!.render(
      <VariablesProvider>
        <Probe />
      </VariablesProvider>,
    );
  });
}

describe('variable store', () => {
  it('reads the active org list from the settings store', async () => {
    store.set(VARIABLES_KEY, {
      version: 1,
      byOrg: {
        'org1.crm.dynamics.com': [{ name: 'acct', value: '1' }],
        'org2.crm.dynamics.com': [{ name: 'acct', value: '2' }],
      },
    });
    await mount();
    expect(api!.variables).toEqual([{ name: 'acct', value: '1' }]);
    expect(api!.map.get('acct')?.value).toBe('1');
  });

  it("writes the active org's list and keeps the others", async () => {
    store.set(VARIABLES_KEY, {
      version: 1,
      byOrg: { 'org2.crm.dynamics.com': [{ name: 'x', value: 'y' }] },
    });
    await mount();
    act(() => api!.setVariables([{ name: 'callerId', value: 's3cret', secret: true }]));
    expect(set).toHaveBeenLastCalledWith(VARIABLES_KEY, {
      version: 1,
      byOrg: {
        'org2.crm.dynamics.com': [{ name: 'x', value: 'y' }],
        'org1.crm.dynamics.com': [{ name: 'callerId', value: 's3cret', secret: true }],
      },
    });
  });

  it('an emptied list removes the org', async () => {
    store.set(VARIABLES_KEY, {
      version: 1,
      byOrg: { 'org1.crm.dynamics.com': [{ name: 'x', value: 'y' }] },
    });
    await mount();
    act(() => api!.setVariables([]));
    expect(set).toHaveBeenLastCalledWith(VARIABLES_KEY, { version: 1, byOrg: {} });
  });
});

describe('parseStoredVariables', () => {
  it('drops anything malformed', () => {
    expect(parseStoredVariables(undefined)).toEqual({ version: 1, byOrg: {} });
    expect(
      parseStoredVariables({
        byOrg: {
          a: [{ name: 'ok', value: 'v', secret: 1 }, { name: 2, value: 'x' }, null],
          b: 'nope',
          c: [],
        },
      }),
    ).toEqual({ version: 1, byOrg: { a: [{ name: 'ok', value: 'v', secret: true }] } });
  });
});

describe('resolveState', () => {
  const map = variableMap([
    { name: 'acct', value: 'A' },
    { name: 'callerId', value: 'S', secret: true },
  ]);

  it('sent resolves everything; shown keeps secrets', () => {
    const r = resolveState({ id: '{{acct}}', h: '{{callerId}}', u: '{{nope}}' }, map);
    expect(r.sent).toEqual({ id: 'A', h: 'S', u: '{{nope}}' });
    expect(r.shown).toEqual({ id: 'A', h: '{{callerId}}', u: '{{nope}}' });
    expect(r.used).toEqual(['acct', 'callerId']);
    expect(r.unknown).toEqual(['nope']);
  });

  it('without a secret, shown is sent', () => {
    const r = resolveState({ id: '{{acct}}' }, map);
    expect(r.shown).toBe(r.sent);
  });
});

describe('variableNameProblem', () => {
  it('names the problem', () => {
    expect(variableNameProblem('', [])).toBe('Give it a name.');
    expect(variableNameProblem('1a', [])).toMatch(/Start with a letter/);
    expect(variableNameProblem('a', [{ name: 'a', value: '' }])).toBe(
      'Another variable has this name.',
    );
    expect(variableNameProblem('a', [])).toBeNull();
  });
});
