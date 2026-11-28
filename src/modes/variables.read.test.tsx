// Variables in the read modes (#227): a {{name}} in a $filter value resolves
// before the URL builder encodes it, and a {{name}} record id resolves to the
// GUID that's checked, shown and sent. The draft keeps the placeholders.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import type { VariableUse } from '../host/requestVariables';

const host = vi.hoisted(() => ({
  liveTable: undefined as unknown,
  retrieveMultiple: vi.fn(),
  retrieveSingle: vi.fn(),
  urlBar: null as null | {
    url: string;
    variables?: VariableUse;
    disabledReason?: string | null;
    onExecute: () => Promise<unknown> | void;
  },
  code: null as null | {
    inputs: { built: { relativeUrl: string }; headers: Record<string, string> };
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
// Retrieve Multiple loads the Code tab lazily.
vi.mock('../views/LazyCodeView', () => ({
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
  return {
    ...orig,
    runtime: {
      ...orig.runtime,
      retrieveMultiple: host.retrieveMultiple,
      retrieveSingle: host.retrieveSingle,
    },
  };
});

import { RetrieveMultipleMode } from './RetrieveMultipleMode';
import { RetrieveSingleMode } from './RetrieveSingleMode';
import { StaticVariablesProvider } from '../host/requestVariables';
import { SaveContextRoot, type SaveContextValue } from '../state/SaveContext';
import {
  getOrgScope,
  serializeRetrieveMultiple,
  serializeRetrieveSingle,
} from '../state/savedRequests';
import { clearModeDrafts, readModeDraft, writeModeDraft } from '../state/modeDrafts';
import { __clearLiveTables, findTable } from '../metadata/metadata';
import { emptyPrefer } from '../editors/PreferEditor';
import { group, registerFixtureTables, retrieveMultipleState, rule } from '../test/fixtures';
import type { RetrieveMultipleState, RetrieveSingleState } from '../state/readState';
import type { RequestVariable } from '../engine/variables';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const ACCT = '5cd8a5b2-1f3e-4c4b-9d6a-0e2f7a1b3c4d';
const CALLER = 'da464155-eb04-4c75-955d-f78e36bda8fc';
const CITY = "O'Hare North";
const VARS: RequestVariable[] = [
  { name: 'city', value: CITY },
  { name: 'acct', value: ACCT },
  { name: 'callerId', value: CALLER, secret: true },
];
const callerHeader = {
  id: 'caller',
  name: 'CallerObjectId',
  value: '{{callerId}}',
  enabled: true,
};
const OK = {
  status: 200,
  statusText: 'OK',
  ms: 1,
  bytes: 0,
  ok: true,
  outcome: 'ok',
  body: { value: [] },
  headers: {},
};

let root: Root | null = null;
let el: HTMLDivElement | null = null;
let published: SaveContextValue | null = null;
beforeEach(() => {
  __clearLiveTables();
  registerFixtureTables();
  host.liveTable = findTable('account');
  host.urlBar = null;
  host.code = null;
  host.retrieveMultiple.mockReset();
  host.retrieveMultiple.mockResolvedValue(OK);
  host.retrieveSingle.mockReset();
  host.retrieveSingle.mockResolvedValue({ ...OK, body: {} });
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

function mount(node: React.ReactNode, vars: RequestVariable[]) {
  act(() =>
    root!.render(
      <FluentProvider theme={webLightTheme}>
        <StaticVariablesProvider variables={vars}>
          <SaveContextRoot value={published} setValue={(v) => (published = v)}>
            {node}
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

const execute = () =>
  act(async () => {
    await host.urlBar!.onExecute();
  });

describe('Retrieve Multiple with variables (#227)', () => {
  const multi = (city = '{{city}}'): RetrieveMultipleState =>
    retrieveMultipleState({
      filter: group('and', [rule('name', 'eq', city)]),
      headers: [callerHeader],
    });
  function render(s: RetrieveMultipleState, vars: RequestVariable[] = VARS) {
    writeModeDraft(getOrgScope(), 'retrieve-multiple', {
      state: serializeRetrieveMultiple(s),
      lastSavedId: undefined,
      lastSavedHash: null,
    });
    mount(<RetrieveMultipleMode themeMode="light" />, vars);
  }

  it('encodes the resolved $filter value, not the placeholder', () => {
    render(multi());
    expect(host.urlBar!.variables).toMatchObject({ used: ['city', 'callerId'], unknown: [] });
    expect(host.urlBar!.disabledReason).toBeNull();
    // Typed by hand, the same value gives the same URL.
    const url = host.urlBar!.url;
    act(() => root!.unmount());
    root = createRoot(el!);
    clearModeDrafts();
    render(multi(CITY), []);
    const typed = host.urlBar!.url;

    expect(url).toBe(typed);
    expect(url).not.toContain('{{');
    expect(url).not.toContain('%7B%7B');
    // The apostrophe is doubled inside the OData string literal.
    expect(decodeURIComponent(url)).toContain("name eq 'O''Hare North'");
  });

  it('the Code tab shows the secret header as {{name}}', () => {
    render(multi());
    showCode();
    expect(host.code!.inputs.headers.CallerObjectId).toBe('{{callerId}}');
    expect(decodeURIComponent(host.code!.inputs.built.relativeUrl)).toContain("'O''Hare North'");
  });

  it('Execute sends the resolved state and the secret header value', async () => {
    render(multi());
    await execute();
    expect(host.retrieveMultiple).toHaveBeenCalledTimes(1);
    const [sent, headers] = host.retrieveMultiple.mock.calls[0] as [
      RetrieveMultipleState,
      Record<string, string>,
    ];
    expect(sent.filter.rules[0]).toMatchObject({ col: 'name', val: CITY });
    expect(headers.CallerObjectId).toBe(CALLER);
  });

  it('the draft keeps the placeholders, not the values', async () => {
    render(multi());
    await execute();
    act(() => root!.unmount());
    root = createRoot(el!);
    const draft = JSON.stringify(readModeDraft('retrieve-multiple'));
    expect(draft).toContain('{{city}}');
    expect(draft).toContain('{{callerId}}');
    expect(draft).not.toContain(CALLER);
  });

  it('reports a name the environment does not define', () => {
    render(multi('{{nope}}'));
    expect(host.urlBar!.variables?.unknown).toEqual(['nope']);
  });
});

describe('Retrieve Single with variables (#227)', () => {
  const single = (recordId: string): RetrieveSingleState => ({
    table: 'account',
    recordId,
    select: [],
    expand: [],
    prefer: emptyPrefer(),
    headers: [callerHeader],
    dirty: new Set(),
  });
  function render(s: RetrieveSingleState, vars: RequestVariable[] = VARS) {
    writeModeDraft(getOrgScope(), 'retrieve-single', {
      state: serializeRetrieveSingle(s),
      lastSavedId: undefined,
      lastSavedHash: null,
    });
    mount(<RetrieveSingleMode themeMode="light" />, vars);
  }

  it('a {{name}} record id resolves to its GUID in the URL, the checks and Execute', async () => {
    render(single('{{acct}}'));
    expect(host.urlBar!.url).toContain(`/accounts(${ACCT})`);
    expect(host.urlBar!.disabledReason).toBeNull();
    await execute();
    expect(host.retrieveSingle).toHaveBeenCalledTimes(1);
    const [sent, headers] = host.retrieveSingle.mock.calls[0] as [
      RetrieveSingleState,
      Record<string, string>,
    ];
    expect(sent.recordId).toBe(ACCT);
    expect(headers.CallerObjectId).toBe(CALLER);
    act(() => root!.unmount());
    root = createRoot(el!);
    const draft = JSON.stringify(readModeDraft('retrieve-single'));
    expect(draft).toContain('{{acct}}');
  });

  it('a variable that is not a GUID blocks Execute', () => {
    render(single('{{city}}'));
    expect(host.urlBar!.disabledReason).toBe('Record id is not a valid GUID.');
  });

  it('an undefined record id variable is left to the undefined-variable blocker', () => {
    render(single('{{nope}}'));
    expect(host.urlBar!.variables?.unknown).toEqual(['nope']);
    // The URL bar turns `unknown` into the blocker; the mode adds no "not a GUID".
    expect(host.urlBar!.disabledReason).toBeNull();
  });
});
