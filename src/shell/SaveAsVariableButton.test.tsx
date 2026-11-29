// "Save as variable" (#227 PR 4): a value from a response becomes an
// environment variable, under a suggested or typed name.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';

vi.mock('../host/activeOrg', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../host/activeOrg')>()),
  useActiveOrg: () => 'org1.crm.dynamics.com',
}));

import { SaveAsVariableButton, suggestVariableName, withVariable } from './SaveAsVariableButton';
import { VariablesProvider, VARIABLES_KEY } from '../host/requestVariables';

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

async function mount() {
  await act(async () => {
    root!.render(
      <FluentProvider theme={webLightTheme}>
        <VariablesProvider>
          <SaveAsVariableButton value={ID} suggestedName="accountId" what="the record ID" />
        </VariablesProvider>
      </FluentProvider>,
    );
  });
}

const button = (name: string) =>
  [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === name,
  )!;
const nameInput = () => document.body.querySelector<HTMLInputElement>('.fui-PopoverSurface input')!;
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const stored = () =>
  (store.get(VARIABLES_KEY) as { byOrg: Record<string, unknown[]> } | undefined)?.byOrg[
    'org1.crm.dynamics.com'
  ];

describe('helpers', () => {
  it('withVariable replaces in place (keeping secret) or appends', () => {
    const list = [
      { name: 'a', value: '1' },
      { name: 's', value: 'x', secret: true },
    ];
    expect(withVariable(list, 's', 'y')).toEqual([
      { name: 'a', value: '1' },
      { name: 's', value: 'y', secret: true },
    ]);
    expect(withVariable(list, 'b', '2')).toEqual([...list, { name: 'b', value: '2' }]);
  });

  it('suggestVariableName camel-cases and starts with a letter', () => {
    expect(suggestVariableName('account', 'id')).toBe('accountId');
    expect(suggestVariableName('msfp_unsubscribedrecipient', 'etag')).toBe(
      'msfpUnsubscribedrecipientEtag',
    );
    expect(suggestVariableName('1x')).toBe('v1x');
  });
});

describe('SaveAsVariableButton', () => {
  it('saves the value under the suggested name and says so', async () => {
    await mount();
    act(() => button('Save as variable').click());
    expect(nameInput().value).toBe('accountId');
    expect(document.body.textContent).toContain("Added to org1.crm.dynamics.com's variables.");
    act(() => button('Save').click());
    expect(stored()).toEqual([{ name: 'accountId', value: ID }]);
    expect(document.body.textContent).toContain('Saved as {{accountId}}');
  });

  it('replaces an existing variable, and a bad name blocks Save', async () => {
    store.set(VARIABLES_KEY, {
      version: 1,
      byOrg: { 'org1.crm.dynamics.com': [{ name: 'acct', value: 'old' }] },
    });
    await mount();
    act(() => button('Save as variable').click());
    type(nameInput(), '1bad');
    expect(button('Save').disabled).toBe(true);
    type(nameInput(), 'acct');
    expect(document.body.textContent).toContain("Replaces {{acct}}'s current value.");
    act(() => button('Save').click());
    expect(stored()).toEqual([{ name: 'acct', value: ID }]);
  });
});
