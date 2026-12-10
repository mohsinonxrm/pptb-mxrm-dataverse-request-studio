import { describe, expect, it } from 'vitest';
import {
  hasPlaceholder,
  newReport,
  placeholdersIn,
  resolveDeep,
  resolveJsonText,
  resolveText,
  unknownVariablesMessage,
  variableMap,
  VARIABLE_NAME,
} from './variables';

const vars = variableMap([
  { name: 'acct', value: '5cd8cc5b-dbe6-f111-84e9-000d3a34d16f' },
  { name: 'city', value: `O'Hare "North"` },
  { name: 'amount', value: '1250.5' },
  { name: 'nested', value: '{{acct}}' },
  { name: 'callerId', value: 'da464155-eb04-4c75-955d-f78e36bda8fc', secret: true },
  { name: 'env.region-1', value: 'emea' },
]);

describe('names', () => {
  it('accepts Postman-style names and rejects the rest', () => {
    for (const ok of ['acct', '_x', 'a.b', 'a-b_1']) expect(VARIABLE_NAME.test(ok)).toBe(true);
    for (const bad of ['1a', '', 'a b', '{{a}}', 'a/b'])
      expect(VARIABLE_NAME.test(bad)).toBe(false);
  });

  it('variableMap skips invalid names; the last definition wins', () => {
    const m = variableMap([
      { name: 'x', value: '1' },
      { name: 'bad name', value: '2' },
      { name: 'x', value: '3' },
    ]);
    expect([...m.keys()]).toEqual(['x']);
    expect(m.get('x')!.value).toBe('3');
  });

  it('placeholdersIn lists each name once, in order', () => {
    expect(placeholdersIn('{{b}} {{ a }} {{b}} {not} {{1x}}')).toEqual(['b', 'a']);
    expect(hasPlaceholder('x {{ a }}')).toBe(true);
    expect(hasPlaceholder('x {a}')).toBe(false);
  });
});

describe('resolveText', () => {
  it('replaces known names, with or without inner spaces', () => {
    const r = newReport();
    expect(resolveText('accounts({{acct}})/{{ env.region-1 }}', vars, {}, r)).toBe(
      'accounts(5cd8cc5b-dbe6-f111-84e9-000d3a34d16f)/emea',
    );
    expect(r).toEqual({ used: ['acct', 'env.region-1'], unknown: [] });
  });

  it('leaves an unknown name as written and reports it', () => {
    const r = newReport();
    expect(resolveText('x={{missing}}', vars, {}, r)).toBe('x={{missing}}');
    expect(r.unknown).toEqual(['missing']);
  });

  it("doesn't resolve a value again", () => {
    expect(resolveText('{{nested}}', vars)).toBe('{{acct}}');
  });

  it('keeps a secret as written only when asked', () => {
    const r = newReport();
    expect(resolveText('{{callerId}}', vars, { keepSecrets: true }, r)).toBe('{{callerId}}');
    expect(r.used).toEqual(['callerId']);
    expect(resolveText('{{callerId}}', vars)).toBe('da464155-eb04-4c75-955d-f78e36bda8fc');
  });

  it('returns text without "{{" untouched', () => {
    const t = 'no placeholders';
    expect(resolveText(t, vars)).toBe(t);
  });
});

describe('resolveJsonText', () => {
  it('escapes a value inside a string and inserts it as written outside one', () => {
    const body = '{ "address1_city": "{{city}}", "revenue": {{amount}}, "note": "a {{acct}} b" }';
    const out = resolveJsonText(body, vars);
    expect(JSON.parse(out)).toEqual({
      address1_city: `O'Hare "North"`,
      revenue: 1250.5,
      note: 'a 5cd8cc5b-dbe6-f111-84e9-000d3a34d16f b',
    });
  });

  it('follows escaped quotes when telling strings apart', () => {
    const body = '{ "a": "x \\" {{city}}", "b": {{amount}} }';
    expect(JSON.parse(resolveJsonText(body, vars))).toEqual({
      a: `x " O'Hare "North"`,
      b: 1250.5,
    });
  });

  it('leaves an unknown placeholder outside a string, so the body stays invalid', () => {
    const r = newReport();
    const out = resolveJsonText('{ "n": {{missing}} }', vars, {}, r);
    expect(out).toBe('{ "n": {{missing}} }');
    expect(r.unknown).toEqual(['missing']);
  });
});

describe('resolveDeep', () => {
  it('resolves strings in objects and arrays, keeps keys, numbers, Sets', () => {
    const dirty = new Set(['a']);
    const state = {
      table: 'account',
      recordId: '{{acct}}',
      fieldValues: { name: '{{city}}', revenue: 5, '{{acct}}': 'key stays' },
      headers: [{ name: 'CallerObjectId', value: '{{callerId}}', enabled: true }],
      dirty,
    };
    const r = newReport();
    const out = resolveDeep(state, vars, { keepSecrets: true }, r);
    expect(out.recordId).toBe('5cd8cc5b-dbe6-f111-84e9-000d3a34d16f');
    expect(out.fieldValues).toEqual({
      name: `O'Hare "North"`,
      revenue: 5,
      '{{acct}}': 'key stays',
    });
    expect(out.headers[0].value).toBe('{{callerId}}');
    expect(out.dirty).toBe(dirty);
    expect(r.used).toEqual(['acct', 'city', 'callerId']);
    // The original is untouched.
    expect(state.recordId).toBe('{{acct}}');
  });

  it('returns the same references when nothing changes', () => {
    const state = { a: 'x', list: ['y'], obj: { z: 1 } };
    const out = resolveDeep(state, vars);
    expect(out).toBe(state);
  });

  it('resolves jsonFields as JSON text', () => {
    const out = resolveDeep({ rawBody: '{ "revenue": {{amount}}, "c": "{{city}}" }' }, vars, {
      jsonFields: ['rawBody'],
    });
    expect(JSON.parse(out.rawBody)).toEqual({ revenue: 1250.5, c: `O'Hare "North"` });
  });
});

describe('unknownVariablesMessage', () => {
  it('names one or several', () => {
    expect(unknownVariablesMessage(['a'])).toBe(
      "{{a}} isn't defined for this environment. Add it in Variables.",
    );
    expect(unknownVariablesMessage(['a', 'b'])).toBe(
      "{{a}}, {{b}} aren't defined for this environment. Add them in Variables.",
    );
  });
});
