// The collection runner dialog (#267): pick, run, report; a write asks first.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import type { SavedRequest } from '../state/savedRequests';

const host = vi.hoisted(() => ({
  send: vi.fn(),
  session: {
    embedded: true,
    connected: true,
    environmentUrl: 'https://org1.crm.dynamics.com',
    environment: 'Dev',
    connectionName: 'Contoso Dev',
  },
}));
vi.mock('../engine/runner/sendWire', () => ({ sendWire: host.send }));
vi.mock('../engine/batch/savedToBatch', async (importOriginal) => {
  const real = await importOriginal<typeof import('../engine/batch/savedToBatch')>();
  const { newItem } = await import('../engine/batch/batchModel');
  return {
    ...real,
    convertSnapshot: async (snap: { modeId: string; state: { url: string } }) => ({
      ok: true,
      items: [
        newItem('custom', {
          method: snap.modeId === 'create' ? 'POST' : 'GET',
          url: snap.state.url,
        }),
      ],
    }),
  };
});
vi.mock('../host/pptbBridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../host/pptbBridge')>()),
  getSession: () => host.session,
}));

import { CollectionRunner, __resetCollectionRunner } from './CollectionRunner';
import { AppDialogHost } from '../shell/dialogs';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLDivElement | null = null;
beforeEach(() => {
  __resetCollectionRunner();
  host.send.mockReset().mockResolvedValue({
    status: 200,
    statusText: 'OK',
    ms: 2,
    bytes: 0,
    ok: true,
    outcome: 'ok',
    body: {},
    headers: {},
    transport: 'batch',
  });
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
});

const saved = (id: string, modeId: string, name: string): SavedRequest =>
  ({ id, name, modeId, orgScope: '', savedAt: 1, state: { url: `x${id}` } }) as SavedRequest;

function mount(entries: SavedRequest[]) {
  act(() =>
    root!.render(
      <FluentProvider theme={webLightTheme}>
        <AppDialogHost />
        <CollectionRunner open onClose={() => {}} saved={entries} />
      </FluentProvider>,
    ),
  );
}

const button = (text: string | RegExp) =>
  [...document.body.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    typeof text === 'string' ? b.textContent?.trim() === text : text.test(b.textContent ?? ''),
  );
const checkbox = (label: string) =>
  [...document.body.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].find((i) =>
    (i.closest('.fui-Checkbox')?.textContent ?? '').includes(label),
  )!;
const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));

describe('CollectionRunner', () => {
  it("lists the connection's requests; one the runner can't send can't be checked", () => {
    mount([saved('1', 'retrieve-single', 'Read A'), saved('2', 'manage-file', 'Upload')]);
    expect(checkbox('Read A').disabled).toBe(false);
    expect(checkbox('Upload').disabled).toBe(true);
    expect(document.body.textContent).toContain('Can’t run here');
    expect(button('Run')!.disabled).toBe(true);
  });

  it('runs the checked reads without asking, and reports', async () => {
    mount([saved('1', 'retrieve-single', 'Read A'), saved('2', 'retrieve-multiple', 'Read B')]);
    act(() => checkbox('Check all shown').click());
    act(() => button('Run 2')!.click());
    await flush();
    await flush();
    expect(host.send).toHaveBeenCalledTimes(2);
    expect(document.body.querySelector('[role=alertdialog]')).toBeNull();
    expect(document.body.textContent).toContain('2 passed');
    expect(button('Copy report')).toBeDefined();
  });

  it('a run with a write asks first, naming the environment; cancelled, nothing is sent', async () => {
    mount([saved('1', 'create', 'Create A'), saved('2', 'retrieve-single', 'Read A')]);
    act(() => checkbox('Create A').click());
    act(() => checkbox('Read A').click());
    act(() => button('Run 2')!.click());
    await flush();
    const dialog = document.body.querySelector('[role=alertdialog]')!;
    expect(dialog.textContent).toContain('Run saved requests');
    expect(dialog.textContent).toContain('Contoso Dev');
    expect(dialog.textContent).toContain('2 requests, 1 of them changes data');
    act(() => button('Cancel')!.click());
    await flush();
    expect(host.send).not.toHaveBeenCalled();
  });

  it('runs in the order shown, which Move down changes', async () => {
    mount([saved('1', 'retrieve-single', 'First'), saved('2', 'retrieve-single', 'Second')]);
    act(() => checkbox('Check all shown').click());
    const down = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Move First down"]',
    )!;
    act(() => down.click());
    act(() => button('Run 2')!.click());
    await flush();
    await flush();
    expect(host.send.mock.calls.map((c) => (c[0] as { path: string }).path)).toEqual(['x2', 'x1']);
  });
});

describe('CollectionRunner session', () => {
  it('keeps the last report and choices for the session', async () => {
    mount([saved('1', 'retrieve-single', 'Read A')]);
    act(() => checkbox('Read A').click());
    act(() => button('Run 1')!.click());
    await flush();
    await flush();
    act(() => root!.unmount());
    root = createRoot(el!);
    mount([saved('1', 'retrieve-single', 'Read A')]);
    expect(checkbox('Read A').checked).toBe(true);
    expect(document.body.textContent).toContain('1 passed');
  });
});

describe('CollectionRunner filter', () => {
  it('runs only the checked requests the filter shows, and says how many are hidden', async () => {
    mount([saved('1', 'retrieve-single', 'A / one'), saved('2', 'retrieve-single', 'B / two')]);
    act(() => checkbox('Check all shown').click());
    const input = document.body.querySelector<HTMLInputElement>(
      'input[aria-label="Filter saved requests"]',
    )!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'B /');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(document.body.textContent).toContain('1 checked request is hidden by the filter');
    act(() => button('Run 1')!.click());
    await flush();
    await flush();
    expect(host.send.mock.calls.map((c) => (c[0] as { path: string }).path)).toEqual(['x2']);
  });
});
