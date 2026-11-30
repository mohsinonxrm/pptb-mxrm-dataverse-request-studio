// Power Platform ToolBox (PPTB) integration bridge.
//
// PPTB exposes two preload-injected globals (typed via `@pptb/types`):
//
//   window.toolboxAPI    — host services (theme, active connection, event bus,
//                          file system, settings, terminal, events, utils,
//                          notifications)
//   window.dataverseAPI  — Dataverse operations (queryData, fetchXmlQuery,
//                          create/retrieve/update/delete, execute,
//                          associate/disassociate, metadata family, solution
//                          deploy, batch create/update)
//
// Detection: `@pptb/types` declares these globals as non-optional on `Window`,
// so we use `typeof === 'undefined'` (not `!!`) because the latter is always-
// true under the official types — but the runtime value is genuinely absent
// when the studio runs standalone in a regular browser tab.
//
// This bridge owns:
//   - `isEmbedded()`         — whether we have a PPTB host
//   - `getSession()`         — current { embedded, connected, theme, env… }
//   - `subscribe(listener)`  — fires on initial mount + every host event
//
// Nothing else in the codebase touches `window.toolboxAPI` / `window.dataverseAPI`
// directly — go through this module.

// Pull in the global `Window.toolboxAPI` / `Window.dataverseAPI` augmentations
// from @pptb/types. We use a triple-slash type reference (NOT a side-effect
// `import '@pptb/types'`) because the package ships .d.ts only — Vite's bundler
// would otherwise try to resolve `./dataverseAPI` as a runtime module and fail
// at build time. The reference triggers the type augmentation at compile time
// without emitting any runtime import.
/// <reference types="@pptb/types" />

import { toBatchUrl } from './batchUrl';
import { isImpersonationHeader } from '../engine/requestHeaderPolicy';

export interface HostSession {
  /** True when running inside PPTB (window.toolboxAPI is present). */
  embedded: boolean;
  /** True when the host has an active Dataverse connection. */
  connected: boolean;
  /** Current theme — pushed by host via getCurrentTheme() + settings:updated event. */
  theme: 'light' | 'dark';
  /** The active environment URL (e.g. "https://contoso.crm.dynamics.com"). Empty in standalone. */
  environmentUrl: string;
  /** Environment label from the host — "Dev" / "Test" / "UAT" / "Production" or empty. */
  environment: string;
  /** The connection's name in ToolBox (e.g. "Contoso Prod"), or empty. Shown in write confirmations (#241). */
  connectionName: string;
  /**
   * True once the initial host handshake (theme + active connection) has
   * resolved. Always true standalone. Lets consumers tell "still connecting"
   * apart from "no connection".
   */
  handshakeDone: boolean;
  /**
   * The second connection picked in ToolBox (#231), or null: Run on both
   * connections sends the request to it too.
   */
  secondary: SecondaryConnection | null;
}

/** The tool's second connection (#231). */
export interface SecondaryConnection {
  name: string;
  url: string;
  /** "Dev" / "Test" / "UAT" / "Production", or empty. */
  environment: string;
}

/** Which connection a call goes to (#231). Omitted: the primary. */
export type ConnectionTarget = 'primary' | 'secondary';

type Listener = (session: HostSession) => void;

// ──────────────────────────────────────────────────────────────
// Detection
// ──────────────────────────────────────────────────────────────
function detectEmbedded(): boolean {
  return typeof window !== 'undefined' && !!window.toolboxAPI;
}
const EMBEDDED = detectEmbedded();

// ──────────────────────────────────────────────────────────────
// Mutable session + subscribers
// ──────────────────────────────────────────────────────────────
let session: HostSession = {
  embedded: EMBEDDED,
  connected: false,
  theme: readBootTheme(),
  environmentUrl: '',
  environment: '',
  connectionName: '',
  handshakeDone: !EMBEDDED,
  secondary: null,
};

function readBootTheme(): 'light' | 'dark' {
  // Used both standalone (where index.html may set ?theme=dark for iframe demos)
  // and during the very first paint inside PPTB before getCurrentTheme() resolves.
  if (typeof window === 'undefined') return 'light';
  const p = new URLSearchParams(window.location.search).get('theme');
  return p === 'dark' ? 'dark' : 'light';
}

const listeners = new Set<Listener>();

function emit(next: HostSession) {
  session = next;
  for (const l of listeners) {
    try {
      l(session);
    } catch (e) {
      console.error('[pptbBridge] listener threw', e);
    }
  }
}

// ──────────────────────────────────────────────────────────────
// Initial fetch + event subscription (only in embedded mode)
// ──────────────────────────────────────────────────────────────
async function fetchInitialTheme(
  api: NonNullable<Window['toolboxAPI']>,
): Promise<'light' | 'dark'> {
  try {
    const t = await api.utils?.getCurrentTheme?.();
    return String(t ?? 'light').toLowerCase() === 'dark' ? 'dark' : 'light';
  } catch (e) {
    console.warn('[pptbBridge] getCurrentTheme failed', e);
    return 'light';
  }
}

interface ConnectionSnapshot {
  connected: boolean;
  environmentUrl: string;
  environment: string;
  connectionName: string;
}

/**
 * Id of the connection the last successful `getActiveConnection` returned
 * (null when none / not yet known). Used to tell whether a
 * `connection:deleted` event concerns the connection this tool is bound to.
 */
let activeConnectionId: string | null = null;

/**
 * Connection reads are numbered in the order they're issued (#281). ToolBox
 * can bind the connection while the startup read is in flight and announce
 * it with `connection:updated`, so answers can land out of order:
 *   - the newest read applies;
 *   - an older read applies only when it found a connection and nothing
 *     newer has been applied yet (the newer read may still fail);
 * so a stale "not connected" never replaces a connection or flashes the
 * no-connection error.
 */
let connectionReads = 0;
let appliedRead = 0;

/**
 * Read the tool's active connection. Resolves to `null` when the host call
 * FAILED (timeout, IPC error, a hiccup mid token-refresh) — distinct from a
 * successful "no connection" answer — so callers can keep the last known
 * session instead of reporting a disconnect that never happened.
 */
async function fetchActiveConnection(
  api: NonNullable<Window['toolboxAPI']>,
): Promise<(ConnectionSnapshot & { id: string | null }) | null> {
  try {
    const c = await api.connections?.getActiveConnection?.();
    if (!c) {
      return {
        connected: false,
        environmentUrl: '',
        environment: '',
        connectionName: '',
        id: null,
      };
    }
    return {
      connected: true,
      environmentUrl: c.url ?? '',
      environment: c.environment ?? '',
      connectionName: c.name ?? '',
      id: typeof c.id === 'string' && c.id ? c.id : null,
    };
  } catch (e) {
    console.warn('[pptbBridge] getActiveConnection failed', e);
    return null;
  }
}

/**
 * Read the tool's second connection (#231). `undefined` when the call failed
 * (keep what's known), `null` when there's none.
 */
async function fetchSecondaryConnection(
  api: NonNullable<Window['toolboxAPI']>,
): Promise<SecondaryConnection | null | undefined> {
  const get = api.connections?.getConnection;
  if (!get) return null; // A ToolBox without multi-connection support.
  try {
    const c = await get('secondary');
    if (!c) return null;
    return { name: c.name ?? '', url: c.url ?? '', environment: c.environment ?? '' };
  } catch (e) {
    console.warn('[pptbBridge] getConnection(secondary) failed', e);
    return undefined;
  }
}

/** The `id` carried by a `connection:deleted` payload (`{ id }` in PPTB 1.2.7), if any. */
function deletedConnectionId(data: unknown): string | null {
  if (data && typeof data === 'object' && 'id' in data) {
    const id = (data as { id: unknown }).id;
    if (typeof id === 'string' && id) return id;
  }
  return null;
}

function hookEvents(api: NonNullable<Window['toolboxAPI']>): void {
  if (!api.events?.on) {
    console.warn('[pptbBridge] toolboxAPI.events.on missing — running without live updates');
    return;
  }

  // Per @pptb/types: events.on takes `(event: any, payload: ToolBoxEventPayload) => void`.
  // The first arg is the raw IPC event we don't read; the second is the typed payload.
  const handler = (_e: unknown, payload: ToolBoxAPI.ToolBoxEventPayload) => {
    if (!payload || typeof payload.event !== 'string') return;
    switch (payload.event) {
      case 'settings:updated': {
        // The settings panel changed something. Theme is the most common —
        // payload.data.theme is set when theme changed. Otherwise refetch.
        if (payload.data && typeof payload.data === 'object' && 'theme' in payload.data) {
          const t = String((payload.data as { theme: string }).theme ?? '').toLowerCase();
          emit({ ...session, theme: t === 'dark' ? 'dark' : 'light' });
        } else {
          void refetchTheme(api);
        }
        break;
      }
      case 'connection:updated':
      case 'connection:created':
        void refetchConnection(api);
        break;
      case 'connection:deleted': {
        // PPTB forwards CONNECTION_DELETED to EVERY tool window and refuses
        // to delete a connection an open tool is bound to, so this event is
        // almost always about some other connection. Ignore it when the
        // deleted id is known and isn't ours; otherwise re-read the active
        // connection rather than assuming we lost it.
        const deletedId = deletedConnectionId(payload.data);
        if (deletedId && activeConnectionId && deletedId !== activeConnectionId) break;
        // Our own connection was deleted: if the re-read fails, treat it as gone.
        void refetchConnection(api, deletedId !== null && deletedId === activeConnectionId);
        break;
      }
    }
  };

  api.events.on(handler);
}

async function refetchTheme(api: NonNullable<Window['toolboxAPI']>): Promise<void> {
  const theme = await fetchInitialTheme(api);
  emit({ ...session, theme });
}
async function refetchConnection(
  api: NonNullable<Window['toolboxAPI']>,
  disconnectOnFailure = false,
): Promise<void> {
  const read = ++connectionReads;
  const [conn, second] = await Promise.all([
    fetchActiveConnection(api),
    fetchSecondaryConnection(api),
  ]);
  // A failed read of the second connection drops it (hiding Run on both)
  // rather than keep one ToolBox may no longer route 'secondary' to.
  // Nothing org-scoped hangs off it.
  const secondary = second ?? null;
  const newest = read === connectionReads;
  if (read < appliedRead) return; // a newer read already set the session
  // A failed read keeps the last known session: a transient host error (e.g.
  // during a token-refresh `connection:updated`) must not look like a
  // disconnect, which would wipe org-scoped state.
  if (!conn) {
    if (!newest) return;
    if (disconnectOnFailure) {
      appliedRead = read;
      activeConnectionId = null;
      emit({
        ...session,
        connected: false,
        environmentUrl: '',
        environment: '',
        connectionName: '',
        handshakeDone: true,
        secondary: null,
      });
      return;
    }
    console.warn('[pptbBridge] keeping the last known connection after a failed refetch');
    // No last-known session at startup: the tool is "not connected" until a
    // connection event or Retry re-reads it. The second connection was read
    // on its own, so it's applied all the same.
    emit({
      ...session,
      handshakeDone: true,
      secondary: session.connected ? secondary : null,
    });
    return;
  }
  if (!newest && !conn.connected) return; // a stale "not connected"
  appliedRead = read;
  const { id, ...snapshot } = conn;
  activeConnectionId = id;
  emit({
    ...session,
    ...snapshot,
    handshakeDone: true,
    secondary: snapshot.connected ? secondary : null,
  });
}

/**
 * Read the second connection now (#231), as ToolBox routes 'secondary' at
 * this moment, and update the session with it. Run on both reads it before
 * confirming and again before sending, so a slot changed in ToolBox
 * meanwhile can't receive a write the user didn't confirm. A failed read
 * gives null.
 */
export async function readSecondaryConnection(): Promise<SecondaryConnection | null> {
  if (!EMBEDDED || typeof window === 'undefined' || !window.toolboxAPI) return session.secondary;
  const next = session.connected
    ? ((await fetchSecondaryConnection(window.toolboxAPI)) ?? null)
    : null;
  if (JSON.stringify(next) !== JSON.stringify(session.secondary))
    emit({ ...session, secondary: next });
  return next;
}

/**
 * Re-read the active connection, e.g. from Retry on the "No active Dataverse
 * connection" error, in case ToolBox bound one we didn't hear about (#281).
 */
export function recheckConnection(): Promise<void> {
  if (!EMBEDDED || typeof window === 'undefined' || !window.toolboxAPI) return Promise.resolve();
  return refetchConnection(window.toolboxAPI);
}

// Kick off the handshake on module load.
if (EMBEDDED && typeof window !== 'undefined' && window.toolboxAPI) {
  const api = window.toolboxAPI;
  // Listen before the first read: ToolBox announces a connection it binds
  // to this tool with `connection:updated`, which can arrive while the
  // handshake below is still awaiting (#281).
  hookEvents(api);
  // Theme first (controls boot paint), applied at once so a settings change
  // during the connection read isn't overwritten; then the connection, which
  // ends the handshake (`handshakeDone`) when its answer, or a newer one, lands.
  void (async () => {
    emit({ ...session, theme: await fetchInitialTheme(api) });
    await refetchConnection(api);
  })();
}

// ──────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────
export const isEmbedded = (): boolean => EMBEDDED;
export const getSession = (): HostSession => session;

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  // Fire immediately so React effects get current state without a race.
  listener(session);
  return () => listeners.delete(listener);
}

// ════════════════════════════════════════════════════════════════════════
// Full host surface — typed wrappers over window.dataverseAPI / window.toolboxAPI
// ════════════════════════════════════════════════════════════════════════
//
// Every consumer in the studio goes through these helpers. They:
//   - throw `HostNotAvailableError` when called outside PPTB
//   - preserve the exact dataverseAPI argument order
//   - take an optional `headers` map on the write methods, `execute` and
//     `queryData`. PPTB forwards it as `additionalHeaders` (after the user
//     approves it in the host).

export class HostNotAvailableError extends Error {
  constructor(method: string) {
    super(`PPTB host method '${method}' is not available — running standalone.`);
    this.name = 'HostNotAvailableError';
  }
}

function dv(): DataverseAPI.API {
  if (!EMBEDDED || typeof window === 'undefined' || !window.dataverseAPI) {
    throw new HostNotAvailableError('window.dataverseAPI');
  }
  return window.dataverseAPI;
}

/**
 * The headers a dvHost call should pass as `additionalHeaders`. The user
 * approves them in a host prompt the first time; if they decline, the host
 * rejects the call without sending it. `undefined` when there's nothing to
 * send — the call then leaves the parameter off and never triggers the
 * consent prompt.
 */
function sendHeaders(
  headers?: DataverseAPI.AdditionalHeaders,
): DataverseAPI.AdditionalHeaders | undefined {
  if (!headers || Object.keys(headers).length === 0) return undefined;
  return headers;
}

/**
 * One request sent as the only part of a `$batch` (#225), for the shapes
 * ToolBox's typed calls can't send. The host sends the part as written and
 * returns its real status and response headers.
 */
export interface RawRequest {
  method: DataverseAPI.BatchMethod;
  /** Path relative to `/api/data/v9.2/`, e.g. `accounts(<id>)/name` (see `toBatchUrl`). */
  path: string;
  /** Sent verbatim on the part. Any entry raises the host's consent prompt (once per tool). */
  headers?: Record<string, string>;
  /** An object is sent as JSON, a string as is. No binary. */
  body?: unknown;
  /** Defaults to the primary connection. */
  connectionTarget?: DataverseAPI.ConnectionTarget;
}

/** What Dataverse answered to a `RawRequest`. */
export interface RawResponse {
  status: number;
  statusText?: string;
  /** The part's response headers, names lowercased (`etag`, `odata-entityid`, `location`, …). */
  headers: Record<string, string>;
  /** The outer `$batch` response's `x-ms-*` headers the host passes through, when present. */
  batchHeaders?: Record<string, string>;
  body?: unknown;
}

/** Header names lowercased; a repeated name's values joined with `, `, as the host does. */
function lowercaseHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    const key = name.toLowerCase();
    out[key] = key in out ? `${out[key]}, ${value}` : value;
  }
  return out;
}

function tb(): ToolBoxAPI.API {
  if (!EMBEDDED || typeof window === 'undefined' || !window.toolboxAPI) {
    throw new HostNotAvailableError('window.toolboxAPI');
  }
  return window.toolboxAPI;
}

// ── Dataverse host surface ───────────────────────────────────────────────
export const dvHost = {
  // CRUD
  // `target` (#231): the second connection for Run on both connections; the
  // primary when omitted, and then the call is made as before.
  create: (
    entity: string,
    body: Record<string, unknown>,
    headers?: DataverseAPI.AdditionalHeaders,
    target?: ConnectionTarget,
  ) => {
    const h = sendHeaders(headers);
    return h || target ? dv().create(entity, body, target, h) : dv().create(entity, body);
  },
  retrieve: (entity: string, id: string, columns?: string[]) => dv().retrieve(entity, id, columns),
  update: (
    entity: string,
    id: string,
    body: Record<string, unknown>,
    headers?: DataverseAPI.AdditionalHeaders,
  ) => {
    const h = sendHeaders(headers);
    return h ? dv().update(entity, id, body, undefined, h) : dv().update(entity, id, body);
  },
  delete: (entity: string, id: string, headers?: DataverseAPI.AdditionalHeaders) => {
    const h = sendHeaders(headers);
    return h ? dv().delete(entity, id, undefined, h) : dv().delete(entity, id);
  },

  // Batch
  createMultiple: (entity: string, records: Record<string, unknown>[]) =>
    dv().createMultiple(entity, records),
  updateMultiple: (entity: string, records: Record<string, unknown>[]) =>
    dv().updateMultiple(entity, records),

  // $batch (#9). `executeBatch` sends independent requests,
  // `executeTransaction` sends them as one change set. Per-request headers
  // and the outer `headers` go through the host's header consent prompt.
  executeBatch: (
    requests: DataverseAPI.BatchRequest[],
    headers?: DataverseAPI.AdditionalHeaders,
  ) =>
    headers && Object.keys(headers).length > 0
      ? dv().executeBatch(requests, undefined, headers)
      : dv().executeBatch(requests),
  executeTransaction: (
    requests: DataverseAPI.BatchRequest[],
    headers?: DataverseAPI.AdditionalHeaders,
  ) =>
    headers && Object.keys(headers).length > 0
      ? dv().executeTransaction(requests, undefined, headers)
      : dv().executeTransaction(requests),

  // One request as a one-part `$batch` (#225): for the shapes the typed
  // calls can't send, with the operation's real status and headers. The
  // request's headers go in the part, except impersonation: Dataverse runs
  // the whole `$batch` as its caller and ignores MSCRMCallerID or
  // CallerObjectId inside a part (checked live), so those go on the outer
  // request. Throws `BatchPathError` (from `toBatchUrl`) without calling
  // the host.
  rawRequest: async (req: RawRequest): Promise<RawResponse> => {
    const partHeaders: Record<string, string> = {};
    const outer: Record<string, string> = {};
    for (const [name, value] of Object.entries(req.headers ?? {}))
      (isImpersonationHeader(name) ? outer : partHeaders)[name] = value;
    const part: DataverseAPI.BatchRequest = {
      method: req.method,
      url: toBatchUrl(req.path),
      contentId: '1',
      ...(Object.keys(partHeaders).length > 0 ? { headers: partHeaders } : {}),
      ...(req.body !== undefined ? { body: req.body } : {}),
    };
    const [r] =
      Object.keys(outer).length > 0
        ? await dv().executeBatch([part], req.connectionTarget, outer)
        : await dv().executeBatch([part], req.connectionTarget);
    if (!r) throw new Error('Malformed Dataverse batch response: no operation result');
    return {
      status: r.status,
      ...(r.statusText !== undefined ? { statusText: r.statusText } : {}),
      headers: lowercaseHeaders(r.headers),
      ...(r.batchHeaders !== undefined ? { batchHeaders: lowercaseHeaders(r.batchHeaders) } : {}),
      ...(r.body !== undefined ? { body: r.body } : {}),
    };
  },

  // Queries. Headers carry the read's `Prefer` page size (#219).
  queryData: (
    odata: string,
    headers?: DataverseAPI.AdditionalHeaders,
    target?: ConnectionTarget,
  ) => {
    const h = sendHeaders(headers);
    return h || target ? dv().queryData(odata, target, h) : dv().queryData(odata);
  },
  fetchXmlQuery: (xml: string) => dv().fetchXmlQuery(xml),

  // Actions / Functions
  execute: (
    req: {
      operationName: string;
      operationType: 'action' | 'function';
      entityName?: string;
      entityId?: string;
      parameters?: Record<string, unknown>;
    },
    headers?: DataverseAPI.AdditionalHeaders,
    target?: ConnectionTarget,
  ) => {
    const h = sendHeaders(headers);
    return h || target ? dv().execute(req, target, h) : dv().execute(req);
  },

  // Relationships. Headers: impersonation and bypass (#109).
  associate: (
    primary: string,
    id: string,
    rel: string,
    target: string,
    targetId: string,
    headers?: DataverseAPI.AdditionalHeaders,
  ) => {
    const h = sendHeaders(headers);
    return h
      ? dv().associate(primary, id, rel, target, targetId, undefined, h)
      : dv().associate(primary, id, rel, target, targetId);
  },
  disassociate: (
    primary: string,
    id: string,
    rel: string,
    targetId: string,
    headers?: DataverseAPI.AdditionalHeaders,
  ) => {
    const h = sendHeaders(headers);
    return h
      ? dv().disassociate(primary, id, rel, targetId, undefined, h)
      : dv().disassociate(primary, id, rel, targetId);
  },

  // ── Metadata ────────────────────────────────────────────────────────
  // We expose three flavors:
  //   getEntity        — full entity metadata (used sparingly; can be heavy)
  //   getAllEntities   — list-only; for entity pickers
  //   getRelatedMeta   — type-safe path-based reader (Attributes / Keys / Relationships)
  //   queryData(meta)  — escape hatch for type-cast OData metadata queries
  //                      (e.g. PicklistAttributeMetadata + $expand=OptionSet)
  metadata: {
    getEntity: (logicalName: string, properties?: string[]) =>
      dv().getEntityMetadata(logicalName, true, properties),
    getAllEntities: (properties?: string[]) => dv().getAllEntitiesMetadata(properties),
    /**
     * Strongly-typed related metadata reader. The return type narrows to
     * either a single record or a collection based on the path shape per
     * @pptb/types' EntityRelatedMetadataResponse<P> type.
     */
    getRelated: <P extends DataverseAPI.EntityRelatedMetadataPath>(
      logicalName: string,
      path: P,
      properties?: string[],
    ) => dv().getEntityRelatedMetadata(logicalName, path, properties),
    /**
     * For type-cast OData queries that need $expand or $select-with-cast
     * (e.g. PicklistAttributeMetadata + OptionSet). Use sparingly — most
     * needs are covered by getRelated.
     */
    queryRaw: (odata: string) => dv().queryData(odata),
    getSolutions: (cols: string[]) => dv().getSolutions(cols),
    getEntitySetName: (logicalName: string) => dv().getEntitySetName(logicalName),
    /**
     * The full `$metadata` CSDL/EDMX document as raw XML. ~1-5 MB; cache it.
     * Used by `csdlProvider` to enumerate live actions/functions/custom APIs
     * with their typed parameter lists.
     */
    getCSDLDocument: () => dv().getCSDLDocument(),
  },
};

// ── ToolBox host surface ─────────────────────────────────────────────────
// File system, clipboard, notifications, persistent settings, terminal.
// Most callers only need fileSystem.saveFile + utils.copyToClipboard +
// settings.{get,set}.
export const tbHost = {
  fileSystem: {
    /** Native OS save dialog. `content` is `string | Buffer | Uint8Array`. */
    saveFile: (
      defaultPath: string,
      content: string | Uint8Array,
      filters?: ToolBoxAPI.FileDialogFilter[],
    ) => tb().fileSystem.saveFile(defaultPath, content, filters),
    readText: (path: string) => tb().fileSystem.readText(path),
    readBinary: (path: string) => tb().fileSystem.readBinary(path),
    exists: (path: string) => tb().fileSystem.exists(path),
    selectPath: (opts?: ToolBoxAPI.SelectPathOptions) => tb().fileSystem.selectPath(opts),
  },
  utils: {
    copyToClipboard: (text: string) => tb().utils.copyToClipboard(text),
    showNotification: (opts: ToolBoxAPI.NotificationOptions) => tb().utils.showNotification(opts),
  },
  settings: {
    /** Strongly-typed get. T is the caller's expected shape; falls back to undefined. */
    get: <T>(key: string) => tb().settings.get(key) as Promise<T | undefined>,
    set: <T>(key: string, value: T) => tb().settings.set(key, value),
    getAll: <T extends Record<string, unknown>>() => tb().settings.getAll() as Promise<T>,
  },
};

// ── Standalone-safe helpers ──────────────────────────────────────────────
// These work in both modes — when not embedded they fall back to browser
// equivalents. Callers should prefer these over the raw `tbHost.*` accessors
// when there's a sensible fallback.

/**
 * Copy text to the clipboard. Uses the host's clipboard API inside PPTB
 * (which goes through Electron's IPC and avoids the focus requirement that
 * navigator.clipboard sometimes hits in iframes), falls back to the browser
 * clipboard when standalone. Rejects when nothing could copy it (#242):
 * no clipboard at all used to resolve as if the text had been copied.
 * Buttons go through `copyText` in `shell/copy.tsx`, which reports both.
 */
export async function copyToClipboardSafe(text: string): Promise<void> {
  let hostError: unknown;
  if (EMBEDDED && typeof window !== 'undefined' && window.toolboxAPI) {
    try {
      await window.toolboxAPI.utils.copyToClipboard(text);
      return;
    } catch (e) {
      hostError = e;
      console.warn(
        '[pptbBridge] toolboxAPI.utils.copyToClipboard failed, falling back to navigator.clipboard',
        e,
      );
    }
  }
  // Inside ToolBox, its own error says more than the webview's refusal.
  const failure = (fallback: unknown) =>
    hostError === undefined
      ? fallback
      : hostError instanceof Error
        ? hostError
        : new Error(String(hostError));
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (e) {
      throw failure(e);
    }
  }
  throw failure(new Error('no clipboard is available'));
}

/**
 * Read text from the clipboard, or null when it can't be read. ToolBox has
 * no clipboard read, so this is the browser API, which the webview may
 * refuse (it needs focus and permission) (#242).
 */
export async function readClipboardText(): Promise<string | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) return null;
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
}

/**
 * Save bytes to a file. Uses the host's native save dialog inside PPTB,
 * falls back to a Blob + anchor download when standalone. Returns the
 * resolved path on PPTB, or `null` when the browser-fallback download is
 * triggered (the browser doesn't expose the chosen path).
 */
export async function saveFileSafe(
  defaultPath: string,
  content: string | Uint8Array,
  filters?: ToolBoxAPI.FileDialogFilter[],
): Promise<string | null> {
  if (EMBEDDED && typeof window !== 'undefined' && window.toolboxAPI) {
    try {
      return await window.toolboxAPI.fileSystem.saveFile(defaultPath, content, filters);
    } catch (e) {
      console.warn(
        '[pptbBridge] toolboxAPI.fileSystem.saveFile failed, falling back to browser download',
        e,
      );
    }
  }
  // Browser fallback — Blob + anchor download
  if (typeof document !== 'undefined') {
    const mimeFromExt = (path: string): string => {
      const ext = path.toLowerCase().split('.').pop() ?? '';
      switch (ext) {
        case 'xlsx':
          return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        case 'csv':
          return 'text/csv';
        case 'json':
          return 'application/json';
        case 'xml':
          return 'application/xml';
        case 'txt':
          return 'text/plain';
        default:
          return 'application/octet-stream';
      }
    };
    // Cast Uint8Array to BlobPart — BlobPart's typing is overly narrow in
    // some TS lib versions but accepts ArrayBufferView at runtime.
    const blob = new Blob([content as BlobPart], { type: mimeFromExt(defaultPath) });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultPath;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
  return null;
}
