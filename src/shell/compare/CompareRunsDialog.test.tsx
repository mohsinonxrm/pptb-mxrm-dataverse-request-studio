// Compare runs from the sidebar (#231).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { Sidebar } from '../Sidebar';
import { findRequestType } from '../../registry/requestTypes';
import { __resetHistoryCache } from '../../state/runHistory';
import { __resetRunBodies, putRunBody } from '../../state/runBodies';
import type { RecentRun } from '../../state/readState';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => {
  __resetHistoryCache();
  __resetRunBodies();
  localStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';
const C = '00000000-0000-0000-0000-00000000000c';

const run = (id: string, ts: number): RecentRun => ({
  id,
  modeId: 'retrieve-multiple',
  url: '/api/data/v9.2/accounts?$select=name',
  method: 'GET',
  ts,
  status: 200,
  ms: 5,
  rowCount: 2,
  snapshot: { table: 'account' },
});

function render(recents: RecentRun[]) {
  act(() =>
    root!.render(
      <FluentProvider theme={webLightTheme}>
        <Sidebar
          type={findRequestType('retrieve-multiple')}
          urlPreview=""
          sections={[]}
          activeNode=""
          onSelect={() => {}}
          recents={recents}
          onRecentClick={() => {}}
        />
      </FluentProvider>,
    ),
  );
}

const compareButton = () =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === 'Compare runs');

describe('Compare runs (#231)', () => {
  it('appears once two runs have kept responses', () => {
    const runs = [run('r-2', 2000), run('r-1', 1000)];
    putRunBody('retrieve-multiple', 'r-1', { value: [] });
    render(runs);
    expect(compareButton()).toBeUndefined();
    act(() => putRunBody('retrieve-multiple', 'r-2', { value: [] }));
    expect(compareButton()).toBeDefined();
  });

  it('compares the two newest runs, rows matched on the key', () => {
    const runs = [run('r-2', 2000), run('r-1', 1000)];
    putRunBody('retrieve-multiple', 'r-1', {
      value: [
        { accountid: A, name: 'One' },
        { accountid: B, name: 'Two' },
      ],
    });
    putRunBody('retrieve-multiple', 'r-2', {
      value: [
        { accountid: B, name: 'Two (renamed)' },
        { accountid: C, name: 'Three' },
      ],
    });
    render(runs);
    act(() => compareButton()!.click());
    const dialog = document.querySelector('[role=dialog]')!;
    const text = dialog.textContent ?? '';
    expect(text).toContain('Compare Retrieve Multiple runs');
    expect(text).toContain('1 added');
    expect(text).toContain('1 removed');
    expect(text).toContain('1 changed');
    expect(text).toContain('Two (renamed)');
    expect(text).toContain('Match rows on');
    // Runs from this session only, kept in memory.
    expect(text).toContain('kept in memory only');
  });

  it('says the runs sent different URLs', () => {
    const r2 = { ...run('r-2', 2000), url: '/api/data/v9.2/accounts?$top=1' };
    putRunBody('retrieve-multiple', 'r-1', { value: [] });
    putRunBody('retrieve-multiple', 'r-2', { value: [] });
    render([r2, run('r-1', 1000)]);
    act(() => compareButton()!.click());
    expect(document.querySelector('[role=dialog]')!.textContent).toContain(
      'The runs sent different URLs',
    );
  });
});
