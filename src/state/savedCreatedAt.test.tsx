// When a saved request was first saved (#267): saving over it keeps it, so
// the collection runner's order doesn't change when a request is edited.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it } from 'vitest';
import { reloadSavedFromStorage, useSavedRequests } from './useSavedRequests';
import type { SavedRequest } from './savedRequests';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let api: ReturnType<typeof useSavedRequests> | null = null;
function Probe() {
  api = useSavedRequests();
  return null;
}

beforeEach(() => {
  localStorage.clear();
  act(() => reloadSavedFromStorage());
});

const entry = (savedAt: number, over: Partial<SavedRequest> = {}): SavedRequest => ({
  id: 'e1',
  name: 'A',
  modeId: 'retrieve-multiple',
  orgScope: '',
  state: { table: 'account' },
  savedAt,
  ...over,
});

describe('createdAt', () => {
  it('is set on the first save and kept when saving over the entry', () => {
    const el = document.createElement('div');
    const root = createRoot(el);
    act(() => root.render(<Probe />));
    act(() => void api!.save(entry(100)));
    expect(api!.saved[0]).toMatchObject({ savedAt: 100, createdAt: 100 });
    act(() => void api!.save(entry(200, { name: 'A2' })));
    expect(api!.saved[0]).toMatchObject({ savedAt: 200, createdAt: 100, name: 'A2' });
    act(() => root.unmount());
  });
});
