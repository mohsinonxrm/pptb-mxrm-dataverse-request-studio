// Request variables (#227): `{{name}}` placeholders resolved in a mode's
// state before anything is built from it.
//
// The modes keep `{{name}}` in their state (so drafts, saved requests and
// run history keep the placeholder) and build the URL bar, the Code tab,
// validation and Execute from a resolved copy. The builders then encode the
// value, never the placeholder. See docs/design/227-request-variables.md.
//
// Rules:
// - `{{name}}`, with optional spaces inside; a name matches VARIABLE_NAME.
// - A value isn't resolved again (no nesting, so no cycles).
// - An unknown name stays as written and is reported.
// - In JSON text, a placeholder inside a string gets its value JSON-escaped;
//   outside a string it goes in as written (numbers, true, null).
// - With `keepSecrets`, a secret's placeholder stays as written: for what's
//   shown (URL bar, Code tab), never for what's sent.

export interface RequestVariable {
  name: string;
  value: string;
  /** Kept out of saved requests, exports, run history and shown code. */
  secret?: boolean;
}

export type VariableMap = ReadonlyMap<string, RequestVariable>;

/** A variable name: a letter or `_`, then letters, digits, `_`, `.` or `-`. */
export const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*\}\}/g;

export interface ResolveOptions {
  /** Leave secret placeholders as written (for what's shown, not sent). */
  keepSecrets?: boolean;
  /**
   * Property names whose string values are JSON text (a raw body), resolved
   * with `resolveJsonText` instead of `resolveText`.
   */
  jsonFields?: readonly string[];
}

/** What a resolution used and couldn't find, in first-seen order. */
export interface ResolveReport {
  used: string[];
  unknown: string[];
}

export function newReport(): ResolveReport {
  return { used: [], unknown: [] };
}

function note(list: string[], name: string) {
  if (!list.includes(name)) list.push(name);
}

/** Build the lookup, last definition of a name winning. Invalid names are skipped. */
export function variableMap(vars: readonly RequestVariable[]): VariableMap {
  const m = new Map<string, RequestVariable>();
  for (const v of vars) if (VARIABLE_NAME.test(v.name)) m.set(v.name, v);
  return m;
}

/** The names a text refers to, in order, each once. */
export function placeholdersIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PLACEHOLDER)) note(out, m[1]);
  return out;
}

export function hasPlaceholder(text: string): boolean {
  PLACEHOLDER.lastIndex = 0;
  const found = PLACEHOLDER.test(text);
  PLACEHOLDER.lastIndex = 0;
  return found;
}

/**
 * Replace each `{{name}}` with what `onValue` returns for it, or leave it as
 * written when that's `null`. Records what was used and what's unknown.
 */
function replace(
  text: string,
  vars: VariableMap,
  opts: ResolveOptions,
  report: ResolveReport,
  onValue: (value: string, offset: number) => string,
): string {
  if (!text.includes('{{')) return text;
  return text.replace(PLACEHOLDER, (whole, name: string, offset: number) => {
    const v = vars.get(name);
    if (!v) {
      note(report.unknown, name);
      return whole;
    }
    note(report.used, name);
    if (v.secret && opts.keepSecrets) return whole;
    return onValue(v.value, offset);
  });
}

/** Resolve the placeholders in plain text. */
export function resolveText(
  text: string,
  vars: VariableMap,
  opts: ResolveOptions = {},
  report: ResolveReport = newReport(),
): string {
  return replace(text, vars, opts, report, (value) => value);
}

/**
 * For each offset in JSON text, whether it's inside a string literal.
 * Returns a function answering that for an offset, from one left-to-right
 * scan that follows `"` and backslash escapes.
 */
function stringRegions(text: string): (offset: number) => boolean {
  const starts: number[] = [];
  const ends: number[] = [];
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') {
        inString = false;
        ends.push(i);
      }
    } else if (c === '"') {
      inString = true;
      starts.push(i);
    }
  }
  if (inString) ends.push(text.length);
  return (offset) => {
    for (let k = 0; k < starts.length; k++) {
      if (offset > starts[k] && offset < ends[k]) return true;
      if (starts[k] > offset) return false;
    }
    return false;
  };
}

/**
 * Resolve the placeholders in JSON text. Inside a string literal the value
 * is JSON-escaped (a `"` or `\` in it can't break the body); outside one it
 * goes in as written, so `{{amount}}` can be a number.
 */
export function resolveJsonText(
  text: string,
  vars: VariableMap,
  opts: ResolveOptions = {},
  report: ResolveReport = newReport(),
): string {
  if (!text.includes('{{')) return text;
  const inString = stringRegions(text);
  return replace(text, vars, opts, report, (value, offset) =>
    inString(offset) ? JSON.stringify(value).slice(1, -1) : value,
  );
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/**
 * Resolve every string inside `value`: plain objects and arrays are walked,
 * anything else (numbers, booleans, Sets, Dates) is kept. Object keys are
 * never touched. Returns the same reference for anything unchanged, so a
 * state without placeholders resolves to itself.
 */
export function resolveDeep<T>(
  value: T,
  vars: VariableMap,
  opts: ResolveOptions = {},
  report: ResolveReport = newReport(),
): T {
  const walk = (v: unknown, key: string | null): unknown => {
    if (typeof v === 'string') {
      return key !== null && opts.jsonFields?.includes(key)
        ? resolveJsonText(v, vars, opts, report)
        : resolveText(v, vars, opts, report);
    }
    if (Array.isArray(v)) {
      let changed = false;
      const out = v.map((item) => {
        const r = walk(item, null);
        if (r !== item) changed = true;
        return r;
      });
      return changed ? out : v;
    }
    if (isPlainObject(v)) {
      let changed = false;
      const out: Record<string, unknown> = {};
      for (const [k, item] of Object.entries(v)) {
        const r = walk(item, k);
        if (r !== item) changed = true;
        out[k] = r;
      }
      return changed ? out : v;
    }
    return v;
  };
  return walk(value, null) as T;
}

/** The message for names a request uses but the environment doesn't define. */
export function unknownVariablesMessage(unknown: readonly string[]): string {
  const list = unknown.map((n) => `{{${n}}}`).join(', ');
  return unknown.length === 1
    ? `${list} isn't defined for this environment. Add it in Variables.`
    : `${list} aren't defined for this environment. Add them in Variables.`;
}
