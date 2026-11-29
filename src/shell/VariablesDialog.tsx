// The Variables dialog (#227): `{{name}}` values for the current request and
// for the active environment.
//
// - This request (PR 3): saved with the request, used before the
//   environment's values, never secret. Shown when a mode is open.
// - Environment: one list per connection, kept in the ToolBox settings store
//   (see host/requestVariables). A secret's value is masked, with a button to
//   show it while editing.
//
// Edits are kept in the dialog until Save, so Cancel (or Escape) leaves both
// lists as they were.

import { useState } from 'react';
import {
  Button,
  Caption1,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  MessageBar,
  MessageBarBody,
  Subtitle2,
  Switch,
  tokens,
} from '@fluentui/react-components';
import {
  Add20Regular,
  Delete20Regular,
  Eye20Regular,
  EyeOff20Regular,
} from '@fluentui/react-icons';
import { useVariables, variableNameProblem } from '../host/requestVariables';
import { setRequestVariables, useRequestVariables } from '../state/requestScopedVariables';
import type { RequestVariable } from '../engine/variables';

interface Row extends RequestVariable {
  key: number;
}

let nextKey = 1;
const toRows = (list: readonly RequestVariable[]): Row[] =>
  list.map((v) => ({ ...v, key: nextKey++ }));
const toList = (rows: readonly Row[], secrets: boolean): RequestVariable[] =>
  rows.map((r) => ({
    name: r.name.trim(),
    value: r.value,
    ...(secrets && r.secret ? { secret: true } : {}),
  }));

/**
 * Editable rows for a list: start from `list` each time the dialog opens,
 * and follow it (it may still be loading, or the connection may switch)
 * until edited.
 */
function useRows(open: boolean, list: readonly RequestVariable[]) {
  const [rows, setRowsRaw] = useState<Row[]>(() => toRows(list));
  const [wasOpen, setWasOpen] = useState(open);
  const [base, setBase] = useState(list);
  const [edited, setEdited] = useState(false);
  if (open !== wasOpen || (!edited && list !== base)) {
    setWasOpen(open);
    setBase(list);
    if (open !== wasOpen) setEdited(false);
    setRowsRaw(toRows(list));
  }
  const setRows = (fn: (rs: Row[]) => Row[]) => {
    setEdited(true);
    setRowsRaw(fn);
  };
  const problems = rows.map((r, i) =>
    variableNameProblem(
      r.name.trim(),
      rows.filter((_, j) => j !== i).map((o) => ({ ...o, name: o.name.trim() })),
    ),
  );
  return { rows, setRows, problems };
}

export function VariablesDialog({
  open,
  onClose,
  modeId,
  requestName,
}: {
  open: boolean;
  onClose: () => void;
  /** The open mode: its request's variables are shown and saved too. */
  modeId?: string;
  /** The mode's name, for the request section's caption. */
  requestName?: string;
}) {
  const { variables, setVariables, org } = useVariables();
  const own = useRequestVariables(modeId ?? '');
  const env = useRows(open, variables);
  const req = useRows(open, own);
  const [revealed, setRevealed] = useState<Set<number>>(new Set());
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setRevealed(new Set());
  }

  const blocked = env.problems.some(Boolean) || (!!modeId && req.problems.some(Boolean));
  const envNames = new Set(env.rows.map((r) => r.name.trim()));

  const save = () => {
    setVariables(toList(env.rows, true));
    if (modeId) setRequestVariables(modeId, toList(req.rows, false));
    onClose();
  };

  const list = (
    { rows, setRows, problems }: ReturnType<typeof useRows>,
    secrets: boolean,
    addLabel: string,
  ) => {
    const update = (key: number, patch: Partial<RequestVariable>) =>
      setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    return (
      <>
        {rows.length === 0 && (
          <Caption1 style={{ color: tokens.colorNeutralForeground3, fontStyle: 'italic' }}>
            No variables yet.
          </Caption1>
        )}
        {rows.map((r, i) => {
          const show = !r.secret || revealed.has(r.key);
          const overrides = !secrets && !problems[i] && envNames.has(r.name.trim());
          return (
            <div
              key={r.key}
              role="group"
              aria-label={r.name ? `Variable ${r.name}` : 'New variable'}
              style={{
                display: 'grid',
                gridTemplateColumns: secrets ? '220px 1fr auto auto' : '220px 1fr auto',
                gap: 8,
                alignItems: 'start',
              }}
            >
              <Field
                label={i === 0 ? 'Name' : undefined}
                validationState={problems[i] ? 'error' : 'none'}
                validationMessage={problems[i] ?? undefined}
                hint={overrides ? "Used instead of the environment's value." : undefined}
              >
                <Input
                  aria-label="Name"
                  value={r.name}
                  placeholder="testAccountId"
                  onChange={(_, d) => update(r.key, { name: d.value })}
                  style={{ fontFamily: tokens.fontFamilyMonospace }}
                />
              </Field>
              <Field label={i === 0 ? 'Value' : undefined}>
                <Input
                  aria-label="Value"
                  type={show ? 'text' : 'password'}
                  value={r.value}
                  onChange={(_, d) => update(r.key, { value: d.value })}
                  style={{ fontFamily: tokens.fontFamilyMonospace }}
                  contentAfter={
                    r.secret ? (
                      <Button
                        appearance="transparent"
                        size="small"
                        icon={show ? <EyeOff20Regular /> : <Eye20Regular />}
                        aria-label={show ? 'Hide value' : 'Show value'}
                        onClick={() =>
                          setRevealed((s) => {
                            const n = new Set(s);
                            if (n.has(r.key)) n.delete(r.key);
                            else n.add(r.key);
                            return n;
                          })
                        }
                      />
                    ) : undefined
                  }
                />
              </Field>
              {secrets && (
                <Field label={i === 0 ? 'Secret' : undefined}>
                  <Switch
                    aria-label="Secret"
                    checked={!!r.secret}
                    onChange={(_, d) => update(r.key, { secret: d.checked })}
                  />
                </Field>
              )}
              <Field label={i === 0 ? ' ' : undefined}>
                <Button
                  appearance="subtle"
                  icon={<Delete20Regular />}
                  aria-label={`Delete ${r.name || 'variable'}`}
                  onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                />
              </Field>
            </div>
          );
        })}
        <div>
          <Button
            icon={<Add20Regular />}
            onClick={() => setRows((rs) => [...rs, { name: '', value: '', key: nextKey++ }])}
          >
            {addLabel}
          </Button>
        </div>
      </>
    );
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface style={{ maxWidth: 820 }}>
        <DialogBody>
          <DialogTitle>Variables</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Caption1 style={{ color: tokens.colorNeutralForeground2 }}>
              Write <code>{'{{name}}'}</code> in a record id, a text field, a filter value, a header
              or the JSON body, and Send uses the value set here.
            </Caption1>
            {modeId && (
              <section
                aria-label="This request"
                style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
              >
                <Subtitle2>This request</Subtitle2>
                <Caption1 style={{ color: tokens.colorNeutralForeground2 }}>
                  Saved with this {requestName ?? ''} request, and used before the
                  environment&apos;s values. Not for secrets: they&apos;re saved and exported with
                  the request.
                </Caption1>
                {list(req, false, 'Add request variable')}
              </section>
            )}
            <section
              aria-label="Environment"
              style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
            >
              {modeId && <Subtitle2>Environment</Subtitle2>}
              <Caption1 style={{ color: tokens.colorNeutralForeground2 }}>
                For <strong>{org || 'this environment'}</strong>; another environment has its own
                values. A secret is kept out of saved requests, run history and the Code tab.
              </Caption1>
              {!org && (
                <MessageBar intent="warning">
                  <MessageBarBody>
                    No environment is connected, so these values won&apos;t be kept.
                  </MessageBarBody>
                </MessageBar>
              )}
              {list(env, true, 'Add variable')}
            </section>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Cancel</Button>
            <Button appearance="primary" disabled={blocked} onClick={save}>
              Save
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
