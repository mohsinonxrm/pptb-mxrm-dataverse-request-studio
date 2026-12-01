// #459: opening a recent run in Execute Action / Function keeps the save
// baseline, even though the load resolves the action asynchronously.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import type { VariableUse } from '../host/requestVariables';

const host = vi.hoisted(() => ({
  liveTable: undefined as unknown,
  associate: vi.fn(),
  disassociate: vi.fn(),
  action: vi.fn(),
  function: vi.fn(),
  workflow: vi.fn(),
  urlBar: null as null | {
    url: string;
    variables?: VariableUse;
    disabledReason?: string | null;
    onExecute: () => Promise<unknown> | void;
  },
  code: null as null | {
    inputs: { built: { relativeUrl: string }; headers: Record<string, string>; body?: unknown };
  },
}));
vi.mock('../shell/UrlBar', () => ({
  UrlBar: (p: typeof host.urlBar) => {
    host.urlBar = p;
    return null;
  },
}));
vi.mock('../views/CodeView', () => ({
  CodeView: (p: typeof host.code) => {
    host.code = p;
    return null;
  },
}));
vi.mock('../views/ResultsView', () => ({ ResultsView: () => null }));
// The pickers load the live CSDL; these tests seed the pick through the draft.
vi.mock('../editors/ActionPicker', () => ({ ActionPicker: () => null }));
vi.mock('../host/useLiveMetadata', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../host/useLiveMetadata')>()),
  useLiveTable: () => ({ table: host.liveTable, loading: false, error: null }),
  useWarmReferencedTables: () => ({ version: 0, pending: [], failed: [] }),
}));
vi.mock('../host/useScopedEntities', () => ({
  useScopedEntities: () => ({
    entities: [{ logicalName: 'account' }],
    allEntities: [{ logicalName: 'account' }],
    allLoading: false,
    loading: false,
    error: null,
    retry: () => {},
    needsSetup: false,
    scopeMode: 'all',
  }),
}));
vi.mock('../engine/runtime', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../engine/runtime')>();
  return {
    ...orig,
    runtime: {
      ...orig.runtime,
      associate: host.associate,
      disassociate: host.disassociate,
      action: host.action,
      function: host.function,
      workflow: host.workflow,
    },
  };
});
// The CSDL operations the Execute modes use.
const catalog = vi.hoisted(() => {
  const op = (
    name: string,
    kind: 'Action' | 'Function',
    binding: Record<string, string>,
    parameters: Record<string, unknown>[],
  ) => ({
    name,
    kind,
    namespace: 'Microsoft.Dynamics.CRM',
    binding,
    parameters,
    returnType: { kind: 'void', typeName: 'void' },
    source: 'oob',
  });
  const list = [
    op('new_Notify', 'Action', { kind: 'unbound' }, [
      { name: 'Message', type: 'Edm.String', required: true },
      { name: 'Count', type: 'Edm.Int32', required: false },
    ]),
    op('new_Find', 'Function', { kind: 'unbound' }, [
      { name: 'Name', type: 'Edm.String', required: true },
      { name: 'Owner', type: 'Edm.Guid', required: false },
    ]),
  ];
  return { find: (name: string) => list.find((a) => a.name === name) };
});
vi.mock('../host/csdlProvider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../host/csdlProvider')>()),
  findActionSync: catalog.find,
  actions: { find: async (name: string) => catalog.find(name) },
}));

import { ExecuteActionMode } from './ExecuteActionMode';
import { ExecuteFunctionMode } from './ExecuteFunctionMode';
import { StaticVariablesProvider } from '../host/requestVariables';
import { SaveContextRoot, type SaveContextValue } from '../state/SaveContext';
import {
  getOrgScope,
  hashState,
  serializeExecuteAction,
  serializeExecuteFunction,
} from '../state/savedRequests';
import { clearModeDrafts, writeModeDraft } from '../state/modeDrafts';
import { __resetHistoryCache } from '../state/runHistory';
import { __clearLiveTables, findTable } from '../metadata/metadata';
import { defaultReadHeaders, defaultWriteHeaders } from '../editors/HeadersEditor';
import { registerFixtureTables } from '../test/fixtures';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const OK = {
  status: 204,
  statusText: 'No Content',
  ms: 1,
  bytes: 0,
  ok: true,
  outcome: 'ok',
  body: null,
  headers: {},
};

let root: Root | null = null;
let el: HTMLDivElement | null = null;
let published: SaveContextValue | null = null;
beforeEach(() => {
  __clearLiveTables();
  registerFixtureTables();
  __resetHistoryCache();
  localStorage.clear();
  host.liveTable = findTable('account');
  for (const fn of [host.action, host.function]) {
    fn.mockReset();
    fn.mockResolvedValue(OK);
  }
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  __clearLiveTables();
  clearModeDrafts();
});

function mount(node: React.ReactNode) {
  act(() =>
    root!.render(
      <FluentProvider theme={webLightTheme}>
        <StaticVariablesProvider variables={[]}>
          <SaveContextRoot value={published} setValue={(v) => (published = v)}>
            {node}
          </SaveContextRoot>
        </StaticVariablesProvider>
      </FluentProvider>,
    ),
  );
}
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

/** Execute once, then open that run from Recent runs. */
async function runThenOpenRecent() {
  await act(async () => {
    await host.urlBar!.onExecute();
  });
  const recent = [
    ...el!.querySelectorAll<HTMLElement>('button, [role=button], [role=option]'),
  ].find((b) => /just now/.test(b.textContent ?? ''));
  expect(recent).toBeDefined();
  act(() => recent!.click());
  await settle();
  await settle();
}

describe('opening a recent run keeps the save baseline (#459)', () => {
  it('Execute Action', async () => {
    const state = {
      actionName: 'new_Notify',
      boundRecordId: null,
      paramValues: { Message: 'hi' },
      headers: defaultWriteHeaders(),
      category: 'oob' as const,
    };
    writeModeDraft(getOrgScope(), 'exec-action:oob', {
      state: serializeExecuteAction({ ...state, dirty: new Set() }),
      lastSavedId: 'saved-1',
      lastSavedHash: hashState(serializeExecuteAction({ ...state, dirty: new Set() })),
    });
    mount(<ExecuteActionMode themeMode="light" category="oob" />);
    await settle();
    expect(published?.lastSavedId).toBe('saved-1');
    await runThenOpenRecent();
    expect(published?.lastSavedId).toBe('saved-1');
  });

  it('Execute Function', async () => {
    const state = {
      functionName: 'new_Find',
      boundRecordId: null,
      paramValues: { Name: 'x' },
      headers: defaultReadHeaders(),
      useParameterAliases: false,
    };
    writeModeDraft(getOrgScope(), 'exec-function', {
      state: serializeExecuteFunction({ ...state, dirty: new Set() } as never),
      lastSavedId: 'saved-2',
      lastSavedHash: hashState(serializeExecuteFunction({ ...state, dirty: new Set() } as never)),
    });
    mount(<ExecuteFunctionMode themeMode="light" />);
    await settle();
    expect(published?.lastSavedId).toBe('saved-2');
    await runThenOpenRecent();
    expect(published?.lastSavedId).toBe('saved-2');
  });
});
