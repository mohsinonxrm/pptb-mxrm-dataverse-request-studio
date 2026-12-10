// Before and after (#231): the row read around an Update or Upsert.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { BeforeAfter, type BeforeAfterRun } from './BeforeAfter';
import type { ExecResult } from '../../engine/dataverseExecutor';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
});

const res = (status: number, body: unknown): ExecResult => ({
  status,
  statusText: status === 200 ? 'OK' : 'Not Found',
  ms: 3,
  bytes: 0,
  ok: status < 400,
  outcome: status < 400 ? 'ok' : status === 404 ? '404' : 'error',
  body,
  headers: {},
});

function show(run: BeforeAfterRun) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  act(() =>
    root!.render(
      <FluentProvider theme={webLightTheme}>
        <BeforeAfter run={run} />
      </FluentProvider>,
    ),
  );
  return el.textContent ?? '';
}

describe('BeforeAfter', () => {
  it('lists the columns that changed, a plug-in’s included, and not the etag', () => {
    const text = show({
      before: res(200, { '@odata.etag': 'W/"1"', name: 'A', telephone1: '1', creditlimit: 5 }),
      after: res(200, { '@odata.etag': 'W/"2"', name: 'A', telephone1: '2', creditlimit: 9 }),
    });
    expect(text).toContain('2 columns differ');
    expect(text).toContain('telephone1');
    expect(text).toContain('creditlimit');
    expect(text).not.toContain('@odata.etag');
  });

  it('no row before an upsert that created it: every column is new, no status change', () => {
    const text = show({
      before: res(404, { error: {} }),
      after: res(200, { name: 'A', fax: null, telephone1: null }),
    });
    expect(text).toContain('There was no row before: this request created it.');
    // Only the columns it set: the empty ones of a new row aren't changes.
    expect(text).toContain('1 column differs');
    expect(text).not.toContain('telephone1');
    expect(text).not.toContain('Status');
  });

  it('a failed write isn’t read again, and says so', () => {
    const text = show({
      before: res(404, { error: {} }),
      after: null,
      skipped: 'The update failed, so the row wasn’t read again.',
    });
    expect(text).toContain('There was no row before.');
    expect(text).not.toContain('created it');
    expect(text).toContain('wasn’t read again');
  });

  it('shows a failed read’s error, and reading progress', () => {
    expect(show({ before: null, after: null })).toContain('Reading the row before');
    act(() => root!.unmount());
    const text = show({
      before: res(200, { name: 'A' }),
      after: res(403, { error: { message: 'No read privilege' } }),
    });
    expect(text).toContain('Couldn’t read the row after: No read privilege');
  });
});
