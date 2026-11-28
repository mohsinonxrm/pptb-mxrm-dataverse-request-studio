// Environment variables for `{{name}}` placeholders (#227).
//
// One list per org, keyed like the rest of the per-org state by the
// lowercased environment host (`useActiveOrg`), so switching connection
// switches the values a request resolves to. Stored in the ToolBox settings
// store under its own key, never in localStorage, mode state, saved requests
// or run history: that's what keeps a secret's value out of them.
//
// Like SettingsProvider, nothing is written back until the stored value was
// read, so a failed read can't replace it with an empty list. Standalone (no
// toolboxAPI), the list lives in memory.
//
// Outside the provider (most unit tests) the hooks see no variables and a
// no-op setter, so a mode renders exactly as before.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { settingsKey } from '../state/displaySettings';
import { useActiveOrg } from './activeOrg';
import { ModeIdContext } from '../primitives/FirstStep';
import { useRequestVariables } from '../state/requestScopedVariables';
import {
  newReport,
  resolveDeep,
  variableMap,
  VARIABLE_NAME,
  type RequestVariable,
  type VariableMap,
} from '../engine/variables';

export const VARIABLES_KEY = settingsKey('variables');

/** What's stored: one list per org. */
export interface StoredVariables {
  version: 1;
  byOrg: Record<string, RequestVariable[]>;
}

const EMPTY: StoredVariables = { version: 1, byOrg: {} };

/** Read a stored value defensively: anything malformed is dropped. */
export function parseStoredVariables(raw: unknown): StoredVariables {
  if (!raw || typeof raw !== 'object') return EMPTY;
  const byOrg = (raw as { byOrg?: unknown }).byOrg;
  if (!byOrg || typeof byOrg !== 'object') return EMPTY;
  const out: Record<string, RequestVariable[]> = {};
  for (const [org, list] of Object.entries(byOrg as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const vars = list
      .filter(
        (v): v is RequestVariable =>
          !!v &&
          typeof v === 'object' &&
          typeof (v as RequestVariable).name === 'string' &&
          typeof (v as RequestVariable).value === 'string',
      )
      .map((v) => ({ name: v.name, value: v.value, ...(v.secret ? { secret: true } : {}) }));
    if (vars.length) out[org] = vars;
  }
  return { version: 1, byOrg: out };
}

interface VariablesCtx {
  /** The active org's variables, in the order they were added. */
  variables: RequestVariable[];
  /** Replace the active org's list. */
  setVariables: (next: RequestVariable[]) => void;
  map: VariableMap;
  /** The org the list belongs to ('' with no connection). */
  org: string;
  /** Opens the Variables dialog (set by whoever hosts it). */
  openDialog: () => void;
  setOpenDialog: (fn: () => void) => void;
}

const NONE: VariablesCtx = {
  variables: [],
  setVariables: () => {},
  map: new Map(),
  org: '',
  openDialog: () => {},
  setOpenDialog: () => {},
};

const Ctx = createContext<VariablesCtx>(NONE);

function persist(next: StoredVariables) {
  if (typeof window !== 'undefined' && window.toolboxAPI?.settings?.set) {
    window.toolboxAPI.settings.set(VARIABLES_KEY, next).catch((err: unknown) => {
      console.warn('Failed to save variables to toolboxAPI:', err);
    });
  }
}

export function VariablesProvider({ children }: { children: ReactNode }) {
  const org = useActiveOrg();
  const [stored, setStored] = useState<StoredVariables>(EMPTY);
  const storedRef = useRef(stored);
  storedRef.current = stored;
  const loadedRef = useRef(false);
  // Changes made before the read finished, laid over what it returns.
  const pendingRef = useRef<{ org: string; list: RequestVariable[] }[]>([]);
  const openRef = useRef<() => void>(() => {});

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const get = typeof window !== 'undefined' ? window.toolboxAPI?.settings?.get : undefined;
        const raw = get ? await get(VARIABLES_KEY) : undefined;
        if (!alive) return;
        let next = parseStoredVariables(raw);
        const pending = pendingRef.current;
        pendingRef.current = [];
        for (const p of pending) next = { version: 1, byOrg: { ...next.byOrg, [p.org]: p.list } };
        loadedRef.current = true;
        setStored(next);
        if (pending.length) persist(next);
      } catch (err) {
        console.warn('Failed to load variables from toolboxAPI:', err);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const setVariables = useCallback(
    (list: RequestVariable[]) => {
      const byOrg = { ...storedRef.current.byOrg };
      if (list.length) byOrg[org] = list;
      else delete byOrg[org];
      const next: StoredVariables = { version: 1, byOrg };
      storedRef.current = next;
      setStored(next);
      if (loadedRef.current) persist(next);
      else pendingRef.current.push({ org, list });
    },
    [org],
  );

  const variables = useMemo(() => stored.byOrg[org] ?? [], [stored, org]);
  const map = useMemo(() => variableMap(variables), [variables]);
  const value = useMemo<VariablesCtx>(
    () => ({
      variables,
      setVariables,
      map,
      org,
      openDialog: () => openRef.current(),
      setOpenDialog: (fn) => {
        openRef.current = fn;
      },
    }),
    [variables, setVariables, map, org],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useVariables(): VariablesCtx {
  return useContext(Ctx);
}

/** What a mode's request uses, for the URL bar (#227). */
export interface VariableUse {
  /** Names the request uses that are defined, in first-seen order. */
  used: string[];
  /** Names the request uses that aren't defined: Execute is blocked. */
  unknown: string[];
}

export interface ResolvedState<T> extends VariableUse {
  /** Every placeholder resolved: validate and execute with this. */
  sent: T;
  /** Secrets kept as `{{name}}`: build the URL bar and Code tab from this. */
  shown: T;
}

/**
 * Resolve a mode's state (#227). `jsonFields` names the properties holding
 * JSON text (a raw body), which resolve with JSON escaping. With no
 * placeholders, `sent` and `shown` are `state` itself.
 */
export function useResolvedState<T>(
  state: T,
  jsonFields: readonly string[] = DEFAULT_JSON_FIELDS,
): ResolvedState<T> {
  const map = useEffectiveVariableMap();
  return useMemo(() => resolveState(state, map, jsonFields), [state, map, jsonFields]);
}

/**
 * The variables a request in the current mode resolves with (#227 PR 3): the
 * environment's, overridden by the request's own (saved with the request,
 * never secret).
 */
export function useEffectiveVariableMap(): VariableMap {
  const { map: env } = useVariables();
  const modeId = useContext(ModeIdContext);
  const own = useRequestVariables(modeId);
  return useMemo(() => mergeVariables(env, own), [env, own]);
}

/** `env` with `own` laid over it: a request variable wins, and isn't secret. */
export function mergeVariables(env: VariableMap, own: readonly RequestVariable[]): VariableMap {
  if (own.length === 0) return env;
  const m = new Map(env);
  for (const v of variableMap(own).values()) m.set(v.name, { name: v.name, value: v.value });
  return m;
}

const DEFAULT_JSON_FIELDS = ['rawBody'] as const;

/** The pure part of `useResolvedState`. */
export function resolveState<T>(
  state: T,
  map: VariableMap,
  jsonFields: readonly string[] = DEFAULT_JSON_FIELDS,
): ResolvedState<T> {
  const report = newReport();
  const sent = resolveDeep(state, map, { jsonFields }, report);
  const anySecret = report.used.some((n) => map.get(n)?.secret);
  const shown = anySecret ? resolveDeep(state, map, { jsonFields, keepSecrets: true }) : sent;
  return { sent, shown, used: report.used, unknown: report.unknown };
}

/** A problem with a variable's name, or null. `others` are the rest of the list. */
export function variableNameProblem(
  name: string,
  others: readonly RequestVariable[],
): string | null {
  if (!name) return 'Give it a name.';
  if (!VARIABLE_NAME.test(name))
    return 'Start with a letter or _, then use letters, digits, _, . or -.';
  if (others.some((v) => v.name === name)) return 'Another variable has this name.';
  return null;
}

/** A fixed list, for tests: no storage. */
export function StaticVariablesProvider({
  variables,
  children,
}: {
  variables: RequestVariable[];
  children: ReactNode;
}) {
  const map = useMemo(() => variableMap(variables), [variables]);
  const value = useMemo<VariablesCtx>(
    () => ({ ...NONE, variables, map, org: 'test.crm.dynamics.com' }),
    [variables, map],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
