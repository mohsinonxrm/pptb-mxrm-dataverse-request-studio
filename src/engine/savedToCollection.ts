// Saved request → collection item (#27).
//
// Rebuilds each saved entry's HTTP request(s) with the same builders the
// modes use (URL, body) and composes the headers the way each mode does at
// execute time: user headers + Prefer + concurrency (If-Match /
// If-None-Match) + the bypass family + the duplicate-detection switches.
// Multi-request entries (several Associate / Disassociate targets, binary
// pipelines) become a folder with one item per step, in order.
//
// The builders read table metadata from the live registry, so the caller
// loads each entry's table first (see `loadTablesFor`).

import { ENV } from '../env/environment';
import { metadata } from '../host/metadataProvider';
import {
  buildRetrieveMultiple,
  buildRetrieveSingle,
  buildPredefinedQuery,
  buildCreate,
  buildCreateBody,
  buildUpdate,
  buildUpdateBody,
  buildUpsert,
  buildUpsertBody,
  buildDelete,
  buildMerge,
  buildMergeBody,
  buildAssociateRequests,
  buildDisassociateRequests,
  relateRequestHeaders,
  buildExecuteAction,
  buildExecuteActionBody,
  buildExecuteFunction,
  buildExecuteWorkflow,
  buildExecuteWorkflowBody,
  manageFilePipeline,
  manageImagePipeline,
  manageAttachmentPipeline,
  type BinaryPipelineStep,
} from './urlBuilder';
import {
  deserializeRetrieveMultiple,
  deserializeRetrieveSingle,
  deserializePredefinedQuery,
  deserializeCreate,
  deserializeUpdate,
  deserializeUpsert,
  deserializeDelete,
  deserializeMerge,
  deserializeAssociate,
  deserializeDisassociate,
  deserializeExecuteAction,
  deserializeExecuteFunction,
  deserializeExecuteWorkflow,
  deserializeManageFile,
  deserializeManageImage,
  deserializeManageAttachment,
  tableNameFromState,
  type SavedRequest,
  type SerializedRetrieveMultipleState,
  type SerializedRetrieveSingleState,
  type SerializedPredefinedQueryState,
  type SerializedCreateState,
  type SerializedUpdateState,
  type SerializedUpsertState,
  type SerializedDeleteState,
  type SerializedMergeState,
  type SerializedAssociateState,
  type SerializedDisassociateState,
  type SerializedExecuteActionState,
  type SerializedExecuteFunctionState,
  type SerializedExecuteWorkflowState,
  type SerializedManageFileState,
  type SerializedManageImageState,
  type SerializedManageAttachmentState,
} from '../state/savedRequests';
import { UPLOAD_URL_VAR, type CollectionItem, type CollectionRequest } from './collectionFormats';
import { tokenizeDeep, untokenize, type VariableMap } from './variables';
import type { CollectionVariable } from './collectionFormats';

// Execute-time headers for a mode state (#244): one composer for Execute,
// the Code tab and every export.
import { composeHeaders } from './requestHeaders';
export { composeHeaders };

/** Path + query without the host, for builder URLs that may be absolute. */
function pathOnly(url: string): string {
  return url.replace(/^https?:\/\/[^/]+/i, '');
}

function pipelineSteps(
  steps: BinaryPipelineStep[],
  headers: Record<string, string>,
): CollectionRequest[] {
  return steps.map((st) => {
    // Chunk uploads go to the URL the init step returns in its Location
    // header: export it as an `uploadUrl` variable the user fills in.
    const fromLocation = st.relativeUrl.startsWith('<');
    const notes = [
      st.detail,
      fromLocation ? "Set uploadUrl to the previous response's Location header." : '',
      typeof st.body === 'string' ? 'Replace the body with the file bytes before sending.' : '',
    ].filter(Boolean);
    return {
      name: `${st.n}. ${st.title}`,
      method: st.method,
      path: fromLocation ? UPLOAD_URL_VAR : pathOnly(st.relativeUrl),
      headers: { ...headers, ...st.headers },
      body: st.body,
      description: notes.join(' ') || undefined,
    };
  });
}

export type SavedConversion =
  | {
      ok: true;
      item: CollectionItem;
      /** The `{{name}}` variables the request uses (#227), in first-seen order. */
      variables: string[];
    }
  | { ok: false; name: string; reason: string };

function single(
  entry: SavedRequest,
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: Record<string, unknown>,
): SavedConversion {
  if (!url) {
    return {
      ok: false,
      name: entry.name,
      reason: `table "${tableNameFromState(entry.state)}" isn't available on this connection`,
    };
  }
  return {
    ok: true,
    item: { kind: 'request', name: entry.name, method, path: url, headers, body },
    variables: [],
  };
}

function multi(entry: SavedRequest, steps: CollectionRequest[]): SavedConversion {
  if (steps.length === 0 || steps.some((s) => !s.path)) {
    return { ok: false, name: entry.name, reason: 'the request is incomplete' };
  }
  if (steps.length === 1) {
    return { ok: true, item: { kind: 'request', ...steps[0], name: entry.name }, variables: [] };
  }
  return {
    ok: true,
    item: {
      kind: 'folder',
      name: entry.name,
      description: `${steps.length} requests, run in order.`,
      steps,
    },
    variables: [],
  };
}

/** JSON-text properties of a saved state (the raw body), for the tokens. */
const JSON_FIELDS = ['rawBody', 'body'];

/**
 * Convert one saved entry into a collection request (or folder of steps).
 * `{{name}}` variables (#227) are kept for the other client: each is swapped
 * for a token the builders pass through unchanged, then put back, and the
 * names are returned so the collection can define them.
 */
export function savedToCollectionItem(entry: SavedRequest): SavedConversion {
  const { value: state, names } = tokenizeDeep(entry.state, JSON_FIELDS);
  if (names.length === 0) return convert(entry);
  const converted = convert({ ...entry, state });
  if (!converted.ok) return converted;
  const restore = (r: CollectionRequest): CollectionRequest => ({
    ...r,
    path: untokenize(r.path, names),
    headers: Object.fromEntries(
      Object.entries(r.headers).map(([k, v]) => [k, untokenize(v, names)]),
    ),
    // A JSON body goes out as text, so a placeholder outside a string stays
    // unquoted (`"revenue": {{amount}}`).
    ...(r.body != null && typeof r.body === 'object'
      ? { body: untokenize(JSON.stringify(r.body, null, 2), names), json: true }
      : typeof r.body === 'string'
        ? { body: untokenize(r.body, names) }
        : {}),
    ...(r.description ? { description: untokenize(r.description, names) } : {}),
  });
  const it = converted.item;
  const item: CollectionItem =
    it.kind === 'folder'
      ? { ...it, steps: it.steps.map(restore) }
      : { ...restore(it), kind: 'request' };
  return { ok: true, item, variables: names };
}

function convert(entry: SavedRequest): SavedConversion {
  try {
    switch (entry.modeId) {
      case 'retrieve-multiple': {
        const s = deserializeRetrieveMultiple(entry.state as SerializedRetrieveMultipleState);
        return single(entry, 'GET', buildRetrieveMultiple(s).relativeUrl, composeHeaders(s));
      }
      case 'retrieve-single': {
        const s = deserializeRetrieveSingle(entry.state as SerializedRetrieveSingleState);
        return single(entry, 'GET', buildRetrieveSingle(s).relativeUrl, composeHeaders(s));
      }
      case 'predefined-query': {
        const s = deserializePredefinedQuery(entry.state as SerializedPredefinedQueryState);
        return single(entry, 'GET', buildPredefinedQuery(s).relativeUrl, composeHeaders(s));
      }
      case 'create': {
        const s = deserializeCreate(entry.state as SerializedCreateState);
        return single(
          entry,
          'POST',
          buildCreate(s).relativeUrl,
          composeHeaders(s),
          buildCreateBody(s),
        );
      }
      case 'update': {
        const s = deserializeUpdate(entry.state as SerializedUpdateState);
        return single(
          entry,
          s.method,
          buildUpdate(s).relativeUrl,
          composeHeaders(s),
          buildUpdateBody(s),
        );
      }
      case 'upsert': {
        const s = deserializeUpsert(entry.state as SerializedUpsertState);
        return single(
          entry,
          'PATCH',
          buildUpsert(s).relativeUrl,
          composeHeaders(s),
          buildUpsertBody(s),
        );
      }
      case 'delete': {
        const s = deserializeDelete(entry.state as SerializedDeleteState);
        return single(entry, 'DELETE', buildDelete(s).relativeUrl, composeHeaders(s));
      }
      case 'merge': {
        const s = deserializeMerge(entry.state as SerializedMergeState);
        return single(
          entry,
          'POST',
          buildMerge(s).relativeUrl,
          composeHeaders(s),
          buildMergeBody(s),
        );
      }
      case 'associate': {
        const s = deserializeAssociate(entry.state as SerializedAssociateState);
        const headers = composeHeaders(s);
        return multi(
          entry,
          buildAssociateRequests(s).map((r) => ({
            name: `Associate ${r.targetId}`,
            method: r.method,
            path: r.relativeUrl,
            headers: relateRequestHeaders(r.method, headers),
            body: r.body,
          })),
        );
      }
      case 'disassociate': {
        const s = deserializeDisassociate(entry.state as SerializedDisassociateState);
        const headers = composeHeaders(s);
        return multi(
          entry,
          buildDisassociateRequests(s).map((r) => ({
            name: r.targetId ? `Disassociate ${r.targetId}` : 'Disassociate',
            method: r.method,
            path: r.relativeUrl,
            headers: relateRequestHeaders(r.method, headers),
            body: r.body,
          })),
        );
      }
      case 'exec-action': {
        const s = deserializeExecuteAction(entry.state as SerializedExecuteActionState);
        return single(
          entry,
          'POST',
          buildExecuteAction(s).relativeUrl,
          composeHeaders(s),
          buildExecuteActionBody(s),
        );
      }
      case 'exec-function': {
        const s = deserializeExecuteFunction(entry.state as SerializedExecuteFunctionState);
        return single(entry, 'GET', buildExecuteFunction(s).relativeUrl, composeHeaders(s));
      }
      case 'exec-workflow': {
        const s = deserializeExecuteWorkflow(entry.state as SerializedExecuteWorkflowState);
        return single(
          entry,
          'POST',
          buildExecuteWorkflow(s).relativeUrl,
          composeHeaders(s),
          buildExecuteWorkflowBody(s),
        );
      }
      case 'manage-file': {
        const s = deserializeManageFile(entry.state as SerializedManageFileState);
        return multi(entry, pipelineSteps(manageFilePipeline(s), composeHeaders(s)));
      }
      case 'manage-image': {
        const s = deserializeManageImage(entry.state as SerializedManageImageState);
        return multi(entry, pipelineSteps(manageImagePipeline(s), composeHeaders(s)));
      }
      case 'manage-attachment': {
        const s = deserializeManageAttachment(entry.state as SerializedManageAttachmentState);
        return multi(entry, pipelineSteps(manageAttachmentPipeline(s), composeHeaders(s)));
      }
      default:
        // Modes added later (e.g. bulk or batch modes) aren't exportable yet;
        // skip them with a reason instead of failing the whole export.
        return {
          ok: false,
          name: entry.name,
          reason: `${entry.modeId} requests can't be exported as a collection yet`,
        };
    }
  } catch (e) {
    return { ok: false, name: entry.name, reason: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Load the metadata of every table the entries target, so the builders can
 * resolve entity sets, lookup columns and nav properties. Best effort: a
 * table that fails to load surfaces later as a skipped entry.
 */
export async function loadTablesFor(entries: SavedRequest[]): Promise<void> {
  const tables = new Set(
    entries.map((e) => tableNameFromState(e.state)).filter((t) => t && t !== '—'),
  );
  await Promise.all([...tables].map((t) => metadata.getTable(t).catch(() => undefined)));
}

/** `https://<current org host>` — the `baseUrl` collection variable. */
export function currentBaseUrl(): string {
  return `https://${ENV.host}`;
}

/**
 * The variables an exported collection defines (#227): each name the
 * converted entries use, in first-seen order, with the value of the first
 * entry that has its own (PR 3), else this environment's. A secret keeps its
 * flag; the collection writes it empty.
 */
export function collectionVariables(
  entries: readonly SavedRequest[],
  converted: readonly SavedConversion[],
  env: VariableMap,
): CollectionVariable[] {
  const out = new Map<string, CollectionVariable>();
  converted.forEach((c, i) => {
    if (!c.ok) return;
    for (const name of c.variables) {
      if (out.has(name)) continue;
      const own = entries[i]?.variables?.find((v) => v.name === name);
      const e = env.get(name);
      out.set(
        name,
        own
          ? { name, value: own.value }
          : { name, value: e?.value ?? '', ...(e?.secret ? { secret: true } : {}) },
      );
    }
  });
  return [...out.values()];
}
