// Turn a parsed curl command into a request for the matching mode (#271).
//
// The pasted text is untrusted: the URL must be a Dataverse Web API URL, the
// entity set must be a table in this environment, record keys must be GUIDs,
// and credential headers are dropped. Nothing is sent from here — the mode
// the request lands in shows it, and Execute is still the user's call.

import {
  parseODataUrl,
  type EntitySetResolver,
  type LoadTable,
  type ParsedRequest,
} from '../odataParser';
import { decodeFieldBody, parseRawBody } from '../fieldBody';
import { impersonationVar, isCredentialHeader } from '../sensitiveHeaders';
import { decodeParamFromBody } from '../executeBuilders';
import { emptyPrefer, type PreferSpec } from '../../editors/PreferEditor';
import {
  defaultBypassOptions,
  type BypassOptions,
  type ConcurrencyMode,
  type CreateFieldValue,
  type DeleteScope,
} from '../../state/writeState';
import type { ActionParam, CsdlAction } from '../../metadata/actionsCsdl';
import { isCollectionValuedNav } from '../../state/relateState';
import type { ExpandSpec } from '../../editors/ExpandEditor';
import { newGroup, newItem, type BatchGroup } from '../batch/batchModel';
import { parseBatchRequest } from '../batch/multipart';
import { parseCurl, type CurlCommand, type CurlHeader } from './curlCommand';

/** A header row to merge into the mode's header list. */
export type ImportedHeader = CurlHeader;

interface WriteBits {
  table: string;
  /** Pretty-printed JSON object. */
  rawBody: string;
  prefer: PreferSpec;
  returnSelect: string[];
  bypass: BypassOptions;
  headers: ImportedHeader[];
}

/** What lands in the mode, keyed by the registry id of the mode it opens. */
export type ImportedRequest =
  | {
      modeId: 'retrieve-multiple';
      parsed: ParsedRequest;
      prefer: PreferSpec;
      headers: ImportedHeader[];
    }
  | {
      modeId: 'retrieve-single';
      table: string;
      recordId: string;
      select: string[];
      expand: ExpandSpec[];
      prefer: PreferSpec;
      headers: ImportedHeader[];
    }
  | ({ modeId: 'create' } & WriteBits)
  | ({
      modeId: 'update';
      recordId: string;
      concurrency: ConcurrencyMode;
      /** A single-column PUT: the column and its value (the body is `{ "value": … }`). */
      put?: { column: string; value: CreateFieldValue };
    } & WriteBits)
  | ({ modeId: 'upsert'; recordId: string; concurrency: ConcurrencyMode } & WriteBits)
  | {
      modeId: 'delete';
      table: string;
      recordId: string;
      scope: DeleteScope;
      concurrency: ConcurrencyMode;
      bypass: BypassOptions;
      headers: ImportedHeader[];
    }
  | {
      modeId: 'exec-action' | 'exec-customapi' | 'exec-customaction';
      actionName: string;
      boundRecordId: string | null;
      paramValues: Record<string, unknown>;
      headers: ImportedHeader[];
    }
  | { modeId: 'batch'; groups: BatchGroup[]; continueOnError: boolean }
  | {
      modeId: 'exec-function';
      functionName: string;
      boundRecordId: string | null;
      paramValues: Record<string, unknown>;
      /** The call used `@p1` aliases (else the values were inline). */
      useParamAliases: boolean;
      category: 'oob' | 'custom-api';
      headers: ImportedHeader[];
    }
  | {
      modeId: 'associate';
      table: string;
      sourceId: string;
      navProperty: string;
      targets: string[];
      headers: ImportedHeader[];
    }
  | {
      modeId: 'disassociate';
      table: string;
      sourceId: string;
      navProperty: string;
      /** The related row to remove; empty for a lookup (single-valued). */
      targetIds: string[];
      headers: ImportedHeader[];
    };

export type ImportModeId = ImportedRequest['modeId'];

export interface CurlImportContext {
  /** Host of the connected environment (`contoso.crm.dynamics.com`), '' standalone. */
  host: string;
  resolveEntitySet: EntitySetResolver;
  loadTable?: LoadTable;
  findAction?: (name: string) => Promise<CsdlAction | undefined>;
}

export interface CurlImportResult {
  request?: ImportedRequest;
  method?: string;
  /** Path after the API base, for the summary (`accounts(…)`). */
  path?: string;
  /** What was left out or changed on the way in. */
  notes: string[];
  warnings: string[];
  errors: string[];
}

const GUID_RE = /^\{?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}?$/i;
const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const API_RE = /^\/api\/data\/v9\.\d+\/(.*)$/i;
const NS = 'Microsoft.Dynamics.CRM.';

/** Headers a browser adds that say nothing about the Dataverse request. */
const BROWSER_HEADERS = new Set([
  'user-agent',
  'referer',
  'origin',
  'accept-language',
  'accept-encoding',
  'priority',
  'dnt',
  'connection',
  'host',
  'content-length',
  'cache-control',
  'pragma',
  'x-requested-with',
  'clienthost',
  'x-ms-user-agent',
  'x-ms-client-request-id',
  'x-ms-client-session-id',
  'x-ms-app-name',
  'x-ms-correlation-id',
]);

const ANNOTATION_FLAGS: Record<string, keyof PreferSpec> = {
  'odata.community.display.v1.formattedvalue': 'formattedValues',
  'microsoft.dynamics.crm.lookuplogicalname': 'lookupLogicalNames',
  'microsoft.dynamics.crm.associatednavigationproperty': 'associatedNavProperty',
  'microsoft.dynamics.crm.totalrecordcount': 'totalRecordCount',
  'microsoft.dynamics.crm.totalrecordcountlimitexceeded': 'totalRecordCount',
};

/** Split a header value on commas that aren't inside double quotes. */
function splitList(value: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (const c of value) {
    if (c === '"') quoted = !quoted;
    if (c === ',' && !quoted) {
      out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

/** Read a Prefer header back into the Prefer pane's switches. */
export function parsePrefer(value: string | null): {
  spec: PreferSpec;
  continueOnError: boolean;
  unknown: string[];
} {
  const spec: PreferSpec = {
    ...emptyPrefer(),
    formattedValues: false,
  };
  const unknown: string[] = [];
  let continueOnError = false;
  if (!value) return { spec, continueOnError, unknown };
  for (const pref of splitList(value)) {
    const lower = pref.toLowerCase();
    const anno = /^odata\.include-annotations\s*=\s*"?([^"]*)"?$/i.exec(pref);
    if (anno) {
      for (const a of anno[1].split(',').map((s) => s.trim())) {
        if (a === '*') spec.allAnnotations = true;
        else if (ANNOTATION_FLAGS[a.toLowerCase()])
          (spec[ANNOTATION_FLAGS[a.toLowerCase()]] as boolean) = true;
        else if (a) unknown.push(`odata.include-annotations="${a}"`);
      }
    } else if (lower === 'return=representation') spec.returnRepresentation = true;
    else if (lower === 'return=minimal') spec.returnRepresentation = false;
    else if (/^odata\.maxpagesize\s*=\s*\d+$/.test(lower))
      spec.maxpagesize = Number(lower.split('=')[1]);
    else if (lower === 'odata.continue-on-error') continueOnError = true;
    else unknown.push(pref);
  }
  return { spec, continueOnError, unknown };
}

const BYPASS_LOGIC = 'mscrm.bypassbusinesslogicexecution';
const BYPASS_STEPS = 'mscrm.bypassbusinesslogicexecutionstepids';
const BYPASS_LEGACY = 'mscrm.bypasscustompluginexecution';
const SUPPRESS_FLOWS = 'mscrm.suppresscallbackregistrationexpanderjob';

/**
 * Read the bypass headers back into the Bypass pane. The pane holds one
 * business-logic choice (sync / async / both, step ids, or the legacy
 * header), so a combination it can't show stays as header rows, as sent.
 */
function readBypass(headers: CurlHeader[]): {
  bypass: BypassOptions;
  rest: CurlHeader[];
  kept: boolean;
} {
  const bypass = defaultBypassOptions();
  const isLogic = (h: CurlHeader) =>
    [BYPASS_LOGIC, BYPASS_STEPS, BYPASS_LEGACY].includes(h.name.toLowerCase());
  const logic = headers.filter(isLogic);
  const flows = headers.filter((h) => h.name.toLowerCase() === SUPPRESS_FLOWS);
  let rest = headers.filter((h) => !isLogic(h) && h.name.toLowerCase() !== SUPPRESS_FLOWS);
  let readable = logic.length <= 1 && flows.length <= 1;
  if (readable && logic.length === 1) {
    const h = logic[0];
    const name = h.name.toLowerCase();
    const v = h.value.replace(/\s+/g, '').toLowerCase();
    const parts = new Set(v.split(','));
    if (
      name === BYPASS_LOGIC &&
      parts.size === 2 &&
      parts.has('customsync') &&
      parts.has('customasync')
    )
      bypass.businessLogic = 'both';
    else if (name === BYPASS_LOGIC && v === 'customsync') bypass.businessLogic = 'sync';
    else if (name === BYPASS_LOGIC && v === 'customasync') bypass.businessLogic = 'async';
    else if (name === BYPASS_LEGACY && v === 'true') {
      bypass.businessLogic = 'sync';
      bypass.useLegacyHeader = true;
    } else if (name === BYPASS_STEPS) {
      const ids = h.value.split(',').map((s) => s.trim());
      if (ids.every((id) => GUID_RE.test(id))) {
        bypass.businessLogic = 'steps';
        bypass.stepIds = ids.map(cleanGuid);
      } else readable = false;
    } else readable = false;
  }
  if (readable && flows.length === 1) {
    if (flows[0].value.trim().toLowerCase() === 'true') bypass.suppressFlows = true;
    else readable = false;
  }
  if (!readable) {
    rest = headers;
    return { bypass: defaultBypassOptions(), rest, kept: logic.length + flows.length > 0 };
  }
  return { bypass, rest, kept: false };
}

function concurrencyOf(ifMatch: string | null, ifNoneMatch: string | null): ConcurrencyMode {
  if (ifNoneMatch?.trim() === '*') return { kind: 'create-only' };
  if (ifMatch?.trim() === '*') return { kind: 'update-only' };
  if (ifMatch) return { kind: 'etag', etag: ifMatch.trim() };
  return { kind: 'none' };
}

const cleanGuid = (s: string) => s.replace(/^\{|\}$/g, '').toLowerCase();

/** The row an `@odata.id` or `$id` names: `…/<set>(<id>)`, relative or absolute. */
function rowRef(s: string): { set: string; id: string } | null {
  const m = /(?:^|\/)([A-Za-z_][A-Za-z0-9_]*)\((\{?[0-9a-fA-F-]{36}\}?)\)\/?$/.exec(s.trim());
  return m && GUID_RE.test(m[2]) ? { set: m[1], id: cleanGuid(m[2]) } : null;
}

/** Split a function's `a=1,b='x,y',c=[1,2]` on the commas between parameters. */
function splitArgs(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      cur += c;
      if (c === "'") {
        if (text[i + 1] === "'") cur += text[++i];
        else quoted = false;
      }
      continue;
    }
    if (c === "'") quoted = true;
    else if (c === '[' || c === '{' || c === '(') depth++;
    else if (c === ']' || c === '}' || c === ')') depth--;
    if (c === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/**
 * A function parameter's URL literal as the JSON value a request body would
 * carry for it, so `decodeParamFromBody` reads both: `'text'` (with `''`),
 * numbers, `true`, `null`, an enum `Ns.Type'Member'`, a row reference
 * `{'@odata.id':'<set>(<id>)'}`, a JSON list, or an unquoted GUID or date.
 */
function urlLiteral(raw: string, param: ActionParam): { value: unknown } | { error: string } {
  const t = raw.trim();
  if (t === 'null') return { value: null };
  if (t === 'true' || t === 'false') return { value: t === 'true' };
  const quoted = /^'((?:[^']|'')*)'$/s.exec(t);
  if (quoted) {
    const text = quoted[1].replace(/''/g, "'");
    if (param.type === 'OptionSetValue' && /^-?\d+$/.test(text)) return { value: Number(text) };
    return { value: text };
  }
  const enumValue = /^[A-Za-z_][A-Za-z0-9_.]*'((?:[^']|'')*)'$/s.exec(t);
  if (enumValue) {
    if (param.type !== 'OptionSetValue')
      return { error: `${param.name}: ${t} is a choice value, not a ${param.type}.` };
    let n = 0;
    for (const member of enumValue[1]
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean)) {
      const known = /^-?\d+$/.test(member)
        ? Number(member)
        : param.optionSet?.find((o) => o.label === member)?.value;
      if (known === undefined)
        return { error: `${param.name}: "${member}" isn't one of its values.` };
      n |= known;
    }
    return { value: n };
  }
  if (t.startsWith('{')) {
    const id = /['"]@odata\.id['"]\s*:\s*['"]([^'"]*)['"]/.exec(t);
    if (id) return { value: { '@odata.id': id[1] } };
  }
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      return { value: JSON.parse(t) };
    } catch {
      return { error: `${param.name}: ${t} can't be read.` };
    }
  }
  if (
    /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(t) &&
    !['Edm.String', 'Edm.Guid', 'Edm.DateTimeOffset'].includes(param.type)
  )
    return { value: Number(t) };
  // An unquoted GUID or date.
  return { value: t };
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** `select=a,b` → ['a','b'], from a raw query string. */
function queryParams(query: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const k = safeDecode(eq < 0 ? pair : pair.slice(0, eq));
    out.set(k, safeDecode(eq < 0 ? '' : pair.slice(eq + 1)));
  }
  return out;
}

/** Read a pasted curl command into the request it opens. */
export async function importCurl(text: string, ctx: CurlImportContext): Promise<CurlImportResult> {
  const p = parseCurl(text);
  if (!p.ok) return { notes: [], warnings: [], errors: [p.error] };
  return importCommand(p.command, ctx);
}

/**
 * Read one request (method, URL, headers, body) into the request it opens:
 * a parsed curl command, or a request from a collection file (#230).
 */
export async function importCommand(
  cmd: CurlCommand,
  ctx: CurlImportContext,
): Promise<CurlImportResult> {
  const notes: string[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const fail = (message: string): CurlImportResult => ({
    notes,
    warnings,
    errors: [...errors, message],
  });

  notes.push(...cmd.notes);
  const method = cmd.method;
  if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method))
    return fail(`${method} isn't a Dataverse Web API method.`);

  // ── URL: a Dataverse Web API URL, absolute (https) or from the API base ──
  const abs = /^(https?):\/\/([^/?#]+)(.*)$/i.exec(cmd.url);
  if (!abs && !cmd.url.startsWith('/'))
    return fail(`"${cmd.url}" isn't a Dataverse Web API URL (https://<org>/api/data/v9.x/…).`);
  if (abs && abs[1].toLowerCase() !== 'https')
    return fail('The URL must use https: Dataverse only answers over https.');
  const host = abs ? abs[2].toLowerCase() : '';
  const pathAndQuery = (abs ? abs[3] : cmd.url).replace(/#.*$/, '');
  const qAt = pathAndQuery.indexOf('?');
  const fullPath = qAt < 0 ? pathAndQuery : pathAndQuery.slice(0, qAt);
  const query = qAt < 0 ? '' : pathAndQuery.slice(qAt + 1);
  const api = API_RE.exec(fullPath);
  if (!api) return fail(`The URL path isn't under /api/data/v9.x/ — "${fullPath || '/'}".`);
  const path = api[1].replace(/\/+$/, '');
  if (host && ctx.host && host !== ctx.host.toLowerCase()) {
    warnings.push(
      `The command is for ${host}; it opens against the environment you're connected to (${ctx.host}).`,
    );
  }
  if (path.split('/').some((s) => s === '..' || s === '.'))
    return fail('The URL path has "." or ".." segments.');

  // ── Headers ──
  const kept: CurlHeader[] = [];
  const browser: string[] = [];
  let prefer: string | null = null;
  let ifMatch: string | null = null;
  let ifNoneMatch: string | null = null;
  let contentType: string | null = null;
  for (const h of cmd.headers) {
    const name = h.name.toLowerCase();
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(h.name))
      return fail(`"${h.name}" isn't a header name.`);
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x1f\x7f]/.test(h.value))
      return fail(`The ${h.name} header has a control character.`);
    if (isCredentialHeader(h.name)) notes.push(`Left out ${h.name}: ToolBox signs you in.`);
    else if (BROWSER_HEADERS.has(name) || name.startsWith('sec-')) browser.push(h.name);
    else if (name === 'prefer') prefer = prefer ? `${prefer}, ${h.value}` : h.value;
    else if (name === 'if-match') ifMatch = h.value;
    else if (name === 'if-none-match') ifNoneMatch = h.value;
    else {
      if (name === 'content-type') contentType = h.value;
      kept.push(h);
    }
  }
  if (browser.length) notes.push(`Left out browser headers: ${browser.join(', ')}.`);
  const pref = parsePrefer(prefer);
  // Bypass headers fill the write modes' Bypass pane; reads and actions keep them as rows.
  const { bypass, rest, kept: bypassAsRows } = readBypass(kept);
  const bypassNote = () => {
    if (bypassAsRows)
      warnings.push(
        "Kept the bypass headers as header rows: the Bypass pane can't show this combination.",
      );
  };
  // Headers a mode has no place for, said out loud instead of dropped quietly.
  const leftOut = (what: string, why: string) => warnings.push(`Left out ${what}: ${why}.`);
  const noPreconditions = (why: string) => {
    if (ifMatch) leftOut(`If-Match: ${ifMatch}`, why);
    if (ifNoneMatch) leftOut(`If-None-Match: ${ifNoneMatch}`, why);
  };
  const noPageSize = () => {
    if (pref.spec.maxpagesize != null)
      leftOut(`Prefer: odata.maxpagesize=${pref.spec.maxpagesize}`, 'only queries page');
  };
  // Reads keep If-None-Match (304 Not Modified on a row) as a header row.
  const readRows = () => {
    if (ifMatch) leftOut(`If-Match: ${ifMatch}`, 'reads use If-None-Match');
    return ifNoneMatch ? [...kept, { name: 'If-None-Match', value: ifNoneMatch }] : kept;
  };

  const summary = { method, path: path + (query ? `?${query}` : '') };
  const done = (request: ImportedRequest): CurlImportResult => ({
    request,
    ...summary,
    notes,
    warnings,
    errors,
  });
  const unsupported = (what: string, instead: string) =>
    fail(`Import doesn't open ${what} yet. ${instead}`);
  const prefNotes = (allowed: 'read' | 'write' | 'none') => {
    if (pref.unknown.length) warnings.push(`Left out Prefer: ${pref.unknown.join(', ')}.`);
    if (pref.continueOnError)
      warnings.push('Left out Prefer: odata.continue-on-error (only $batch uses it).');
    if (allowed === 'none' && prefer)
      warnings.push(`Left out Prefer: ${prefer} (this mode doesn't send one).`);
    if (allowed === 'read' && pref.spec.returnRepresentation)
      warnings.push('Left out Prefer: return=representation (reads return the rows anyway).');
  };
  const noBody = () => {
    if (cmd.body !== undefined && cmd.body !== '')
      warnings.push(`Left out the body: a ${method} request doesn't send one.`);
  };
  const jsonBody = (required: boolean): string | null => {
    if (cmd.body === undefined || cmd.body === '') {
      if (required) {
        errors.push(`A ${method} request needs a JSON body.`);
        return null;
      }
      return '{}';
    }
    if (contentType && !/json/i.test(contentType)) {
      errors.push(`The body is ${contentType}, not JSON.`);
      return null;
    }
    const r = parseRawBody(cmd.body);
    if (!r.ok) {
      errors.push(`The body isn't a JSON object: ${r.error}`);
      return null;
    }
    return JSON.stringify(r.body, null, 2);
  };
  const writeQuery = () => {
    const params = queryParams(query);
    const select = params.get('$select');
    params.delete('$select');
    if (params.size) warnings.push(`Left out ${[...params.keys()].join(', ')} from the URL.`);
    // A lookup is selected on the wire as `_<column>_value`; the Return
    // columns picker lists the column itself.
    return select
      ? select
          .split(',')
          .map((s) => s.trim().replace(/^_(.+)_value$/, '$1'))
          .filter(Boolean)
      : [];
  };

  // ── $batch ──
  if (/^\$batch$/i.test(path)) {
    if (method !== 'POST') return fail('A $batch request is a POST.');
    if (!cmd.body) return fail('The $batch request has no body.');
    let parts;
    try {
      parts = parseBatchRequest(cmd.body, contentType ?? '');
    } catch (e) {
      return fail(`The $batch body can't be read: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (pref.unknown.length) warnings.push(`Left out Prefer: ${pref.unknown.join(', ')}.`);
    if (
      pref.spec.returnRepresentation ||
      pref.spec.maxpagesize != null ||
      prefer?.includes('annotations')
    )
      warnings.push(
        'Left out the batch-level Prefer preferences other than odata.continue-on-error: put them on the requests that need them.',
      );
    // DRS writes the batch's own OData / Accept / Content-Type headers.
    const outer = cmd.headers
      .filter((h) => !isCredentialHeader(h.name))
      .filter(
        (h) =>
          !/^(content-type|accept|odata-version|odata-maxversion|prefer)$/i.test(h.name) &&
          !BROWSER_HEADERS.has(h.name.toLowerCase()) &&
          !h.name.toLowerCase().startsWith('sec-') &&
          !(h.name.toLowerCase() === 'if-none-match' && h.value.trim() === 'null'),
      );
    if (outer.length)
      warnings.push(
        `Left out ${outer.map((h) => h.name).join(', ')} on the batch itself: DRS sends headers on each request in it.`,
      );
    const groups: BatchGroup[] = [];
    let n = 0;
    let renumbered = false;
    const dropped = new Set<string>();
    for (const g of parts) {
      const items = g.requests.map((r) => {
        n += 1;
        if (r.contentId && r.contentId !== String(n)) renumbered = true;
        const partHost = /^https?:\/\/([^/?#]+)/i.exec(r.url)?.[1]?.toLowerCase();
        if (partHost && partHost !== (host || ctx.host.toLowerCase()))
          warnings.push(
            `Request ${n} is for ${partHost}; it goes to the environment you're connected to.`,
          );
        const headers = Object.entries(r.headers)
          .filter(([k]) => {
            if (isCredentialHeader(k)) dropped.add(k);
            return !isCredentialHeader(k) && k !== 'content-id';
          })
          .map(([name, value]) => ({ name, value, enabled: true }));
        const caller = headers.find((h) => impersonationVar(h.name));
        if (caller) warnings.push(`Request ${n} runs as another user (${caller.name}).`);
        return newItem('custom', {
          method: r.method as 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
          url: r.url,
          body: r.body,
          headers,
        });
      });
      // Independent requests in a row share one group, as DRS shows them.
      const last = groups[groups.length - 1];
      if (!g.atomic && last && !last.atomic) last.items.push(...items);
      else groups.push(newGroup(g.atomic, items));
    }
    if (n === 0) return fail('The $batch body has no requests.');
    if (dropped.size) notes.push(`Left out ${[...dropped].join(', ')} from the batch's requests.`);
    if (renumbered)
      warnings.push(
        'DRS numbers Content-IDs 1, 2, 3 … in batch order; check any $n references against the new numbers.',
      );
    return done({ modeId: 'batch', groups, continueOnError: pref.continueOnError });
  }

  // ── An unbound function: GET <Function>(<parameters>)[?@p1=…] ──
  if (method === 'GET') {
    const fm = /^([A-Za-z_][A-Za-z0-9_.]*)(?:\((.*)\))?$/s.exec(safeDecode(path));
    if (fm && (fm[1].includes('.') || !ctx.resolveEntitySet(fm[1]))) {
      const opName = fm[1].startsWith(NS) ? fm[1].slice(NS.length) : fm[1];
      const fn = IDENT_RE.test(opName)
        ? await ctx.findAction?.(opName).catch(() => undefined)
        : undefined;
      if (fn?.kind === 'Function') return functionCall(fn, fm[2], null, null);
    }
  }

  // ── Path: <name>[(<key>)][/<tail>] ──
  const seg = /^([A-Za-z_][A-Za-z0-9_.]*)(?:\(([^)]*)\))?(?:\/(.*))?$/.exec(safeDecode(path));
  if (!seg) return fail(`"${path}" isn't an entity set, row or operation.`);
  const [, name, key, tail = ''] = seg;
  const logical = name.includes('.') ? undefined : ctx.resolveEntitySet(name);

  if (!logical) {
    // An unbound operation: POST <Action>, GET <Function>(…).
    const opName = name.startsWith(NS) ? name.slice(NS.length) : name;
    if (tail || (key !== undefined && GUID_RE.test(key.trim())))
      return fail(`No table with the entity set name "${name}" in this environment.`);
    if (method === 'GET') {
      const fn = await ctx.findAction?.(opName).catch(() => undefined);
      if (fn?.kind === 'Function') return functionCall(fn, key, null, null);
      return fail(`No table or function named "${name}" in this environment.`);
    }
    if (method !== 'POST')
      return fail(`No table with the entity set name "${name}" in this environment.`);
    if (key !== undefined) return fail(`An action is called without parentheses: POST /${opName}.`);
    return action(opName, null, null);
  }

  // A table: <set>, <set>(<id>), <set>(<id>)/<tail>.
  let recordId: string | null = null;
  if (key !== undefined) {
    if (GUID_RE.test(key.trim())) recordId = cleanGuid(key.trim());
    else if (key.includes('='))
      return unsupported(
        'rows addressed by an alternate key',
        'Open Update or Upsert and enter the key there.',
      );
    else return fail(`"${key}" isn't a row id (a GUID).`);
  }

  if (tail.startsWith(NS)) {
    if (method === 'GET') {
      const fm = /^([A-Za-z_][A-Za-z0-9_]*)(?:\((.*)\))?$/s.exec(tail.slice(NS.length));
      if (!fm) return fail(`"${tail}" isn't a function call.`);
      const fn = await ctx.findAction?.(fm[1]).catch(() => undefined);
      if (!fn || fn.kind !== 'Function')
        return fail(`No function named ${fm[1]} in this environment.`);
      return functionCall(fn, fm[2], logical, recordId);
    }
    const opName = tail.slice(NS.length);
    if (!IDENT_RE.test(opName)) return fail(`"${tail}" isn't an operation name.`);
    if (method !== 'POST') return fail(`Call ${opName} with POST.`);
    return action(opName, logical, recordId);
  }

  if (tail && !/^\$count$/i.test(tail)) {
    if (/\/\$ref$/i.test(tail)) return relate();
    if (/^\$ref$/i.test(tail))
      return fail(`$ref goes after a navigation property: /${name}(<id>)/<navigation>/$ref.`);
    if (!IDENT_RE.test(tail)) return fail(`"${tail}" isn't a column or navigation property.`);
    if (method === 'DELETE' && recordId) {
      const tbl = await ctx.loadTable?.(logical);
      if (tbl && !tbl.columns.some((c) => c.logicalName === tail))
        return fail(`${logical} has no column named "${tail}".`);
      noBody();
      return deleteRow({ kind: 'single-property', column: tail });
    }
    if (method === 'PUT') return putColumn(tail);
    return unsupported(
      `${method} /${name}(…)/${tail}`,
      'Import opens table rows and queries, single columns, relationships ($ref), actions, functions and $batch.',
    );
  }

  if (method === 'GET') {
    noBody();
    if (!recordId) {
      prefNotes('read');
      const r = await parseODataUrl(
        `${name}${tail ? `/${tail}` : ''}${query ? `?${query}` : ''}`,
        ctx.resolveEntitySet,
        ctx.loadTable,
      );
      warnings.push(...r.warnings.map((w) => w.message));
      if (!r.ok || !r.parsed || r.errors.length) {
        errors.push(...r.errors.map((e) => e.message));
        if (!errors.length) errors.push("The query couldn't be read.");
        return { ...summary, notes, warnings, errors };
      }
      return done({
        modeId: 'retrieve-multiple',
        parsed: r.parsed,
        prefer: { ...pref.spec, returnRepresentation: false },
        headers: readRows(),
      });
    }
    if (tail) return fail("$count counts a table's rows, not one row.");
    prefNotes('read');
    const r = await parseODataUrl(
      `${name}${query ? `?${query}` : ''}`,
      ctx.resolveEntitySet,
      ctx.loadTable,
    );
    warnings.push(...r.warnings.map((w) => w.message));
    if (!r.ok || !r.parsed || r.errors.length) {
      errors.push(...r.errors.map((e) => e.message));
      if (!errors.length) errors.push("The query couldn't be read.");
      return { ...summary, notes, warnings, errors };
    }
    noPageSize();
    const left = [...queryParams(query).keys()].filter((k) => k !== '$select' && k !== '$expand');
    if (left.length)
      warnings.push(`Left out ${left.join(', ')}: Retrieve Single sends only $select and $expand.`);
    return done({
      modeId: 'retrieve-single',
      table: logical,
      recordId,
      select: r.parsed.select,
      expand: r.parsed.expand,
      prefer: { ...pref.spec, returnRepresentation: false, maxpagesize: null },
      headers: readRows(),
    });
  }

  if (tail) return fail(`$count is only read with GET.`);

  if (method === 'POST') {
    if (recordId) return fail(`POST creates a row in /${name}, not in /${name}(${recordId}).`);
    prefNotes('write');
    const rawBody = jsonBody(false);
    if (rawBody === null) return { ...summary, notes, warnings, errors };
    if (cmd.body === undefined) warnings.push('The command has no body; Create opens with {}.');
    noPreconditions("Create doesn't send one");
    noPageSize();
    bypassNote();
    return done({
      modeId: 'create',
      table: logical,
      rawBody,
      prefer: { ...pref.spec, maxpagesize: null },
      returnSelect: writeQuery(),
      bypass,
      headers: rest,
    });
  }

  if (!recordId) return fail(`${method} needs a row: /${name}(<id>).`);

  if (method === 'PATCH') {
    prefNotes('write');
    const rawBody = jsonBody(true);
    if (rawBody === null) return { ...summary, notes, warnings, errors };
    const concurrency = concurrencyOf(ifMatch, ifNoneMatch);
    noPageSize();
    bypassNote();
    // If-Match makes it an update; without it (or with If-None-Match) PATCH
    // creates the row when it's missing — an upsert.
    const modeId =
      concurrency.kind === 'update-only' || concurrency.kind === 'etag' ? 'update' : 'upsert';
    return done({
      modeId,
      table: logical,
      recordId,
      rawBody,
      prefer: { ...pref.spec, maxpagesize: null },
      returnSelect: writeQuery(),
      concurrency,
      bypass,
      headers: rest,
    });
  }

  if (method === 'DELETE') {
    noBody();
    return deleteRow({ kind: 'whole-row' });
  }

  return unsupported('whole-row PUT', 'Use PATCH to update a row.');

  function deleteRow(scope: DeleteScope): CurlImportResult {
    prefNotes('none');
    if (ifNoneMatch) warnings.push("Left out If-None-Match: Delete doesn't use it.");
    if (query) warnings.push("Left out the query string: Delete doesn't send one.");
    bypassNote();
    // Delete offers None or an ETag: a DELETE of a missing row fails anyway,
    // so `If-Match: *` adds nothing there.
    const etag = ifMatch && ifMatch.trim() !== '*' ? ifMatch.trim() : null;
    if (ifMatch && !etag)
      notes.push('Left out If-Match: * — a DELETE of a missing row fails without it.');
    return done({
      modeId: 'delete',
      table: logical!,
      recordId: recordId!,
      scope,
      concurrency: etag ? { kind: 'etag', etag } : { kind: 'none' },
      bypass,
      headers: rest,
    });
  }

  async function functionCall(
    fn: CsdlAction,
    args: string | undefined,
    boundTable: string | null,
    boundId: string | null,
  ): Promise<CurlImportResult> {
    const b = fn.binding;
    if (boundTable) {
      if (b.kind === 'unbound' || b.entityType !== boundTable)
        return fail(`${fn.name} isn't bound to ${boundTable}.`);
      if (b.kind === 'entity' && !boundId)
        return fail(`${fn.name} is bound to one row: /${name}(<id>)/${NS}${fn.name}(…).`);
      if (b.kind === 'collection' && boundId)
        return fail(`${fn.name} is bound to the table, not a row.`);
    } else if (b.kind !== 'unbound') {
      return fail(
        `${fn.name} is bound to ${b.entityType}; call it on /<${b.entityType} set>…/${NS}${fn.name}(…).`,
      );
    }
    noBody();
    prefNotes('none');
    noPreconditions("functions don't use one");
    for (const t of new Set(fn.parameters.map((p) => p.entityType).filter(Boolean)))
      await ctx.loadTable?.(t!).catch(() => undefined);
    // `name=@p1` takes its value from the query string; `name=<literal>` is inline.
    const aliases = queryParams(query);
    const used = new Set<string>();
    const paramValues: Record<string, unknown> = {};
    let aliased = false;
    for (const part of splitArgs(args ?? '')) {
      const eq = part.indexOf('=');
      if (eq < 1) {
        errors.push(`"${part}" isn't a parameter (name=value).`);
        continue;
      }
      const pname = part.slice(0, eq).trim();
      let raw = part.slice(eq + 1).trim();
      const param = fn.parameters.find((p) => p.name === pname);
      if (!param) {
        errors.push(`${fn.name} has no parameter named "${pname}".`);
        continue;
      }
      if (raw.startsWith('@')) {
        aliased = true;
        if (!aliases.has(raw)) {
          errors.push(`${pname} is ${raw}, which the query string doesn't give.`);
          continue;
        }
        used.add(raw);
        raw = aliases.get(raw)!;
      }
      const lit = urlLiteral(raw, param);
      if ('error' in lit) {
        errors.push(lit.error);
        continue;
      }
      const r = decodeParamFromBody(param, lit.value, ctx.resolveEntitySet);
      if ('error' in r) errors.push(r.error);
      else paramValues[pname] = r.value;
    }
    const leftover = [...aliases.keys()].filter((k) => !used.has(k));
    if (leftover.length)
      warnings.push(`Left out ${leftover.join(', ')} from the URL: ${fn.name} doesn't use it.`);
    if (errors.length) return { ...summary, notes, warnings, errors };
    return done({
      modeId: 'exec-function',
      functionName: fn.name,
      boundRecordId: boundId,
      paramValues,
      useParamAliases: aliased || Object.keys(paramValues).length === 0,
      category: fn.source === 'custom-api' ? 'custom-api' : 'oob',
      headers: kept,
    });
  }

  // <set>(<id>)/<nav>/$ref and <set>(<id>)/<nav>(<rid>)/$ref (#230 follow-up).
  async function relate(): Promise<CurlImportResult> {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:\(([^)]*)\))?\/\$ref$/i.exec(tail);
    if (!m) return fail(`"${tail}" isn't a navigation property's $ref.`);
    const [, navName, navKey] = m;
    if (!recordId) return fail(`$ref needs the source row: /${name}(<id>)/${navName}/$ref.`);
    const tbl = await ctx.loadTable?.(logical!).catch(() => undefined);
    if (!tbl) return fail(`${logical}'s relationships couldn't be read.`);
    const nav =
      tbl.navigationProperties.find((n) => n.name === navName) ??
      tbl.navigationProperties.find((n) => n.name.toLowerCase() === navName.toLowerCase());
    if (!nav) return fail(`${logical} has no navigation property named "${navName}".`);
    const many = isCollectionValuedNav(nav);
    prefNotes('none');
    noPreconditions("Associate and Disassociate don't use one");

    if (method === 'DELETE') {
      noBody();
      const params = queryParams(query);
      let targetId: string | null = null;
      if (navKey !== undefined) {
        if (!GUID_RE.test(navKey.trim())) return fail(`"${navKey}" isn't a row id (a GUID).`);
        targetId = cleanGuid(navKey.trim());
      } else if (params.has('$id')) {
        const ref = rowRef(params.get('$id')!);
        if (!ref) return fail(`$id "${params.get('$id')}" isn't a row (…/<set>(<id>)).`);
        if (ctx.resolveEntitySet(ref.set) !== nav.targetEntity)
          return fail(`$id is a ${ref.set} row; ${nav.name} relates ${nav.targetEntity} rows.`);
        targetId = ref.id;
        params.delete('$id');
      }
      if (params.size) warnings.push(`Left out ${[...params.keys()].join(', ')} from the URL.`);
      if (many && !targetId)
        return fail(
          `${nav.name} relates many rows: name the one to remove, /${nav.name}(<id>)/$ref.`,
        );
      if (!many && targetId)
        return fail(`${nav.name} is a lookup: clear it with /${nav.name}/$ref, without an id.`);
      return done({
        modeId: 'disassociate',
        table: logical!,
        sourceId: recordId,
        navProperty: nav.name,
        targetIds: targetId ? [targetId] : [],
        headers: kept,
      });
    }

    if (method !== 'POST' && method !== 'PUT')
      return fail(`${method} doesn't change a $ref: POST or PUT adds one, DELETE removes it.`);
    if (navKey !== undefined)
      return fail(`Add a row with /${nav.name}/$ref and the row in the body.`);
    if (many && method === 'PUT')
      return fail(`${nav.name} relates many rows: add one with POST, not PUT.`);
    if (!many && method === 'POST')
      return fail(`${nav.name} is a lookup: set it with PUT, not POST.`);
    if (query) warnings.push("Left out the query string: Associate doesn't send one.");
    const raw = jsonBody(true);
    if (raw === null) return { ...summary, notes, warnings, errors };
    const body = JSON.parse(raw) as Record<string, unknown>;
    const ref = typeof body['@odata.id'] === 'string' ? rowRef(body['@odata.id']) : null;
    if (!ref) return fail('The body needs the row to add: {"@odata.id": "<set>(<id>)"}.');
    const extra = Object.keys(body).filter((k) => k !== '@odata.id');
    if (extra.length) warnings.push(`Left out ${extra.join(', ')} from the body.`);
    if (ctx.resolveEntitySet(ref.set) !== nav.targetEntity)
      return fail(`The body names a ${ref.set} row; ${nav.name} relates ${nav.targetEntity} rows.`);
    return done({
      modeId: 'associate',
      table: logical!,
      sourceId: recordId,
      navProperty: nav.name,
      targets: [ref.id],
      headers: kept,
    });
  }

  // PUT <set>(<id>)/<column> with { "value": … } (#230 follow-up).
  async function putColumn(column: string): Promise<CurlImportResult> {
    if (!recordId) return fail(`PUT needs a row: /${name}(<id>)/${column}.`);
    const tbl = await ctx.loadTable?.(logical!).catch(() => undefined);
    if (!tbl) return fail(`${logical}'s columns couldn't be read.`);
    if (!tbl.columns.some((c) => c.logicalName === column))
      return fail(`${logical} has no column named "${column}".`);
    prefNotes('none');
    if (query) warnings.push("Left out the query string: a single-column PUT doesn't send one.");
    const raw = jsonBody(true);
    if (raw === null) return { ...summary, notes, warnings, errors };
    const body = JSON.parse(raw) as Record<string, unknown>;
    if (!('value' in body)) return fail('A single-column PUT sends {"value": …}.');
    const extra = Object.keys(body).filter((k) => k !== 'value');
    if (extra.length) warnings.push(`Left out ${extra.join(', ')} from the body.`);
    if (body.value === null)
      return fail(`Clearing ${column} isn't a PUT: send DELETE /${name}(<id>)/${column}.`);
    const decoded = decodeFieldBody(tbl, { [column]: body.value });
    if (!(column in decoded.values))
      return fail(
        decoded.unmapped[0]?.reason
          ? `${column}: ${decoded.unmapped[0].reason}`
          : `${column} can't take ${JSON.stringify(body.value)}.`,
      );
    let concurrency = concurrencyOf(ifMatch, ifNoneMatch);
    if (concurrency.kind === 'create-only') {
      warnings.push('Left out If-None-Match: * — a single-column PUT changes a row that exists.');
      concurrency = { kind: 'none' };
    }
    bypassNote();
    return done({
      modeId: 'update',
      table: logical!,
      recordId,
      rawBody: '{}',
      prefer: { ...pref.spec, maxpagesize: null, returnRepresentation: false },
      returnSelect: [],
      concurrency,
      bypass,
      headers: rest,
      put: { column, value: decoded.values[column] },
    });
  }

  async function action(
    opName: string,
    boundTable: string | null,
    boundId: string | null,
  ): Promise<CurlImportResult> {
    if (!IDENT_RE.test(opName)) return fail(`"${opName}" isn't an action name.`);
    const found = await ctx.findAction?.(opName).catch(() => undefined);
    if (!found || found.kind !== 'Action')
      return fail(`No action named ${opName} in this environment.`);
    const b = found.binding;
    if (boundTable) {
      if (b.kind === 'unbound' || b.entityType !== boundTable)
        return fail(`${opName} isn't bound to ${boundTable}.`);
      if (b.kind === 'entity' && !boundId)
        return fail(`${opName} is bound to one row: /${name}(<id>)/${NS}${opName}.`);
      if (b.kind === 'collection' && boundId)
        return fail(`${opName} is bound to the table, not a row.`);
    } else if (b.kind !== 'unbound') {
      return fail(
        `${opName} is bound to ${b.entityType}; call it on /<${b.entityType} set>…/${NS}${opName}.`,
      );
    }
    prefNotes('none');
    noQuery();
    noPreconditions("actions don't use one");
    const rawBody = jsonBody(false);
    if (rawBody === null) return { ...summary, notes, warnings, errors };
    // The form keeps parameters in its own shapes (a row reference as
    // { id, entityType }, …); read the wire JSON back into them so Execute
    // sends what the command sent.
    for (const t of new Set(found.parameters.map((p) => p.entityType).filter(Boolean)))
      await ctx.loadTable?.(t!).catch(() => undefined);
    const paramValues: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(JSON.parse(rawBody) as Record<string, unknown>)) {
      const param = found.parameters.find((p) => p.name === k);
      if (!param) {
        errors.push(`${found.name} has no parameter named "${k}".`);
        continue;
      }
      const r = decodeParamFromBody(param, v, ctx.resolveEntitySet);
      if ('error' in r) errors.push(r.error);
      else paramValues[k] = r.value;
    }
    if (errors.length) return { ...summary, notes, warnings, errors };
    const modeId =
      found.source === 'custom-api'
        ? 'exec-customapi'
        : found.source === 'custom-action'
          ? 'exec-customaction'
          : 'exec-action';
    return done({
      modeId,
      actionName: found.name,
      boundRecordId: boundId,
      paramValues,
      headers: kept,
    });
  }

  function noQuery() {
    if (query) warnings.push("Left out the query string: actions don't use one.");
  }
}
