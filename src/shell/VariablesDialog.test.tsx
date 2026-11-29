// The Variables dialog (#227): edits stay in the dialog until Save, a bad
// name blocks Save, and a secret's value is masked.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';

vi.mock('../host/activeOrg', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../host/activeOrg')>()),
  useActiveOrg: () => 'org1.crm.dynamics.com',
}));

import { VariablesDialog } from './VariablesDialog';
import { VariablesProvider, VARIABLES_KEY } from '../host/requestVariables';
import {
  clearRequestVariables,
  getRequestVariables,
  setRequestVariables,
} from '../state/requestScopedVariables';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLDivElement | null = null;
const store = new Map<string, unknown>();
const set = vi.fn(async (k: string, v: unknown) => {
  store.set(k, v);
});
const onClose = vi.fn();

beforeEach(() => {
  store.clear();
  set.mockClear();
  onClose.mockClear();
  store.set(VARIABLES_KEY, {
    version: 1,
    byOrg: {
      'org1.crm.dynamics.com': [
        { name: 'acct', value: '5cd8cc5b-dbe6-f111-84e9-000d3a34d16f' },
        { name: 'callerId', value: 's3cret', secret: true },
      ],
    },
  });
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

async function open(modeId?: string) {
  await act(async () => {
    root!.render(
      <FluentProvider theme={webLightTheme}>
        <VariablesProvider>
          <VariablesDialog open onClose={onClose} modeId={modeId} requestName="Update Record" />
        </VariablesProvider>
      </FluentProvider>,
    );
  });
}

const inputs = (label: string) => [
  ...document.body.querySelectorAll<HTMLInputElement>(`input[aria-label="${label}"]`),
];
const button = (name: string) =>
  [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === name || b.getAttribute('aria-label') === name,
  )!;
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('VariablesDialog', () => {
  it("lists the environment's variables, a secret masked until shown", async () => {
    await open();
    expect(inputs('Name').map((i) => i.value)).toEqual(['acct', 'callerId']);
    const values = inputs('Value');
    expect(values[0].type).toBe('text');
    expect(values[1].type).toBe('password');
    act(() => button('Show value').click());
    expect(inputs('Value')[1].type).toBe('text');
  });

  it('adds a variable and saves the list', async () => {
    await open();
    act(() => button('Add variable').click());
    type(inputs('Name')[2], 'city');
    type(inputs('Value')[2], 'Seattle');
    act(() => button('Save').click());
    expect(set).toHaveBeenLastCalledWith(VARIABLES_KEY, {
      version: 1,
      byOrg: {
        'org1.crm.dynamics.com': [
          { name: 'acct', value: '5cd8cc5b-dbe6-f111-84e9-000d3a34d16f' },
          { name: 'callerId', value: 's3cret', secret: true },
          { name: 'city', value: 'Seattle' },
        ],
      },
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('a bad or repeated name blocks Save', async () => {
    await open();
    type(inputs('Name')[1], 'acct');
    expect(document.body.textContent).toContain('Another variable has this name.');
    expect(button('Save').disabled).toBe(true);
    type(inputs('Name')[1], '1x');
    expect(document.body.textContent).toContain('Start with a letter or _');
  });

  it('Cancel keeps the stored list', async () => {
    await open();
    act(() => button('Delete acct').click());
    act(() => button('Cancel').click());
    expect(set).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  describe('with a request open (#227 PR 3)', () => {
    afterEach(() => clearRequestVariables());

    it("shows the request's variables first, without a Secret switch", async () => {
      setRequestVariables('update', [{ name: 'acct', value: 'mine' }]);
      await open('update');
      const req = document.body.querySelector('section[aria-label="This request"]')!;
      const env = document.body.querySelector('section[aria-label="Environment"]')!;
      expect(req.textContent).toContain('Saved with this Update Record request');
      expect(
        [...req.querySelectorAll<HTMLInputElement>('input[aria-label=Name]')].map((i) => i.value),
      ).toEqual(['acct']);
      expect(req.querySelector('input[aria-label=Secret]')).toBeNull();
      expect(req.textContent).toContain("Used instead of the environment's value.");
      expect(env.querySelectorAll('input[aria-label=Secret]')).toHaveLength(2);
    });

    it('saves both lists; the request list into the mode', async () => {
      await open('update');
      act(() => button('Add request variable').click());
      type(inputs('Name')[0], 'city');
      type(inputs('Value')[0], 'Seattle');
      act(() => button('Save').click());
      expect(getRequestVariables('update')).toEqual([{ name: 'city', value: 'Seattle' }]);
      expect(set).toHaveBeenCalledTimes(1);
    });

    it('a repeated request name blocks Save; the same name in the environment does not', async () => {
      await open('update');
      act(() => button('Add request variable').click());
      type(inputs('Name')[0], 'acct');
      expect(button('Save').disabled).toBe(false);
      act(() => button('Add request variable').click());
      type(inputs('Name')[1], 'acct');
      expect(button('Save').disabled).toBe(true);
    });
  });
});
