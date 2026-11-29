// Turn a collection file's requests into saved requests (#230).
//
// Each request goes through the cURL import's reader (#271), so a request
// from a collection is checked exactly like a pasted curl command: a
// Dataverse Web API URL, a table in this environment, GUID record ids, a
// JSON body, credential headers dropped. What it opens is then built into a
// saved request the way the mode would save it. Nothing is sent.
//
// `{{name}}` placeholders stay in the saved request (#227). A leading
// `{{baseUrl}}`-style variable is the environment's address and is dropped:
// a saved request runs against the connected environment. The file's other
// variables become the request's own variables when the file gives them a
// value; the rest are left to the environment's Variables.

import {
  importCommand,
  type CurlImportContext,
  type ImportedRequest,
  type ImportModeId,
} from '../curlImport/curlImport';
import {
  importBatch,
  importCreate,
  importDelete,
  importExecuteAction,
  importRetrieveMultiple,
  importRetrieveSingle,
  importUpdate,
  importUpsert,
} from '../curlImport/applyImport';
import { initialBatchState, serializeBatch } from '../batch/batchModel';
import {
  initialCreateState,
  initialDeleteState,
  initialExecuteActionState,
  initialRetrieveMultipleState,
  initialRetrieveSingleState,
  initialUpdateState,
  initialUpsertState,
} from '../../state/initialModeStates';
import {
  importedEntryProblem,
  serializeCreate,
  serializeDelete,
  serializeExecuteAction,
  serializeRetrieveMultiple,
  serializeRetrieveSingle,
  serializeUpdate,
  serializeUpsert,
  type SavedModeId,
  type SavedRequest,
} from '../../state/savedRequests';
import { isRecordGuid } from '../../primitives/guid';
import { placeholdersIn, tokenizeImportText, untokenizeImport } from '../variables';
import type { CollectionFile, CollectionFileRequest } from './collectionFile';

/** One request of the file, ready to save or saying why it can't be. */
export interface CollectionImportEntry {
  /** Index in the file's request list. */
  index: number;
  /** The name to save it under: its folders and name joined with " / ". */
  name: string;
  method: string;
  /** What it calls: the path after the API base, else the URL as written. */
  path: string;
  /** The mode it opens; absent when skipped. */
  importModeId?: ImportModeId;
  /** The saved request to add (id, scope and time are set when it's added). */
  saved?: Pick<SavedRequest, 'modeId' | 'state' | 'variables'>;
  /** Why it can't be imported. */
  skipped?: string;
  /** What was left out or changed on the way in. */
  notes: string[];
  warnings: string[];
  /** Placeholders it uses that the file gives no value for. */
  undefinedVariables: string[];
}

export interface CollectionImport {
  entries: CollectionImportEntry[];
  /** About the whole file (where it was exported from, environments not read). */
  notes: string[];
}

/** Never imported as a request's own variable: a credential. */
const CREDENTIAL_VARIABLES = new Set(['accessToken']);

const LEADING_VAR = /^\{\{\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*\}\}(.*)$/s;

/** A saved request's state for what an import opens, as the mode would save it. */
export function savedStateFor(request: ImportedRequest): {
  modeId: SavedModeId;
  state: unknown;
} {
  switch (request.modeId) {
    case 'retrieve-multiple':
      return {
        modeId: request.modeId,
        state: serializeRetrieveMultiple(
          importRetrieveMultiple(initialRetrieveMultipleState(), request),
        ),
      };
    case 'retrieve-single':
      return {
        modeId: request.modeId,
        state: serializeRetrieveSingle(importRetrieveSingle(initialRetrieveSingleState(), request)),
      };
    case 'create':
      return {
        modeId: request.modeId,
        state: serializeCreate(importCreate(initialCreateState(), request)),
      };
    case 'update':
      return {
        modeId: request.modeId,
        state: serializeUpdate(importUpdate(initialUpdateState(), request)),
      };
    case 'upsert':
      return {
        modeId: request.modeId,
        state: serializeUpsert(importUpsert(initialUpsertState(), request)),
      };
    case 'delete':
      return {
        modeId: request.modeId,
        state: serializeDelete(importDelete(initialDeleteState(), request)),
      };
    case 'exec-action':
    case 'exec-customapi':
    case 'exec-customaction': {
      // One saved mode for the three; the state's category says which opens it.
      const category =
        request.modeId === 'exec-customapi'
          ? 'custom-api'
          : request.modeId === 'exec-customaction'
            ? 'custom-action'
            : 'oob';
      return {
        modeId: 'exec-action',
        state: serializeExecuteAction(
          importExecuteAction(initialExecuteActionState(category), request),
        ),
      };
    }
    case 'batch':
      return {
        modeId: 'batch',
        state: serializeBatch(importBatch(initialBatchState(), request)),
      };
  }
}

/** The name a request is saved under. */
export function entryName(r: Pick<CollectionFileRequest, 'folders' | 'name'>): string {
  return [...r.folders, r.name].join(' / ');
}

const looksLikeJson = (body: string) => /^\s*[{[]/.test(body);

/** A URL as the list shows it: the path after the Web API base, else as written. */
const shortPath = (url: string): string =>
  /^(?:\{\{[^}]*\}\}|https?:\/\/[^/]+)?\/?api\/data\/v9\.\d+\/(.*)$/i.exec(url)?.[1] ?? url;

/** Read every request of `file` into a saved request, or the reason it can't be one. */
export async function importCollection(
  file: CollectionFile,
  ctx: CurlImportContext,
): Promise<CollectionImport> {
  const values = new Map(file.variables.map((v) => [v.name, v.value]));
  const hosts = new Set<string>();

  // A variable's value with the variables it refers to filled in
  // (`{{url}}/api/data/v{{version}}/`), a few levels deep.
  const expand = (value: string): string => {
    let v = value;
    for (let i = 0; i < 4 && v.includes('{{'); i++) {
      v = v.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*\}\}/g, (w, n: string) =>
        values.get(n) ? values.get(n)! : w,
      );
    }
    return v.trim();
  };
  const join = (base: string, rest: string) =>
    base.replace(/\/+$/, '') + (rest && !rest.startsWith('/') ? `/${rest}` : rest);

  // A URL starting with a variable (`{{baseUrl}}/api/…`, `{{webapiurl}}accounts`):
  // its value is the environment's address, which isn't imported. Without a
  // value in the file (it's in a separate environment file), a URL that
  // doesn't name the API path is read as being under the Web API.
  const relativeUrl = (url: string): { url: string; warning?: string } => {
    const m = LEADING_VAR.exec(url);
    if (!m) return { url };
    const [, name, rest] = m;
    const value = expand(values.get(name) ?? '');
    const abs = /^https?:\/\/([^/?#{}]+)([^?#]*)/i.exec(value);
    if (abs) {
      hosts.add(abs[1].toLowerCase());
      return { url: join(abs[2], rest) };
    }
    const api = /\/api\/data\/v9\.\d+\/?/i.exec(value);
    if (api) return { url: join(api[0], rest) };
    if (/^\/api\/data\//i.test(rest)) return { url: rest };
    return {
      url: join('/api/data/v9.2', rest),
      warning: `Read {{${name}}} as the Web API address (…/api/data/v9.2/): the file doesn't give its value.`,
    };
  };

  const entries: CollectionImportEntry[] = [];
  for (const [index, r] of file.requests.entries()) {
    const base = { index, name: entryName(r), method: r.method, path: shortPath(r.url) };
    const skip = (why: string, more: Partial<CollectionImportEntry> = {}) =>
      entries.push({
        ...base,
        skipped: why,
        notes: [],
        warnings: [],
        undefinedVariables: [],
        ...more,
      });
    if (r.problem) {
      skip(`${r.problem.charAt(0).toUpperCase()}${r.problem.slice(1)}.`);
      continue;
    }
    const rel = relativeUrl(r.url);

    // Swap placeholders for tokens the reader accepts; put them back after.
    const names: string[] = [];
    const isGuid = (n: string) =>
      isRecordGuid(
        values
          .get(n)
          ?.trim()
          .replace(/^\{|\}$/g, ''),
      );
    const url = tokenizeImportText(rel.url, names, { isGuid });
    const headers = r.headers.map((h) => ({
      name: h.name,
      value: tokenizeImportText(h.value, names, { isGuid }),
    }));
    const body =
      r.body === undefined
        ? undefined
        : tokenizeImportText(r.body, names, { json: looksLikeJson(r.body), isGuid });
    const back = (text: string) => untokenizeImport(text, names);

    const result = await importCommand({ method: r.method, url, headers, body, notes: [] }, ctx);
    const shown = {
      path: result.path ? back(result.path) : base.path,
      notes: result.notes.map(back),
      warnings: [...(rel.warning ? [rel.warning] : []), ...result.warnings.map(back)],
    };
    if (result.errors.length || !result.request) {
      skip(result.errors.map(back).join(' ') || "Can't be imported.", shown);
      continue;
    }
    const { modeId, state: tokenState } = savedStateFor(result.request);
    const state = untokenizeImport(tokenState, names);

    const used = placeholdersIn(JSON.stringify(state));
    const own = used
      .filter((n) => !CREDENTIAL_VARIABLES.has(n) && values.get(n))
      .map((n) => ({ name: n, value: values.get(n)! }));
    const undefinedVariables = used.filter((n) => !values.get(n));
    const saved = { modeId, state, ...(own.length ? { variables: own } : {}) };

    // The library's own check on entries from outside it (#221).
    const problem = importedEntryProblem({
      ...saved,
      id: 'import',
      name: base.name,
      orgScope: '',
      savedAt: 0,
    });
    if (problem) {
      skip(problem, shown);
      continue;
    }
    entries.push({
      ...base,
      ...shown,
      importModeId: result.request.modeId,
      saved,
      undefinedVariables,
    });
  }

  const notes = [...file.notes];
  const elsewhere = [...hosts].filter((h) => h !== ctx.host.toLowerCase());
  if (elsewhere.length && ctx.host) {
    notes.push(
      `The file's requests are for ${elsewhere.join(', ')}; they're saved for the environment you're connected to (${ctx.host}).`,
    );
  }
  return { entries, notes };
}
