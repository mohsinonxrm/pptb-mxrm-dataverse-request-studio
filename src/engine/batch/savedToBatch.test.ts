// Batch's converter, also the collection runner's (#267): what it refuses
// rather than send something Execute never would.
import { describe, expect, it } from 'vitest';
import { snapshotToItems } from './savedToBatch';

const ID = '00000000-0000-0000-0000-0000000000a1';

describe('snapshotToItems refusals', () => {
  it('clearing one column with no column picked: refused, never a whole-row DELETE', () => {
    const r = snapshotToItems({
      modeId: 'delete',
      name: 'x',
      state: { table: 'account', recordId: ID, scope: { kind: 'single-property', column: null } },
    });
    expect(r).toEqual({ ok: false, reason: 'pick a column to clear' });
  });

  it('a PUT with no column: refused', () => {
    const r = snapshotToItems({
      modeId: 'update',
      name: 'x',
      state: { table: 'account', recordId: ID, method: 'PUT', putColumn: null, fieldValues: {} },
    });
    expect(r).toEqual({ ok: false, reason: 'pick a column for the PUT' });
  });
});
