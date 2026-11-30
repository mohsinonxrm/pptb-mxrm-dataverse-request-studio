// Comparing two response bodies (#231).
//
// A row list (`{ value: [...] }`, or a plain array of objects) is compared
// row by row, matched on a key column: rows only on the right were added,
// rows only on the left removed, and rows on both sides that differ list
// the cells that changed. One object (a retrieved row, a function's
// result) is compared field by field. Anything else, and every body as a
// whole, is compared as JSON text (`stableJson`).
//
// Annotations (`@odata.etag`, formatted values, lookup names: any property
// with an `@`) are left out unless asked for: an etag differs on every
// change, and a formatted value repeats its column's change.

export type Row = Record<string, unknown>;

/** The rows of a row-list body; `null` for anything else. */
export function rowsOf(body: unknown): Row[] | null {
  const list = Array.isArray(body)
    ? body
    : body && typeof body === 'object' && Array.isArray((body as { value?: unknown }).value)
      ? (body as { value: unknown[] }).value
      : null;
  if (!list) return null;
  return list.every((r) => !!r && typeof r === 'object' && !Array.isArray(r))
    ? (list as Row[])
    : null;
}

/** One object compared field by field; `null` for a row list or a non-object. */
export function objectOf(body: unknown): Row | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  return rowsOf(body) ? null : (body as Row);
}

const isAnnotation = (name: string) => name.includes('@');

/**
 * JSON with object keys sorted, two-space indent: the same data reads the
 * same. `annotations: false` leaves out every property with an `@`, nested
 * ones too (an expanded row's etag and formatted values).
 */
export function stableJson(value: unknown, opts: { annotations?: boolean } = {}): string {
  const keep = opts.annotations !== false;
  const seen = new WeakSet<object>();
  const sort = (v: unknown): unknown => {
    if (!v || typeof v !== 'object') return v;
    if (seen.has(v)) return '[circular]';
    seen.add(v);
    if (Array.isArray(v)) return v.map(sort);
    const out: Row = {};
    for (const k of Object.keys(v).sort())
      if (keep || !isAnnotation(k)) out[k] = sort((v as Row)[k]);
    return out;
  };
  return JSON.stringify(sort(value), null, 2) ?? String(value);
}

/** A copy of `value` without its annotations, at any depth. */
function withoutAnnotations(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  return JSON.parse(stableJson(value, { annotations: false })) as unknown;
}

const same = (a: unknown, b: unknown, annotations: boolean) =>
  a === b ||
  (typeof a === 'object' &&
    typeof b === 'object' &&
    stableJson(a, { annotations }) === stableJson(b, { annotations }));

/** A key value as text, or `null` when the value can't key a row. */
function keyText(v: unknown): string | null {
  if (typeof v === 'string') return v === '' ? null : v.toLowerCase();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
}

/** True when every row has a usable, distinct value for `column`. */
function keysRows(rows: readonly Row[], column: string): boolean {
  const seen = new Set<string>();
  for (const r of rows) {
    const k = keyText(r[column]);
    if (k === null || seen.has(k)) return false;
    seen.add(k);
  }
  return true;
}

/** The entity set an `@odata.context` names: `…$metadata#accounts(name)` → `accounts`. */
export function contextEntitySet(body: unknown): string | null {
  const ctx = (body as { '@odata.context'?: unknown } | null)?.['@odata.context'];
  if (typeof ctx !== 'string') return null;
  const m = /#([A-Za-z_][\w.]*)/.exec(ctx);
  return m ? m[1] : null;
}

/**
 * Columns that can match rows across two row lists: present, unique and
 * non-empty in every row of both. `preferred` (the table's primary key)
 * comes first when it qualifies, then a column the response's entity set
 * starts with (`accountid` for `accounts`), then other `…id` columns.
 */
export function keyCandidates(
  left: readonly Row[],
  right: readonly Row[],
  opts: { preferred?: string | null; entitySet?: string | null } = {},
): string[] {
  const sample = left[0] ?? right[0];
  if (!sample) return opts.preferred ? [opts.preferred] : [];
  const names = Object.keys(sample).filter(
    (c) => !isAnnotation(c) && keysRows(left, c) && keysRows(right, c),
  );
  const set = opts.entitySet?.toLowerCase() ?? '';
  const rank = (c: string) => {
    const lc = c.toLowerCase();
    if (opts.preferred && lc === opts.preferred.toLowerCase()) return 0;
    if (set && lc.endsWith('id') && set.startsWith(lc.slice(0, -2))) return 1;
    if (lc.endsWith('id')) return 2;
    return 3;
  };
  return names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export interface CellChange {
  column: string;
  /** `undefined`: the column isn't in that side's row. */
  left: unknown;
  right: unknown;
}

/** The cells of two objects that differ, in column order. */
export function diffFields(
  left: Row,
  right: Row,
  opts: { annotations?: boolean } = {},
): CellChange[] {
  const columns = [...new Set([...Object.keys(left), ...Object.keys(right)])]
    .filter((c) => opts.annotations || !isAnnotation(c))
    .sort((a, b) => a.localeCompare(b));
  const out: CellChange[] = [];
  for (const column of columns) {
    const annotations = !!opts.annotations;
    const l = left[column];
    const r = right[column];
    const inL = column in left;
    const inR = column in right;
    if (inL && inR && same(l, r, annotations)) continue;
    // An expanded row or list shows without its annotations too, so the
    // cells show what differs.
    const shown = (v: unknown) => (annotations ? v : withoutAnnotations(v));
    out.push({ column, left: inL ? shown(l) : undefined, right: inR ? shown(r) : undefined });
  }
  return out;
}

export interface ChangedRow {
  key: string;
  left: Row;
  right: Row;
  cells: CellChange[];
}

export interface RowDiff {
  key: string;
  added: Row[];
  removed: Row[];
  changed: ChangedRow[];
  /** Rows on both sides with no differences. */
  unchanged: number;
}

/** Two row lists matched on `key` (a column from `keyCandidates`). */
export function diffRows(
  left: readonly Row[],
  right: readonly Row[],
  key: string,
  opts: { annotations?: boolean } = {},
): RowDiff {
  const byKey = new Map<string, Row>();
  for (const r of left) {
    const k = keyText(r[key]);
    if (k !== null) byKey.set(k, r);
  }
  const added: Row[] = [];
  const changed: ChangedRow[] = [];
  let unchanged = 0;
  const matched = new Set<string>();
  for (const r of right) {
    const k = keyText(r[key]);
    const l = k === null ? undefined : byKey.get(k);
    if (!l || k === null) {
      added.push(r);
      continue;
    }
    matched.add(k);
    const cells = diffFields(l, r, opts);
    if (cells.length) changed.push({ key: String(r[key]), left: l, right: r, cells });
    else unchanged++;
  }
  const removed = left.filter((r) => {
    const k = keyText(r[key]);
    return k === null || !matched.has(k);
  });
  return { key, added, removed, changed, unchanged };
}

/** A row list's `@odata.nextLink`: there are rows its body doesn't have. */
export function hasMorePages(body: unknown): boolean {
  return (
    !!body &&
    typeof body === 'object' &&
    typeof (body as { '@odata.nextLink'?: unknown })['@odata.nextLink'] === 'string'
  );
}

/** A cell value as one line of text: JSON, with `—` for a missing column. */
export function cellText(v: unknown, max = 200): string {
  if (v === undefined) return '—';
  const text = typeof v === 'string' ? v : (JSON.stringify(v) ?? String(v));
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
