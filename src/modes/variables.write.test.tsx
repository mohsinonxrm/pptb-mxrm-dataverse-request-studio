// Variables in the write modes (#227): Update, Upsert, Delete and Merge. The
// URL bar and Code tab see resolved values (a secret as {{name}}), checks and
// Execute see every value, and the draft keeps the placeholders.
import { act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import type { VariableUse } from '../host/requestVariables';

const host = vi.hoisted(() => ({
  liveTable: undefined as unknown,
  update: vi.fn(),
  upsert: vi.fn(),
  delete: vi.fn(),
  merge: vi.fn(),
  urlBar: null as null | {
    url: string;
    variables?: VariableUse;
    disabledReason?: string | null;
    onExecute: () => Promise<unknown> | void;
  },
  code: null as null | { inputs: { headers: Record<string, string>; body?: unknown } },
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
  return {
    ...orig,
    runtime: {
      ...orig.runtime,
      update: host.update,
      upsert: host.upsert,
      delete: host.delete,
      merge: host.merge,
    },
  };
});

import { UpdateMode } from './UpdateMode';
import { UpsertMode } from './UpsertMode';
import { DeleteMode } from './DeleteMode';
import { MergeMode } from './MergeMode';
import { StaticVariablesProvider } from '../host/requestVariables';
import { SaveContextRoot, type SaveContextValue } from '../state/SaveContext';
import {
  getOrgScope,
  serializeDelete,
  serializeMerge,
  serializeUpdate,
  serializeUpsert,
} from '../state/savedRequests';
import { clearModeDrafts, readModeDraft, writeModeDraft } from '../state/modeDrafts';
import { __clearLiveTables, findTable } from '../metadata/metadata';
import { emptyPrefer } from '../editors/PreferEditor';
import { defaultWriteHeaders } from '../editors/HeadersEditor';
import { ACCOUNT_ID, registerFixtureTables } from '../test/fixtures';
import {
  defaultBypassOptions,
  type DeleteState,
  type MergeState,
  type UpdateState,
  type UpsertState,
} from '../state/writeState';
import type { RequestVariable } from '../engine/variables';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const CALLER = 'da464155-eb04-4c75-955d-f78e36bda8fc';
const SUB_ID = '00000000-0000-0000-0000-0000000000a2';
const VARS: RequestVariable[] = [
  { name: 'acct', value: ACCOUNT_ID },
  { name: 'sub', value: SUB_ID },
  { name: 'acctNo', value: 'A-1' },
  { name: 'city', value: 'Oslo' },
  { name: 'callerId', value: CALLER, secret: true },
];
const CALLER_HEADER = {
  id: 'caller',
  name: 'CallerObjectId',
  value: '{{callerId}}',
  enabled: true,
};

let root: Root | null = null;
let el: HTMLDivElement | null = null;
let published: SaveContextValue | null = null;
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
beforeEach(() => {
  __clearLiveTables();
  registerFixtureTables();
  host.liveTable = findTable('account');
  host.urlBar = null;
  host.code = null;
  for (const fn of [host.update, host.upsert, host.delete, host.merge]) {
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
  delete (window as { dataverseAPI?: unknown }).dataverseAPI;
});

function render(Mode: ComponentType, modeId: string, serialized: unknown, vars = VARS) {
  writeModeDraft(getOrgScope(), modeId, {
    state: serialized,
    lastSavedId: undefined,
    lastSavedHash: null,
  });
  act(() =>
    root!.render(
      <FluentProvider theme={webLightTheme}>
        <StaticVariablesProvider variables={vars}>
          <SaveContextRoot value={published} setValue={(v) => (published = v)}>
            <Mode />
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

const execute = async () => {
  await act(async () => {
    await host.urlBar!.onExecute();
  });
};

// One component per mode: an inline one would remount (and reset) on each render.
const Update = () => <UpdateMode themeMode="light" />;
const Upsert = () => <UpsertMode themeMode="light" />;
const Delete = () => <DeleteMode themeMode="light" />;
const Merge = () => <MergeMode themeMode="light" />;

function updateState(over: Partial<UpdateState> = {}): UpdateState {
  return {
    table: 'account',
    recordId: '{{acct}}',
    method: 'PATCH',
    putColumn: null,
    fieldValues: { name: '{{city}}' },
    nullFields: [],
    rawBody: null,
    prefer: emptyPrefer(),
    headers: [...defaultWriteHeaders(), CALLER_HEADER],
    returnSelect: [],
    concurrency: { kind: 'none' },
    bypass: defaultBypassOptions(),
    dirty: new Set(),
    ...over,
  };
}

describe('Update with variables (#227)', () => {
  it('the URL bar shows the resolved record id, and nothing blocks Execute', () => {
    render(Update, 'update', serializeUpdate(updateState()));
    expect(host.urlBar?.url).toContain(`(${ACCOUNT_ID})`);
    expect(host.urlBar?.url).not.toContain('{{');
    expect(host.urlBar?.disabledReason ?? null).toBeNull();
    expect(host.urlBar?.variables).toMatchObject({
      used: ['acct', 'city', 'callerId'],
      unknown: [],
    });
  });

  it('the Code tab shows the secret header as {{name}}, Execute sends it resolved', async () => {
    render(Update, 'update', serializeUpdate(updateState()));
    showCode();
    expect(host.code?.inputs.headers.CallerObjectId).toBe('{{callerId}}');
    expect(host.code?.inputs.body).toEqual({ name: 'Oslo' });

    await execute();
    expect(host.update).toHaveBeenCalledTimes(1);
    const [sent, headers] = host.update.mock.calls[0] as [UpdateState, Record<string, string>];
    expect(sent.recordId).toBe(ACCOUNT_ID);
    expect(sent.fieldValues.name).toBe('Oslo');
    expect(headers.CallerObjectId).toBe(CALLER);
  });

  it('the draft keeps the placeholders, not the values', async () => {
    render(Update, 'update', serializeUpdate(updateState()));
    await execute();
    act(() => root!.unmount());
    root = createRoot(el!);
    const draft = JSON.stringify(readModeDraft('update'));
    expect(draft).toContain('{{acct}}');
    expect(draft).toContain('{{callerId}}');
    expect(draft).not.toContain(CALLER);
  });

  it('the record preview is fetched by the resolved id', () => {
    const queryData = vi.fn(() => new Promise(() => {}));
    (window as { dataverseAPI?: unknown }).dataverseAPI = { queryData };
    render(Update, 'update', serializeUpdate(updateState()));
    expect(queryData).toHaveBeenCalledWith(`/accounts(${ACCOUNT_ID})`);
  });

  it('reports a name the environment does not define, and does not fetch it', () => {
    const queryData = vi.fn(() => new Promise(() => {}));
    (window as { dataverseAPI?: unknown }).dataverseAPI = { queryData };
    render(Update, 'update', serializeUpdate(updateState({ recordId: '{{nope}}' })));
    expect(host.urlBar?.variables?.unknown).toEqual(['nope']);
    expect(host.urlBar?.disabledReason).toBeTruthy();
    expect(queryData).not.toHaveBeenCalled();
  });

  it('a variable that is not a GUID is caught by the GUID check', () => {
    render(Update, 'update', serializeUpdate(updateState()), [
      ...VARS.filter((v) => v.name !== 'acct'),
      { name: 'acct', value: 'abc' },
    ]);
    expect(host.urlBar?.disabledReason).toBe('Record id is not a valid GUID.');
  });
});

describe('Upsert with variables (#227)', () => {
  it('an alternate-key value resolves in the URL and in what Execute sends', async () => {
    const s: UpsertState = {
      table: 'account',
      key: {
        kind: 'alternate',
        keyName: 'akey_accountnumber',
        keyValues: { accountnumber: '{{acctNo}}' },
      },
      fieldValues: { name: 'Fabrikam' },
      nullFields: [],
      rawBody: null,
      prefer: emptyPrefer(),
      headers: defaultWriteHeaders(),
      returnSelect: [],
      concurrency: { kind: 'none' },
      bypass: defaultBypassOptions(),
      dirty: new Set(),
    };
    render(Upsert, 'upsert', serializeUpsert(s));
    expect(host.urlBar?.url).toContain("accountnumber='A-1'");
    expect(host.urlBar?.disabledReason ?? null).toBeNull();
    await execute();
    const [sent] = host.upsert.mock.calls[0] as [UpsertState];
    expect(sent.key).toMatchObject({ keyValues: { accountnumber: 'A-1' } });
  });
});

describe('Delete with variables (#227)', () => {
  it('the resolved record id reaches runtime.delete', async () => {
    const s: DeleteState = {
      table: 'account',
      recordId: '{{acct}}',
      scope: { kind: 'single-property', column: 'accountnumber' },
      concurrency: { kind: 'none' },
      headers: [...defaultWriteHeaders(), CALLER_HEADER],
      bypassCustomPlugins: false,
      bypass: defaultBypassOptions(),
      confirmText: '',
      acknowledged: false,
      dirty: new Set(),
    };
    render(Delete, 'delete', serializeDelete(s));
    expect(host.urlBar?.url).toContain(`(${ACCOUNT_ID})`);
    expect(host.urlBar?.disabledReason ?? null).toBeNull();
    await execute();
    const [sent, headers] = host.delete.mock.calls[0] as [DeleteState, Record<string, string>];
    expect(sent.recordId).toBe(ACCOUNT_ID);
    expect(headers.CallerObjectId).toBe(CALLER);
  });
});

describe('Merge with variables (#227)', () => {
  const mergeState = (): MergeState => ({
    table: 'account',
    targetId: '{{acct}}',
    subordinateId: '{{sub}}',
    fieldChoices: {},
    customValues: {},
    targetSnapshot: null,
    subordinateSnapshot: null,
    performParentingChecks: false,
    suppressDuplicateDetection: false,
    bypass: defaultBypassOptions(),
    headers: defaultWriteHeaders(),
    dirty: new Set(),
  });

  it('the resolved target and subordinate ids reach runtime.merge', async () => {
    render(Merge, 'merge', serializeMerge(mergeState()));
    expect(host.urlBar?.disabledReason ?? null).toBeNull();
    await execute();
    const [sent] = host.merge.mock.calls[0] as [MergeState];
    expect(sent.targetId).toBe(ACCOUNT_ID);
    expect(sent.subordinateId).toBe(SUB_ID);
  });

  it("a {{name}} in a fetched record's data isn't treated as a placeholder", async () => {
    const queryData = vi.fn((url: string) =>
      Promise.resolve({
        accountid: url.includes(SUB_ID) ? SUB_ID : ACCOUNT_ID,
        name: 'Contoso',
        description: 'Hi {{customer.firstname}}',
      }),
    );
    (window as { dataverseAPI?: unknown }).dataverseAPI = { queryData };
    render(Merge, 'merge', serializeMerge(mergeState()));
    await act(async () => {
      await Promise.resolve();
    });
    expect(queryData).toHaveBeenCalledWith(`/accounts(${ACCOUNT_ID})`);
    expect(queryData).toHaveBeenCalledWith(`/accounts(${SUB_ID})`);
    expect(host.urlBar?.variables?.unknown).toEqual([]);
    expect(host.urlBar?.disabledReason ?? null).toBeNull();
    await execute();
    const [sent] = host.merge.mock.calls[0] as [MergeState];
    expect(sent.subordinateSnapshot?.description).toBe('Hi {{customer.firstname}}');
  });
});
