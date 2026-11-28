// Variables in Batch and the Manage modes (#227). Batch item fields resolve
// (a body as JSON text, so a quote in a value can't break it); the plan sent
// to the host has the values, the Code tab keeps a secret as {{name}}, and
// the draft keeps every placeholder. A Manage mode builds its URL from the
// resolved record id.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import type { VariableUse } from '../host/requestVariables';
import type { DispatchSegment } from '../engine/batch/batchModel';

const host = vi.hoisted(() => ({
  executeBatchPlan: vi.fn(),
  urlBar: null as null | {
    url: string;
    variables?: VariableUse;
    disabledReason?: string | null;
    onExecute: () => Promise<unknown> | void;
  },
  batchCode: null as null | { generate: (fmt: string) => string },
}));
vi.mock('../shell/UrlBar', () => ({
  UrlBar: (p: typeof host.urlBar) => {
    host.urlBar = p;
    return null;
  },
}));
vi.mock('../shell/Sidebar', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../shell/Sidebar')>()),
  Sidebar: () => null,
}));
vi.mock('./batch/BatchCodeView', () => ({
  BatchCodeView: (p: typeof host.batchCode) => {
    host.batchCode = p;
    return null;
  },
}));
vi.mock('./batch/BatchResultsView', () => ({ BatchResultsView: () => null }));
vi.mock('../views/CodeView', () => ({ CodeView: () => null }));
vi.mock('../views/ResultsView', () => ({ ResultsView: () => null }));
vi.mock('../host/useScopedEntities', () => ({
  useScopedEntities: () => ({
    entities: [{ logicalName: 'account', entitySetName: 'accounts' }],
    allEntities: [{ logicalName: 'account', entitySetName: 'accounts' }],
    allLoading: false,
    loading: false,
    error: null,
    retry: () => {},
    needsSetup: false,
    scopeMode: 'all',
  }),
}));
vi.mock('../engine/batch/batchExecutor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../engine/batch/batchExecutor')>()),
  batchUnavailableReason: () => null,
  executeBatchPlan: host.executeBatchPlan,
}));

import { BatchMode } from './BatchMode';
import { ManageAttachmentMode } from './ManageAttachmentMode';
import { StaticVariablesProvider } from '../host/requestVariables';
import { getOrgScope, serializeManageAttachment } from '../state/savedRequests';
import { clearModeDrafts, readModeDraft, writeModeDraft } from '../state/modeDrafts';
import {
  newGroup,
  newItem,
  serializeBatch,
  type BatchItem,
  type BatchState,
} from '../engine/batch/batchModel';
import { defaultWriteHeaders } from '../editors/HeadersEditor';
import type { ManageAttachmentState } from '../state/binaryState';
import type { RequestVariable } from '../engine/variables';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const ACCT = '5cd8a1e2-0f3b-4c55-9a7e-2b1d0c9e8f70';
const CALLER = 'da464155-eb04-4c75-955d-f78e36bda8fc';
const CITY = `O'Hare "North"`;
const VARS: RequestVariable[] = [
  { name: 'acct', value: ACCT },
  { name: 'city', value: CITY },
  { name: 'callerId', value: CALLER, secret: true },
];

let root: Root | null = null;
let el: HTMLDivElement | null = null;
beforeEach(() => {
  host.urlBar = null;
  host.batchCode = null;
  host.executeBatchPlan.mockReset();
  host.executeBatchPlan.mockResolvedValue({ ms: 1, ok: true, items: [], segments: [] });
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  clearModeDrafts();
});

function mount(node: ReactNode, vars: RequestVariable[] = VARS) {
  act(() =>
    root!.render(
      <FluentProvider theme={webLightTheme}>
        <StaticVariablesProvider variables={vars}>{node}</StaticVariablesProvider>
      </FluentProvider>,
    ),
  );
}

function updateItem(over: Partial<BatchItem> = {}): BatchItem {
  return newItem('update', {
    entitySet: 'accounts',
    recordId: '{{acct}}',
    body: '{ "name": "{{city}}" }',
    headers: [{ name: 'CallerObjectId', value: '{{callerId}}', enabled: true }],
    ...over,
  });
}

function renderBatch(items: BatchItem[], vars?: RequestVariable[]) {
  const s: BatchState = {
    groups: [newGroup(true, items)],
    continueOnError: false,
    dirty: new Set(),
  };
  writeModeDraft(getOrgScope(), 'batch', {
    state: serializeBatch(s),
    lastSavedId: undefined,
    lastSavedHash: null,
  });
  mount(<BatchMode themeMode="light" />, vars);
}

const showCode = () => {
  const tab = [...el!.querySelectorAll<HTMLElement>('[role=tab]')].find((t) =>
    t.textContent?.trim().startsWith('Code'),
  )!;
  act(() => tab.click());
};

describe('Batch with variables (#227)', () => {
  it('tells the URL bar what the batch uses', () => {
    renderBatch([updateItem()]);
    expect(host.urlBar?.variables).toMatchObject({
      used: ['acct', 'city', 'callerId'],
      unknown: [],
    });
    expect(host.urlBar?.disabledReason ?? null).toBeNull();
  });

  it('Execute sends the resolved id, a body that parses to the value, and the secret', async () => {
    renderBatch([updateItem()]);
    await act(async () => {
      await host.urlBar!.onExecute();
    });
    expect(host.executeBatchPlan).toHaveBeenCalledTimes(1);
    const [plan] = host.executeBatchPlan.mock.calls[0] as [DispatchSegment[]];
    const wire = plan[0].items[0].wire!;
    expect(wire.method).toBe('PATCH');
    expect(wire.path).toBe(`accounts(${ACCT})`);
    expect(JSON.parse(wire.body!)).toEqual({ name: CITY });
    expect(wire.headers.CallerObjectId).toBe(CALLER);
  });

  it('the Code tab shows resolved values, and the secret as {{name}}', () => {
    renderBatch([updateItem()]);
    showCode();
    const code = host.batchCode!.generate('http');
    expect(code).toContain(`accounts(${ACCT})`);
    expect(code).toContain('{{callerId}}');
    expect(code).not.toContain(CALLER);
  });

  it('leaves $n Content-ID references alone', async () => {
    const create = newItem('create', { entitySet: 'accounts', body: '{ "name": "{{city}}" }' });
    renderBatch([create, updateItem({ entitySet: '', recordId: '$1', headers: [] })]);
    await act(async () => {
      await host.urlBar!.onExecute();
    });
    const [plan] = host.executeBatchPlan.mock.calls[0] as [DispatchSegment[]];
    expect(plan[0].items.map((c) => c.wire?.path)).toEqual(['accounts', '$1']);
  });

  it('the stashed draft keeps the placeholders, not the values', async () => {
    renderBatch([updateItem()]);
    await act(async () => {
      await host.urlBar!.onExecute();
    });
    act(() => root!.unmount());
    root = createRoot(el!);
    const draft = JSON.stringify(readModeDraft('batch'));
    expect(draft).toContain('{{acct}}');
    expect(draft).toContain('{{callerId}}');
    expect(draft).not.toContain(CALLER);
    expect(draft).not.toContain(ACCT);
  });

  it('reports a name the environment does not define', () => {
    renderBatch([updateItem({ body: '{ "name": "{{nope}}" }' })]);
    expect(host.urlBar?.variables?.unknown).toEqual(['nope']);
  });
});

describe('Manage Attachment with variables (#227)', () => {
  it('builds the URL from the resolved record id', () => {
    const s: ManageAttachmentState = {
      target: 'annotation',
      recordId: '{{acct}}',
      parentActivityId: null,
      parentEntityLogical: null,
      parentEntityId: null,
      operation: 'download',
      uploadMethod: { kind: 'inline-base64' },
      downloadMethod: { kind: 'single-request' },
      source: { kind: 'file' },
      fileName: '',
      fileSize: 0,
      mimeType: 'application/octet-stream',
      bodyBase64: '',
      bodyUrl: '',
      subject: '',
      noteText: '',
      headers: defaultWriteHeaders(),
      dirty: new Set(),
    };
    writeModeDraft(getOrgScope(), 'manage-attachment', {
      state: serializeManageAttachment(s),
      lastSavedId: undefined,
      lastSavedHash: null,
    });
    mount(<ManageAttachmentMode themeMode="light" />);
    expect(host.urlBar?.url).toContain(`annotations(${ACCT})`);
    expect(host.urlBar?.url).not.toContain('{{acct}}');
    expect(host.urlBar?.variables).toMatchObject({ used: ['acct'], unknown: [] });
  });
});
