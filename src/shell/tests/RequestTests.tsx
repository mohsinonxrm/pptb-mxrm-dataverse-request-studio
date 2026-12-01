// Request tests (#267) in Results: a Tests button with the outcome, and a
// dialog to see each test's result and add, edit or remove tests. Tests run
// on every response; set-variable rules write the environment variable once
// per response, after Execute.

import { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Caption1,
  Combobox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Field,
  Input,
  Option,
  Text,
  Tooltip,
  tokens,
} from '@fluentui/react-components';
import {
  Beaker20Regular,
  CheckmarkCircle16Filled,
  Delete16Regular,
  DismissCircle16Filled,
  Edit16Regular,
  SubtractCircle16Regular,
} from '@fluentui/react-icons';
import type { ExecResult } from '../../engine/dataverseExecutor';
import {
  describeRule,
  isStatusClass,
  markApplied,
  MAX_TESTS,
  needsValue,
  newTestId,
  OP_TEXT,
  OPS_FOR,
  runTests,
  tally,
  type TestOp,
  type TestOutcome,
  type TestRule,
  type TestSource,
  unsafePattern,
  wasApplied,
} from '../../engine/tests/requestTests';
import { VARIABLE_NAME } from '../../engine/variables';
import { useActiveModeId } from '../../state/activeMode';
import { setRequestTests, useRequestTests } from '../../state/requestTests';
import { useVariables } from '../../host/requestVariables';
import { withVariable } from '../SaveAsVariableButton';

/** The active request's tests against `result`, setting variables once per response. */
export function useRequestTestRun(result: ExecResult | null) {
  const modeId = useActiveModeId();
  const tests = useRequestTests(modeId);
  const { variables, setVariables } = useVariables();
  const outcomes = useMemo(() => (result ? runTests(tests, result) : []), [tests, result]);
  useEffect(() => {
    if (!result || wasApplied(result)) return;
    markApplied(result);
    let next = variables;
    for (const o of outcomes) {
      if (o.rule.kind === 'set' && o.status === 'pass' && o.setValue !== undefined)
        next = withVariable(next, o.rule.variable, o.setValue);
    }
    if (next !== variables) setVariables(next);
    // Once per response, with the tests it had then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);
  return { modeId, tests, outcomes };
}

const ICON: Record<TestOutcome['status'], JSX.Element> = {
  pass: <CheckmarkCircle16Filled style={{ color: tokens.colorPaletteGreenForeground1 }} />,
  fail: <DismissCircle16Filled style={{ color: tokens.colorPaletteRedForeground1 }} />,
  skip: <SubtractCircle16Regular style={{ color: tokens.colorNeutralForeground3 }} />,
};

/** Paths in the response, for the path field's suggestions. */
function suggestPaths(body: unknown): string[] {
  const out: string[] = [];
  const rows = (body as { value?: unknown } | null)?.value;
  if (Array.isArray(rows)) {
    out.push('value.length');
    const first = rows[0];
    if (first && typeof first === 'object')
      for (const k of Object.keys(first)) out.push(`value[0].${k}`);
  }
  if (body && typeof body === 'object' && !Array.isArray(body))
    for (const k of Object.keys(body)) if (k !== 'value' || !Array.isArray(rows)) out.push(k);
  return out.slice(0, 80);
}

type Draft = {
  id: string | null;
  kind: 'assert' | 'set';
  source: TestSource;
  path: string;
  op: TestOp;
  value: string;
  variable: string;
};

const EMPTY_DRAFT: Draft = {
  id: null,
  kind: 'assert',
  source: 'status',
  path: '',
  op: 'equals',
  value: '2xx',
  variable: '',
};

const draftOf = (r: TestRule): Draft =>
  r.kind === 'set'
    ? {
        ...EMPTY_DRAFT,
        id: r.id,
        kind: 'set',
        source: r.source,
        path: r.path,
        variable: r.variable,
      }
    : {
        ...EMPTY_DRAFT,
        id: r.id,
        kind: 'assert',
        source: r.source,
        path: r.path ?? '',
        op: r.op,
        value: r.value ?? '',
      };

/** The draft as a rule, or why it can't be one yet. */
function ruleOf(d: Draft): TestRule | string {
  const id = d.id ?? newTestId();
  if (d.kind === 'set') {
    if (!VARIABLE_NAME.test(d.variable)) return 'Name the variable (letters, digits, _ . -).';
    if (!d.path.trim()) return d.source === 'body' ? 'Enter a body path.' : 'Enter a header name.';
    return {
      id,
      kind: 'set',
      variable: d.variable,
      source: d.source as 'body' | 'header',
      path: d.path.trim(),
    };
  }
  if (d.source === 'header' && !d.path.trim()) return 'Enter a header name.';
  if (needsValue(d.op) && d.value === '') return 'Enter the value to compare with.';
  if (d.source === 'time' && (d.value.trim() === '' || Number.isNaN(Number(d.value))))
    return 'Enter a number of milliseconds.';
  if (d.source === 'status' && isStatusClass(d.value) && d.op !== 'equals' && d.op !== 'notEquals')
    return `${d.value} works with equals or doesn’t equal; use a number for less or more than.`;
  if (d.op === 'matches' && unsafePattern(d.value))
    return 'That pattern repeats a repeating group, which can take too long to match.';
  return {
    id,
    kind: 'assert',
    source: d.source,
    op: d.op,
    ...(d.source === 'body' || d.source === 'header' ? { path: d.path.trim() } : {}),
    ...(needsValue(d.op) ? { value: d.value } : {}),
  };
}

const SOURCE_LABEL: Record<TestSource, string> = {
  status: 'Status',
  time: 'Time (ms)',
  body: 'Body path',
  header: 'Header',
};

function RuleEditor({
  draft,
  setDraft,
  paths,
  onSave,
  onCancel,
  full,
}: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  paths: string[];
  onSave: (r: TestRule) => void;
  onCancel: (() => void) | null;
  full: boolean;
}) {
  const built = ruleOf(draft);
  const set = (p: Partial<Draft>) => setDraft({ ...draft, ...p });
  const sources: TestSource[] =
    draft.kind === 'set' ? ['body', 'header'] : ['status', 'time', 'body', 'header'];
  const pathField = (draft.source === 'body' || draft.source === 'header') && (
    <Field label={draft.source === 'body' ? 'Path' : 'Name'} style={{ flex: 2, minWidth: 180 }}>
      {draft.source === 'body' ? (
        <Combobox
          freeform
          value={draft.path}
          placeholder="value[0].name"
          onChange={(e) => set({ path: (e.target as HTMLInputElement).value })}
          onOptionSelect={(_, d) => d.optionValue !== undefined && set({ path: d.optionValue })}
        >
          {paths
            .filter((p) => p.toLowerCase().includes(draft.path.toLowerCase()))
            .slice(0, 40)
            .map((p) => (
              <Option key={p} value={p}>
                {p}
              </Option>
            ))}
        </Combobox>
      ) : (
        <Input value={draft.path} placeholder="etag" onChange={(_, d) => set({ path: d.value })} />
      )}
    </Field>
  );
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: 12,
        borderRadius: tokens.borderRadiusMedium,
        background: tokens.colorNeutralBackground3,
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'end' }}>
        <Field label="Test" style={{ minWidth: 150 }}>
          <Dropdown
            value={draft.kind === 'set' ? 'Set a variable' : 'Check'}
            selectedOptions={[draft.kind]}
            onOptionSelect={(_, d) => {
              const kind = d.optionValue as Draft['kind'];
              set(
                kind === 'set'
                  ? { kind, source: 'body', path: draft.source === 'body' ? draft.path : '' }
                  : { kind, source: 'status', op: 'equals', value: '2xx' },
              );
            }}
          >
            <Option value="assert">Check</Option>
            <Option value="set">Set a variable</Option>
          </Dropdown>
        </Field>
        {draft.kind === 'set' && (
          <Field label="Variable" style={{ minWidth: 140 }}>
            <Input
              value={draft.variable}
              placeholder="accountId"
              contentBefore={<Caption1>{'{{'}</Caption1>}
              contentAfter={<Caption1>{'}}'}</Caption1>}
              onChange={(_, d) => set({ variable: d.value.trim() })}
            />
          </Field>
        )}
        <Field label={draft.kind === 'set' ? 'From' : 'Of'} style={{ minWidth: 130 }}>
          <Dropdown
            value={SOURCE_LABEL[draft.source]}
            selectedOptions={[draft.source]}
            onOptionSelect={(_, d) => {
              const source = d.optionValue as TestSource;
              const op = OPS_FOR[source].includes(draft.op) ? draft.op : OPS_FOR[source][0];
              set({
                source,
                op,
                value: source === 'status' ? '2xx' : source === 'time' ? '1000' : '',
                path: source === draft.source ? draft.path : '',
              });
            }}
          >
            {sources.map((src) => (
              <Option key={src} value={src}>
                {SOURCE_LABEL[src]}
              </Option>
            ))}
          </Dropdown>
        </Field>
        {pathField}
        {draft.kind === 'assert' && (
          <Field label="Is" style={{ minWidth: 150 }}>
            <Dropdown
              value={OP_TEXT[draft.op]}
              selectedOptions={[draft.op]}
              onOptionSelect={(_, d) => set({ op: d.optionValue as TestOp })}
            >
              {OPS_FOR[draft.source].map((op) => (
                <Option key={op} value={op}>
                  {OP_TEXT[op]}
                </Option>
              ))}
            </Dropdown>
          </Field>
        )}
        {draft.kind === 'assert' && needsValue(draft.op) && (
          <Field label="Value" style={{ flex: 1, minWidth: 120 }}>
            <Input
              value={draft.value}
              placeholder={draft.source === 'status' ? '200 or 2xx' : ''}
              onChange={(_, d) => set({ value: d.value })}
            />
          </Field>
        )}
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <Button
          appearance="primary"
          size="small"
          disabled={typeof built === 'string' || (full && draft.id === null)}
          onClick={() => typeof built !== 'string' && onSave(built)}
        >
          {draft.id ? 'Update test' : 'Add test'}
        </Button>
        {onCancel && (
          <Button size="small" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>
          {typeof built === 'string'
            ? built
            : full && draft.id === null
              ? `At most ${MAX_TESTS} tests.`
              : describeRule(built)}
        </Caption1>
      </div>
    </div>
  );
}

export function TestsButton({
  result,
  run,
}: {
  result: ExecResult;
  run: ReturnType<typeof useRequestTestRun>;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const { modeId, tests, outcomes } = run;
  const t = tally(outcomes);
  const paths = useMemo(() => suggestPaths(result.body), [result.body]);
  if (!modeId) return null;
  const save = (rule: TestRule) => {
    const exists = tests.some((r) => r.id === rule.id);
    setRequestTests(
      modeId,
      exists ? tests.map((r) => (r.id === rule.id ? rule : r)) : [...tests, rule],
    );
    setDraft({ ...EMPTY_DRAFT });
  };
  const remove = (id: string) =>
    setRequestTests(
      modeId,
      tests.filter((r) => r.id !== id),
    );
  const label = tests.length === 0 ? 'Add tests' : `Tests ${t.pass}/${tests.length}`;
  const tip =
    tests.length === 0
      ? 'Check the status, time, body or headers of every response'
      : `${t.pass} passed, ${t.fail} failed${t.skip ? `, ${t.skip} skipped` : ''}`;

  return (
    <>
      <Tooltip content={tip} relationship="description">
        <Button
          size="small"
          appearance={tests.length === 0 ? 'subtle' : 'outline'}
          icon={
            tests.length === 0 ? (
              <Beaker20Regular />
            ) : t.fail ? (
              ICON.fail
            ) : t.pass === tests.length ? (
              ICON.pass
            ) : (
              ICON.skip
            )
          }
          onClick={() => setOpen(true)}
          style={t.fail ? { color: tokens.colorPaletteRedForeground1 } : undefined}
        >
          {label}
        </Button>
      </Tooltip>
      <Dialog open={open} onOpenChange={(_, d) => setOpen(d.open)}>
        <DialogSurface style={{ maxWidth: 960, width: 'calc(100vw - 48px)' }}>
          <DialogBody>
            <DialogTitle>Tests</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>
                Checks on this request&rsquo;s response, run after every Execute and saved with the
                request. &ldquo;Set a variable&rdquo; writes an environment variable from the
                response, so the next request can use it as {'{{name}}'}.
              </Caption1>
              {tests.length > 0 && (
                <div
                  role="list"
                  aria-label="Tests"
                  style={{ display: 'flex', flexDirection: 'column', gap: 4 }}
                >
                  {outcomes.map((o) => (
                    <div
                      key={o.rule.id}
                      role="listitem"
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 8,
                        padding: '4px 0',
                        borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
                      }}
                    >
                      <span
                        role="img"
                        style={{ paddingTop: 2 }}
                        aria-label={
                          o.status === 'pass'
                            ? 'Passed'
                            : o.status === 'fail'
                              ? 'Failed'
                              : 'Skipped'
                        }
                      >
                        {ICON[o.status]}
                      </span>
                      <div
                        style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}
                      >
                        <Text style={{ fontFamily: tokens.fontFamilyMonospace, fontSize: 12 }}>
                          {describeRule(o.rule)}
                        </Text>
                        {(o.message || o.actual !== undefined) && (
                          <Caption1
                            style={{
                              color: tokens.colorNeutralForeground3,
                              wordBreak: 'break-word',
                            }}
                          >
                            {o.rule.kind === 'set' && o.setValue !== undefined
                              ? `Sets {{${o.rule.variable}}} to ${o.setValue} after each Execute.`
                              : [o.actual !== undefined ? `Got ${o.actual}.` : '', o.message ?? '']
                                  .filter(Boolean)
                                  .join(' ')}
                          </Caption1>
                        )}
                      </div>
                      <Button
                        size="small"
                        appearance="subtle"
                        icon={<Edit16Regular />}
                        aria-label={`Edit ${describeRule(o.rule)}`}
                        onClick={() => setDraft(draftOf(o.rule))}
                      />
                      <Button
                        size="small"
                        appearance="subtle"
                        icon={<Delete16Regular />}
                        aria-label={`Remove ${describeRule(o.rule)}`}
                        onClick={() => remove(o.rule.id)}
                      />
                    </div>
                  ))}
                  <div style={{ display: 'flex', gap: 6 }}>
                    <Badge appearance="tint" color="success">
                      {t.pass} passed
                    </Badge>
                    {t.fail > 0 && (
                      <Badge appearance="tint" color="danger">
                        {t.fail} failed
                      </Badge>
                    )}
                    {t.skip > 0 && (
                      <Badge appearance="tint" color="subtle">
                        {t.skip} skipped
                      </Badge>
                    )}
                  </div>
                </div>
              )}
              <RuleEditor
                key={draft.id ?? 'new'}
                draft={draft}
                setDraft={setDraft}
                paths={paths}
                onSave={save}
                onCancel={draft.id ? () => setDraft({ ...EMPTY_DRAFT }) : null}
                full={tests.length >= MAX_TESTS}
              />
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setOpen(false)}>
                Close
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  );
}
