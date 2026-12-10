// Variables in the relate and execute modes (#227): record ids and parameter
// values written as {{name}} reach the URL bar, the Code tab and Execute
// resolved; a secret stays {{name}} in what's shown; the draft keeps the
// placeholders; an undefined name is reported.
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

import { AssociateMode } from './AssociateMode';
import { DisassociateMode } from './DisassociateMode';
import { ExecuteActionMode } from './ExecuteActionMode';
import { ExecuteFunctionMode } from './ExecuteFunctionMode';
import { ExecuteWorkflowMode } from './ExecuteWorkflowMode';
import { StaticVariablesProvider } from '../host/requestVariables';
import { SaveContextRoot, type SaveContextValue } from '../state/SaveContext';
import {
  getOrgScope,
  serializeAssociate,
  serializeDisassociate,
  serializeExecuteAction,
  serializeExecuteFunction,
  serializeExecuteWorkflow,
} from '../state/savedRequests';
import { clearModeDrafts, readModeDraft, writeModeDraft } from '../state/modeDrafts';
import { __clearLiveTables, findTable } from '../metadata/metadata';
import { defaultReadHeaders, defaultWriteHeaders } from '../editors/HeadersEditor';
import { registerFixtureTables } from '../test/fixtures';
import type { AssociateState, DisassociateState } from '../state/relateState';
import type {
  ExecuteActionState,
  ExecuteFunctionState,
  ExecuteWorkflowState,
} from '../state/executeState';
import type { RequestVariable } from '../engine/variables';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const ACCT = '5cd8a6f2-1111-4c75-955d-f78e36bda8fc';
const CONTACT = '7e01b2c3-2222-4c75-955d-f78e36bda8fc';
const CALLER = 'da464155-eb04-4c75-955d-f78e36bda8fc';
const WF = '0b9e3a51-3333-4c75-955d-f78e36bda8fc';
const VARS: RequestVariable[] = [
  { name: 'acct', value: ACCT },
  { name: 'contact', value: CONTACT },
  { name: 'city', value: `O'Hare "North"` },
  { name: 'count', value: '12' },
  { name: 'wf', value: WF },
  { name: 'callerId', value: CALLER, secret: true },
];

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
const queryData = vi.fn();
beforeEach(() => {
  __clearLiveTables();
  registerFixtureTables();
  host.liveTable = findTable('account');
  host.urlBar = null;
  host.code = null;
  for (const fn of [host.associate, host.disassociate, host.action, host.function, host.workflow]) {
    fn.mockReset();
    fn.mockResolvedValue(OK);
  }
  queryData.mockReset();
  queryData.mockResolvedValue({ value: [] });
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

function mount(node: React.ReactNode, vars: RequestVariable[] = VARS) {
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

/** Let the async CSDL / workflow lookups land. */
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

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

const callerHeader = () => ({
  id: 'caller',
  name: 'CallerObjectId',
  value: '{{callerId}}',
  enabled: true,
});

// ── Associate / Disassociate ──

function assocState(over: Partial<AssociateState> = {}): AssociateState {
  return {
    table: 'account',
    sourceId: '{{acct}}',
    navProperty: 'contact_customer_accounts',
    targets: ['{{contact}}'],
    targetNames: {},
    headers: [...defaultWriteHeaders(), callerHeader()],
    dirty: new Set(),
    ...over,
  };
}

function renderAssociate(s: AssociateState, vars?: RequestVariable[]) {
  writeModeDraft(getOrgScope(), 'associate', {
    state: serializeAssociate(s),
    lastSavedId: undefined,
    lastSavedHash: null,
  });
  mount(<AssociateMode themeMode="light" />, vars);
}

describe('Associate with variables (#227)', () => {
  it('builds the URL from the resolved ids, and Execute is allowed', () => {
    renderAssociate(assocState());
    expect(host.urlBar?.url).toContain(`accounts(${ACCT})/contact_customer_accounts/$ref`);
    expect(host.urlBar?.disabledReason).toBeNull();
    expect(host.urlBar?.variables).toMatchObject({
      used: ['acct', 'contact', 'callerId'],
      unknown: [],
    });
  });

  it('the Code tab shows the resolved ids, and the secret as {{name}}', () => {
    renderAssociate(assocState());
    showCode();
    expect(host.code?.inputs.built.relativeUrl).toContain(`accounts(${ACCT})`);
    expect(JSON.stringify(host.code?.inputs.body)).toContain(CONTACT);
    expect(host.code?.inputs.headers.CallerObjectId).toBe('{{callerId}}');
  });

  it('Execute sends the resolved ids and the secret; the draft keeps the placeholders', async () => {
    renderAssociate(assocState());
    await execute();
    expect(host.associate).toHaveBeenCalledTimes(1);
    const [sent, headers] = host.associate.mock.calls[0] as [
      AssociateState,
      Record<string, string>,
    ];
    expect(sent.sourceId).toBe(ACCT);
    expect(sent.targets).toEqual([CONTACT]);
    expect(headers.CallerObjectId).toBe(CALLER);
    act(() => root!.unmount());
    root = createRoot(el!);
    const draft = JSON.stringify(readModeDraft('associate'));
    expect(draft).toContain('{{acct}}');
    expect(draft).not.toContain(ACCT);
    expect(draft).not.toContain(CALLER);
  });

  it('reports a name the environment does not define', () => {
    renderAssociate(assocState({ sourceId: '{{nope}}' }));
    expect(host.urlBar?.variables?.unknown).toEqual(['nope']);
    expect(host.urlBar?.disabledReason).toBeTruthy();
  });

  it('a variable that is not a GUID is caught by the id check', () => {
    renderAssociate(assocState(), [
      ...VARS.filter((v) => v.name !== 'acct'),
      { name: 'acct', value: 'abc' },
    ]);
    expect(host.urlBar?.disabledReason).toMatch(/Source record id "abc" isn't a GUID/);
  });
});

function disassocState(over: Partial<DisassociateState> = {}): DisassociateState {
  return {
    table: 'account',
    sourceId: '{{acct}}',
    navProperty: 'contact_customer_accounts',
    targetIds: ['{{contact}}'],
    targetNames: {},
    headers: defaultWriteHeaders(),
    dirty: new Set(),
    ...over,
  };
}

function renderDisassociate(s: DisassociateState) {
  writeModeDraft(getOrgScope(), 'disassociate', {
    state: serializeDisassociate(s),
    lastSavedId: undefined,
    lastSavedHash: null,
  });
  mount(<DisassociateMode themeMode="light" />);
}

describe('Disassociate with variables (#227)', () => {
  it('the URL and Execute use the resolved ids', async () => {
    renderDisassociate(disassocState());
    expect(host.urlBar?.url).toContain(
      `accounts(${ACCT})/contact_customer_accounts(${CONTACT})/$ref`,
    );
    expect(host.urlBar?.disabledReason).toBeNull();
    await execute();
    const [sent] = host.disassociate.mock.calls[0] as [DisassociateState];
    expect(sent.sourceId).toBe(ACCT);
    expect(sent.targetIds).toEqual([CONTACT]);
  });

  it('a single-valued lookup is read from the resolved source id', async () => {
    (window as { dataverseAPI?: unknown }).dataverseAPI = { queryData };
    queryData.mockResolvedValue({ value: { _primarycontactid_value: CONTACT } });
    renderDisassociate(disassocState({ navProperty: 'primarycontactid', targetIds: [] }));
    await settle();
    expect(queryData).toHaveBeenCalledWith(`/accounts(${ACCT})?$select=_primarycontactid_value`);
    expect(host.urlBar?.disabledReason).toBeNull();
  });

  it('an undefined source id is not read', async () => {
    (window as { dataverseAPI?: unknown }).dataverseAPI = { queryData };
    renderDisassociate(
      disassocState({ sourceId: '{{nope}}', navProperty: 'primarycontactid', targetIds: [] }),
    );
    await settle();
    expect(queryData).not.toHaveBeenCalledWith(expect.stringContaining('{{nope}}'));
    expect(host.urlBar?.variables?.unknown).toEqual(['nope']);
    expect(host.urlBar?.disabledReason).not.toMatch(/already empty/);
  });
});

// ── Execute Action / Function / Workflow ──

describe('Execute Action with variables (#227)', () => {
  const state = (): ExecuteActionState => ({
    actionName: 'new_Notify',
    boundRecordId: null,
    paramValues: { Message: '{{city}}', Count: '{{count}}' },
    headers: [...defaultWriteHeaders(), callerHeader()],
    category: 'oob',
    dirty: new Set(),
  });

  it('the body and Execute carry the resolved parameter values', async () => {
    writeModeDraft(getOrgScope(), 'exec-action:oob', {
      state: serializeExecuteAction(state()),
      lastSavedId: undefined,
      lastSavedHash: null,
    });
    mount(<ExecuteActionMode themeMode="light" category="oob" />);
    await settle();
    expect(host.urlBar?.disabledReason).toBeNull();
    showCode();
    expect(host.code?.inputs.body).toEqual({ Message: `O'Hare "North"`, Count: 12 });
    expect(host.code?.inputs.headers.CallerObjectId).toBe('{{callerId}}');
    await execute();
    const [sent, headers] = host.action.mock.calls[0] as [
      ExecuteActionState,
      Record<string, string>,
    ];
    expect(sent.paramValues).toEqual({ Message: `O'Hare "North"`, Count: '12' });
    expect(headers.CallerObjectId).toBe(CALLER);
    const draft = JSON.stringify(readModeDraft('exec-action:oob'));
    expect(draft).toContain('{{city}}');
  });
});

describe('Execute Function with variables (#227)', () => {
  const state = (over: Partial<ExecuteFunctionState> = {}): ExecuteFunctionState => ({
    functionName: 'new_Find',
    boundRecordId: null,
    paramValues: { Name: '{{city}}', Owner: '{{callerId}}' },
    useParamAliases: true,
    headers: defaultReadHeaders(),
    category: 'oob',
    dirty: new Set(),
    ...over,
  });
  const render = (s: ExecuteFunctionState) => {
    writeModeDraft(getOrgScope(), 'exec-function', {
      state: serializeExecuteFunction(s),
      lastSavedId: undefined,
      lastSavedHash: null,
    });
    mount(<ExecuteFunctionMode themeMode="light" />);
  };

  it('an alias carries the resolved value, quoted; a secret stays {{name}}', async () => {
    render(state());
    await settle();
    expect(host.urlBar?.url).toContain(`new_Find(Name=@p1,Owner=@p2)?@p1='O''Hare "North"'`);
    expect(host.urlBar?.url).toContain(`@p2='{{callerId}}'`);
    expect(host.urlBar?.url).not.toContain(CALLER);
    // The GUID check runs on the value sent.
    expect(host.urlBar?.disabledReason).toBeNull();
    await execute();
    const [sent] = host.function.mock.calls[0] as [ExecuteFunctionState];
    expect(sent.paramValues).toEqual({ Name: `O'Hare "North"`, Owner: CALLER });
  });

  it('inline literals get the resolved value too', async () => {
    render(state({ useParamAliases: false, paramValues: { Name: '{{city}}' } }));
    await settle();
    expect(host.urlBar?.url).toContain(`new_Find(Name='O''Hare "North"')`);
  });

  it('reports a name the environment does not define', async () => {
    render(state({ paramValues: { Name: '{{nope}}' } }));
    await settle();
    expect(host.urlBar?.variables?.unknown).toEqual(['nope']);
  });
});

describe('Execute Workflow with variables (#227)', () => {
  it('the URL, body and Execute use the resolved ids', async () => {
    (window as { dataverseAPI?: unknown }).dataverseAPI = { queryData };
    queryData.mockResolvedValue({
      value: [{ workflowid: WF, name: 'Notify', primaryentity: 'account' }],
    });
    const s: ExecuteWorkflowState = {
      workflowId: '{{wf}}',
      entityId: '{{acct}}',
      headers: defaultWriteHeaders(),
      dirty: new Set(),
    };
    writeModeDraft(getOrgScope(), 'exec-workflow', {
      state: serializeExecuteWorkflow(s),
      lastSavedId: undefined,
      lastSavedHash: null,
    });
    mount(<ExecuteWorkflowMode themeMode="light" />);
    await settle();
    expect(host.urlBar?.url).toContain(`workflows(${WF})/Microsoft.Dynamics.CRM.ExecuteWorkflow`);
    expect(host.urlBar?.disabledReason).toBeNull();
    showCode();
    expect(host.code?.inputs.body).toEqual({ EntityId: ACCT });
    await execute();
    const [sent] = host.workflow.mock.calls[0] as [ExecuteWorkflowState];
    expect(sent).toMatchObject({ workflowId: WF, entityId: ACCT });
  });
});
