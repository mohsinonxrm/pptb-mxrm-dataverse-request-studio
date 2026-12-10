// Request tests (#267): checks on a response, Postman-style but declarative
// (no scripts run), and rules that set an environment variable from it so
// the next request can use the value (a created row's id).
//
// A test reads one thing from the response, the status, the time it took, a
// value at a body path, or a response header, and compares it. Tests run
// after every Execute and, later, in the collection runner. They're saved
// with the request (`SavedRequest.tests`), like its own variables.

import type { ExecResult } from '../dataverseExecutor';
import { VARIABLE_NAME } from '../variables';

/** What an assertion reads from the response. */
export type TestSource = 'status' | 'time' | 'body' | 'header';

export type TestOp =
  | 'equals'
  | 'notEquals'
  | 'exists'
  | 'notExists'
  | 'contains'
  | 'matches'
  | 'lessThan'
  | 'greaterThan';

export interface AssertRule {
  id: string;
  kind: 'assert';
  source: TestSource;
  /** Body path (`value[0].name`, `value.length`) or header name. */
  path?: string;
  op: TestOp;
  /** What to compare with. `2xx` matches any 200–299 status. */
  value?: string;
}

export interface SetVariableRule {
  id: string;
  kind: 'set';
  /** The environment variable to set. */
  variable: string;
  source: 'body' | 'header';
  path: string;
}

export type TestRule = AssertRule | SetVariableRule;

export interface TestOutcome {
  rule: TestRule;
  /** `skip`: the response can't answer it (no headers, a failed request). */
  status: 'pass' | 'fail' | 'skip';
  /** The value read, as shown text. */
  actual?: string;
  /** Why it failed or was skipped. */
  message?: string;
  /** A set-variable rule: the value it sets. */
  setValue?: string;
}

/** Ops each source offers, in the order the editor lists them. */
export const OPS_FOR: Record<TestSource, TestOp[]> = {
  status: ['equals', 'notEquals', 'lessThan', 'greaterThan'],
  time: ['lessThan', 'greaterThan'],
  body: [
    'exists',
    'notExists',
    'equals',
    'notEquals',
    'contains',
    'matches',
    'lessThan',
    'greaterThan',
  ],
  header: ['exists', 'notExists', 'equals', 'notEquals', 'contains', 'matches'],
};

export const OP_TEXT: Record<TestOp, string> = {
  equals: 'equals',
  notEquals: "doesn't equal",
  exists: 'exists',
  notExists: "doesn't exist",
  contains: 'contains',
  matches: 'matches',
  lessThan: 'is less than',
  greaterThan: 'is more than',
};

/** Ops that compare with a value. */
export const needsValue = (op: TestOp) => op !== 'exists' && op !== 'notExists';

/** At most this many tests on one request. */
export const MAX_TESTS = 50;

// ── Reading a path ─────────────────────────────────────────────────────

type Step = { key: string } | { index: number } | { length: true };

/**
 * Read `path` from `root`. Paths are what the JSON shows:
 * `value[0].name`, `value.length`, `@odata.count`,
 * `_parentaccountid_value@OData.Community.Display.V1.FormattedValue`.
 * A key with dots is found as is: at each object the longest key the path
 * starts with wins, so annotations need no quoting. `['a.b']` quotes one.
 * An empty path is the whole body. `found: false` when it isn't there.
 */
export function readPath(root: unknown, path: string): { found: boolean; value?: unknown } {
  let cur: unknown = root;
  let rest = path.trim();
  if (rest.startsWith('$')) rest = rest.slice(1);
  if (rest.startsWith('.')) rest = rest.slice(1);
  while (rest) {
    let step: Step | null = null;
    const bracket = /^\[\s*(?:(\d+)|'([^']*)'|"([^"]*)")\s*\]/.exec(rest);
    if (bracket) {
      step =
        bracket[1] !== undefined
          ? { index: Number(bracket[1]) }
          : { key: bracket[2] ?? bracket[3] };
      rest = rest.slice(bracket[0].length);
    } else if (cur && typeof cur === 'object' && !Array.isArray(cur)) {
      // The longest key the path starts with, ending at `.`, `[` or the end.
      const keys = Object.keys(cur).filter(
        (k) => rest === k || rest.startsWith(`${k}.`) || rest.startsWith(`${k}[`),
      );
      const key = keys.sort((a, b) => b.length - a.length)[0];
      const plain = /^[^.[]+/.exec(rest)?.[0] ?? '';
      step = { key: key ?? plain };
      rest = rest.slice((key ?? plain).length);
    } else {
      const seg = /^[^.[]+/.exec(rest)?.[0] ?? '';
      rest = rest.slice(seg.length);
      if (seg === 'length') step = { length: true };
      else if (/^\d+$/.test(seg)) step = { index: Number(seg) };
      else return { found: false };
    }
    if (rest.startsWith('.')) rest = rest.slice(1);
    if ('length' in step) {
      if (Array.isArray(cur) || typeof cur === 'string') cur = cur.length;
      else return { found: false };
    } else if ('index' in step) {
      if (!Array.isArray(cur) || step.index >= cur.length) return { found: false };
      cur = cur[step.index];
    } else {
      if (!cur || typeof cur !== 'object') return { found: false };
      if (Array.isArray(cur) && step.key === 'length') {
        cur = cur.length;
        continue;
      }
      // Own keys only: `constructor` or `__proto__` isn't in the response.
      if (!Object.prototype.hasOwnProperty.call(cur, step.key)) return { found: false };
      cur = (cur as Record<string, unknown>)[step.key];
    }
  }
  return { found: true, value: cur };
}

// ── Comparing ──────────────────────────────────────────────────────────

/** A value as one line of text: strings as they are, the rest as JSON. */
export function shown(v: unknown, max = 200): string {
  const text =
    typeof v === 'string'
      ? v
      : v === undefined
        ? '(missing)'
        : ((JSON.stringify(v) as string | undefined) ?? String(v));
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `expected` (typed text) equals `actual`: numbers, booleans and null by value, GUIDs without case. */
function equalsValue(actual: unknown, expected: string): boolean {
  const e = expected.trim();
  if (typeof actual === 'number') return e !== '' && Number(e) === actual;
  if (typeof actual === 'boolean') return e.toLowerCase() === String(actual);
  if (actual === null) return e.toLowerCase() === 'null';
  if (typeof actual === 'string') {
    return GUID.test(actual) && GUID.test(e)
      ? actual.toLowerCase() === e.toLowerCase()
      : actual === expected;
  }
  if (actual && typeof actual === 'object') {
    try {
      return JSON.stringify(actual) === JSON.stringify(JSON.parse(expected));
    } catch {
      return false;
    }
  }
  return false;
}

/** A number, or a date as its time, for less / more than. */
function ordinal(v: unknown): number | null {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string' || v.trim() === '') return null;
  const n = Number(v);
  if (!Number.isNaN(n)) return n;
  const d = Date.parse(v);
  return /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(d) ? d : null;
}

/**
 * A pattern that can take exponential time (a quantified group holding a
 * quantifier: `(a+)+`, `(\w*)*`, `(a|a)*`). Tests are saved and imported,
 * and run on the UI thread, so these aren't accepted.
 */
export function unsafePattern(pattern: string): boolean {
  return /\((?:[^()\\]|\\.)*(?:[*+]|\{\d*,?\d*\}|\|)(?:[^()\\]|\\.)*\)\s*(?:[*+]|\{\d*,\d*\})/.test(
    pattern,
  );
}

/** At most this much text is matched against a pattern. */
const MATCH_TEXT_MAX = 10_000;

function compare(op: TestOp, found: boolean, actual: unknown, expected = ''): string | null {
  // null: passes; a string: why it failed.
  switch (op) {
    case 'exists':
      return found ? null : "It isn't in the response.";
    case 'notExists':
      return found ? 'It is in the response.' : null;
  }
  if (!found) return "It isn't in the response.";
  switch (op) {
    case 'equals':
      return equalsValue(actual, expected) ? null : `Expected ${shown(expected)}.`;
    case 'notEquals':
      return equalsValue(actual, expected) ? `Expected anything but ${shown(expected)}.` : null;
    case 'contains': {
      if (Array.isArray(actual)) {
        return actual.some((x) => equalsValue(x, expected))
          ? null
          : `No item equals ${shown(expected)}.`;
      }
      const text = typeof actual === 'string' ? actual : JSON.stringify(actual);
      return text.includes(expected) ? null : `Doesn't contain ${shown(expected)}.`;
    }
    case 'matches': {
      if (unsafePattern(expected))
        return `${shown(expected)} can take too long to match (a repeated group that repeats).`;
      let re: RegExp;
      try {
        re = new RegExp(expected);
      } catch {
        return `${shown(expected)} isn't a valid regular expression.`;
      }
      return re.test(
        (typeof actual === 'string' ? actual : shown(actual, MATCH_TEXT_MAX)).slice(
          0,
          MATCH_TEXT_MAX,
        ),
      )
        ? null
        : `Doesn't match ${shown(expected)}.`;
    }
    case 'lessThan':
    case 'greaterThan': {
      const a = ordinal(actual);
      const b = ordinal(expected);
      if (a === null || b === null) return 'Not a number or a date.';
      const ok = op === 'lessThan' ? a < b : a > b;
      return ok ? null : `Expected ${OP_TEXT[op]} ${shown(expected)}.`;
    }
  }
  return null;
}

/** Response headers to test, or null when the request didn't return them. */
function responseHeaders(r: ExecResult): Record<string, string> | null {
  const h = r.headers ?? {};
  return r.transport === 'batch' || Object.keys(h).length > 0 ? h : null;
}

const NO_HEADERS =
  "This request's response headers aren't available here: ToolBox returns them only for " +
  'requests sent as a $batch. The collection runner sends every request that way.';

/** Read what a rule reads: `{ found, value }`, or a skip reason. */
function read(rule: TestRule, r: ExecResult): { found: boolean; value?: unknown } | string {
  if (rule.source === 'status') return { found: true, value: r.status };
  if (rule.source === 'time') return { found: true, value: r.ms };
  if (rule.source === 'header') {
    const h = responseHeaders(r);
    if (!h) return NO_HEADERS;
    const name = (rule.path ?? '').trim().toLowerCase();
    const key = Object.keys(h).find((k) => k.toLowerCase() === name);
    return key ? { found: true, value: h[key] } : { found: false };
  }
  return readPath(r.body, rule.path ?? '');
}

/** Run one rule against a response. */
export function evaluate(rule: TestRule, r: ExecResult): TestOutcome {
  const got = read(rule, r);
  if (typeof got === 'string') return { rule, status: 'skip', message: got };
  const actual = got.found ? shown(got.value) : undefined;
  if (rule.kind === 'set') {
    if (!r.ok) return { rule, status: 'skip', message: 'The request failed, so nothing was set.' };
    if (!got.found || got.value === undefined || got.value === null)
      return { rule, status: 'fail', message: "It isn't in the response, so nothing was set." };
    if (typeof got.value === 'object')
      return { rule, status: 'fail', actual, message: 'Not a single value, so nothing was set.' };
    return { rule, status: 'pass', actual, setValue: String(got.value) };
  }
  // `2xx` for a status class.
  if (rule.source === 'status' && isStatusClass(rule.value)) {
    const cls = Number(rule.value!.trim()[0]);
    const inClass = Math.floor(r.status / 100) === cls;
    const ok = rule.op === 'notEquals' ? !inClass : rule.op === 'equals' ? inClass : false;
    return ok
      ? { rule, status: 'pass', actual }
      : {
          rule,
          status: 'fail',
          actual,
          message: `Expected ${rule.op === 'notEquals' ? 'anything but ' : ''}${rule.value}.`,
        };
  }
  const why = compare(rule.op, got.found, got.value, rule.value);
  return why === null
    ? { rule, status: 'pass', actual }
    : { rule, status: 'fail', actual, message: why };
}

/** Run every rule. */
export function runTests(rules: readonly TestRule[], r: ExecResult): TestOutcome[] {
  return rules.map((rule) => evaluate(rule, r));
}

/** Passed / failed / skipped counts. Set-variable rules count too. */
export function tally(outcomes: readonly TestOutcome[]) {
  const t = { pass: 0, fail: 0, skip: 0 };
  for (const o of outcomes) t[o.status]++;
  return t;
}

const SOURCE_TEXT: Record<TestSource, string> = {
  status: 'Status',
  time: 'Time (ms)',
  body: 'Body',
  header: 'Header',
};

/** A rule as one line: `Body value[0].name equals Contoso`. */
export function describeRule(rule: TestRule): string {
  if (rule.kind === 'set') {
    return `Set {{${rule.variable}}} from ${rule.source === 'body' ? 'body' : 'header'} ${rule.path}`;
  }
  const what =
    rule.source === 'body' || rule.source === 'header'
      ? `${SOURCE_TEXT[rule.source]} ${rule.path || '(whole body)'}`
      : SOURCE_TEXT[rule.source];
  return needsValue(rule.op)
    ? `${what} ${OP_TEXT[rule.op]} ${rule.value ?? ''}`
    : `${what} ${OP_TEXT[rule.op]}`;
}

/**
 * Tests as stored: well-formed rules only, at most MAX_TESTS. Anything
 * else (a hand-edited or imported file) is dropped, so a bad rule never
 * reaches the evaluator.
 */
export function normalizeTests(raw: unknown): TestRule[] {
  if (!Array.isArray(raw)) return [];
  const out: TestRule[] = [];
  const sources: TestSource[] = ['status', 'time', 'body', 'header'];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const x = r as Record<string, unknown>;
    // Ids key edit and remove: a repeated one (a hand-edited file) gets a new one.
    let id = typeof x.id === 'string' && x.id ? x.id : newTestId();
    while (seen.has(id)) id = newTestId();
    seen.add(id);
    const path = typeof x.path === 'string' ? x.path : undefined;
    if (x.kind === 'set') {
      if (typeof x.variable !== 'string' || !VARIABLE_NAME.test(x.variable)) continue;
      if ((x.source !== 'body' && x.source !== 'header') || path === undefined) continue;
      out.push({ id, kind: 'set', variable: x.variable, source: x.source, path });
    } else if (x.kind === 'assert') {
      const source = x.source as TestSource;
      if (!sources.includes(source)) continue;
      const op = x.op as TestOp;
      if (!OPS_FOR[source].includes(op)) continue;
      if ((source === 'header' || source === 'body') && path === undefined) continue;
      const value = typeof x.value === 'string' ? x.value : undefined;
      if (needsValue(op) && value === undefined) continue;
      if (source === 'status' && isStatusClass(value) && op !== 'equals' && op !== 'notEquals')
        continue;
      if (op === 'matches' && unsafePattern(value ?? '')) continue;
      out.push({
        id,
        kind: 'assert',
        source,
        op,
        ...(path !== undefined && (source === 'body' || source === 'header') ? { path } : {}),
        ...(needsValue(op) ? { value } : {}),
      });
    }
    if (out.length >= MAX_TESTS) break;
  }
  return out;
}

/** `2xx`: a status class, compared only with equals / doesn't equal. */
export const isStatusClass = (v: string | undefined) => /^[1-5]xx$/i.test((v ?? '').trim());

// ── Responses whose set-variable rules ran ─────────────────────────────
// Once per response: a remount of Results (a tab switch) mustn't set them
// again over a value changed since, nor must a later page of the same run.
const applied = new WeakSet<object>();
export const wasApplied = (r: object) => applied.has(r);
export const markApplied = (r: object) => void applied.add(r);
/** A response rebuilt from another (a merged page) keeps its mark. */
export function carryApplied<T extends object>(from: object, to: T): T {
  if (applied.has(from)) applied.add(to);
  return to;
}

let seq = 0;
export const newTestId = () => `t-${Date.now().toString(36)}-${(seq++).toString(36)}`;

/** Same rules in the same order (ids ignored), for the Save button's dirty state. */
export function sameTests(a: readonly TestRule[] | undefined, b: readonly TestRule[] | undefined) {
  const strip = (l: readonly TestRule[] | undefined) =>
    JSON.stringify((l ?? []).map(({ id: _id, ...rest }) => rest));
  return strip(a) === strip(b);
}
