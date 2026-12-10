// The collection runner (#267 part 2): run saved requests in order, with
// their tests, and report pass / fail.
//
// Each request is resolved just before it's sent: its `{{variables}}` come
// from the environment's, then its own, then whatever earlier requests in
// the run set with "Set a variable". It's then converted the way Batch
// converts a saved request (`convertSnapshot`) and sent as a one-part
// `$batch` (`dvHost.rawRequest`), so every response carries its real
// status, body and headers, and header tests work.
//
// The host calls are injected (`RunDeps`), so the run itself is testable.

import type { SavedModeId, SavedRequest } from '../../state/savedRequests';
import { refuseHeaderProblems, type ExecResult } from '../dataverseExecutor';
import { invalidUrlPartReason } from '../../primitives/urlParts';
import type { SnapshotConversion, RequestSnapshot } from '../batch/savedToBatch';
import { BATCHABLE_MODES } from '../batch/savedToBatch';
import { itemToWire, type WireRequest } from '../batch/batchModel';
import { resolveState, mergeVariables } from '../../host/requestVariables';
import { unknownVariablesMessage, variableMap, type RequestVariable } from '../variables';
import { runTests, tally, type TestOutcome } from '../tests/requestTests';

/** Modes that only read: a run of these never asks for a write confirmation. */
export const READ_MODES: ReadonlySet<SavedModeId> = new Set<SavedModeId>([
  'retrieve-multiple',
  'retrieve-single',
  'predefined-query',
  'exec-function',
]);

/** Whether the runner can send a mode's requests (the modes Batch converts). */
export const runnable = (modeId: SavedModeId) => BATCHABLE_MODES.has(modeId);

/** Saved requests that change data: what the run's confirmation counts. */
export const isWrite = (modeId: SavedModeId) => runnable(modeId) && !READ_MODES.has(modeId);

export type StepStatus = 'pass' | 'fail' | 'not-sent' | 'skipped';

export interface RunStep {
  entryId: string;
  name: string;
  modeId: SavedModeId;
  status: StepStatus;
  /** What was sent: the last part's method and path. */
  method?: string;
  path?: string;
  /** The last part's response (tests ran on it). */
  result?: ExecResult;
  /** Parts sent, for a request that converts to several (Disassociate). */
  parts?: number;
  outcomes: TestOutcome[];
  /** Why it wasn't sent, or was skipped, or the request failed. */
  message?: string;
  ms: number;
}

export interface RunReport {
  steps: RunStep[];
  /** The environment's variables after the run (with what the run set). */
  variables: RequestVariable[];
  stopped?: 'failure' | 'user' | 'connection';
  ms: number;
  /** The connection the run went to (set by the caller), for the report. */
  environment?: string;
}

export interface RunDeps {
  /** Batch's converter (loads the table metadata, then builds the parts). */
  convert: (snap: RequestSnapshot) => Promise<SnapshotConversion>;
  /** Send one part as a one-part `$batch`; never rejects. */
  send: (wire: WireRequest) => Promise<ExecResult>;
  /** The environment URL, for an associate's absolute `@odata.id`. */
  orgUrl: string;
  /** True once the connection changed since the run began: it stops. */
  connectionChanged: () => boolean;
}

export interface RunOptions {
  /** The environment's variables when the run starts. */
  variables: readonly RequestVariable[];
  stopOnFailure: boolean;
  /** Checked between requests: Stop. */
  shouldStop?: () => boolean;
  /** Each step as it finishes (and steps skipped at the end). */
  onStep?: (step: RunStep, index: number) => void;
  /** A request set a variable: the caller writes it to the environment. */
  onSet?: (name: string, value: string) => void;
}

/** Set `name` in an environment list, keeping its place and secret flag. */
function withValue(list: RequestVariable[], name: string, value: string): RequestVariable[] {
  const i = list.findIndex((v) => v.name === name);
  if (i < 0) return [...list, { name, value }];
  return list.map((v, j) => (j === i ? { ...v, value } : v));
}

const hasStatusTest = (e: SavedRequest) =>
  (e.tests ?? []).some((t) => t.kind === 'assert' && t.source === 'status');

/** Thrown out of `runOne` when the connection changed before a part went out. */
class ConnectionChanged extends Error {}

/**
 * Execute's own refusals of ids and names that would change a URL's shape
 * (#221): a `{{variable}}` can hold anything, so they're checked again once
 * it's resolved.
 */
function urlPartProblem(state: unknown): string | null {
  const s = (state ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
  const scope = s.scope as { column?: unknown } | undefined;
  return invalidUrlPartReason(
    [
      ['Record id', str(s.recordId)],
      ['Bound record id', str(s.boundRecordId)],
      ['Record id', str(s.entityId)],
      ['Workflow id', str(s.workflowId)],
      ['Query id', str(s.queryId)],
    ].filter((p): p is [string, string] => !!p[1]),
    [
      ['Column', str(s.putColumn)],
      ['Column', str(scope?.column)],
      ['Relationship', str(s.navProperty)],
    ].filter((p): p is [string, string] => !!p[1]),
  );
}

/** `text` with every secret value in it masked, for the report. */
function masked(text: string | undefined, secrets: readonly string[]): string | undefined {
  if (!text) return text;
  let out = text;
  for (const v of secrets) if (v) out = out.split(v).join('••••');
  return out;
}

/** One saved request: resolve, check, convert, send, test. */
async function runOne(
  entry: SavedRequest,
  env: readonly RequestVariable[],
  runSet: ReadonlyMap<string, string>,
  deps: RunDeps,
): Promise<RunStep> {
  const base = {
    entryId: entry.id,
    name: entry.name,
    modeId: entry.modeId,
    outcomes: [] as TestOutcome[],
  };
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);
  if (!runnable(entry.modeId)) {
    return {
      ...base,
      status: 'skipped',
      message: "The runner can't send this kind of request (it sends what Batch can).",
      ms: 0,
    };
  }
  // The environment's values, then the request's own, as Execute uses them;
  // then what earlier requests in this run set, which win: they're the point
  // of chaining (an imported collection's file values are each request's own).
  const map = new Map(mergeVariables(variableMap(env), entry.variables ?? []));
  for (const [name, value] of runSet) {
    const known = map.get(name);
    map.set(name, { ...(known ?? { name }), name, value });
  }
  const secrets = [...map.values()].filter((v) => v.secret && v.value).map((v) => v.value);
  const notSent = (message: string | undefined): RunStep => ({
    ...base,
    status: 'not-sent',
    message: masked(message, secrets),
    ms: ms(),
  });
  const resolved = resolveState(entry.state, map);
  if (resolved.unknown.length > 0) return notSent(unknownVariablesMessage(resolved.unknown));
  const badPart = urlPartProblem(resolved.sent);
  if (badPart) return notSent(`Not sent: ${badPart}`);
  const conv = await deps.convert({ modeId: entry.modeId, state: resolved.sent, name: entry.name });
  if (!conv.ok) return notSent(conv.reason);
  if (conv.items.length === 0) return notSent('Nothing to send.');

  const wires: WireRequest[] = [];
  for (const item of conv.items) {
    const built = itemToWire(item, deps.orgUrl);
    if (!built.wire) {
      return notSent(
        built.problems.find((p) => p.severity === 'error')?.message ??
          "Couldn't build the request.",
      );
    }
    // Execute's header refusals (#109): both impersonation headers, or the
    // presets' all-zero placeholder, aren't sent.
    const refused = refuseHeaderProblems(built.wire.headers);
    const refusedText = (refused?.body as { error?: { message?: string } } | null)?.error?.message;
    if (refused) return notSent(refusedText ?? 'Not sent: a header can’t be sent as it is.');
    wires.push(built.wire);
  }

  let last: ExecResult | undefined;
  let firstFailure: ExecResult | undefined;
  for (const wire of wires) {
    // Checked before every part: a write goes only to the connection the
    // run (and its confirmation) began on.
    if (deps.connectionChanged()) throw new ConnectionChanged();
    last = await deps.send(wire);
    if (!last.ok && !firstFailure) firstFailure = last;
  }
  const result = last!;
  const wire = wires[wires.length - 1];
  // What the report shows: with a secret variable in it, the path is built
  // again from the request as written, so the secret's value never appears.
  let shownPath = wire.path;
  if (resolved.used.some((n) => map.get(n)?.secret)) {
    const again = await deps.convert({
      modeId: entry.modeId,
      state: resolved.shown,
      name: entry.name,
    });
    const lastItem = again.ok ? again.items[again.items.length - 1] : undefined;
    shownPath = (lastItem && itemToWire(lastItem, deps.orgUrl).wire?.path) || '(contains a secret)';
  }
  const outcomes = runTests(entry.tests ?? [], result);
  const t = tally(outcomes);
  // Tests decide when they check the status (a 404 can be what's expected),
  // but only for the part they ran on: an earlier part that failed fails it.
  const earlierFailed = !!firstFailure && firstFailure !== result;
  const pass = t.fail === 0 && !earlierFailed && (hasStatusTest(entry) || result.ok);
  const errorMessage = (firstFailure?.body as { error?: { message?: unknown } } | null)?.error
    ?.message;
  return {
    ...base,
    status: pass ? 'pass' : 'fail',
    method: wire.method,
    path: shownPath,
    result,
    ...(wires.length > 1 ? { parts: wires.length } : {}),
    outcomes,
    ...(firstFailure && typeof errorMessage === 'string'
      ? { message: masked(errorMessage, secrets) }
      : {}),
    ms: ms(),
  };
}

/** Run `entries` in order. Never rejects. */
export async function runCollection(
  entries: readonly SavedRequest[],
  opts: RunOptions,
  deps: RunDeps,
): Promise<RunReport> {
  const t0 = performance.now();
  const steps: RunStep[] = [];
  let variables = [...opts.variables];
  const runSet = new Map<string, string>();
  let stopped: RunReport['stopped'];

  const skipRest = (from: number, message: string) => {
    for (let j = from; j < entries.length; j++) {
      const e = entries[j];
      const step: RunStep = {
        entryId: e.id,
        name: e.name,
        modeId: e.modeId,
        status: 'skipped',
        outcomes: [],
        message,
        ms: 0,
      };
      steps.push(step);
      opts.onStep?.(step, j);
    }
  };
  const connectionStop = (from: number) => {
    stopped = 'connection';
    skipRest(from, 'Not sent: the connection changed during the run.');
  };

  for (let i = 0; i < entries.length; i++) {
    if (opts.shouldStop?.()) {
      stopped = 'user';
      skipRest(i, 'Stopped.');
      break;
    }
    if (deps.connectionChanged()) {
      connectionStop(i);
      break;
    }
    let step: RunStep;
    try {
      step = await runOne(entries[i], opts.variables, runSet, deps);
    } catch (e) {
      if (e instanceof ConnectionChanged) {
        connectionStop(i);
        break;
      }
      step = {
        entryId: entries[i].id,
        name: entries[i].name,
        modeId: entries[i].modeId,
        status: 'not-sent',
        outcomes: [],
        message: e instanceof Error ? e.message : String(e),
        ms: 0,
      };
    }
    // "Set a variable" feeds the requests after it, and the environment.
    for (const o of step.outcomes) {
      if (o.rule.kind === 'set' && o.status === 'pass' && o.setValue !== undefined) {
        runSet.set(o.rule.variable, o.setValue);
        variables = withValue(variables, o.rule.variable, o.setValue);
        opts.onSet?.(o.rule.variable, o.setValue);
      }
    }
    steps.push(step);
    opts.onStep?.(step, i);
    const failedStep = step.status === 'fail' || step.status === 'not-sent';
    if (opts.stopOnFailure && failedStep && i < entries.length - 1) {
      stopped = 'failure';
      skipRest(i + 1, 'Not run: the run stopped at the first failure.');
      break;
    }
  }
  return {
    steps,
    variables,
    ...(stopped ? { stopped } : {}),
    ms: Math.round(performance.now() - t0),
  };
}

/** Counts for the report's summary. */
export function summarize(report: Pick<RunReport, 'steps'>) {
  const s = { pass: 0, fail: 0, notSent: 0, skipped: 0, testsPassed: 0, testsFailed: 0 };
  for (const step of report.steps) {
    if (step.status === 'pass') s.pass++;
    else if (step.status === 'fail') s.fail++;
    else if (step.status === 'not-sent') s.notSent++;
    else s.skipped++;
    const t = tally(step.outcomes);
    s.testsPassed += t.pass;
    s.testsFailed += t.fail;
  }
  return s;
}

const STATUS_TEXT: Record<StepStatus, string> = {
  pass: 'Passed',
  fail: 'Failed',
  'not-sent': 'Not sent',
  skipped: 'Skipped',
};

/** The report as Markdown, for Copy report. Secrets never appear: only names, statuses and test lines. */
export function reportMarkdown(report: RunReport, environment: string): string {
  const s = summarize(report);
  const lines = [
    `# Collection run — ${environment}`,
    '',
    `${s.pass} passed, ${s.fail} failed, ${s.notSent} not sent, ${s.skipped} skipped · ` +
      `tests: ${s.testsPassed} passed, ${s.testsFailed} failed · ${report.ms} ms`,
    ...(report.stopped
      ? [
          '',
          report.stopped === 'failure'
            ? 'Stopped at the first failure.'
            : report.stopped === 'connection'
              ? 'Stopped: the connection changed.'
              : 'Stopped.',
        ]
      : []),
    '',
    '| # | Request | Result | Status | Time | Tests |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  report.steps.forEach((step, i) => {
    const t = tally(step.outcomes);
    // Backslashes first, so a name ending in `\` can't swallow the `|` after it.
    const cell = (v: string) =>
      v.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    lines.push(
      `| ${i + 1} | ${cell(step.name)} | ${STATUS_TEXT[step.status]} | ${step.result ? step.result.status : '—'} | ${step.ms} ms | ${
        step.outcomes.length ? `${t.pass}/${step.outcomes.length}` : '—'
      } |`,
    );
  });
  const details = report.steps.filter(
    (st) => st.message || st.outcomes.some((o) => o.status !== 'pass'),
  );
  if (details.length) {
    lines.push('', '## Details');
    for (const st of details) {
      lines.push('', `**${st.name}** — ${STATUS_TEXT[st.status]}`);
      if (st.message) lines.push(`- ${st.message}`);
      for (const o of st.outcomes.filter((x) => x.status !== 'pass')) {
        lines.push(`- ${o.status === 'fail' ? '✗' : '–'} ${describeOutcome(o)}`);
      }
    }
  }
  return lines.join('\n');
}

function describeOutcome(o: TestOutcome): string {
  const rule =
    o.rule.kind === 'set'
      ? `Set {{${o.rule.variable}}} from ${o.rule.source} ${o.rule.path}`
      : `${o.rule.source} ${o.rule.path ?? ''} ${o.rule.op} ${o.rule.value ?? ''}`.replace(
          /\s+/g,
          ' ',
        );
  return [rule.trim(), o.message ?? ''].filter(Boolean).join(': ');
}
