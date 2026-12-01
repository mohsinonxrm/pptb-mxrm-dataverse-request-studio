// Request tests in Results (#267): the button's outcome, adding a test, and
// set-variable rules writing the environment variable once per response.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';

vi.mock('../../host/activeOrg', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../host/activeOrg')>()),
  useActiveOrg: () => 'org1.crm.dynamics.com',
}));

import { TestsButton, useRequestTestRun } from './RequestTests';
import { VariablesProvider, VARIABLES_KEY } from '../../host/requestVariables';
import { ActiveModeContext } from '../../state/activeMode';
import { clearRequestTests, getRequestTests, setRequestTests } from '../../state/requestTests';
import type { ExecResult } from '../../engine/dataverseExecutor';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = '5cd8cc5b-dbe6-f111-84e9-000d3a34d16f';
let root: Root | null = null;
let el: HTMLDivElement | null = null;
const store = new Map<string, unknown>();
const set = vi.fn(async (k: string, v: unknown) => {
  store.set(k, v);
});

beforeEach(() => {
  store.clear();
  set.mockClear();
  clearRequestTests();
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

const result = (over: Partial<ExecResult> = {}): ExecResult => ({
  status: 201,
  statusText: 'Created',
  ms: 50,
  bytes: 10,
  ok: true,
  outcome: 'ok',
  body: { accountid: ID, name: 'Contoso' },
  headers: {},
  ...over,
});

function Harness({ r }: { r: ExecResult }) {
  const run = useRequestTestRun(r);
  return <TestsButton result={r} run={run} />;
}

async function mount(r: ExecResult) {
  await act(async () => {
    root!.render(
      <FluentProvider theme={webLightTheme}>
        <VariablesProvider>
          <ActiveModeContext.Provider value="create">
            <Harness r={r} />
          </ActiveModeContext.Provider>
        </VariablesProvider>
      </FluentProvider>,
    );
  });
}

const button = (text: string | RegExp) =>
  [...document.body.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    typeof text === 'string' ? b.textContent?.trim() === text : text.test(b.textContent ?? ''),
  );
const stored = () =>
  (
    store.get(VARIABLES_KEY) as
      | { byOrg: Record<string, { name: string; value: string }[]> }
      | undefined
  )?.byOrg['org1.crm.dynamics.com'];

describe('TestsButton', () => {
  it('offers to add tests when there are none', async () => {
    await mount(result());
    expect(button('Add tests')).toBeDefined();
  });

  it('shows how many passed, and each outcome in the dialog', async () => {
    setRequestTests('create', [
      { id: '1', kind: 'assert', source: 'status', op: 'equals', value: '201' },
      { id: '2', kind: 'assert', source: 'body', path: 'name', op: 'equals', value: 'Fabrikam' },
    ]);
    await mount(result());
    const b = button(/^Tests/)!;
    expect(b.textContent).toContain('Tests 1/2');
    act(() => b.click());
    const text = document.body.textContent ?? '';
    expect(text).toContain('Status equals 201');
    expect(text).toContain('Got Contoso. Expected Fabrikam.');
    expect(text).toContain('1 failed');
  });

  it('adds a test from the editor', async () => {
    await mount(result());
    act(() => button('Add tests')!.click());
    // The editor starts on "Status equals 2xx".
    act(() => button('Add test')!.click());
    expect(getRequestTests('create')).toMatchObject([
      { kind: 'assert', source: 'status', op: 'equals', value: '2xx' },
    ]);
  });

  it('a set-variable rule writes the environment variable, once per response', async () => {
    setRequestTests('create', [
      { id: 's', kind: 'set', variable: 'accountId', source: 'body', path: 'accountid' },
    ]);
    const r = result();
    await mount(r);
    await act(async () => {});
    expect(stored()).toEqual([{ name: 'accountId', value: ID }]);
    // Results remounted with the same response (a tab switch): not set again.
    act(() => root!.unmount());
    store.set(VARIABLES_KEY, {
      version: 1,
      byOrg: { 'org1.crm.dynamics.com': [{ name: 'accountId', value: 'edited' }] },
    });
    set.mockClear();
    root = createRoot(el!);
    await mount(r);
    await act(async () => {});
    expect(set).not.toHaveBeenCalled();
    // A new response sets it again.
    await mount(result({ body: { accountid: 'b2', name: 'X' } }));
    await act(async () => {});
    expect(stored()).toEqual([{ name: 'accountId', value: 'b2' }]);
  });

  it('a failed response sets nothing', async () => {
    setRequestTests('create', [
      { id: 's', kind: 'set', variable: 'accountId', source: 'body', path: 'accountid' },
    ]);
    await mount(result({ ok: false, status: 400, outcome: 'error' }));
    await act(async () => {});
    expect(set).not.toHaveBeenCalled();
  });
});
