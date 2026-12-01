// Request tests (#267): reading a response, comparing, and keeping only
// well-formed rules.
import { describe, expect, it } from 'vitest';
import {
  carryApplied,
  describeRule,
  markApplied,
  unsafePattern,
  wasApplied,
  evaluate,
  normalizeTests,
  readPath,
  runTests,
  sameTests,
  tally,
  type TestRule,
} from './requestTests';
import type { ExecResult } from '../dataverseExecutor';

const ID = '5CD8CC5B-DBE6-F111-84E9-000D3A34D16F';

const res = (over: Partial<ExecResult> = {}): ExecResult => ({
  status: 200,
  statusText: 'OK',
  ms: 120,
  bytes: 10,
  ok: true,
  outcome: 'ok',
  body: {
    '@odata.count': 2,
    value: [
      {
        accountid: ID.toLowerCase(),
        name: 'Contoso',
        revenue: 1000,
        'parentaccountid@OData.Community.Display.V1.FormattedValue': 'Fabrikam',
        tags: ['a', 'b'],
        closedon: null,
        createdon: '2026-11-01T10:00:00Z',
      },
      { accountid: 'x', name: 'Litware' },
    ],
  },
  headers: {},
  ...over,
});

const check = (rule: Omit<TestRule & { kind: 'assert' }, 'id' | 'kind'>, r = res()) =>
  evaluate({ id: 't', kind: 'assert', ...rule } as TestRule, r);

describe('readPath', () => {
  const body = res().body;
  it('reads keys, indexes and lengths', () => {
    expect(readPath(body, 'value[0].name')).toEqual({ found: true, value: 'Contoso' });
    expect(readPath(body, 'value.length')).toEqual({ found: true, value: 2 });
    expect(readPath(body, 'value[1].name.length')).toEqual({ found: true, value: 7 });
    expect(readPath(body, 'value.1.name')).toEqual({ found: true, value: 'Litware' });
    expect(readPath(body, '$.value[0].revenue')).toEqual({ found: true, value: 1000 });
  });
  it('reads keys with dots, as the JSON shows them', () => {
    expect(readPath(body, '@odata.count')).toEqual({ found: true, value: 2 });
    expect(
      readPath(body, 'value[0].parentaccountid@OData.Community.Display.V1.FormattedValue'),
    ).toEqual({ found: true, value: 'Fabrikam' });
    expect(readPath({ 'a.b': { c: 1 } }, "['a.b'].c")).toEqual({ found: true, value: 1 });
  });
  it('tells missing from null, and the whole body for an empty path', () => {
    expect(readPath(body, 'value[0].closedon')).toEqual({ found: true, value: null });
    expect(readPath(body, 'value[0].nope').found).toBe(false);
    expect(readPath(body, 'value[5].name').found).toBe(false);
    expect(readPath(body, 'value[0].name.first').found).toBe(false);
    expect(readPath(body, '')).toEqual({ found: true, value: body });
  });
});

describe('evaluate', () => {
  it('status: a code, a class, and ranges', () => {
    expect(check({ source: 'status', op: 'equals', value: '200' }).status).toBe('pass');
    expect(check({ source: 'status', op: 'equals', value: '2xx' }).status).toBe('pass');
    expect(check({ source: 'status', op: 'notEquals', value: '2xx' }).status).toBe('fail');
    const r = check({ source: 'status', op: 'equals', value: '201' });
    expect(r).toMatchObject({ status: 'fail', actual: '200', message: 'Expected 201.' });
    expect(check({ source: 'status', op: 'lessThan', value: '300' }).status).toBe('pass');
  });

  it('time', () => {
    expect(check({ source: 'time', op: 'lessThan', value: '500' }).status).toBe('pass');
    expect(check({ source: 'time', op: 'lessThan', value: '100' }).status).toBe('fail');
  });

  it('body: typed values, GUIDs without case, null, arrays, regex, dates', () => {
    const body = (path: string, op: string, value?: string) =>
      check({ source: 'body', path, op: op as 'equals', value }).status;
    expect(body('value[0].revenue', 'equals', '1000')).toBe('pass');
    expect(body('value[0].revenue', 'equals', '1000.0')).toBe('pass');
    expect(body('value[0].accountid', 'equals', ID)).toBe('pass');
    expect(body('value[0].name', 'equals', 'contoso')).toBe('fail');
    expect(body('value[0].closedon', 'equals', 'null')).toBe('pass');
    expect(body('value[0].closedon', 'exists')).toBe('pass');
    expect(body('value[0].nope', 'notExists')).toBe('pass');
    expect(body('value[0].tags', 'contains', 'b')).toBe('pass');
    expect(body('value[0].name', 'contains', 'nto')).toBe('pass');
    expect(body('value[0].name', 'matches', '^Con')).toBe('pass');
    expect(body('value.length', 'greaterThan', '1')).toBe('pass');
    expect(body('value[0].createdon', 'lessThan', '2026-12-01')).toBe('pass');
    expect(body('value[0].tags', 'equals', '["a","b"]')).toBe('pass');
  });

  it('explains a failure, and a bad regex', () => {
    expect(
      check({ source: 'body', path: 'value[0].nope', op: 'equals', value: '1' }),
    ).toMatchObject({ status: 'fail', message: "It isn't in the response." });
    expect(
      check({ source: 'body', path: 'value[0].name', op: 'matches', value: '(' }).message,
    ).toContain('valid regular expression');
    expect(
      check({ source: 'body', path: 'value[0].name', op: 'greaterThan', value: '5' }).message,
    ).toBe('Not a number or a date.');
  });

  it('headers: skipped when the response has none; read without case when it does', () => {
    expect(check({ source: 'header', path: 'etag', op: 'exists' }).status).toBe('skip');
    const batch = res({ transport: 'batch', headers: { etag: 'W/"1"', 'odata-version': '4.0' } });
    expect(check({ source: 'header', path: 'ETag', op: 'exists' }, batch).status).toBe('pass');
    expect(
      check({ source: 'header', path: 'OData-Version', op: 'equals', value: '4.0' }, batch).status,
    ).toBe('pass');
    expect(check({ source: 'header', path: 'location', op: 'notExists' }, batch).status).toBe(
      'pass',
    );
  });

  it('set a variable: a single value from a successful response', () => {
    const set = (path: string, r = res()): ReturnType<typeof evaluate> =>
      evaluate({ id: 's', kind: 'set', variable: 'acct', source: 'body', path }, r);
    expect(set('value[0].accountid')).toMatchObject({ status: 'pass', setValue: ID.toLowerCase() });
    expect(set('value[0].revenue').setValue).toBe('1000');
    expect(set('value[0].nope').status).toBe('fail');
    expect(set('value[0].closedon').status).toBe('fail');
    expect(set('value[0].tags').status).toBe('fail');
    expect(set('value[0].accountid', res({ ok: false, status: 400 })).status).toBe('skip');
  });

  it('runs and tallies a list', () => {
    const rules: TestRule[] = [
      { id: '1', kind: 'assert', source: 'status', op: 'equals', value: '2xx' },
      { id: '2', kind: 'assert', source: 'time', op: 'lessThan', value: '1' },
      { id: '3', kind: 'assert', source: 'header', path: 'etag', op: 'exists' },
    ];
    expect(tally(runTests(rules, res()))).toEqual({ pass: 1, fail: 1, skip: 1 });
  });
});

describe('describeRule', () => {
  it('reads as a sentence', () => {
    expect(
      describeRule({
        id: '1',
        kind: 'assert',
        source: 'body',
        path: 'value.length',
        op: 'greaterThan',
        value: '0',
      }),
    ).toBe('Body value.length is more than 0');
    expect(
      describeRule({ id: '1', kind: 'assert', source: 'header', path: 'etag', op: 'exists' }),
    ).toBe('Header etag exists');
    expect(
      describeRule({ id: '1', kind: 'set', variable: 'acct', source: 'body', path: 'accountid' }),
    ).toBe('Set {{acct}} from body accountid');
  });
});

describe('normalizeTests', () => {
  it('keeps well-formed rules and drops the rest', () => {
    const out = normalizeTests([
      { id: 'a', kind: 'assert', source: 'status', op: 'equals', value: '200' },
      { id: 'b', kind: 'assert', source: 'status', op: 'contains', value: '2' }, // op not for status
      { id: 'c', kind: 'assert', source: 'body', op: 'equals', value: '1' }, // no path
      { id: 'd', kind: 'assert', source: 'body', path: 'x', op: 'equals' }, // no value
      { id: 'e', kind: 'set', variable: 'bad name', source: 'body', path: 'x' },
      { id: 'f', kind: 'set', variable: 'ok', source: 'body', path: 'x', extra: 1 },
      { id: 'g', kind: 'assert', source: 'header', path: 'etag', op: 'exists', value: 'ignored' },
      'junk',
      null,
    ]);
    expect(out.map((r) => r.id)).toEqual(['a', 'f', 'g']);
    expect(out[1]).toEqual({ id: 'f', kind: 'set', variable: 'ok', source: 'body', path: 'x' });
    expect(out[2]).not.toHaveProperty('value');
    expect(normalizeTests('nope')).toEqual([]);
  });

  it('sameTests ignores ids', () => {
    const a: TestRule[] = [
      { id: '1', kind: 'assert', source: 'status', op: 'equals', value: '200' },
    ];
    const b: TestRule[] = [
      { id: '2', kind: 'assert', source: 'status', op: 'equals', value: '200' },
    ];
    expect(sameTests(a, b)).toBe(true);
    expect(sameTests(a, [])).toBe(false);
    expect(sameTests(undefined, [])).toBe(true);
  });
});

describe('review fixes', () => {
  it('reads own keys only: inherited ones are not in the response, and nothing throws', () => {
    const body = res().body;
    for (const p of ['constructor', 'toString', 'value[0].valueOf', "value['map']", '__proto__'])
      expect(readPath(body, p).found).toBe(false);
    expect(check({ source: 'body', path: 'constructor', op: 'equals', value: 'x' }).status).toBe(
      'fail',
    );
    expect(check({ source: 'body', path: '__proto__', op: 'exists' }).status).toBe('fail');
  });

  it('refuses patterns that can take exponential time', () => {
    for (const p of ['(a+)+', '^(a+)+$', '(\\w*)*', '(a|a)*', '(a{2,})+', '(x+x+)+y'])
      expect(unsafePattern(p)).toBe(true);
    for (const p of ['^Con', '(ab)+', '(\\d{3})-(\\d{4})', 'a+b*', '[a-z]+'])
      expect(unsafePattern(p)).toBe(false);
    // A refused pattern is never compiled. `(ab+)+` has the refused shape
    // without being catastrophic, so no catastrophic pattern reaches a
    // RegExp here either (CodeQL traces the value into `new RegExp`).
    const r = evaluate(
      { id: 'm', kind: 'assert', source: 'body', path: 'x', op: 'matches', value: '(ab+)+' },
      res({ body: { x: 'abab' } }),
    );
    expect(r).toMatchObject({ status: 'fail' });
    expect(r.message).toContain('can take too long to match');
  });

  it('normalize drops an unsafe pattern and a status class with less / more than, and dedupes ids', () => {
    const out = normalizeTests([
      { id: 'x', kind: 'assert', source: 'body', path: 'a', op: 'matches', value: '(a+)+' },
      { id: 'x', kind: 'assert', source: 'status', op: 'lessThan', value: '3xx' },
      { id: 'x', kind: 'assert', source: 'status', op: 'equals', value: '2xx' },
      { id: 'x', kind: 'assert', source: 'status', op: 'notEquals', value: '5xx' },
    ]);
    expect(out.map((r) => (r.kind === 'assert' ? r.value : ''))).toEqual(['2xx', '5xx']);
    expect(new Set(out.map((r) => r.id)).size).toBe(2);
  });

  it('a rebuilt response (a merged page) keeps the applied mark', () => {
    const a = res();
    const b = res();
    markApplied(a);
    expect(wasApplied(carryApplied(a, b))).toBe(true);
    expect(wasApplied(carryApplied(res(), res()))).toBe(false);
  });
});
