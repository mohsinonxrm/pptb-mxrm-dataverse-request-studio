// Run on both connections (#231): shown with a second connection, sends to
// each in turn and compares, and a write names both environments first.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { AppDialogHost } from '../dialogs';
import { UrlBar } from '../UrlBar';
import type { ExecResult } from '../../engine/dataverseExecutor';
import type { HostSession } from '../../host/pptbBridge';
import type { WriteConfirmSpec } from '../../engine/writeConfirm';

const session = vi.hoisted(() => ({ current: {} as Partial<HostSession> }));
vi.mock('../../host/pptbBridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../host/pptbBridge')>()),
  getSession: () => session.current,
  // What ToolBox routes 'secondary' to now; a test can change it mid-run.
  readSecondaryConnection: async () => session.current.secondary ?? null,
}));
vi.mock('../../host/HostContext', () => ({ useHostSession: () => session.current }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DEV: Partial<HostSession> = {
  embedded: true,
  connected: true,
  environmentUrl: 'https://dev.crm.dynamics.com',
  environment: 'Dev',
  connectionName: 'Contoso Dev',
  secondary: { name: 'Contoso Test', url: 'https://test.crm.dynamics.com', environment: 'Test' },
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => {
  session.current = { ...DEV };
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const result = (status: number, body: unknown): ExecResult => ({
  status,
  statusText: status === 200 ? 'OK' : 'Not Found',
  ms: 5,
  bytes: 10,
  ok: status < 400,
  outcome: status < 400 ? 'ok' : 'error',
  body,
  headers: {},
});

function mount(props: {
  send?: (t: string) => Promise<ExecResult>;
  method?: 'GET' | 'POST';
  writeConfirm?: WriteConfirmSpec | null;
}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <FluentProvider theme={webLightTheme}>
        <AppDialogHost />
        <UrlBar
          method={props.method ?? 'GET'}
          url="/api/data/v9.2/accounts"
          executeVerb={props.method === 'POST' ? 'Send' : 'Execute'}
          onExecute={vi.fn()}
          loading={false}
          writeConfirm={props.writeConfirm}
          runOnBoth={props.send as never}
        />
      </FluentProvider>,
    ),
  );
}

const button = (text: string) =>
  [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as
    | HTMLButtonElement
    | undefined;
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));
const body = () => document.body.textContent ?? '';

const rows = (...r: Array<[string, string]>) => ({
  value: r.map(([accountid, name]) => ({ accountid, name })),
});

describe('Run on both connections', () => {
  it('is hidden without a second connection, or when the mode offers none', () => {
    session.current = { ...DEV, secondary: null };
    mount({ send: vi.fn() });
    expect(button('Run on both')).toBeUndefined();
    act(() => root!.unmount());
    session.current = { ...DEV };
    mount({});
    expect(button('Run on both')).toBeUndefined();
  });

  it('a read goes to the primary, then the secondary, and the responses are compared', async () => {
    const send = vi.fn(async (t: string) =>
      t === 'primary' ? result(200, rows(['a', 'A'], ['b', 'B'])) : result(200, rows(['a', 'A2'])),
    );
    mount({ send });
    act(() => button('Run on both')!.click());
    await flush();
    await flush();
    expect(send.mock.calls.map((c) => c[0])).toEqual(['primary', 'secondary']);
    const text = body();
    expect(text).toContain('Compare connections');
    expect(text).toContain('Contoso Dev');
    expect(text).toContain('Contoso Test');
    expect(text).toContain('1 removed');
    expect(text).toContain('1 changed');
  });

  it('shows a failed side’s error', async () => {
    const send = vi.fn(async (t: string) =>
      t === 'primary'
        ? result(200, { accountid: 'a' })
        : result(404, { error: { message: 'Entity with id a does not exist' } }),
    );
    mount({ send });
    act(() => button('Run on both')!.click());
    await flush();
    await flush();
    expect(body()).toContain('Entity with id a does not exist');
    expect(body()).toContain('Status 200 → 404');
  });

  it('a write names both environments first, and sends nothing when cancelled', async () => {
    const send = vi.fn(async () => result(200, {}));
    const spec: WriteConfirmSpec = {
      operation: 'Create Record',
      table: 'account',
      scope: { kind: 'records', count: 1 },
      highImpact: false,
    };
    mount({ send, method: 'POST', writeConfirm: spec });
    act(() => button('Run on both')!.click());
    await flush();
    const dialog = document.body.querySelector('[role=alertdialog]')!;
    expect(dialog.textContent).toContain('Confirm: Create Record on both connections');
    expect(dialog.textContent).toContain('Contoso Dev');
    expect(dialog.textContent).toContain('Contoso Test');
    act(() => button('Cancel')!.click());
    await flush();
    expect(send).not.toHaveBeenCalled();

    act(() => button('Run on both')!.click());
    await flush();
    act(() => button('Send on both')!.click());
    await flush();
    await flush();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('a write whose mode has no spec yet still asks', async () => {
    const send = vi.fn(async () => result(200, {}));
    mount({ send, method: 'POST', writeConfirm: null });
    act(() => button('Run on both')!.click());
    await flush();
    expect(document.body.querySelector('[role=alertdialog]')).not.toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('a second connection changed after the primary was sent isn’t sent to', async () => {
    const send = vi.fn(async (t: string) => {
      if (t === 'primary')
        session.current = {
          ...DEV,
          secondary: {
            name: 'Contoso Prod',
            url: 'https://prod.crm.dynamics.com',
            environment: 'Production',
          },
        };
      return result(200, {});
    });
    mount({ send });
    act(() => button('Run on both')!.click());
    await flush();
    await flush();
    expect(send.mock.calls.map((c) => c[0])).toEqual(['primary']);
    expect(body()).toContain('Not sent: the second connection changed in ToolBox');
  });

  it('Execute waits while it runs, and the dialog stays open until both answer', async () => {
    let release: (r: ExecResult) => void = () => {};
    const send = vi.fn(
      (t: string) =>
        new Promise<ExecResult>((r) => {
          if (t === 'primary') r(result(200, {}));
          else release = r;
        }),
    );
    mount({ send });
    act(() => button('Run on both')!.click());
    await flush();
    expect(button('Execute')!.disabled).toBe(true);
    expect(button('Close')!.disabled).toBe(true);
    await act(async () => release(result(200, {})));
    await flush();
    expect(button('Execute')!.disabled).toBe(false);
    expect(button('Close')!.disabled).toBe(false);
  });

  it('a connection that changes while the confirmation is open stops the send', async () => {
    const send = vi.fn(async () => result(200, {}));
    mount({ send, method: 'POST', writeConfirm: null });
    act(() => button('Run on both')!.click());
    await flush();
    session.current = {
      ...DEV,
      secondary: {
        name: 'Contoso Prod',
        url: 'https://prod.crm.dynamics.com',
        environment: 'Production',
      },
    };
    act(() => button('Send on both')!.click());
    await flush();
    expect(send).not.toHaveBeenCalled();
    expect(body()).toContain('A connection changed in ToolBox');
  });
});
