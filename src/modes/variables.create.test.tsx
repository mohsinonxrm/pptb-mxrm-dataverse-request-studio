// Variables in Create (#227): the pattern every mode follows. The URL bar,
// Code tab and Execute see resolved values; a secret stays {{name}} in what's
// shown but its value is sent; the draft keeps the placeholders.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import type { VariableUse } from '../host/requestVariables';

const host = vi.hoisted(() => ({
  liveTable: undefined as unknown,
  create: vi.fn(),
  urlBar: null as null | {
    url: string;
    variables?: VariableUse;
    disabledReason?: string | null;
    onExecute: () => Promise<unknown> | void;
  },
  code: null as null | { inputs: { headers: Record<string, string>; body: unknown } },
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
  return { ...orig, runtime: { ...orig.runtime, create: host.create } };
});

import { CreateMode } from './CreateMode';
import { StaticVariablesProvider } from '../host/requestVariables';
import { SaveContextRoot, type SaveContextValue } from '../state/SaveContext';
import { getOrgScope, serializeCreate } from '../state/savedRequests';
import { clearModeDrafts, readModeDraft, writeModeDraft } from '../state/modeDrafts';
import { __clearLiveTables, findTable } from '../metadata/metadata';
import { emptyPrefer } from '../editors/PreferEditor';
import { defaultWriteHeaders } from '../editors/HeadersEditor';
import { registerFixtureTables } from '../test/fixtures';
import { defaultBypassOptions, type CreateState } from '../state/writeState';
import type { RequestVariable } from '../engine/variables';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const CALLER = 'da464155-eb04-4c75-955d-f78e36bda8fc';
const VARS: RequestVariable[] = [
  { name: 'city', value: `O'Hare "North"` },
  { name: 'revenue', value: '1250' },
  { name: 'callerId', value: CALLER, secret: true },
];

let root: Root | null = null;
let el: HTMLDivElement | null = null;
let published: SaveContextValue | null = null;
beforeEach(() => {
  __clearLiveTables();
  registerFixtureTables();
  host.liveTable = findTable('account');
  host.urlBar = null;
  host.code = null;
  host.create.mockReset();
  host.create.mockResolvedValue({
    status: 204,
    statusText: 'No Content',
    ms: 1,
    bytes: 0,
    ok: true,
    outcome: 'ok',
    body: null,
    headers: {},
  });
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

function state(over: Partial<CreateState> = {}): CreateState {
  return {
    table: 'account',
    fieldValues: {},
    nullFields: [],
    rawBody: '{ "name": "{{city}}", "revenue": {{revenue}} }',
    prefer: emptyPrefer(),
    headers: [
      ...defaultWriteHeaders(),
      { id: 'caller', name: 'CallerObjectId', value: '{{callerId}}', enabled: true },
    ],
    returnSelect: [],
    duplicateDetection: false,
    bypass: defaultBypassOptions(),
    dirty: new Set(),
    ...over,
  };
}

function render(s: CreateState, vars: RequestVariable[] = VARS) {
  writeModeDraft(getOrgScope(), 'create', {
    state: serializeCreate(s),
    lastSavedId: undefined,
    lastSavedHash: null,
  });
  act(() =>
    root!.render(
      <FluentProvider theme={webLightTheme}>
        <StaticVariablesProvider variables={vars}>
          <SaveContextRoot value={published} setValue={(v) => (published = v)}>
            <CreateMode themeMode="light" />
          </SaveContextRoot>
        </StaticVariablesProvider>
      </FluentProvider>,
    ),
  );
}

const showCode = () => {
  const tab = [...el!.querySelectorAll<HTMLElement>('[role=tab]')].find((t) =>
    t.textContent?.trim().startsWith('Code'),
  )!;
  act(() => tab.click());
};

describe('Create with variables (#227)', () => {
  it('tells the URL bar what the request uses', () => {
    render(state());
    expect(host.urlBar?.variables).toMatchObject({
      used: ['city', 'revenue', 'callerId'],
      unknown: [],
    });
  });

  it('the Code tab shows resolved values, and the secret as {{name}}', () => {
    render(state());
    showCode();
    expect(host.code?.inputs.body).toEqual({ name: `O'Hare "North"`, revenue: 1250 });
    expect(host.code?.inputs.headers.CallerObjectId).toBe('{{callerId}}');
  });

  it('Execute sends every value, the secret included', async () => {
    render(state());
    await act(async () => {
      await host.urlBar!.onExecute();
    });
    expect(host.create).toHaveBeenCalledTimes(1);
    const [sent, headers] = host.create.mock.calls[0] as [CreateState, Record<string, string>];
    expect(JSON.parse(sent.rawBody!)).toEqual({ name: `O'Hare "North"`, revenue: 1250 });
    expect(headers.CallerObjectId).toBe(CALLER);
  });

  it('the stashed draft keeps the placeholders, not the values', async () => {
    render(state());
    await act(async () => {
      await host.urlBar!.onExecute();
    });
    act(() => root!.unmount());
    root = createRoot(el!);
    const draft = JSON.stringify(readModeDraft('create'));
    expect(draft).toContain('{{city}}');
    expect(draft).toContain('{{callerId}}');
    expect(draft).not.toContain(CALLER);
  });

  it('reports a name the environment does not define', () => {
    render(state({ rawBody: '{ "name": "{{nope}}" }' }));
    expect(host.urlBar?.variables?.unknown).toEqual(['nope']);
  });
});
