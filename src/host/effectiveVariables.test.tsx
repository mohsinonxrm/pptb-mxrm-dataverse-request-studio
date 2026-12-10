// #227 PR 3: a mode resolves with its request's variables first, then the
// environment's. The mode comes from ModeIdContext, as App provides it.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ModeIdContext } from '../primitives/FirstStep';
import { StaticVariablesProvider, useResolvedState, type ResolvedState } from './requestVariables';
import { clearRequestVariables, setRequestVariables } from '../state/requestScopedVariables';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLDivElement | null = null;
let last: ResolvedState<{ id: string; h: string }> | null = null;
const STATE = { id: '{{acct}}', h: '{{callerId}}' };

function Probe() {
  last = useResolvedState(STATE);
  return null;
}

beforeEach(() => {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  clearRequestVariables();
});

function render(modeId: string) {
  act(() =>
    root!.render(
      <StaticVariablesProvider
        variables={[
          { name: 'acct', value: 'env-acct' },
          { name: 'callerId', value: 'env-secret', secret: true },
        ]}
      >
        <ModeIdContext.Provider value={modeId}>
          <Probe />
        </ModeIdContext.Provider>
      </StaticVariablesProvider>,
    ),
  );
}

describe('useResolvedState with request variables', () => {
  it('uses the environment when the request has none', () => {
    render('update');
    expect(last!.sent).toEqual({ id: 'env-acct', h: 'env-secret' });
    expect(last!.shown.h).toBe('{{callerId}}');
  });

  it("uses the request's value first, in this mode only, and re-renders when it changes", () => {
    render('update');
    act(() => setRequestVariables('update', [{ name: 'acct', value: 'mine' }]));
    expect(last!.sent.id).toBe('mine');
    render('create');
    expect(last!.sent.id).toBe('env-acct');
  });

  it("a request value over a secret isn't secret", () => {
    setRequestVariables('update', [{ name: 'callerId', value: 'plain' }]);
    render('update');
    expect(last!.shown.h).toBe('plain');
  });
});
