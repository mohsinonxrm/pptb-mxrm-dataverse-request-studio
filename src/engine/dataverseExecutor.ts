// Live executor — routes each studio mode's "Execute" through the PPTB
// host's `window.dataverseAPI` surface (via the `dvHost` wrapper in
// `pptbBridge.ts`).
//
// Each `execute*` takes a mode's state (plus the headers it composed) and
// resolves to an `ExecResult` with the host's real status, never a thrown
// error; `runtime.ts` dispatches to them.
//
// Request headers: the write group (Create / Update / Upsert / Delete /
// Merge), Execute Action and Execute Workflow (#266) pass the headers their
// mode composed for the Code tab. The precondition (`If-Match` /
// `If-None-Match`), bypass (`MSCRM.*`) and user-added headers go out as
// `additionalHeaders` once the user approves them in the host. Headers the
// host builds itself (see requestHeaderPolicy) stay with the host.
// The read group, Execute Function and Associate / Disassociate send an
// allow-list of their headers instead (impersonation, conditional retrieve,
// consistency, bypass; #109), and reads a `Prefer` that keeps the host's
// annotations (`readHeaders`).
//
// Three shapes the typed calls can't express go as a one-part `$batch`
// through `dvHost.rawRequest` (#225): Update by PUT of one column, Delete of
// one column's value, and Upsert by alternate key. Their part carries the
// headers the Code tab shows (`toRawPartHeaders`), and the result is the
// operation's real status and response headers (`fromRaw`).
//
// What's expressly NOT implemented:
//   - Binary (file/image) chunked upload — host doesn't expose this API.
//     ManageFile / ManageImage modes return `host-not-supported` from the
//     live executor so the user can BUILD the request and copy out, but
//     Execute is gated with a clear error.
//
// All other modes use the host API surface directly. Each function:
//   1. Times the call (start clock).
//   2. Routes to the correct `dvHost.*` method.
//   3. Wraps the result in the studio's `ExecResult` envelope.
//   4. Translates host errors to the same shape the mock produces
//      so `ResultsView` rendering doesn't need to know which executor
//      ran.

import {
  dvHost,
  HostNotAvailableError,
  type ConnectionTarget,
  type RawRequest,
  type RawResponse,
} from '../host/pptbBridge';
import { stripApiPrefix } from '../host/batchUrl';
import { findTable } from '../metadata/metadata';
import { preferToHeaderString } from '../editors/PreferEditor';
import { metadata } from '../host/metadataProvider';
import { cleanHostMessage } from './hostErrorText';
import { jsonBytes } from './byteSize';
import {
  buildRetrieveMultiple,
  COUNT_ONLY_PREFER,
  buildRetrieveSingle,
  buildCreateBody,
  buildUpdateBody,
  buildUpsertBody,
  buildMergeBody,
  buildAssociateRequests,
  buildDisassociateRequests,
  buildUpdate,
  buildUpsert,
  buildDelete,
  PATCH_EXISTING_HEADERS,
} from './urlBuilder';
import {
  buildExecuteActionBody,
  buildExecuteFunctionWirePath,
  invalidFunctionParamReason,
} from './executeBuilders';
import type {
  RetrieveMultipleState,
  RetrieveSingleState,
  PredefinedQueryState,
  RetrieveNextLinkState,
} from '../state/readState';
import type {
  CreateState,
  UpdateState,
  UpsertState,
  DeleteState,
  MergeState,
} from '../state/writeState';
import type { AssociateState, DisassociateState } from '../state/relateState';
import type {
  ExecuteActionState,
  ExecuteFunctionState,
  ExecuteWorkflowState,
} from '../state/executeState';
import type {
  ManageFileState,
  ManageImageState,
  ManageAttachmentState,
} from '../state/binaryState';
// Action lookup goes through the live CSDL provider. PPTB-only.
import { actions } from '../host/csdlProvider';
import {
  allowedHeaders,
  impersonationProblem,
  isImpersonationHeader,
  readRequestHeaders,
  toRawPartHeaders,
  toWireHeaders,
} from './requestHeaderPolicy';

export { toWireHeaders };
import { invalidUrlPartReason } from '../primitives/urlParts';

// ── Public types ─────────────────────────────────────────────────────────

/** Coarse outcome bucket on every `ExecResult`. ResultsView inspects this
 *  to render the "no rows" empty-state distinctly from a network success
 *  that happens to return a populated body. Derived from `status` by
 *  `outcomeFor`; `'error'` covers every other failure (4xx, 5xx, 501, and
 *  host errors whose status is unknown). */
export type ExecOutcome = 'ok' | '404' | '401' | '403' | 'error' | 'empty' | 'partial';

/** Normalized execution result handed back to every mode. */
export interface ExecResult {
  /** HTTP status. `0` when the host rejected without reporting one. */
  status: number;
  statusText: string;
  ms: number;
  bytes: number;
  ok: boolean;
  outcome: ExecOutcome;
  body: unknown;
  /** Response headers. The typed PPTB calls don't expose them, so this is
   *  `{}` for their results and the Headers tab says so instead of showing
   *  made-up values. A request sent as a one-part `$batch` (`transport:
   *  'batch'`, #225) carries the part's real response headers, names
   *  lowercased. */
  headers: Record<string, string>;
  /** `'batch'` when the request went as a one-part `$batch` through
   *  `dvHost.rawRequest` (#225), so `headers` are the part's own. Absent for
   *  the typed calls. */
  transport?: 'batch';
  /** The outer `$batch` response's `x-ms-*` headers ToolBox passes through
   *  (dop hint, rate-limit burst / time remaining), when present (#225). */
  batchHeaders?: Record<string, string>;
  /** Associate / Disassociate on a collection-valued nav property: one
   *  entry per target, in request order (#99). Absent for every other op. */
  targets?: RelateTargetResult[];
  /** Those targets went as one change set, all or nothing (#224). */
  changeSet?: boolean;
  /** Count only (#272): Dataverse stopped counting at its limit (5,000, or
   *  500 for elastic tables). Absent when the response didn't say. */
  countLimitExceeded?: boolean;
  /** The impersonation header the request sent (`MSCRMCallerID` or
   *  `CallerObjectId`) when Dataverse answered that the user it names
   *  doesn't exist (#431). Only the header's name: the id stays out of
   *  results. Absent for every other result. */
  impersonatedUserNotFound?: string;
}

/**
 * What happened to one target of a multi-target Associate / Disassociate.
 *   • `done`    — linked / unlinked by this run.
 *   • `skipped` — Associate only: already linked, so no request was sent.
 *                 Disassociate never skips (see executeDisassociate).
 *   • `failed`  — the request failed; `status` / `error` come from the same
 *                 mapping as every other failure.
 *   • `rolled-back` — All or nothing only (#224): sent in a change set that
 *                 failed, so this target's change wasn't applied.
 */
export interface RelateTargetResult {
  targetId: string;
  state: 'done' | 'skipped' | 'failed' | 'rolled-back';
  status?: number;
  statusText?: string;
  error?: { code?: string; message: string };
}

/** Per-state counts for a relate result's targets (all zero when absent). */
export function relateTargetCounts(r: ExecResult | null | undefined): {
  done: number;
  skipped: number;
  failed: number;
  'rolled-back': number;
} {
  const c = { done: 0, skipped: 0, failed: 0, 'rolled-back': 0 };
  for (const t of r?.targets ?? []) c[t.state]++;
  return c;
}

/** Requests that went through: the `done` targets of a per-target result,
 *  otherwise `requested` when the run succeeded. `null` when nothing ran or
 *  the whole run failed. */
export function relateDoneCount(r: ExecResult | null, requested: number): number | null {
  if (!r) return null;
  const done = r.targets ? relateTargetCounts(r).done : r.ok ? requested : 0;
  return r.ok || done > 0 ? done : null;
}

// ── Helpers ──────────────────────────────────────────────────────────────

const STATUS_TEXT: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  204: 'No Content',
  304: 'Not Modified',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  412: 'Precondition Failed',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  501: 'Not Implemented',
};

/** Outcome bucket for a status. 2xx is 'ok'; anything else is a failure. */
function outcomeFor(status: number): ExecOutcome {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 401) return '401';
  if (status === 403) return '403';
  if (status === 404) return '404';
  return 'error';
}

/** Reason phrase for a status from the map above, or undefined when it
 *  isn't listed. The status badges use it so a create reads "201 Created"
 *  rather than "201 OK" (#123). */
export function statusTextFor(status: number): string | undefined {
  return STATUS_TEXT[status];
}

interface HostError {
  message?: string;
  code?: string;
  statusCode?: number;
  status?: number;
  // PPTB error envelopes also carry these in some cases
  innererror?: { message?: string };
}

function isHostError(e: unknown): e is HostError {
  return typeof e === 'object' && e !== null;
}

/** `error.code` on the ExecResult when PPTB didn't send a request because
 *  the user declined (or didn't answer) its additional-headers prompt. */
export const HEADER_CONSENT_DECLINED_CODE = 'DRS.HeaderConsentDeclined';
/** `error.code` on the ExecResult when PPTB refused one of the
 *  `additionalHeaders` (invalid or conflicting name) before sending anything. */
export const HEADER_REJECTED_CODE = 'DRS.HeaderRejected';

// PPTB checks consent and validates `additionalHeaders` BEFORE it sends
// anything, and rejects the call with these messages (desktop-app
// dataverseHeaderConsentManager.ts / dataverseBatch.ts). Nothing reached
// Dataverse, so we say so rather than report a Dataverse failure.
const CONSENT_DECLINED_RE = /additional headers were rejected|header consent/i;
const HEADER_INVALID_RE =
  /invalid dataverse header|conflicting duplicate dataverse header|additional dataverse headers/i;

/** `error.code` on the ExecResult when ToolBox stopped reading a response
 *  larger than its limit (16 MB on the `$batch` path, 128 MB for the typed
 *  calls; #225). */
export const RESPONSE_TOO_LARGE_CODE = 'DRS.ResponseTooLarge';
/** `error.code` on the ExecResult when ToolBox couldn't parse the `$batch`
 *  response, so whether the request ran is unknown (#225). */
export const BATCH_RESPONSE_UNREADABLE_CODE = 'DRS.BatchResponseUnreadable';

// ToolBox's size check while reading a response: "Dataverse response exceeds
// the maximum size (16 MB)" (desktop-app dataverseManager.ts). Its parser's
// "Malformed Dataverse batch response: …" means it couldn't read the
// multipart answer (dataverseBatch.ts).
const RESPONSE_TOO_LARGE_RE = /exceeds the maximum size/i;
const SIZE_LIMIT_RE = /exceeds the maximum size \((\d+(?:\.\d+)?\s*[KMG]B)\)/i;
const BATCH_UNREADABLE_RE = /malformed dataverse batch response/i;
// The `$batch` host calls name themselves in the error ("Dataverse executeBatch failed: …").
const BATCH_CALL_RE = /\bexecute(?:Batch|Transaction)\b|\$batch/i;

// PPTB rejects failed Dataverse calls with a plain `Error` whose message is
// `<code>: <message>` (or `HTTP <status>: <body>` when the response has no
// error envelope), so `statusCode` / `status` are usually absent. Recover
// the status from the message where it's unambiguous: an `HTTP <nnn>`
// prefix, or a Dataverse error code that always maps to one status. The
// precondition codes let WriteResultCard render its 412 / 404 copy.
const STATUS_BY_DATAVERSE_CODE: Record<string, number> = {
  '0x80040217': 404, // ObjectDoesNotExist (also If-Match: * on a missing row)
  '0x80040220': 403, // Caller is missing a privilege
  '0x80040237': 412, // DuplicateRecord (also If-None-Match: * on an existing row)
  '0x80060882': 412, // ConcurrencyVersionMismatch: stale If-Match ETag
  '0x80060888': 400, // OData: could not find a property
  // Service protection limits (#269): Dataverse answers these with 429.
  '0x80072322': 429, // Number of requests
  '0x80072321': 429, // Combined execution time
  '0x80072326': 429, // Concurrent requests
};

/** The first Dataverse error code (`0x8xxxxxxx`) in a host message, as written. */
function dataverseCodeIn(message: string): string | undefined {
  return /\b0x8[0-9a-fA-F]{7}\b/.exec(message)?.[0];
}

/** Status recoverable from a host message: an explicit `HTTP <nnn>` wins,
 *  then a Dataverse code with a fixed status. */
function statusFromMessage(message: string): number | undefined {
  // "HTTP 404", or axios' "Request failed with status code 404" (the PPTB
  // VS Code extension passes that text through).
  const http = /\b(?:HTTP|status code) (\d{3})\b/.exec(message);
  if (http) return Number(http[1]);
  const code = dataverseCodeIn(message);
  return code ? STATUS_BY_DATAVERSE_CODE[code.toLowerCase()] : undefined;
}

/** The one shape every failed ExecResult takes. `statusText` defaults from
 *  the status; status `0` means the host didn't report one. `rawMessage`
 *  keeps the host's unedited text (IPC wrapper included) for the JSON view. */
function failure(
  status: number,
  error: { code?: string; message: string; rawMessage?: string },
  ms: number,
  statusText?: string,
): ExecResult {
  const { code: _code, ...withoutCode } = error;
  return {
    status,
    statusText:
      statusText ?? STATUS_TEXT[status] ?? (status ? 'Error' : 'Status not reported by host'),
    ms,
    bytes: 0,
    ok: false,
    outcome: outcomeFor(status),
    body: { error: error.code ? error : withoutCode },
    headers: {},
  };
}

/**
 * Map anything a dvHost call threw to an ExecResult. `sentHeaders` is the
 * `additionalHeaders` map the call carried, if any, so a host-side consent or
 * header-validation rejection reads as "not sent" instead of a Dataverse error.
 */
export function mapError(
  err: unknown,
  ms: number,
  sentHeaders?: Record<string, string>,
): ExecResult {
  // Outside PPTB there is no host to send the request to. Report it as
  // 501 Not Implemented (README → "Standalone vs PPTB-embedded").
  if (err instanceof HostNotAvailableError) {
    return failure(
      501,
      {
        code: 'HostNotAvailable',
        message:
          'Running standalone: Execute needs the PPTB host. ' +
          'Build the request here and copy it from the Code tab, or open DRS inside Power Platform ToolBox.',
      },
      ms,
    );
  }
  const e: HostError = isHostError(err) ? err : {};
  const rawMessage = e.message ?? e.innererror?.message ?? String(err);
  // Drop Electron's "Error invoking remote method '…': Error: " (#188); the
  // raw text stays on the result body when it differs.
  const message = cleanHostMessage(rawMessage);
  const raw = rawMessage !== message ? { rawMessage } : {};
  if (sentHeaders && CONSENT_DECLINED_RE.test(message)) {
    return failure(
      403,
      {
        code: HEADER_CONSENT_DECLINED_CODE,
        message:
          `Power Platform ToolBox didn't send this request because its headers ` +
          `(${Object.keys(sentHeaders).join(', ')}) weren't approved, so nothing reached Dataverse. ` +
          `Execute again and allow the headers when ToolBox asks. Host message: ${message}`,
        ...raw,
      },
      ms,
      'Headers not approved',
    );
  }
  if (sentHeaders && HEADER_INVALID_RE.test(message)) {
    return failure(
      400,
      {
        code: HEADER_REJECTED_CODE,
        message:
          `Power Platform ToolBox rejected a request header, so nothing was sent to Dataverse. ` +
          `Fix the header in the Headers or Prefer pane. Host message: ${message}`,
        ...raw,
      },
      ms,
    );
  }
  if (RESPONSE_TOO_LARGE_RE.test(message)) {
    const limit = SIZE_LIMIT_RE.exec(message)?.[1];
    const what = BATCH_CALL_RE.test(rawMessage)
      ? `The response is too large for the $batch path (${limit ?? '16 MB'}), so ` +
        `Power Platform ToolBox stopped reading it. The request may have run in Dataverse.`
      : `The response is too large for Power Platform ToolBox${limit ? ` (${limit})` : ''}, ` +
        `so it stopped reading it. Ask for less: fewer columns in $select, or a smaller page size.`;
    return failure(
      0,
      { code: RESPONSE_TOO_LARGE_CODE, message: `${what} Host message: ${message}`, ...raw },
      ms,
      'Response too large',
    );
  }
  if (BATCH_UNREADABLE_RE.test(message)) {
    return failure(
      0,
      {
        code: BATCH_RESPONSE_UNREADABLE_CODE,
        message:
          `Power Platform ToolBox couldn't read Dataverse's answer; the request may have run. ` +
          `Check the record before you Execute again. Host message: ${message}`,
        ...raw,
      },
      ms,
      'Response unreadable',
    );
  }
  // 0 = the host didn't say. Better than a made-up 500 for what is usually
  // a 400-class rejection.
  const status = e.statusCode ?? e.status ?? statusFromMessage(message) ?? 0;
  const code = e.code ?? dataverseCodeIn(message);
  const result = failure(status, { code, message, ...raw }, ms);
  const caller = impersonatedUserNotFound(sentHeaders, status, code, message);
  return caller ? { ...result, impersonatedUserNotFound: caller } : result;
}

const OBJECT_DOES_NOT_EXIST = '0x80040217';
const GUID_IN_TEXT_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * The impersonation header whose user Dataverse couldn't find (#431), or
 * null. Dataverse answers 404 / 0x80040217 both for a missing record and for
 * a caller that isn't a user ("systemuser With Id = … Does Not Exist"), so
 * it's only the caller when the request sent an impersonation header and
 * the message names the caller's id, or names `systemuser` with no id at
 * all (a missing systemuser *record* names the record's id, not the caller's).
 */
export function impersonatedUserNotFound(
  sentHeaders: Record<string, string> | undefined,
  status: number,
  code: string | undefined,
  message: string,
): string | null {
  const objectMissing = code?.toLowerCase() === OBJECT_DOES_NOT_EXIST;
  if (!sentHeaders || !(status === 404 || objectMissing)) return null;
  const row = Object.entries(sentHeaders).find(([name]) => isImpersonationHeader(name));
  if (!row) return null;
  const [name, value] = row;
  const callerId = value.trim().toLowerCase();
  const ids = (message.match(GUID_IN_TEXT_RE) ?? []).map((id) => id.toLowerCase());
  const namesCaller = callerId !== '' && ids.includes(callerId);
  const namesSystemUser = objectMissing && /\bsystemuser\b/i.test(message) && ids.length === 0;
  // What PPTB 1.2.8 reports for a caller that isn't a user: a bare "HTTP 404"
  // with no Dataverse error body. A missing record always carries Dataverse's
  // code (0x80040217), so a 404 without a code is the caller (#431, verified
  // live 2026-11-22).
  const bare404 = status === 404 && !code && ids.length === 0;
  if (!namesCaller && !namesSystemUser && !bare404) return null;
  // The header as the docs spell it, whatever case it was typed in.
  return /^callerobjectid$/i.test(name.trim()) ? 'CallerObjectId' : 'MSCRMCallerID';
}

function ok(status: number, body: unknown, ms: number): ExecResult {
  const bytes = jsonBytes(body);
  return {
    status,
    statusText: STATUS_TEXT[status] ?? 'OK',
    ms,
    bytes,
    ok: status >= 200 && status < 300,
    outcome: outcomeFor(status),
    body,
    // The host returns parsed bodies only — no response headers to show.
    headers: {},
  };
}

/** The Dataverse error in a part's body (`{ error: { code, message } }`), or null. */
function dataverseErrorIn(
  body: unknown,
): ({ code?: string; message: string } & Record<string, unknown>) | null {
  if (!body || typeof body !== 'object') return null;
  const error = (body as { error?: unknown }).error;
  if (!error || typeof error !== 'object') return null;
  const e = error as Record<string, unknown>;
  if (typeof e.message !== 'string') return null;
  return { ...e, code: typeof e.code === 'string' ? e.code : undefined, message: e.message };
}

/**
 * Map what Dataverse answered to a one-part `$batch` (`dvHost.rawRequest`,
 * #225) onto an ExecResult. The status is the operation's real one: 2xx and
 * 304 (a conditional GET whose row hasn't changed) are successes, anything
 * else a failure carrying the Dataverse error from the body. `headers` are
 * the part's response headers, so a part-level 429 keeps `retry-after`.
 * `sentHeaders` are the part's request headers: a failure that names the
 * impersonated caller is marked as such, as for the typed calls (#431).
 */
export function fromRaw(
  r: RawResponse,
  ms: number,
  sentHeaders?: Record<string, string>,
): ExecResult {
  const extra = {
    headers: r.headers ?? {},
    transport: 'batch' as const,
    ...(r.batchHeaders ? { batchHeaders: r.batchHeaders } : {}),
  };
  if ((r.status >= 200 && r.status < 300) || r.status === 304) {
    return {
      ...ok(r.status, r.body ?? null, ms),
      statusText: r.statusText || STATUS_TEXT[r.status] || 'OK',
      ok: true,
      outcome: 'ok',
      ...extra,
    };
  }
  const reported = dataverseErrorIn(r.body);
  const text = typeof r.body === 'string' ? r.body.trim() : '';
  const error = reported ?? {
    code: text ? dataverseCodeIn(text) : undefined,
    message: text || r.statusText || `HTTP ${r.status}`,
  };
  const result = { ...failure(r.status, error, ms, r.statusText || undefined), ...extra };
  const caller = impersonatedUserNotFound(sentHeaders, r.status, error.code, error.message);
  return caller ? { ...result, impersonatedUserNotFound: caller } : result;
}

/** Returned by the binary modes — host doesn't expose chunked upload. */
function hostNotSupported(feature: string, ms: number): ExecResult {
  return failure(
    501,
    {
      code: '0x80048345',
      message:
        `${feature} isn't supported through the PPTB Dataverse API today. ` +
        `Build the request here and run it from an external Web API client.`,
    },
    ms,
  );
}

/** Wrap an async dvHost call with timing + error mapping. Pass the headers
 *  the call sends so a declined consent prompt maps to a clear result. */
async function timed<T>(
  fn: () => Promise<T>,
  sentHeaders?: Record<string, string>,
): Promise<{ ms: number; value: T } | ExecResult> {
  const t0 = performance.now();
  try {
    const value = await fn();
    return { ms: Math.round(performance.now() - t0), value };
  } catch (e) {
    return mapError(e, Math.round(performance.now() - t0), sentHeaders);
  }
}

/**
 * Send one request as a one-part `$batch` (`dvHost.rawRequest`, #225). The
 * part carries what the Code tab shows: the mode's composed headers plus
 * the Prefer its pane composes, minus what a part doesn't need
 * (`toRawPartHeaders`). With no headers left the part has none, and the
 * host doesn't prompt. `req.path` is the Code tab's relative URL.
 */
async function sendRaw(
  req: Omit<RawRequest, 'headers'>,
  composed: Record<string, string> | undefined,
  prefer: string | null,
): Promise<ExecResult> {
  if (!req.path) return mapError({ statusCode: 400, message: 'Pick a target table first.' }, 0);
  const part = toRawPartHeaders(prefer ? { ...composed, Prefer: prefer } : composed);
  const sent = Object.keys(part).length > 0 ? part : undefined;
  const res = await timed(() => dvHost.rawRequest(sent ? { ...req, headers: sent } : req), sent);
  if (isExecResult(res)) return res;
  return fromRaw(res.value, res.ms, sent);
}

/**
 * Headers that can't be sent as they are, so the request isn't (#109):
 * impersonation that isn't one user's id (both headers on, or the presets'
 * all-zero placeholder).
 */
export function refuseHeaderProblems(headers?: Record<string, string>): ExecResult | null {
  const problem = impersonationProblem(headers);
  if (problem) return mapError({ statusCode: 400, message: `Not sent: ${problem}` }, 0);
  return null;
}

/** The headers a request hands the host as `additionalHeaders` (`toWireHeaders`). */
export function sendable(headers?: Record<string, string>): Record<string, string> | undefined {
  return toWireHeaders(headers);
}

/**
 * The connection argument of a host call (#231): only when one is named, so
 * a call to the primary is made exactly as before.
 */
const on = (target?: ConnectionTarget): [] | [ConnectionTarget] => (target ? [target] : []);

function isExecResult(x: unknown): x is ExecResult {
  return typeof x === 'object' && x !== null && 'ok' in x && 'status' in x;
}

// ── Read group ───────────────────────────────────────────────────────────

/**
 * What a read sends (#109): the allow-listed header rows (impersonation,
 * `If-None-Match`, `Consistency`) and a `Prefer` when the page size (#219)
 * or a Prefer row asks for more than the host's default. A plain read sends
 * none and never prompts.
 * Pages after the first must carry the same headers: the same page size
 * (Dataverse "Page results"), and the same caller, or a later page would
 * run as the signed-in user.
 */
export function readHeaders(
  headers: Record<string, string> | undefined,
  maxpagesize: number | null | undefined,
  trackChanges = false,
): Record<string, string> | undefined {
  return readRequestHeaders(headers, maxpagesize, trackChanges);
}

/** `readHeaders` with only a page size — kept for the paging callers and tests (#219). */
export const readPreferHeaders = (maxpagesize: number | null | undefined) =>
  readHeaders(undefined, maxpagesize);

/** True when the read's headers carry a page size (then `$top` is dropped, #219). */
const sendsPageSize = (h: Record<string, string> | undefined) =>
  /odata\.maxpagesize=/i.test(h?.Prefer ?? '');

export async function executeRetrieveMultiple(
  s: RetrieveMultipleState,
  composed?: Record<string, string>,
  target?: ConnectionTarget,
): Promise<ExecResult> {
  const dropped = refuseHeaderProblems(composed);
  if (dropped) return dropped;
  if (s.countOnly) return executeCount(s, composed, target);
  // Change tracking (#233) asks for a delta link with `odata.track-changes`.
  const headers = readHeaders(composed, s.prefer.maxpagesize, !!s.prefer.trackChanges);
  // The page size goes on the wire, so `$top` is left out, as in the Code tab (#219).
  const built = buildRetrieveMultiple(s);
  const res = await timed(
    () => dvHost.queryData(built.relativeNoBase, headers, ...on(target)),
    headers,
  );
  if (isExecResult(res)) return res;
  return ok(200, res.value, res.ms);
}

/** Code on a count-only response that carried no `@odata.count`. */
export const COUNT_UNREADABLE_CODE = 'DRS.CountUnreadable';

/** `@odata.count` and whether Dataverse stopped counting at its limit. */
export function readCount(body: unknown): { count: number; limitExceeded?: boolean } | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const count = b['@odata.count'];
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) return null;
  const exceeded = b['@Microsoft.Dynamics.CRM.totalrecordcountlimitexceeded'];
  return typeof exceeded === 'boolean' ? { count, limitExceeded: exceeded } : { count };
}

/**
 * Count only (#272): one row with `$count=true` (see buildRetrieveMultiple).
 * The request's own headers go with it (impersonation, say), but never a
 * page size. The result's body is the count itself.
 */
async function executeCount(
  s: RetrieveMultipleState,
  composed?: Record<string, string>,
  target?: ConnectionTarget,
): Promise<ExecResult> {
  const sent = readHeaders(composed, null);
  // Sent headers replace the host's own Prefer, which asks for every
  // annotation; ask again for the one that says the count is capped.
  const headers = sent ? { ...sent, Prefer: COUNT_ONLY_PREFER } : undefined;
  const built = buildRetrieveMultiple(s);
  const res = await timed(
    () => dvHost.queryData(built.relativeNoBase, headers, ...on(target)),
    headers,
  );
  if (isExecResult(res)) return res;
  const read = readCount(res.value);
  if (!read) {
    // Dataverse answered 200, so say that, but there's no count to show.
    return {
      ...failure(
        200,
        {
          code: COUNT_UNREADABLE_CODE,
          message: "Dataverse answered without @odata.count, so there's no count to show.",
        },
        res.ms,
      ),
      outcome: 'error',
    };
  }
  return {
    ...ok(200, read.count, res.ms),
    ...(read.limitExceeded !== undefined ? { countLimitExceeded: read.limitExceeded } : {}),
  };
}

/**
 * A request whose ids or names would change the URL's shape isn't sent
 * (#221). The modes block Execute for these already; this is the backstop
 * for state that reached the executor some other way (an imported request).
 */
function refuseUrlParts(
  ids: Parameters<typeof invalidUrlPartReason>[0],
  names: Parameters<typeof invalidUrlPartReason>[1] = [],
): ExecResult | null {
  const reason = invalidUrlPartReason(ids, names);
  return reason ? mapError({ statusCode: 400, message: `Not sent: ${reason}` }, 0) : null;
}

export async function executeRetrieveSingle(
  s: RetrieveSingleState,
  composed?: Record<string, string>,
  target?: ConnectionTarget,
): Promise<ExecResult> {
  const dropped = refuseHeaderProblems(composed);
  if (dropped) return dropped;
  const refused = refuseUrlParts([['Record id', s.recordId]]);
  if (refused) return refused;
  const built = buildRetrieveSingle(s);
  // No page size on a single row; a Prefer row can still ask for more.
  const headers = readHeaders(composed, null);
  // RetrieveSingle returns a single object, not a {value:[…]} envelope. The
  // host's queryData wraps responses in `{ value: Record<string, unknown>[] }`
  // — for /accounts(id) it returns the single record as the first element.
  // Cast through unknown so TS lets us index a typed array shape that's
  // really just the OData response we know is a singleton in this code path.
  const res = await timed(
    () => dvHost.queryData(built.relativeNoBase, headers, ...on(target)),
    headers,
  );
  // The host rejects every non-2xx, so a matching If-None-Match arrives as a
  // failed 304. That's the answer the header asks for: the row hasn't
  // changed since that etag.
  if (isExecResult(res) && res.status === 304) {
    return { ...ok(304, null, res.ms), ok: true, outcome: 'ok' };
  }
  if (isExecResult(res)) return res;
  const v = res.value as unknown;
  const row = Array.isArray(v) ? (v[0] ?? null) : v && typeof v === 'object' ? v : null;
  return ok(row ? 200 : 404, row, res.ms);
}

/**
 * Read one whole row by its path (`/accounts(<id>)`, or an alternate key),
 * for Before and after (#231): no headers, so no consent prompt, and the
 * same row handling as Retrieve Single. A missing row is a failed 404.
 */
export async function executeReadRow(path: string): Promise<ExecResult> {
  const res = await timed(() => dvHost.queryData(path));
  if (isExecResult(res)) return res;
  // Some host builds wrap a single row as `{ value: <row> }` (see Update's
  // original-row fetch): unwrap that, and only that.
  const raw = res.value as unknown;
  const wrapped =
    raw && typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw).join() === 'value'
      ? (raw as { value: unknown }).value
      : raw;
  const v = wrapped;
  const row = Array.isArray(v) ? (v[0] ?? null) : v && typeof v === 'object' ? v : null;
  if (!row) return mapError({ statusCode: 404, message: 'No row was returned.' }, res.ms);
  return ok(200, row, res.ms);
}

export async function executeNextLink(
  s: RetrieveNextLinkState,
  composed?: Record<string, string>,
): Promise<ExecResult> {
  return executeAbsoluteUrl(s.url, s.prefer.maxpagesize, composed);
}

/**
 * Follow an absolute Dataverse Web API URL (typically an `@odata.nextLink`
 * pulled out of a previous response). The host's `queryData` takes a path
 * relative to `/api/data/v9.2/`, so we strip the scheme/host/api/version
 * prefix before calling. Used by ResultsGrid's infinite scroll +
 * Retrieve-All command, and Get changes with an `@odata.deltaLink` (#233).
 * `maxpagesize`, `composed` and `trackChanges` are the page size, headers
 * and change tracking the first page was requested with; every later page
 * sends them too (#219, #109). A delta link is sent without
 * `odata.track-changes`, as in Dataverse's own example.
 */
export async function executeAbsoluteUrl(
  url: string,
  maxpagesize?: number | null,
  composed?: Record<string, string>,
  trackChanges = false,
): Promise<ExecResult> {
  const dropped = refuseHeaderProblems(composed);
  if (dropped) return dropped;
  const headers = readHeaders(composed, maxpagesize, trackChanges);
  // The same prefix stripping as a `$batch` part's URL (#225).
  const path = stripApiPrefix(url);
  const res = await timed(() => dvHost.queryData(path, headers), headers);
  if (isExecResult(res)) return res;
  return ok(200, res.value, res.ms);
}

export async function executePredefined(
  s: PredefinedQueryState,
  composed?: Record<string, string>,
  target?: ConnectionTarget,
): Promise<ExecResult> {
  const dropped = refuseHeaderProblems(composed);
  if (dropped) return dropped;
  if (!s.queryId) {
    return mapError({ statusCode: 400, message: 'Pick a saved query first.' }, 0);
  }
  const refused = refuseUrlParts(
    [
      ['Query id', s.queryId],
      ['Source row id', s.related?.recordId],
    ],
    [['Relationship', s.related?.navProperty]],
  );
  if (refused) return refused;
  // Predefined queries: GET /<entitySet>?savedQuery=<id>  or  ?userQuery=<id>
  // We need the entity set name from the table. The metadata provider gives
  // us TableMeta synchronously when cached.
  const tbl = metadata.peekTable(s.table) ?? (await metadata.getTable(s.table));
  if (!tbl) return mapError({ statusCode: 404, message: `Unknown table ${s.table}` }, 0);
  const param = s.queryType === 'savedQuery' ? 'savedQuery' : 'userQuery';
  const headers = readHeaders(composed, s.prefer.maxpagesize);
  // Dataverse ignores `$top` next to a page size, so it's only sent when the
  // page size isn't (#219); that matches the URL bar whenever it can.
  const top = s.top && !sendsPageSize(headers) ? `&$top=${s.top}` : '';
  // Related collection (#5): /<sourceSet>(<id>)/<nav>?savedQuery=<id>
  let collection = tbl.entitySetName;
  if (s.related) {
    const r = s.related;
    if (!r.sourceTable || !r.navProperty || !r.recordId) {
      return mapError(
        { statusCode: 400, message: 'Pick the related collection and the source row.' },
        0,
      );
    }
    const src = metadata.peekTable(r.sourceTable) ?? (await metadata.getTable(r.sourceTable));
    if (!src) return mapError({ statusCode: 404, message: `Unknown table ${r.sourceTable}` }, 0);
    collection = `${src.entitySetName}(${r.recordId})/${r.navProperty}`;
  }
  const path = `${collection}?${param}=${s.queryId}${top}`;
  const res = await timed(() => dvHost.queryData(path, headers, ...on(target)), headers);
  if (isExecResult(res)) return res;
  return ok(200, res.value, res.ms);
}

// ── Write group ──────────────────────────────────────────────────────────

export async function executeCreate(
  s: CreateState,
  headers?: Record<string, string>,
  target?: ConnectionTarget,
): Promise<ExecResult> {
  const dropped = refuseHeaderProblems(headers);
  if (dropped) return dropped;
  const body = buildCreateBody(s);
  const wire = sendable(headers);
  const res = await timed(() => dvHost.create(s.table, body, wire, ...on(target)), wire);
  if (isExecResult(res)) return res;
  return ok(201, res.value, res.ms);
}

/**
 * "Require existing record" (`If-Match: *`) when the header doesn't go out
 * because the user declined the host's header prompt (#218, #254). The
 * host's `update()` is then a plain PATCH, which Dataverse treats as an
 * upsert, so a mistyped or stale GUID would create a record. Read the record
 * first and stop unless it exists. A record deleted between this read and the
 * PATCH would still be re-created: only the header closes that window of
 * milliseconds. Returns the result to show when the update must not be sent,
 * or `null` to go ahead.
 */
async function requireExistingRecord(table: string, id: string): Promise<ExecResult | null> {
  const meta = metadata.peekTable(table) ?? (await metadata.getTable(table));
  const res = await timed(() =>
    dvHost.retrieve(table, id, meta?.primaryKey ? [meta.primaryKey] : undefined),
  );
  if (!isExecResult(res)) return null;
  const why =
    "If-Match: * wasn't approved, so Dataverse Request Studio " +
    'checks that the record exists before updating.';
  const err = (res.body as { error?: { code?: string; message?: string; rawMessage?: string } })
    ?.error;
  if (res.status === 404) {
    return failure(
      404,
      {
        code: err?.code,
        message: `No ${meta?.displayName ?? table} record has the id ${id}, so nothing was updated. ${why}`,
      },
      res.ms,
    );
  }
  return failure(
    res.status,
    {
      code: err?.code,
      message:
        `Nothing was updated: the check that the record exists failed (${err?.message ?? res.statusText}). ` +
        why,
      ...(err?.rawMessage ? { rawMessage: err.rawMessage } : {}),
    },
    res.ms,
    res.statusText,
  );
}

/**
 * PATCH a record that must already exist (#254): single-valued Associate /
 * Disassociate set or clear the lookup with a PATCH of the source record,
 * which Dataverse would otherwise treat as an upsert. Sends `If-Match: *`
 * (atomic; the user approves it once), and reads the record first when the
 * user declines the header prompt (#218).
 */
async function patchExistingRecord(
  table: string,
  id: string,
  body: Record<string, unknown>,
  /** The mode's allow-listed headers (impersonation, bypass; #109). */
  extra?: Record<string, string>,
): Promise<{ ms: number; value: void } | ExecResult> {
  const wire = sendable({ ...extra, ...PATCH_EXISTING_HEADERS });
  const res = await timed(() => dvHost.update(table, id, body, wire), wire);
  // Declining the header prompt shouldn't block setting a lookup that
  // worked without one before: fall back to reading the record first. Not
  // when the user's own headers were declined too: without them the PATCH
  // would run as the signed-in user, or with plug-ins the user bypassed.
  const declined =
    isExecResult(res) &&
    (res.body as { error?: { code?: string } } | null)?.error?.code ===
      HEADER_CONSENT_DECLINED_CODE;
  if (!declined || extra) return res;
  const stop = await requireExistingRecord(table, id);
  if (stop) return stop;
  return timed(() => dvHost.update(table, id, body));
}

export async function executeUpdate(
  s: UpdateState,
  headers?: Record<string, string>,
): Promise<ExecResult> {
  const dropped = refuseHeaderProblems(headers);
  if (dropped) return dropped;
  if (!s.recordId) return mapError({ statusCode: 400, message: 'Pick a record to update.' }, 0);
  const refused = refuseUrlParts([['Record id', s.recordId]]);
  if (refused) return refused;
  // PUT of one column (`PUT /<set>(<id>)/<column>`, body `{ "value": … }`):
  // the host's `update()` only PATCHes the row, so it goes as a one-part
  // `$batch` (#225). The Prefer pane is hidden for PUT, so no Prefer is sent.
  if (s.method === 'PUT') {
    if (!s.putColumn)
      return mapError({ statusCode: 400, message: 'Pick a column for the PUT.' }, 0);
    const refusedColumn = refuseUrlParts([], [['Column', s.putColumn]]);
    if (refusedColumn) return refusedColumn;
    return sendRaw(
      { method: 'PUT', path: buildUpdate(s).relativeNoBase, body: buildUpdateBody(s) },
      headers,
      null,
    );
  }
  const body = buildUpdateBody(s);
  // The host's `update()` is PATCH semantics. For Upsert-via-Update (when
  // concurrency is `none`) the server still does the right thing.
  const wire = sendable(headers);
  const res = await timed(() => dvHost.update(s.table, s.recordId!, body, wire), wire);
  if (isExecResult(res)) return res;
  // dvHost.update resolves to void: the host returns no row, even when the
  // request asked for return=representation (#224). Report the 204 as is.
  return ok(204, null, res.ms);
}

export async function executeUpsert(
  s: UpsertState,
  headers?: Record<string, string>,
): Promise<ExecResult> {
  const dropped = refuseHeaderProblems(headers);
  if (dropped) return dropped;
  // By alternate key (`PATCH /<set>(<keyCol>='value',…)`): the host's
  // `update()` only addresses a row by GUID, so it goes as a one-part
  // `$batch` (#225), with the URL, body and precondition the Code tab shows.
  // Create-only / update-only arrive as `If-None-Match: *` / `If-Match: *`
  // in the composed headers, as for the typed call. The pane's Prefer goes
  // only when it asks for return=representation: its annotations alone
  // change nothing on a 204, and would cost a consent prompt.
  if (s.key.kind === 'alternate') {
    const key = s.key;
    const def = findTable(s.table)?.alternateKeys?.find((k) => k.name === key.keyName);
    if (!def) {
      return mapError(
        { statusCode: 400, message: `Not sent: the alternate key "${key.keyName}" isn't loaded.` },
        0,
      );
    }
    const unset = def.columns.filter((c) => (key.keyValues[c] ?? '').trim() === '');
    if (unset.length > 0) {
      return mapError(
        { statusCode: 400, message: `Fill in every alternate-key column (${unset.join(', ')}).` },
        0,
      );
    }
    return sendRaw(
      { method: 'PATCH', path: buildUpsert(s).relativeNoBase, body: buildUpsertBody(s) },
      headers,
      s.prefer.returnRepresentation ? preferToHeaderString(s.prefer) : null,
    );
  }
  if (s.key.kind !== 'guid' || !s.key.recordId) {
    return mapError({ statusCode: 400, message: 'Pick or enter a record GUID.' }, 0);
  }
  const recordId = s.key.recordId;
  const refused = refuseUrlParts([['Record id', recordId]]);
  if (refused) return refused;
  // CRITICAL: route the body through buildUpsertBody (== buildCreateBody)
  // so lookups become `<navProp>@odata.bind`, multi-select picklists become
  // comma-strings, and empty values are dropped. The previous version cast
  // s.fieldValues directly, which is the in-memory shape (Lookup is
  // `{id, targetEntity}` object) — not what Web API accepts.
  const body = buildUpsertBody(s);
  const wire = sendable(headers);
  const res = await timed(() => dvHost.update(s.table, recordId, body, wire), wire);
  if (isExecResult(res)) return res;
  // Same as Update: no row from the host, and no way to tell 201 from 204.
  return ok(204, null, res.ms);
}

export async function executeDelete(
  s: DeleteState,
  headers?: Record<string, string>,
): Promise<ExecResult> {
  const dropped = refuseHeaderProblems(headers);
  if (dropped) return dropped;
  if (!s.recordId) return mapError({ statusCode: 400, message: 'Pick a record to delete.' }, 0);
  const refused = refuseUrlParts([['Record id', s.recordId]]);
  if (refused) return refused;
  // Clearing one column (`DELETE /<set>(<id>)/<column>`): the host's
  // `delete()` only removes the whole row, which this must never fall back
  // to, so it goes as a one-part `$batch` (#225).
  if (s.scope.kind === 'single-property') {
    const column = s.scope.column;
    if (!column) return mapError({ statusCode: 400, message: 'Pick a column to clear.' }, 0);
    const refusedColumn = refuseUrlParts([], [['Column', column]]);
    if (refusedColumn) return refusedColumn;
    return sendRaw({ method: 'DELETE', path: buildDelete(s).relativeNoBase }, headers, null);
  }
  const wire = sendable(headers);
  const res = await timed(() => dvHost.delete(s.table, s.recordId!, wire), wire);
  if (isExecResult(res)) return res;
  return ok(204, null, res.ms);
}

export async function executeMerge(
  s: MergeState,
  headers?: Record<string, string>,
): Promise<ExecResult> {
  const dropped = refuseHeaderProblems(headers);
  if (dropped) return dropped;
  // Per docs: POST /Merge with { Target, Subordinate, UpdateContent, PerformParentingChecks }
  const refused = refuseUrlParts([
    ['Master record id', s.targetId],
    ['Subordinate record id', s.subordinateId],
  ]);
  if (refused) return refused;
  const body = buildMergeBody(s);
  const wire = sendable(headers);
  const res = await timed(
    () =>
      dvHost.execute(
        {
          operationName: 'Merge',
          operationType: 'action',
          parameters: body,
        },
        wire,
      ),
    wire,
  );
  if (isExecResult(res)) return res;
  return ok(204, res.value, res.ms);
}

// ── Relate group ─────────────────────────────────────────────────────────

// Collection-valued Associate / Disassociate is one host call per target
// (no batch), so a run can partly succeed. Each target gets its own result
// and a failure doesn't stop the rest (#99). With All or nothing on (#224),
// the targets' requests go as one change set instead
// (`executeTransaction`): Dataverse applies all of them or none.

/**
 * True when a relate run sends its targets as one change set: All or
 * nothing is on and there are 2+ targets. The same standalone, so the Code
 * tab shows the change set.
 */
export function relateAsChangeSet(allOrNothing: boolean | undefined, targets: number): boolean {
  return !!allOrNothing && targets > 1;
}

/** Max target GUIDs per "which are linked?" query, to keep the URL short. */
const LINK_CHECK_CHUNK = 25;

/**
 * Of `targetIds`, the ones currently linked to the source row through a
 * collection-valued nav property. `null` when it couldn't be determined
 * (metadata missing, no read privilege, query error): the caller then
 * sends every request as before. A missing host still throws, so standalone
 * runs report 501 like every other mode.
 */
async function linkedTargets(
  table: string,
  sourceId: string,
  navProperty: string,
  targetEntity: string,
  targetIds: string[],
): Promise<Set<string> | null> {
  try {
    const src = metadata.peekTable(table) ?? (await metadata.getTable(table));
    const tgt = metadata.peekTable(targetEntity) ?? (await metadata.getTable(targetEntity));
    if (!src?.entitySetName || !tgt?.primaryKey) return null;
    const linked = new Set<string>();
    for (let i = 0; i < targetIds.length; i += LINK_CHECK_CHUNK) {
      const chunk = targetIds.slice(i, i + LINK_CHECK_CHUNK);
      const filter = chunk.map((id) => `${tgt.primaryKey} eq ${id}`).join(' or ');
      const res = await dvHost.queryData(
        `/${src.entitySetName}(${sourceId})/${navProperty}?$select=${tgt.primaryKey}&$filter=${filter}`,
      );
      for (const row of (res.value ?? []) as Record<string, unknown>[]) {
        const id = row[tgt.primaryKey];
        if (typeof id === 'string') linked.add(id.toLowerCase());
      }
    }
    return linked;
  } catch (e) {
    if (e instanceof HostNotAvailableError) throw e;
    return null;
  }
}

/**
 * Run `send` for each target in order, skipping the ones `skip` says are
 * already in the requested state, and fold the per-target outcomes into one
 * ExecResult:
 *   • nothing failed       → 204, ok (skips included).
 *   • nothing succeeded    → the first failure's status and error (skipped
 *                            targets don't count as successes: nothing
 *                            changed).
 *   • some of each         → outcome 'partial', not ok. The status is the
 *                            first failure's real HTTP status: Dataverse
 *                            has no status for "some targets failed", so
 *                            DRS doesn't invent one (D2, #99).
 * `targets` and the body's `targets` list every target either way.
 */
async function runPerTarget(
  targetIds: string[],
  skip: (id: string) => boolean,
  send: (id: string) => Promise<unknown>,
  t0: number,
  /** The headers each request sends, to report a declined consent prompt. */
  sentHeaders?: Record<string, string>,
): Promise<ExecResult> {
  const targets: RelateTargetResult[] = [];
  let firstFailure: ExecResult | null = null;
  for (const targetId of targetIds) {
    if (skip(targetId)) {
      targets.push({ targetId, state: 'skipped' });
      continue;
    }
    try {
      await send(targetId);
      targets.push({ targetId, state: 'done' });
    } catch (e) {
      const f = mapError(e, 0, sentHeaders);
      // Standalone: nothing can be sent, so don't report it N times. Nor
      // ask N times when the user declined the headers: no target is sent.
      const code = (f.body as { error?: { code?: string } } | null)?.error?.code;
      if (e instanceof HostNotAvailableError || code === HEADER_CONSENT_DECLINED_CODE)
        return { ...f, ms: Math.round(performance.now() - t0) };
      firstFailure ??= f;
      targets.push({
        targetId,
        state: 'failed',
        status: f.status,
        statusText: f.statusText,
        error: (f.body as { error: { code?: string; message: string } }).error,
      });
    }
  }
  const ms = Math.round(performance.now() - t0);
  const succeeded = targets.filter((t) => t.state === 'done').length;
  if (!firstFailure) return { ...ok(204, { targets }, ms), targets };
  const error = (firstFailure.body as { error: unknown }).error;
  const body = { error, targets };
  if (succeeded === 0) {
    return { ...firstFailure, ms, body, bytes: jsonBytes(body), targets };
  }
  return {
    ...firstFailure,
    ms,
    bytes: jsonBytes(body),
    ok: false,
    outcome: 'partial',
    body,
    targets,
  };
}

/**
 * All or nothing (#224): send the targets `skip` doesn't skip as one change
 * set and map the host's results back per target:
 *   • every request succeeded → 204, each sent target `done`.
 *   • a request failed        → that request's status and error; the
 *                               target it belongs to is `failed`, every
 *                               other sent target `rolled-back`. When the
 *                               host can't tie the failure to a request (no
 *                               Content-ID), they're all `rolled-back`.
 *   • the host call threw     → its error; the sent targets `rolled-back`
 *                               (a change set applies whole or not at all).
 *   • a request has no result → treated like a failure nobody can tie to a
 *                               request: nothing is reported as done.
 * Never `partial`: nothing is applied unless everything is. More than
 * MAX_CHANGE_SET requests aren't sent: Dataverse and PPTB refuse them.
 */
async function runChangeSet(
  targetIds: string[],
  skip: (id: string) => boolean,
  request: (id: string) => DataverseAPI.BatchRequest,
  t0: number,
  /** The headers each request carries, to report a declined consent prompt. */
  sentHeaders?: Record<string, string>,
): Promise<ExecResult> {
  const sent = new Map<string, number>(); // contentId → index in targetIds
  const requests: DataverseAPI.BatchRequest[] = [];
  targetIds.forEach((id, i) => {
    if (skip(id)) return;
    const contentId = String(requests.length + 1);
    sent.set(contentId, i);
    requests.push({ ...request(id), contentId });
  });
  const sentAt = new Set(sent.values());
  const results = (failedAt: number | null, state: 'done' | 'rolled-back') =>
    targetIds.map(
      (targetId, i): RelateTargetResult =>
        !sentAt.has(i)
          ? { targetId, state: 'skipped' }
          : { targetId, state: i === failedAt ? 'failed' : state },
    );
  const elapsed = () => Math.round(performance.now() - t0);
  if (requests.length === 0) {
    const targets = results(null, 'done');
    return { ...ok(204, { targets }, elapsed()), targets };
  }
  if (requests.length > MAX_CHANGE_SET) {
    return mapError(
      {
        statusCode: 400,
        message: `Not sent: a change set holds at most ${MAX_CHANGE_SET} requests, and this one has ${requests.length}. Remove targets or turn off All or nothing.`,
      },
      elapsed(),
    );
  }
  const failed = (f: ExecResult, failedAt: number | null): ExecResult => {
    const fError = (f.body as { error: { code?: string; message: string } }).error;
    const targets = results(failedAt, 'rolled-back');
    const t = failedAt === null ? undefined : targets[failedAt];
    if (t) Object.assign(t, { status: f.status, statusText: f.statusText, error: fError });
    const body = { error: fError, targets };
    return { ...f, body, bytes: jsonBytes(body), targets, changeSet: true };
  };

  let answer: DataverseAPI.BatchResult[];
  try {
    answer = await dvHost.executeTransaction(requests);
  } catch (e) {
    const f = mapError(e, elapsed(), sentHeaders);
    const code = (f.body as { error?: { code?: string } } | null)?.error?.code;
    if (e instanceof HostNotAvailableError || code === HEADER_CONSENT_DECLINED_CODE) return f;
    return failed(f, null);
  }

  const ms = elapsed();
  const bad = answer.find((r) => r.status >= 400);
  if (!bad) {
    // Every request needs its own success, or nothing is claimed as done.
    const answered = new Set(answer.map((r) => r.contentId));
    const missing =
      answer.length < requests.length || requests.some((r) => !answered.has(r.contentId));
    if (missing) {
      return failed(
        failure(
          0,
          {
            message: `Power Platform ToolBox returned ${answer.length} result(s) for the ${requests.length} requests in the change set, so DRS can't tell whether it was applied. Check the links before you Execute again.`,
          },
          ms,
        ),
        null,
      );
    }
    const targets = results(null, 'done');
    return { ...ok(204, { targets }, ms), targets, changeSet: true };
  }
  const reported = (bad.body as { error?: { code?: string; message?: string } } | null)?.error;
  const error = {
    code: reported?.code,
    message: reported?.message || bad.statusText || `HTTP ${bad.status}`,
  };
  const failedAt = bad.contentId !== undefined ? (sent.get(bad.contentId) ?? null) : null;
  return failed(failure(bad.status, error, ms, bad.statusText || undefined), failedAt);
}

/** Dataverse (and PPTB) take at most this many requests in one `$batch`. */
export const MAX_CHANGE_SET = 1000;

export async function executeAssociate(
  s: AssociateState,
  composed?: Record<string, string>,
): Promise<ExecResult> {
  const dropped = refuseHeaderProblems(composed);
  if (dropped) return dropped;
  const sourceId = s.sourceId;
  const navProperty = s.navProperty;
  if (!sourceId || !navProperty) {
    return mapError({ statusCode: 400, message: 'Pick a source record + navigation property.' }, 0);
  }
  const refused = refuseUrlParts(
    [['Source record id', sourceId], ...s.targets.map((id) => ['Target record id', id] as const)],
    [['Navigation property', navProperty]],
  );
  if (refused) return refused;
  // Resolve cardinality so we pick the right PPTB host method:
  //   • Single-valued (N:1) → PATCH @odata.bind via dvHost.update
  //                           PPTB doesn't expose PUT $ref and the docs-
  //                           preferred shape is PATCH anyway.
  //   • Collection-valued    → POST $ref per target via dvHost.associate
  const tbl = metadata.peekTable(s.table) ?? (await metadata.getTable(s.table));
  const nav = tbl?.navigationProperties.find((n) => n.name === navProperty);
  // The requests name the target's entity set: a saved or imported request
  // (#230 follow-up) can run before anything loaded that table.
  if (nav && !metadata.peekTable(nav.targetEntity))
    await metadata.getTable(nav.targetEntity).catch(() => undefined);
  const reqs = buildAssociateRequests(s);
  // Impersonation and bypass headers (#109).
  const relate = allowedHeaders('relate', composed);
  if (reqs.length === 0)
    return mapError({ statusCode: 400, message: 'Pick at least one target.' }, 0);

  const singleValued = nav?.cardinality === 'ManyToOne';
  const relatedEntity = nav?.targetEntity ?? '';

  const t0 = performance.now();
  if (singleValued) {
    // reqs has exactly one entry per buildAssociateRequests's single-
    // valued branch. Body shape: `{ "<nav>@odata.bind": "<set>(<id>)" }`.
    // Must not create the source record when its id is wrong (#254).
    const r = reqs[0];
    const res = await patchExistingRecord(s.table, sourceId, r.body, relate);
    if (isExecResult(res)) return res;
    return ok(204, null, res.ms);
  }
  // Per-target POST $ref. PPTB's .associate takes the GUID and emits the
  // right URL + body internally. Targets that are already linked are
  // skipped, so re-running after a partial failure only sends the rest (an
  // N:N re-associate would otherwise fail on the duplicate link).
  const ids = reqs.map((r) => r.targetId);
  let linked: Set<string> | null;
  try {
    linked = await linkedTargets(s.table, sourceId, navProperty, relatedEntity, ids);
  } catch (e) {
    return mapError(e, Math.round(performance.now() - t0));
  }
  const wire = sendable(relate);
  const skip = (id: string) => !!linked?.has(id.toLowerCase());
  if (relateAsChangeSet(s.allOrNothing, ids.length)) {
    // The same POST $ref the Code tab shows, absolute @odata.id included;
    // the headers go on each request in the change set.
    const byId = new Map(reqs.map((r) => [r.targetId, r]));
    return runChangeSet(ids, skip, (id) => changeSetRequest(byId.get(id)!, wire), t0, wire);
  }
  return runPerTarget(
    ids,
    skip,
    (id) => dvHost.associate(s.table, sourceId, navProperty, relatedEntity, id, wire),
    t0,
    wire,
  );
}

/** One relate request as a change-set request: URL relative to the API base. */
function changeSetRequest(
  r: { method: string; relativeNoBase: string; body?: Record<string, unknown> },
  headers?: Record<string, string>,
): DataverseAPI.BatchRequest {
  const req: DataverseAPI.BatchRequest = {
    method: r.method as DataverseAPI.BatchRequest['method'],
    url: r.relativeNoBase.replace(/^\//, ''),
  };
  if (headers && Object.keys(headers).length > 0) req.headers = { ...headers };
  if (r.body !== undefined) req.body = r.body;
  return req;
}

export async function executeDisassociate(
  s: DisassociateState,
  composed?: Record<string, string>,
): Promise<ExecResult> {
  const dropped = refuseHeaderProblems(composed);
  if (dropped) return dropped;
  // Cache narrowed locals — TS doesn't carry the null-check through closure
  // scope into the loop body otherwise.
  const sourceId = s.sourceId;
  const navProperty = s.navProperty;
  if (!sourceId || !navProperty) {
    return mapError({ statusCode: 400, message: 'Pick a source record + navigation property.' }, 0);
  }
  const refused = refuseUrlParts(
    [['Source record id', sourceId], ...s.targetIds.map((id) => ['Target record id', id] as const)],
    [['Navigation property', navProperty]],
  );
  if (refused) return refused;
  const reqs = buildDisassociateRequests(s);
  // Impersonation and bypass headers (#109).
  const relate = allowedHeaders('relate', composed);
  if (reqs.length === 0)
    return mapError({ statusCode: 400, message: 'Pick at least one target.' }, 0);

  const t0 = performance.now();
  const patch = reqs.find((r) => r.method === 'PATCH');
  if (patch) {
    // Single-valued → PATCH /<source>(<id>) with { "<nav>@odata.bind": null }.
    // Routes through dvHost.update which accepts arbitrary body shapes
    // (including null values). Replaces the old "silently skip" branch
    // that did nothing because PPTB's .disassociate requires a target id.
    // Must not create the source record when its id is wrong (#254).
    const res = await patchExistingRecord(s.table, sourceId, patch.body ?? {}, relate);
    if (isExecResult(res)) return res;
    return ok(204, null, res.ms);
  }
  // Collection-valued → DELETE per target via PPTB's .disassociate. Every
  // target's DELETE is sent: unlike Associate there's no "already in that
  // state" pre-check, because the check's GET only returns related rows the
  // caller can read at their privilege depth — a linked row outside that
  // scope would look unlinked and its DELETE would never be sent. Dataverse
  // has no documented error code for "this row isn't linked", so a failed
  // DELETE is reported as the failure Dataverse returned.
  const ids = reqs.map((r) => r.targetId).filter((id): id is string => !!id);
  const wire = sendable(relate);
  if (relateAsChangeSet(s.allOrNothing, ids.length)) {
    const byId = new Map(reqs.map((r) => [r.targetId, r]));
    return runChangeSet(
      ids,
      () => false,
      (id) => changeSetRequest(byId.get(id)!, wire),
      t0,
      wire,
    );
  }
  return runPerTarget(
    ids,
    () => false,
    (id) => dvHost.disassociate(s.table, sourceId, navProperty, id, wire),
    t0,
    wire,
  );
}

// ── Execute group ────────────────────────────────────────────────────────

export async function executeAction(
  s: ExecuteActionState,
  headers?: Record<string, string>,
  target?: ConnectionTarget,
): Promise<ExecResult> {
  const dropped = refuseHeaderProblems(headers);
  if (dropped) return dropped;
  if (!s.actionName) return mapError({ statusCode: 400, message: 'Pick an action.' }, 0);
  const action = await actions.find(s.actionName);
  if (!action) return mapError({ statusCode: 404, message: `Unknown action ${s.actionName}` }, 0);

  const params = buildExecuteActionBody(s);
  // Resolve binding from the action CSDL — the source state only stores the
  // record id; the entity name lives on action.binding.entityType. The host
  // maps the three binding shapes as (#55):
  //   entityName + entityId → POST /<set>(<id>)/Microsoft.Dynamics.CRM.<op>
  //   entityName only       → POST /<set>/Microsoft.Dynamics.CRM.<op>  (collection)
  //   neither               → POST /<op>                               (unbound)
  // Collection-bound actions used to fall through to the unbound form.
  const boundEntity = action.binding.kind === 'unbound' ? undefined : action.binding.entityType;
  let boundEntityId: string | undefined;
  if (action.binding.kind === 'entity') {
    if (!s.boundRecordId) {
      return mapError(
        { statusCode: 400, message: `Action '${action.name}' is bound — pick a source record.` },
        0,
      );
    }
    const refused = refuseUrlParts([['Bound record id', s.boundRecordId]]);
    if (refused) return refused;
    boundEntityId = s.boundRecordId;
  }

  // The Headers pane's rows (impersonation, bypass, …) go out too (#266).
  const sent = sendable(headers);
  const res = await timed(
    () =>
      dvHost.execute(
        {
          operationName: s.actionName!,
          operationType: 'action',
          entityName: boundEntity,
          entityId: boundEntityId,
          parameters: params,
        },
        sent,
        ...on(target),
      ),
    sent,
  );
  if (isExecResult(res)) return res;
  return ok(200, res.value, res.ms);
}

export async function executeFunction(
  s: ExecuteFunctionState,
  composed?: Record<string, string>,
  target?: ConnectionTarget,
): Promise<ExecResult> {
  const dropped = refuseHeaderProblems(composed);
  if (dropped) return dropped;
  if (!s.functionName) return mapError({ statusCode: 400, message: 'Pick a function.' }, 0);
  const action = await actions.find(s.functionName);
  if (!action)
    return mapError({ statusCode: 404, message: `Unknown function ${s.functionName}` }, 0);
  if (action.binding.kind === 'entity' && !s.boundRecordId) {
    return mapError(
      { statusCode: 400, message: `Function '${action.name}' is bound — pick a source record.` },
      0,
    );
  }
  if (action.binding.kind === 'entity') {
    const refused = refuseUrlParts([['Bound record id', s.boundRecordId]]);
    if (refused) return refused;
  }
  const badParam = invalidFunctionParamReason(action.parameters, s.paramValues);
  if (badParam) return mapError({ statusCode: 400, message: `Not sent: ${badParam}` }, 0);
  // Bound functions need the table's real entity set name for the URL; make
  // sure its metadata is in the registry the builder reads from.
  if (action.binding.kind !== 'unbound') {
    await metadata.getTable(action.binding.entityType);
  }

  // Send the exact URL the builder shows (#55). The host's execute() would
  // re-encode the raw editor values itself — EntityReference objects and
  // numeric enums came out differently from the URL bar, it ignored the
  // parameter-alias toggle, and it guesses the entity set name by
  // pluralizing. A function call is a plain GET, so route the builder's
  // path through queryData instead: one source of truth for preview, Code
  // tab and execution.
  const path = buildExecuteFunctionWirePath(s);
  if (!path) {
    return mapError(
      {
        statusCode: 400,
        message:
          action.binding.kind === 'unbound'
            ? `Couldn't build the URL for function '${action.name}'.`
            : `Couldn't resolve the entity set for '${action.binding.entityType}' — ` +
              `table metadata isn't available.`,
      },
      0,
    );
  }
  // Impersonation headers only (#109).
  const headers = sendable(allowedHeaders('impersonation', composed));
  const res = await timed(() => dvHost.queryData(path, headers, ...on(target)), headers);
  if (isExecResult(res)) return res;
  return ok(200, res.value, res.ms);
}

export async function executeWorkflow(
  s: ExecuteWorkflowState,
  headers?: Record<string, string>,
  target?: ConnectionTarget,
): Promise<ExecResult> {
  const dropped = refuseHeaderProblems(headers);
  if (dropped) return dropped;
  if (!s.workflowId || !s.entityId) {
    return mapError({ statusCode: 400, message: 'Pick a workflow and a record.' }, 0);
  }
  const refused = refuseUrlParts([
    ['Workflow id', s.workflowId],
    ['Record id', s.entityId],
  ]);
  if (refused) return refused;
  // POST /workflows(<wf-id>)/Microsoft.Dynamics.CRM.ExecuteWorkflow
  // body: { EntityId: '<target-guid>' }
  const sent = sendable(headers);
  const res = await timed(
    () =>
      dvHost.execute(
        {
          operationName: 'ExecuteWorkflow',
          operationType: 'action',
          entityName: 'workflow',
          entityId: s.workflowId!,
          parameters: { EntityId: s.entityId },
        },
        sent,
        ...on(target),
      ),
    sent,
  );
  if (isExecResult(res)) return res;
  return ok(204, res.value, res.ms);
}

// ── Binary group ─────────────────────────────────────────────────────────

export async function executeManageFile(_s: ManageFileState): Promise<ExecResult> {
  return hostNotSupported('Manage File (chunked upload/download)', 0);
}

export async function executeManageImage(_s: ManageImageState): Promise<ExecResult> {
  return hostNotSupported('Manage Image (chunked upload/download)', 0);
}

export async function executeManageAttachment(_s: ManageAttachmentState): Promise<ExecResult> {
  return hostNotSupported('Manage Attachment/Annotation (chunked upload/download)', 0);
}

// ── Unexpected failures ──────────────────────────────────────────────────

/**
 * Result for an exception thrown while running a request (outside `timed`,
 * e.g. a `$metadata` fetch failing inside `actions.find`). `runtime` routes
 * every throw through this so a mode's Execute always gets a result back
 * and its spinner clears (#102).
 */
export function execFailure(err: unknown, ms: number): ExecResult {
  return mapError(err, ms);
}
