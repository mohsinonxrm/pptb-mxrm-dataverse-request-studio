// #227: the URL bar's Variables button, and an undefined variable blocking
// Execute alongside the mode's own blockers.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { UrlBar } from './UrlBar';
import { StaticVariablesProvider, type VariableUse } from '../host/requestVariables';
import type { RequestVariable } from '../engine/variables';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const VARS: RequestVariable[] = [
  { name: 'acct', value: '5cd8cc5b-dbe6-f111-84e9-000d3a34d16f' },
  { name: 'callerId', value: 'da464155-eb04-4c75-955d-f78e36bda8fc', secret: true },
];

function mount(variables: VariableUse | undefined, onExecute = vi.fn()) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <FluentProvider theme={webLightTheme}>
        <StaticVariablesProvider variables={VARS}>
          <UrlBar
            method="GET"
            url="/api/data/v9.2/accounts(5cd8cc5b-dbe6-f111-84e9-000d3a34d16f)"
            executeVerb="Send"
            onExecute={onExecute}
            loading={false}
            variables={variables}
          />
        </StaticVariablesProvider>
      </FluentProvider>,
    ),
  );
  return onExecute;
}

const button = (label: RegExp) =>
  [...document.body.querySelectorAll('button')].find(
    (b) =>
      label.test(b.getAttribute('aria-label') ?? '') || label.test(b.textContent?.trim() ?? ''),
  ) as HTMLButtonElement | undefined;

describe('UrlBar variables (#227)', () => {
  it('no Variables button when the request uses none', () => {
    mount({ used: [], unknown: [] });
    expect(button(/^Variables:/)).toBeUndefined();
  });

  it('no Variables button when the mode passes none', () => {
    mount(undefined);
    expect(button(/^Variables:/)).toBeUndefined();
  });

  it('a Variables button counting what the request uses; Send works', async () => {
    const onExecute = mount({ used: ['acct', 'callerId'], unknown: [] });
    const b = button(/^Variables:/)!;
    expect(b.getAttribute('aria-label')).toBe('Variables: 2 used. Edit variables');
    expect(b.textContent).toBe('2');
    await act(async () => {
      button(/^Send$/)!.click();
    });
    expect(onExecute).toHaveBeenCalledTimes(1);
  });

  it('an undefined variable blocks Send and is listed as something to fix', () => {
    const onExecute = mount({ used: ['acct'], unknown: ['nope'] });
    const send = button(/^Send$/)!;
    expect(send.getAttribute('aria-disabled')).toBe('true');
    expect(document.body.textContent).toContain('1 to fix');
    act(() => send.click());
    expect(onExecute).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(
      "{{nope}} isn't defined for this environment. Add it in Variables.",
    );
  });

  it("names the undefined variable before the mode's own blocker", () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() =>
      root!.render(
        <FluentProvider theme={webLightTheme}>
          <StaticVariablesProvider variables={VARS}>
            <UrlBar
              method="GET"
              url="/api/data/v9.2/accounts({{nope}})"
              executeVerb="Send"
              onExecute={vi.fn()}
              loading={false}
              disabledReason="Record id is not a valid GUID."
              advisories={[
                {
                  id: 'bad',
                  severity: 'error',
                  source: 'validation',
                  title: 'Record id is not a valid GUID.',
                },
              ]}
              variables={{ used: [], unknown: ['nope'] }}
            />
          </StaticVariablesProvider>
        </FluentProvider>,
      ),
    );
    const send = button(/^Send$/)!;
    const describedBy = send.getAttribute('aria-describedby');
    const tip = describedBy ? document.getElementById(describedBy)?.textContent : null;
    expect(tip ?? document.body.textContent).toContain("{{nope}} isn't defined");
    expect(document.body.textContent).toContain('2 to fix');
  });
});
