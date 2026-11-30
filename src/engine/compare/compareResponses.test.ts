// Comparing two response bodies (#231).
import { describe, expect, it } from 'vitest';
import {
  cellText,
  contextEntitySet,
  diffFields,
  diffRows,
  hasMorePages,
  keyCandidates,
  objectOf,
  rowsOf,
  stableJson,
} from './compareResponses';

const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';
const C = '00000000-0000-0000-0000-00000000000c';

describe('rowsOf / objectOf', () => {
  it('reads a value envelope or a plain array of objects as rows', () => {
    expect(rowsOf({ value: [{ a: 1 }] })).toEqual([{ a: 1 }]);
    expect(rowsOf([{ a: 1 }])).toEqual([{ a: 1 }]);
  });
  it('anything else is not rows', () => {
    expect(rowsOf({ value: [1, 2] })).toBeNull();
    expect(rowsOf(42)).toBeNull();
    expect(rowsOf(null)).toBeNull();
    expect(rowsOf({ name: 'x' })).toBeNull();
  });
  it('one object is compared by field; a row list or a scalar is not', () => {
    expect(objectOf({ name: 'x' })).toEqual({ name: 'x' });
    expect(objectOf({ value: [{ a: 1 }] })).toBeNull();
    expect(objectOf([{ a: 1 }])).toBeNull();
    expect(objectOf(3)).toBeNull();
  });
});

describe('stableJson', () => {
  it('sorts keys at every level, so key order never shows as a change', () => {
    expect(stableJson({ b: 1, a: { d: 2, c: [{ y: 1, x: 2 }] } })).toBe(
      stableJson({ a: { c: [{ x: 2, y: 1 }], d: 2 }, b: 1 }),
    );
  });
  it('keeps array order', () => {
    expect(stableJson([1, 2])).not.toBe(stableJson([2, 1]));
  });
  it('leaves out annotations at any depth when asked', () => {
    const body = {
      '@odata.context': 'x',
      value: [{ a: 1, '@odata.etag': 'e', k: { '@x': 1, b: 2 } }],
    };
    expect(JSON.parse(stableJson(body, { annotations: false }))).toEqual({
      value: [{ a: 1, k: { b: 2 } }],
    });
    expect(stableJson(body)).toContain('@odata.etag');
  });
});

describe('hasMorePages', () => {
  it('is true for a body with an @odata.nextLink', () => {
    expect(hasMorePages({ value: [], '@odata.nextLink': 'https://x' })).toBe(true);
    expect(hasMorePages({ value: [] })).toBe(false);
    expect(hasMorePages(null)).toBe(false);
  });
});

describe('keyCandidates', () => {
  const left = [
    { accountid: A, name: 'One', parentid: null },
    { accountid: B, name: 'Two', parentid: null },
  ];
  const right = [
    { accountid: B, name: 'Two', parentid: null },
    { accountid: C, name: 'Three', parentid: null },
  ];
  it('takes columns unique and non-empty on both sides; the primary key first', () => {
    expect(keyCandidates(left, right, { preferred: 'accountid' })).toEqual(['accountid', 'name']);
  });
  it('without the primary key, the column the entity set starts with comes first', () => {
    const l = left.map((r) => ({ ...r, zid: r.accountid }));
    const r = right.map((x) => ({ ...x, zid: x.accountid }));
    expect(keyCandidates(l, r, { entitySet: 'accounts' })[0]).toBe('accountid');
  });
  it('leaves out a column with a repeated or empty value, and annotations', () => {
    const l = [
      { id: 1, dup: 'x', '@odata.etag': 'W/"1"' },
      { id: 2, dup: 'x', '@odata.etag': 'W/"2"' },
    ];
    expect(keyCandidates(l, l)).toEqual(['id']);
  });
  it('reads the entity set from @odata.context', () => {
    expect(
      contextEntitySet({ '@odata.context': 'https://x/api/data/v9.2/$metadata#accounts(name)' }),
    ).toBe('accounts');
    expect(contextEntitySet({})).toBeNull();
  });
});

describe('diffRows', () => {
  const left = [
    { accountid: A, name: 'One', revenue: 1, '@odata.etag': 'W/"1"' },
    { accountid: B, name: 'Two', revenue: 2, '@odata.etag': 'W/"2"' },
  ];
  const right = [
    { accountid: B.toUpperCase(), name: 'Two!', revenue: 2, '@odata.etag': 'W/"3"' },
    { accountid: C, name: 'Three', revenue: 3, '@odata.etag': 'W/"4"' },
  ];
  it('lists added, removed and changed rows, matching keys without case', () => {
    const d = diffRows(left, right, 'accountid');
    expect(d.added.map((r) => r.accountid)).toEqual([C]);
    expect(d.removed.map((r) => r.accountid)).toEqual([A]);
    expect(d.changed).toHaveLength(1);
    expect(d.changed[0].cells).toEqual([
      // The key's own case differs: that's a change of its text, shown as such.
      { column: 'accountid', left: B, right: B.toUpperCase() },
      { column: 'name', left: 'Two', right: 'Two!' },
    ]);
    expect(d.unchanged).toBe(0);
  });
  it('leaves annotations out unless asked', () => {
    const same = [{ ...left[0], '@odata.etag': 'W/"9"' }];
    expect(diffRows([left[0]], same, 'accountid').unchanged).toBe(1);
    expect(diffRows([left[0]], same, 'accountid', { annotations: true }).changed).toHaveLength(1);
  });
  it('compares nested values by content', () => {
    const l = [{ id: 1, kids: [{ b: 1, a: 2 }] }];
    const r = [{ id: 1, kids: [{ a: 2, b: 1 }] }];
    expect(diffRows(l, r, 'id').unchanged).toBe(1);
  });
});

describe('diffFields', () => {
  it('lists the columns that differ, a missing column as undefined', () => {
    expect(diffFields({ a: 1, b: 2, c: null }, { a: 1, b: 3, d: 4 })).toEqual([
      { column: 'b', left: 2, right: 3 },
      { column: 'c', left: null, right: undefined },
      { column: 'd', left: undefined, right: 4 },
    ]);
  });
  it('an expanded row’s annotations aren’t a change, and aren’t shown', () => {
    const l = { id: 1, contact: { '@odata.etag': 'W/"1"', fullname: 'Ann' } };
    const r = { id: 1, contact: { '@odata.etag': 'W/"2"', fullname: 'Ann' } };
    expect(diffFields(l, r)).toEqual([]);
    expect(diffFields(l, r, { annotations: true })).toHaveLength(1);
    const r2 = { id: 1, contact: { '@odata.etag': 'W/"2"', fullname: 'Bo' } };
    expect(diffFields(l, r2)).toEqual([
      { column: 'contact', left: { fullname: 'Ann' }, right: { fullname: 'Bo' } },
    ]);
  });
  it('null and a missing column are different', () => {
    expect(diffFields({ a: null }, {})).toHaveLength(1);
  });
});

describe('cellText', () => {
  it('shows text as is, other values as JSON, a missing column as —', () => {
    expect(cellText('x')).toBe('x');
    expect(cellText(null)).toBe('null');
    expect(cellText({ a: 1 })).toBe('{"a":1}');
    expect(cellText(undefined)).toBe('—');
    expect(cellText('abcdef', 4)).toBe('abc…');
  });
});
