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
  importAssociate,
  importBatch,
  importDisassociate,
  importExecuteFunction,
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
  initialAssociateState,
  initialCreateState,
  initialDisassociateState,
  initialExecuteFunctionState,
  initialDeleteState,
  initialExecuteActionState,
  initialRetrieveMultipleState,
  initialRetrieveSingleState,
  initialUpdateState,
  initialUpsertState,
} from '../../state/initialModeStates';
import {
  importedEntryProblem,
  serializeAssociate,
  serializeDisassociate,
  serializeExecuteFunction,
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
  /**
   * Worth a look before saving (it runs as another user, bypasses business
   * logic, or its address was guessed): not picked until you pick it.
   */
  review?: boolean;
}

export interface CollectionImport {
  entries: CollectionImportEntry[];
  /** About the whole file (where it was exported from, environments not read). */
  notes: string[];
}

/**
 * Never imported as a request's own variable, which isn't secret: a name
 * that looks like a credential. The environment's Variables, where it can be
 * marked secret, has to define it.
 */
const CREDENTIAL_NAME = /token|secret|passw|pwd|api[_.-]?key|auth|cookie|credential/i;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f]/;

/** Text DRS swaps placeholders for; a file that already has it can't be read back faithfully. */
const TOKEN_LIKE = /zzdrsvar\d|d5a5e000-0000-4000-8000-/i;

/** Headers that skip business logic. */
const BYPASS_HEADERS = [
  'mscrm.bypassbusinesslogicexecution',
  'mscrm.bypassbusinesslogicexecutionstepids',
  'mscrm.bypasscustompluginexecution',
];

/** A header line in a $batch body: `Name: value` at a line start. */
const headerLine = (text: string, name: string) =>
  text.split(/\r?\n/).some((l) => l.trim().toLowerCase().startsWith(`${name}:`));

/** Longest variable value `expand` builds: a value that refers to itself grows fast. */
const MAX_EXPANDED = 4096;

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
    case 'exec-function':
      return {
        modeId: 'exec-function',
        state: serializeExecuteFunction(
          importExecuteFunction(initialExecuteFunctionState(), request),
        ),
      };
    case 'associate':
      return {
        modeId: 'associate',
        state: serializeAssociate(importAssociate(initialAssociateState(), request)),
      };
    case 'disassociate':
      return {
        modeId: 'disassociate',
        state: serializeDisassociate(importDisassociate(initialDisassociateState(), request)),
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
  const notes = [...file.notes];
  // A value with a line break or control character could change what a
  // request sends once it's resolved (a header, a $batch request line).
  const unsafe = file.variables.filter((v) => CONTROL.test(v.value)).map((v) => v.name);
  if (unsafe.length) {
    notes.push(
      `Left out the value of ${unsafe.map((n) => `{{${n}}}`).join(', ')}: it has a line break or control character.`,
    );
  }
  const values = new Map(
    file.variables.filter((v) => !unsafe.includes(v.name)).map((v) => [v.name, v.value]),
  );
  const hosts = new Set<string>();

  // A variable's value with the variables it refers to filled in
  // (`{{url}}/api/data/v{{version}}/`), a few levels deep.
  const expand = (value: string): string => {
    let v = value;
    for (let i = 0; i < 4 && v.includes('{{') && v.length <= MAX_EXPANDED; i++) {
      v = v.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*\}\}/g, (w, n: string) =>
        values.get(n) ? values.get(n)! : w,
      );
    }
    return v.length > MAX_EXPANDED ? '' : v.trim();
  };
  // A key or query follows the base as it is: `{{accounts}}(<id>)`, `{{set}}?$top=1`.
  const join = (base: string, rest: string) =>
    base.replace(/\/+$/, '') + (rest && !/^[/(?]/.test(rest) ? `/${rest}` : rest);

  // A URL starting with a variable (`{{baseUrl}}/api/…`, `{{webapiurl}}accounts`):
  // its value is the environment's address, which isn't imported. Without a
  // value in the file (it's in a separate environment file), a URL that
  // doesn't name the API path is read as being under the Web API.
  const relativeUrl = (url: string): { url: string; warning?: string } => {
    const m = LEADING_VAR.exec(url);
    if (!m) return { url };
    const [, name, rest] = m;
    const value = expand(values.get(name) ?? '');
    const abs = /^https?:\/\/([^/?#{}]+)([^#]*)/i.exec(value);
    if (abs) {
      hosts.add(abs[1].toLowerCase());
      return { url: join(abs[2], rest) };
    }
    const api = /\/api\/data\/v9\.\d+\/?/i.exec(value);
    if (api) return { url: join(api[0], rest) };
    if (/^\/?api\/data\//i.test(rest)) return { url: rest.startsWith('/') ? rest : `/${rest}` };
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
    const texts = [r.url, r.body ?? '', ...r.headers.flatMap((h) => [h.name, h.value])];
    if (texts.some((t) => TOKEN_LIKE.test(t))) {
      skip(
        "It has text DRS uses for placeholders while importing (zzdrsvar…), so it can't be read back as written.",
      );
      continue;
    }
    const rel = relativeUrl(r.url);

    // What the list should point out before you save it.
    const review: string[] = [];
    if (rel.warning) review.push(rel.warning);
    const names = new Set(r.headers.map((h) => h.name.trim().toLowerCase()));
    const has = (name: string) => names.has(name) || headerLine(r.body ?? '', name);
    const callers = ['mscrmcallerid', 'callerobjectid'].filter(has);
    if (callers.length) review.push('It runs as another user (an impersonation header is set).');
    if (BYPASS_HEADERS.some(has))
      review.push('It bypasses business logic (a bypass header is set).');
    for (const m of rel.url.matchAll(/\(\{\{\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*\}\}\)/g)) {
      const v = values.get(m[1]);
      if (v && !isRecordGuid(v.trim().replace(/^\{|\}$/g, '')))
        review.push(`{{${m[1]}}} is a record id, but its value in the file isn't a GUID.`);
    }

    // Swap placeholders for tokens the reader accepts; put them back after.
    const tokens: string[] = [];
    const isGuid = (n: string) =>
      isRecordGuid(
        values
          .get(n)
          ?.trim()
          .replace(/^\{|\}$/g, ''),
      );
    const url = tokenizeImportText(rel.url, tokens, { isGuid });
    const headers = r.headers.map((h) => ({
      name: h.name,
      value: tokenizeImportText(h.value, tokens, { isGuid }),
    }));
    const body =
      r.body === undefined
        ? undefined
        : tokenizeImportText(r.body, tokens, { json: looksLikeJson(r.body), isGuid });
    const back = (text: string) => untokenizeImport(text, tokens);

    const result = await importCommand({ method: r.method, url, headers, body, notes: [] }, ctx);
    const shown = {
      path: result.path ? back(result.path) : base.path,
      notes: result.notes.map(back),
      warnings: [...review, ...result.warnings.map(back)],
    };
    if (result.errors.length || !result.request) {
      skip(result.errors.map(back).join(' ') || "Can't be imported.", shown);
      continue;
    }
    const { modeId, state: tokenState } = savedStateFor(result.request);
    const state = untokenizeImport(tokenState, tokens);

    const used = placeholdersIn(JSON.stringify(state));
    const owns = (n: string) => !!values.get(n) && !CREDENTIAL_NAME.test(n);
    const own = used.filter(owns).map((n) => ({ name: n, value: values.get(n)! }));
    const undefinedVariables = used.filter((n) => !owns(n));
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
      ...(review.length ? { review: true } : {}),
    });
  }

  const elsewhere = [...hosts].filter((h) => h !== ctx.host.toLowerCase());
  if (elsewhere.length && ctx.host) {
    notes.push(
      `The file's requests are for ${elsewhere.join(', ')}; they're saved for the environment you're connected to (${ctx.host}).`,
    );
  }
  return { entries, notes };
}
