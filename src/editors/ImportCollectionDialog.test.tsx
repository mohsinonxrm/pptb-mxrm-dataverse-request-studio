// The collection import dialog (#230): lists what imports and what doesn't,
// and saves the picked requests to the library.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';

vi.mock('../host/useScopedEntities', () => ({
  useScopedEntities: () => ({
    entities: [],
    allEntities: [{ logicalName: 'account', entitySetName: 'accounts' }],
    allLoading: false,
    loading: false,
    error: null,
    retry: () => {},
  }),
}));
vi.mock('../host/metadataProvider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../host/metadataProvider')>()),
  // Loaded when called: the fixtures import this module themselves.
  metadata: { getTable: async () => (await import('../test/fixtures')).account },
}));
vi.mock('../host/csdlProvider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../host/csdlProvider')>()),
  actions: { find: async () => undefined },
}));

import { ImportCollectionDialog, type ImportStatus } from './ImportCollectionDialog';
import { reloadSavedFromStorage } from '../state/useSavedRequests';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = 'drs:saved-requests:v1:default';
const ID = '5cd8cc5b-dbe6-f111-84e9-000d3a34d16f';
let root: Root | null = null;
let host: HTMLDivElement | null = null;

const postman = JSON.stringify({
  info: {
    name: 'Team',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [
    { key: 'baseUrl', value: 'https://contoso.crm.dynamics.com' },
    { key: 'acct', value: ID },
  ],
  item: [
    { name: 'All accounts', request: { url: '{{baseUrl}}/api/data/v9.2/accounts?$select=name' } },
    { name: 'One account', request: { url: '{{baseUrl}}/api/data/v9.2/accounts({{acct}})' } },
    { name: 'Who am I', request: { url: '{{baseUrl}}/api/data/v9.2/nopes' } },
  ],
});

async function open(text: string, onClose: (s: ImportStatus | null) => void) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <FluentProvider theme={webLightTheme}>
        <ImportCollectionDialog text={text} onClose={onClose} />
      </FluentProvider>,
    );
  });
  // The requests are read asynchronously: wait for the list or the error.
  for (let i = 0; i < 100 && /Reading the collection/.test(document.body.textContent ?? ''); i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }
}

const button = (name: string) =>
  [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === name,
  );
const box = (label: string) =>
  document.body.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const stored = () =>
  JSON.parse(localStorage.getItem(KEY) ?? '[]') as {
    name: string;
    modeId: string;
    state: { recordId?: string };
    variables?: unknown;
  }[];

beforeEach(() => {
  localStorage.clear();
  act(() => reloadSavedFromStorage());
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe('ImportCollectionDialog', () => {
  it('lists each request, picks those that import, and saves them', async () => {
    const onClose = vi.fn();
    await open(postman, onClose);
    const text = document.body.textContent ?? '';
    expect(text).toContain('Postman collection');
    expect(text).toContain('2 of 3 request(s) can be imported');
    expect(text).toContain('No table or function named "nopes"');
    expect(box('Import Who am I').disabled).toBe(true);
    expect(box('Import All accounts').checked).toBe(true);

    act(() => button('Save 2 requests')!.click());
    const lib = stored();
    expect(lib.map((e) => [e.name, e.modeId])).toEqual([
      ['All accounts', 'retrieve-multiple'],
      ['One account', 'retrieve-single'],
    ]);
    expect(lib[1].state.recordId).toBe('{{acct}}');
    expect(lib[1].variables).toEqual([{ name: 'acct', value: ID }]);
    expect(onClose).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Collection imported', intent: 'warning' }),
    );
    expect(onClose.mock.calls[0][0].text).toContain("1 couldn't be imported");
  });

  it("leaves a name that's in use unpicked, and saves it with a suffix when picked", async () => {
    localStorage.setItem(
      KEY,
      JSON.stringify([
        {
          id: 'x',
          name: 'All accounts',
          modeId: 'retrieve-multiple',
          orgScope: 'default',
          state: {},
          savedAt: 1,
        },
      ]),
    );
    act(() => reloadSavedFromStorage());
    await open(postman, vi.fn());
    expect(box('Import All accounts').checked).toBe(false);
    expect(document.body.textContent).toContain('Name in use here');
    act(() => box('Import All accounts').click());
    expect(document.body.textContent).toContain('Name in use: saved as "All accounts (2)".');
    act(() => button('Save 2 requests')!.click());
    expect(stored().map((e) => e.name)).toContain('All accounts (2)');
  });

  it('says why a file that is not a collection is refused', async () => {
    await open('{"nope": true}', vi.fn());
    expect(document.body.textContent).toContain(
      'The file is not a Postman, Insomnia or Bruno collection.',
    );
    expect(button('Save 0 requests')!.disabled).toBe(true);
  });
});
