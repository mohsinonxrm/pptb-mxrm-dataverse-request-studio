// The collection runner (#267 part 2): pick saved requests of this
// connection, put them in order, and run them with their tests. Opened from
// the Saved library (Run…). The last report stays for the session.

import { useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  Caption1,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Input,
  Spinner,
  Text,
  Tooltip,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowDown16Regular,
  ArrowUp16Regular,
  CheckmarkCircle16Filled,
  ChevronDown16Regular,
  ChevronRight16Regular,
  DismissCircle16Filled,
  Search16Regular,
  SubtractCircle16Regular,
  Warning16Filled,
} from '@fluentui/react-icons';
import type { SavedRequest } from '../state/savedRequests';
import { getOrgScope } from '../state/savedRequests';
import { findRequestType } from '../registry/requestTypes';
import {
  isWrite,
  reportMarkdown,
  runCollection,
  runnable,
  summarize,
  type RunReport,
  type RunStep,
} from '../engine/runner/collectionRun';
import { sendWire } from '../engine/runner/sendWire';
import { convertSnapshot } from '../engine/batch/savedToBatch';
import { describeRule, tally, type TestOutcome } from '../engine/tests/requestTests';
import { getSession } from '../host/pptbBridge';
import { useVariables } from '../host/requestVariables';
import { usePersistedSettings } from '../host/usePersistedSettings';
import { confirmWrite } from '../shell/confirmWrite';
import { copyText } from '../shell/copy';
import { notify } from '../shell/dialogs';
import { withVariable } from '../shell/SaveAsVariableButton';

// The last run's report and choices, for this session (per connection).
let last: { scope: string; report: RunReport | null; order: string[]; checked: string[] } | null =
  null;

/** Tests: forget the last run. */
export function __resetCollectionRunner(): void {
  last = null;
}

const STATUS_ICON: Record<RunStep['status'], JSX.Element> = {
  pass: <CheckmarkCircle16Filled style={{ color: tokens.colorPaletteGreenForeground1 }} />,
  fail: <DismissCircle16Filled style={{ color: tokens.colorPaletteRedForeground1 }} />,
  'not-sent': <Warning16Filled style={{ color: tokens.colorPaletteYellowForeground1 }} />,
  skipped: <SubtractCircle16Regular style={{ color: tokens.colorNeutralForeground3 }} />,
};
const STATUS_LABEL: Record<RunStep['status'], string> = {
  pass: 'Passed',
  fail: 'Failed',
  'not-sent': 'Not sent',
  skipped: 'Skipped',
};
const OUTCOME_ICON: Record<TestOutcome['status'], JSX.Element> = {
  pass: STATUS_ICON.pass,
  fail: STATUS_ICON.fail,
  skip: STATUS_ICON.skipped,
};

function StepRow({ step, index }: { step: RunStep; index: number }) {
  const [open, setOpen] = useState(step.status === 'fail' || step.status === 'not-sent');
  const t = tally(step.outcomes);
  const hasDetails = !!step.message || step.outcomes.length > 0 || !!step.path;
  return (
    <div
      role="listitem"
      style={{ borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, padding: '4px 0' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Button
          size="small"
          appearance="transparent"
          icon={open ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
          aria-label={open ? 'Hide details' : 'Show details'}
          aria-expanded={open}
          disabled={!hasDetails}
          onClick={() => setOpen(!open)}
        />
        <span role="img" aria-label={STATUS_LABEL[step.status]}>
          {STATUS_ICON[step.status]}
        </span>
        <Caption1 style={{ width: 22, color: tokens.colorNeutralForeground3 }}>
          {index + 1}
        </Caption1>
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
          title={step.name}
        >
          {step.name}
        </Text>
        {step.result && (
          <Caption1 style={{ fontFamily: tokens.fontFamilyMonospace }}>
            {step.method} · {step.result.status || '—'}
          </Caption1>
        )}
        <Caption1 style={{ width: 70, textAlign: 'right', color: tokens.colorNeutralForeground3 }}>
          {step.status === 'skipped' ? '' : `${step.ms} ms`}
        </Caption1>
        <Caption1 style={{ width: 80, textAlign: 'right' }}>
          {step.outcomes.length ? `Tests ${t.pass}/${step.outcomes.length}` : ''}
        </Caption1>
      </div>
      {open && hasDetails && (
        <div style={{ paddingLeft: 56, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {step.path && (
            <Caption1
              style={{
                fontFamily: tokens.fontFamilyMonospace,
                wordBreak: 'break-all',
                color: tokens.colorNeutralForeground3,
              }}
            >
              {step.method} /{step.path}
              {step.parts ? ` (${step.parts} parts)` : ''}
            </Caption1>
          )}
          {step.message && (
            <Caption1
              style={{
                color:
                  step.status === 'skipped'
                    ? tokens.colorNeutralForeground3
                    : tokens.colorPaletteRedForeground1,
                wordBreak: 'break-word',
              }}
            >
              {step.message}
            </Caption1>
          )}
          {step.outcomes.map((o) => (
            <div key={o.rule.id} style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
              <span
                role="img"
                aria-label={
                  o.status === 'pass' ? 'Passed' : o.status === 'fail' ? 'Failed' : 'Skipped'
                }
                style={{ paddingTop: 2 }}
              >
                {OUTCOME_ICON[o.status]}
              </span>
              <Caption1 style={{ wordBreak: 'break-word' }}>
                <span style={{ fontFamily: tokens.fontFamilyMonospace }}>
                  {describeRule(o.rule)}
                </span>
                {o.status === 'pass' && o.setValue !== undefined
                  ? ` — set {{${o.rule.kind === 'set' ? o.rule.variable : ''}}}`
                  : o.status !== 'pass'
                    ? ` — ${[o.actual !== undefined ? `got ${o.actual}.` : '', o.message ?? ''].filter(Boolean).join(' ')}`
                    : ''}
              </Caption1>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function CollectionRunner({
  open,
  onClose,
  saved,
}: {
  open: boolean;
  onClose: () => void;
  /** This connection's library, oldest first (by first save; an imported collection in its file's order). */
  saved: readonly SavedRequest[];
}) {
  const scope = getOrgScope();
  const kept = last && last.scope === scope ? last : null;
  const ids = useMemo(() => saved.map((e) => e.id), [saved]);
  const [order, setOrder] = useState<string[]>(() => {
    // The kept order, then anything saved since.
    const keep = (kept?.order ?? []).filter((id) => ids.includes(id));
    return [...keep, ...ids.filter((id) => !keep.includes(id))];
  });
  const [checked, setChecked] = useState<Set<string>>(
    () => new Set((kept?.checked ?? []).filter((id) => ids.includes(id))),
  );
  const [filter, setFilter] = useState('');
  const [stopOnFailure, setStopOnFailure] = useState(false);
  const [report, setReport] = useState<RunReport | null>(kept?.report ?? null);
  const [running, setRunning] = useState<{ done: number; total: number } | null>(null);
  const stopRef = useRef(false);
  // Held from Run until the run ends, the confirmation included: a second
  // click (or one while the confirmation is open) starts nothing.
  const busyRef = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const { variables, setVariables } = useVariables();
  // The latest list: a value a request sets goes onto it, not onto the list
  // the run started with, so changes made meanwhile aren't undone.
  const variablesRef = useRef(variables);
  variablesRef.current = variables;
  const [{ productionSafeMode }] = usePersistedSettings();

  const byId = useMemo(() => new Map(saved.map((e) => [e.id, e])), [saved]);
  // Entries deleted since stay out; new ones join at the end.
  const ordered = useMemo(() => {
    const known = order.filter((id) => byId.has(id));
    return [...known, ...ids.filter((id) => !known.includes(id))].map((id) => byId.get(id)!);
  }, [order, ids, byId]);
  const shown = ordered.filter((e) => e.name.toLowerCase().includes(filter.trim().toLowerCase()));
  // What runs is what's checked and shown: a filter narrows the run too, so
  // requests checked earlier in another folder don't run unseen.
  const shownIds = new Set(shown.map((e) => e.id));
  const checkedRunnable = ordered.filter((e) => checked.has(e.id) && runnable(e.modeId));
  const selected = checkedRunnable.filter((e) => shownIds.has(e.id));
  const hiddenChecked = checkedRunnable.length - selected.length;
  const writes = selected.filter((e) => isWrite(e.modeId)).length;

  const remember = (r: RunReport | null, at = scope) => {
    last = { scope: at, report: r, order: ordered.map((e) => e.id), checked: [...checked] };
  };
  const move = (id: string, by: -1 | 1) => {
    const list = ordered.map((e) => e.id);
    const i = list.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    setOrder(list);
  };
  const toggle = (id: string, on: boolean) => {
    const next = new Set(checked);
    if (on) next.add(id);
    else next.delete(id);
    setChecked(next);
  };
  const shownRunnable = shown.filter((e) => runnable(e.modeId));
  const allShownChecked = shownRunnable.length > 0 && shownRunnable.every((e) => checked.has(e.id));

  const run = async () => {
    if (busyRef.current || running || selected.length === 0) return;
    busyRef.current = true;
    try {
      await runSelected();
    } finally {
      busyRef.current = false;
      setConfirming(false);
    }
  };
  const runSelected = async () => {
    const session = getSession();
    const runScope = scope;
    const environment = session.connectionName || session.environmentUrl;
    // A run that writes asks first, once, naming the environment (#241).
    if (writes > 0) {
      setConfirming(true);
      const ok = await confirmWrite(
        {
          operation: 'Run saved requests',
          scope: {
            kind: 'text',
            text: `${selected.length} request${selected.length === 1 ? '' : 's'}, ${writes} of them change${writes === 1 ? 's' : ''} data`,
            count: writes,
          },
          highImpact: true,
          confirmWord: 'run',
        },
        session,
        { productionSafeMode, verb: 'Run' },
      );
      setConfirming(false);
      if (!ok) return;
      if (getSession().environmentUrl !== session.environmentUrl) {
        notify(
          'The connection changed while the confirmation was open. Run again to confirm the new target.',
          {
            title: 'Not run',
          },
        );
        return;
      }
    }
    stopRef.current = false;
    const steps: RunStep[] = [];
    setReport({ steps: [], variables: [], ms: 0 });
    setRunning({ done: 0, total: selected.length });
    const result = await runCollection(
      selected,
      {
        variables,
        stopOnFailure,
        shouldStop: () => stopRef.current,
        onStep: (step) => {
          steps.push(step);
          setReport({ steps: [...steps], variables: [], ms: 0 });
          setRunning({ done: steps.length, total: selected.length });
        },
        onSet: (name, value) => {
          const next = withVariable(variablesRef.current, name, value);
          variablesRef.current = next;
          setVariables(next);
        },
      },
      {
        convert: convertSnapshot,
        send: sendWire,
        orgUrl: session.environmentUrl.replace(/\/$/, ''),
        connectionChanged: () => getSession().environmentUrl !== session.environmentUrl,
      },
    );
    setRunning(null);
    // Stamped with where it ran: Copy report names that connection.
    const done = { ...result, environment };
    setReport(done);
    remember(done, runScope);
  };

  const s = report && !running ? summarize(report) : null;

  return (
    <Dialog
      open={open}
      // A run in progress keeps it open; Stop ends it.
      onOpenChange={(_, d) => {
        if (d.open || running) return;
        remember(report);
        onClose();
      }}
    >
      <DialogSurface style={{ maxWidth: 1000, width: 'calc(100vw - 48px)' }}>
        <DialogBody>
          <DialogTitle>Run saved requests</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>
              Runs the checked requests in this order, each as a one-part $batch (as Batch sends
              it), with its tests. A value a request sets with &ldquo;Set a variable&rdquo; is used
              by the requests after it.
            </Caption1>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <Input
                size="small"
                style={{ flex: 1, minWidth: 220 }}
                contentBefore={<Search16Regular />}
                placeholder="Filter by name, e.g. a collection's folder"
                aria-label="Filter saved requests"
                value={filter}
                onChange={(_, d) => setFilter(d.value)}
                disabled={!!running}
              />
              <Checkbox
                label={`Check all shown (${shownRunnable.length})`}
                checked={
                  allShownChecked
                    ? true
                    : shownRunnable.some((e) => checked.has(e.id))
                      ? 'mixed'
                      : false
                }
                disabled={!!running || shownRunnable.length === 0}
                onChange={(_, d) => {
                  const next = new Set(checked);
                  for (const e of shownRunnable) {
                    if (d.checked === true) next.add(e.id);
                    else next.delete(e.id);
                  }
                  setChecked(next);
                }}
              />
            </div>
            <div
              role="list"
              aria-label="Saved requests"
              style={{
                maxHeight: 240,
                overflow: 'auto',
                border: `1px solid ${tokens.colorNeutralStroke2}`,
                borderRadius: tokens.borderRadiusMedium,
              }}
            >
              {shown.length === 0 && (
                <Caption1 style={{ display: 'block', padding: 8 }}>
                  {saved.length === 0
                    ? 'No saved requests for this connection.'
                    : 'No saved request matches the filter.'}
                </Caption1>
              )}
              {shown.map((e) => {
                const can = runnable(e.modeId);
                const type = findRequestType(e.modeId);
                const pos = ordered.indexOf(e);
                return (
                  <div
                    key={e.id}
                    role="listitem"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '2px 8px',
                      borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
                    }}
                  >
                    <Checkbox
                      checked={can && checked.has(e.id)}
                      disabled={!can || !!running}
                      onChange={(_, d) => toggle(e.id, d.checked === true)}
                      label={e.name}
                      style={{ flex: 1, minWidth: 0 }}
                    />
                    <Badge
                      appearance="tint"
                      color={isWrite(e.modeId) ? 'warning' : 'informative'}
                      size="small"
                    >
                      {type.name}
                    </Badge>
                    {!can && (
                      <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>
                        Can&rsquo;t run here
                      </Caption1>
                    )}
                    <Tooltip content="Move up" relationship="label">
                      <Button
                        size="small"
                        appearance="subtle"
                        icon={<ArrowUp16Regular />}
                        aria-label={`Move ${e.name} up`}
                        disabled={!!running || pos === 0}
                        onClick={() => move(e.id, -1)}
                      />
                    </Tooltip>
                    <Tooltip content="Move down" relationship="label">
                      <Button
                        size="small"
                        appearance="subtle"
                        icon={<ArrowDown16Regular />}
                        aria-label={`Move ${e.name} down`}
                        disabled={!!running || pos === ordered.length - 1}
                        onClick={() => move(e.id, 1)}
                      />
                    </Tooltip>
                  </div>
                );
              })}
            </div>
            {hiddenChecked > 0 && (
              <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>
                {hiddenChecked} checked request{hiddenChecked === 1 ? ' is' : 's are'} hidden by the
                filter and won&rsquo;t run.
              </Caption1>
            )}
            <Checkbox
              label="Stop at the first failure"
              checked={stopOnFailure}
              disabled={!!running}
              onChange={(_, d) => setStopOnFailure(d.checked === true)}
            />
            {report && (
              <section
                aria-label="Run report"
                style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <Text weight="semibold">Report</Text>
                  {running && (
                    <Spinner
                      size="extra-tiny"
                      label={`Running ${Math.min(running.done + 1, running.total)} of ${running.total}…`}
                      labelPosition="after"
                    />
                  )}
                  {s && (
                    <>
                      <Badge appearance="tint" color="success">
                        {s.pass} passed
                      </Badge>
                      {s.fail > 0 && (
                        <Badge appearance="tint" color="danger">
                          {s.fail} failed
                        </Badge>
                      )}
                      {s.notSent > 0 && (
                        <Badge appearance="tint" color="warning">
                          {s.notSent} not sent
                        </Badge>
                      )}
                      {s.skipped > 0 && (
                        <Badge appearance="tint" color="subtle">
                          {s.skipped} skipped
                        </Badge>
                      )}
                      <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>
                        Tests {s.testsPassed} passed, {s.testsFailed} failed · {report.ms} ms
                      </Caption1>
                    </>
                  )}
                </div>
                <div
                  role="list"
                  aria-label="Run steps"
                  style={{ maxHeight: 300, overflow: 'auto' }}
                >
                  {report.steps.map((step, i) => (
                    <StepRow key={`${step.entryId}-${i}`} step={step} index={i} />
                  ))}
                </div>
              </section>
            )}
          </DialogContent>
          <DialogActions>
            {report && !running && (
              <Button
                appearance="secondary"
                onClick={() =>
                  void copyText(
                    reportMarkdown(
                      report,
                      report.environment ??
                        (getSession().connectionName || getSession().environmentUrl),
                    ),
                    'the report',
                  )
                }
              >
                Copy report
              </Button>
            )}
            {/* Stop sits before Run, not in its place: a double-click on Run
                can't start a run and then stop it. */}
            {running && (
              <Button appearance="secondary" onClick={() => (stopRef.current = true)}>
                Stop
              </Button>
            )}
            <Button
              appearance="primary"
              disabled={selected.length === 0 || !!running || confirming}
              onClick={() => void run()}
            >
              {selected.length ? `Run ${selected.length}` : 'Run'}
            </Button>
            <Button
              appearance="secondary"
              disabled={!!running}
              onClick={() => {
                remember(report);
                onClose();
              }}
            >
              Close
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
