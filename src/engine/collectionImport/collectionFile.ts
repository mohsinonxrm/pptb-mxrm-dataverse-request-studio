// Read a request collection from another HTTP client (#230): Postman v2.0 /
// v2.1, Insomnia v4 and Bruno's collection JSON, the formats DRS exports
// (engine/collectionFormats). Pure: text in, a neutral list of requests out.
//
// The file is untrusted. Nothing here is sent or run: each request is read
// into method, URL, headers and body, and engine/collectionImport/
// importCollection checks it the way a pasted curl command is checked.
// Scripts, tests, auth and examples are never read.

import type { CurlHeader } from '../curlImport/curlCommand';
import { VARIABLE_NAME } from '../variables';

export type CollectionFileFormat = 'postman' | 'insomnia' | 'bruno';

export const COLLECTION_FILE_LABELS: Record<CollectionFileFormat, string> = {
  postman: 'Postman collection',
  insomnia: 'Insomnia export',
  bruno: 'Bruno collection',
};

/** One request in the file, as written there. */
export interface CollectionFileRequest {
  /** Folder names, outermost first. */
  folders: string[];
  name: string;
  method: string;
  /** As written, with `{{name}}` placeholders (Insomnia's `{{ _.name }}` rewritten). */
  url: string;
  /** Turned-on headers only. */
  headers: CurlHeader[];
  body?: string;
  /** Why this request can't be imported (a form-data body, …). */
  problem?: string;
}

export interface CollectionFile {
  format: CollectionFileFormat;
  name: string;
  /** The file's variables: valid names, text values, last definition winning. */
  variables: { name: string; value: string }[];
  requests: CollectionFileRequest[];
  /** About the file as a whole (a second environment ignored, requests over the limit). */
  notes: string[];
}

/** Most requests read from one file; the library holds 200. */
export const MAX_FILE_REQUESTS = 500;
/** Folders deeper than this aren't read. */
const MAX_DEPTH = 16;
/** Bigger files aren't read. */
export const MAX_FILE_CHARS = 20_000_000;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** A variable's value as text: strings, numbers and booleans; anything else is empty. */
const scalar = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';

/** Insomnia writes `{{ _.name }}`; DRS reads `{{name}}`. */
const plainRefs = (text: string): string =>
  text.replace(/\{\{\s*_\.([A-Za-z_][A-Za-z0-9_.-]*)\s*\}\}/g, '{{$1}}');

/** The format of a parsed file, or null when it isn't a collection DRS reads. */
export function collectionFormatOf(parsed: unknown): CollectionFileFormat | null {
  if (!isObject(parsed)) return null;
  const info = parsed.info;
  if (
    isObject(info) &&
    /schema\.(get)?postman\.com\/json\/collection\/v2\.[01]/i.test(str(info.schema))
  )
    return 'postman';
  if (parsed._type === 'export' && Array.isArray(parsed.resources)) return 'insomnia';
  if (
    Array.isArray(parsed.items) &&
    (isObject(parsed.brunoConfig) ||
      parsed.items.some((i) => isObject(i) && /^(http-request|folder)$/.test(str(i.type))))
  )
    return 'bruno';
  return null;
}

/**
 * Read a collection file. Throws an Error with a message for the user when
 * the text isn't a collection DRS reads.
 */
export function readCollectionFile(text: string): CollectionFile {
  if (text.length > MAX_FILE_CHARS) throw new Error('The file is too big to import (over 20 MB).');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    throw new Error('The file is not valid JSON.');
  }
  const format = collectionFormatOf(parsed);
  if (!format) throw new Error('The file is not a Postman, Insomnia or Bruno collection.');
  if (format === 'insomnia' && (parsed as Json).__export_format !== 4)
    throw new Error('Only Insomnia v4 exports can be imported (Export Data → Insomnia v4 JSON).');
  const out: CollectionFile =
    format === 'postman'
      ? readPostman(parsed as Json)
      : format === 'insomnia'
        ? readInsomnia(parsed as Json)
        : readBruno(parsed as Json);
  if (out.requests.length > MAX_FILE_REQUESTS) {
    out.notes.push(
      `Only the first ${MAX_FILE_REQUESTS} of ${out.requests.length} requests are read.`,
    );
    out.requests = out.requests.slice(0, MAX_FILE_REQUESTS);
  }
  return out;
}

/** Variables with valid names and text values, last definition winning. */
function cleanVariables(raw: [unknown, unknown][]): { name: string; value: string }[] {
  const out = new Map<string, string>();
  for (const [name, value] of raw) {
    if (typeof name !== 'string' || !VARIABLE_NAME.test(name)) continue;
    out.delete(name);
    out.set(name, plainRefs(scalar(value)));
  }
  return [...out].map(([name, value]) => ({ name, value }));
}

const cleanName = (v: unknown, fallback: string): string =>
  str(v).replace(/\s+/g, ' ').trim() || fallback;

// ── Postman v2.0 / v2.1 ──────────────────────────────────────────────
// https://schema.postman.com/collection/json/v2.1.0/draft-07/collection.json

function postmanUrl(url: unknown): string {
  if (typeof url === 'string') return url;
  if (!isObject(url)) return '';
  if (typeof url.raw === 'string') return url.raw;
  // No `raw`: put the URL back together from its parts.
  const host = Array.isArray(url.host) ? url.host.map(str).join('.') : str(url.host);
  const path = Array.isArray(url.path) ? url.path.map(str).join('/') : str(url.path);
  const query = list(url.query)
    .filter((q) => isObject(q) && !q.disabled)
    .map((q) => `${str((q as Json).key)}=${str((q as Json).value)}`)
    .join('&');
  const protocol = str(url.protocol);
  return `${protocol ? `${protocol}://` : ''}${host}${path ? `/${path}` : ''}${query ? `?${query}` : ''}`;
}

function postmanHeaders(header: unknown): CurlHeader[] {
  if (typeof header === 'string') {
    return header
      .split(/\r?\n/)
      .map((line) => /^([^:]+):\s*(.*)$/.exec(line.trim()))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => ({ name: m[1].trim(), value: m[2] }));
  }
  return list(header)
    .filter((h): h is Json => isObject(h) && !h.disabled)
    .map((h) => ({ name: str(h.key).trim(), value: scalar(h.value) }))
    .filter((h) => h.name);
}

function postmanBody(body: unknown): { body?: string; problem?: string } {
  if (!isObject(body) || body.disabled) return {};
  const mode = str(body.mode);
  if (!mode || mode === 'none') return {};
  if (mode === 'raw') return { body: str(body.raw) || undefined };
  return { problem: `it sends a ${mode} body, not JSON` };
}

function readPostman(doc: Json): CollectionFile {
  const info = isObject(doc.info) ? doc.info : {};
  const requests: CollectionFileRequest[] = [];
  const walk = (items: unknown, folders: string[]) => {
    if (folders.length > MAX_DEPTH) return;
    for (const it of list(items)) {
      if (!isObject(it)) continue;
      if (Array.isArray(it.item)) {
        walk(it.item, [...folders, cleanName(it.name, 'Folder')]);
        continue;
      }
      const req = it.request;
      const r = typeof req === 'string' ? { url: req } : isObject(req) ? req : null;
      if (!r) continue;
      const body = postmanBody(r.body);
      const url = postmanUrl(r.url).trim();
      const headers = postmanHeaders(r.header);
      const dynamic = [url, body.body ?? '', ...headers.map((h) => h.value)].some((t) =>
        /\{\{\s*\$/.test(t),
      );
      requests.push({
        folders,
        name: cleanName(it.name, 'Request'),
        method: (str(r.method) || 'GET').toUpperCase(),
        url,
        headers,
        ...body,
        ...(dynamic && !body.problem
          ? {
              problem: 'it uses a Postman dynamic variable ({{$…}}), made up when Postman sends it',
            }
          : {}),
      });
    }
  };
  walk(doc.item, []);
  return {
    format: 'postman',
    name: cleanName(info.name, 'Postman collection'),
    variables: cleanVariables(
      list(doc.variable)
        .filter((v): v is Json => isObject(v) && !v.disabled)
        .map((v) => [v.key ?? v.id, v.type === 'secret' ? '' : v.value]),
    ),
    requests,
    notes: [],
  };
}

// ── Insomnia v4 ──────────────────────────────────────────────────────

function readInsomnia(doc: Json): CollectionFile {
  const resources = list(doc.resources).filter(isObject);
  const byId = new Map(resources.map((r) => [str(r._id), r]));
  const workspaces = resources.filter((r) => r._type === 'workspace');
  const isWorkspace = (id: string) => byId.get(id)?._type === 'workspace';

  // The base environment of each workspace (sub-environments aren't read).
  const notes: string[] = [];
  const envs = resources.filter((r) => r._type === 'environment' && isWorkspace(str(r.parentId)));
  const variables = cleanVariables(
    envs.flatMap((e) => (isObject(e.data) ? Object.entries(e.data) : [])),
  );
  const subEnvs = resources.filter(
    (r) => r._type === 'environment' && byId.get(str(r.parentId))?._type === 'environment',
  );
  if (subEnvs.length) {
    notes.push(
      `Used the base environment's variables; ${subEnvs.length} sub-environment(s) weren't read.`,
    );
  }

  const folderPath = (parentId: string): string[] => {
    const out: string[] = [];
    let id = parentId;
    for (let d = 0; d <= MAX_DEPTH; d++) {
      const r = byId.get(id);
      if (!r || r._type !== 'request_group') break;
      out.unshift(cleanName(r.name, 'Folder'));
      id = str(r.parentId);
    }
    return out;
  };
  const sortKey = (r: Json) => (typeof r.metaSortKey === 'number' ? r.metaSortKey : 0);
  // Grouped by parent in file order, each group in Insomnia's sort order.
  const groups = new Map<string, Json[]>();
  for (const r of resources) {
    if (r._type !== 'request') continue;
    const g = groups.get(str(r.parentId)) ?? [];
    g.push(r);
    groups.set(str(r.parentId), g);
  }
  const requests = [...groups.values()]
    .flatMap((g) =>
      g
        .map((r, i) => ({ r, i }))
        .sort((a, b) => sortKey(a.r) - sortKey(b.r) || a.i - b.i)
        .map((x) => x.r),
    )
    .map((r): CollectionFileRequest => {
      const params = list(r.parameters)
        .filter((p): p is Json => isObject(p) && !p.disabled && !!str(p.name))
        .map((p) => `${str(p.name)}=${scalar(p.value)}`);
      let url = plainRefs(str(r.url).trim());
      if (params.length) url += (url.includes('?') ? '&' : '?') + plainRefs(params.join('&'));
      const headers = list(r.headers)
        .filter((h): h is Json => isObject(h) && !h.disabled)
        .map((h) => ({ name: str(h.name).trim(), value: plainRefs(scalar(h.value)) }))
        .filter((h) => h.name);
      const body = isObject(r.body) ? r.body : {};
      const mime = str(body.mimeType);
      const formBody = Array.isArray(body.params) && body.params.length > 0;
      return {
        folders: folderPath(str(r.parentId)),
        name: cleanName(r.name, 'Request'),
        method: (str(r.method) || 'GET').toUpperCase(),
        url,
        headers,
        ...(typeof body.text === 'string' && body.text ? { body: plainRefs(body.text) } : {}),
        ...(formBody || /form-data|x-www-form-urlencoded|octet-stream|graphql/i.test(mime)
          ? { problem: `it sends a ${mime || 'form'} body, not JSON` }
          : /\{%/.test(JSON.stringify([r.url, r.headers, r.parameters, body.text]))
            ? { problem: 'it uses an Insomnia template tag ({% … %})' }
            : {}),
      };
    });
  return {
    format: 'insomnia',
    name:
      workspaces
        .map((w) => cleanName(w.name, ''))
        .filter(Boolean)
        .join(', ') || 'Insomnia export',
    variables,
    requests,
    notes,
  };
}

// ── Bruno collection JSON ────────────────────────────────────────────

function brunoBody(body: unknown): { body?: string; problem?: string } {
  if (!isObject(body)) return {};
  const mode = str(body.mode);
  if (!mode || mode === 'none') return {};
  if (mode === 'json' || mode === 'text' || mode === 'xml') {
    const text = str(body[mode]);
    return text ? { body: text } : {};
  }
  return { problem: `it sends a ${mode} body, not JSON` };
}

function readBruno(doc: Json): CollectionFile {
  const requests: CollectionFileRequest[] = [];
  const seq = (i: unknown) => (isObject(i) && typeof i.seq === 'number' ? i.seq : 0);
  const walk = (items: unknown, folders: string[]) => {
    if (folders.length > MAX_DEPTH) return;
    const sorted = list(items)
      .filter(isObject)
      .map((it, i) => ({ it, i }))
      .sort((a, b) => seq(a.it) - seq(b.it) || a.i - b.i)
      .map((x) => x.it);
    for (const it of sorted) {
      const type = str(it.type);
      if (type === 'folder') {
        walk(it.items, [...folders, cleanName(it.name, 'Folder')]);
        continue;
      }
      const r = isObject(it.request) ? it.request : {};
      const base = {
        folders,
        name: cleanName(it.name, 'Request'),
        method: (str(r.method) || 'GET').toUpperCase(),
        url: str(r.url).trim(),
        headers: list(r.headers)
          .filter((h): h is Json => isObject(h) && h.enabled !== false)
          .map((h) => ({ name: str(h.name).trim(), value: scalar(h.value) }))
          .filter((h) => h.name),
      };
      if (type !== 'http-request') {
        requests.push({ ...base, problem: `it's a ${type || 'non-HTTP'} request` });
        continue;
      }
      requests.push({ ...base, ...brunoBody(r.body) });
    }
  };
  walk(doc.items, []);

  const notes: string[] = [];
  const envs = list(doc.environments).filter(isObject);
  const env = envs.find((e) => e.uid && e.uid === doc.activeEnvironmentUid) ?? envs[0];
  if (envs.length > 1) {
    notes.push(
      `Used the "${cleanName(env.name, 'first')}" environment's variables; the file has ${envs.length}.`,
    );
  }
  const envVars = list(env?.variables)
    .filter((v): v is Json => isObject(v) && v.enabled !== false)
    .map((v): [unknown, unknown] => [v.name, v.secret ? '' : v.value]);
  return {
    format: 'bruno',
    name: cleanName(doc.name, 'Bruno collection'),
    variables: cleanVariables(envVars),
    requests,
    notes,
  };
}
