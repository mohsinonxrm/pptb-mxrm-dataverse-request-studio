// The Variables dialog (#227): the active environment's `{{name}}` values.
//
// Edits are kept in the dialog until Save, so Cancel (or Escape) leaves the
// stored list as it was. A secret's value is masked, with a button to show
// it while editing; it's stored only in the ToolBox settings store (see
// host/requestVariables).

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
import type { RequestVariable } from '../engine/variables';

interface Row extends RequestVariable {
  key: number;
}

let nextKey = 1;
const toRows = (list: readonly RequestVariable[]): Row[] =>
  list.map((v) => ({ ...v, key: nextKey++ }));

export function VariablesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { variables, setVariables, org } = useVariables();
  const [rows, setRowsRaw] = useState<Row[]>(() => toRows(variables));
  const [revealed, setRevealed] = useState<Set<number>>(new Set());
  // Start from the stored list each time the dialog opens, and follow it
  // (it may still be loading, or the connection may switch) until edited.
  const [wasOpen, setWasOpen] = useState(open);
  const [base, setBase] = useState(variables);
  const [edited, setEdited] = useState(false);
  if (open !== wasOpen || (!edited && variables !== base)) {
    setWasOpen(open);
    setBase(variables);
    if (open !== wasOpen) setEdited(false);
    setRowsRaw(toRows(variables));
    if (open !== wasOpen) setRevealed(new Set());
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
  const blocked = problems.some(Boolean);
  const update = (key: number, patch: Partial<RequestVariable>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const save = () => {
    setVariables(
      rows.map((r) => ({
        name: r.name.trim(),
        value: r.value,
        ...(r.secret ? { secret: true } : {}),
      })),
    );
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface style={{ maxWidth: 820 }}>
        <DialogBody>
          <DialogTitle>Variables</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Caption1 style={{ color: tokens.colorNeutralForeground2 }}>
              Write <code>{'{{name}}'}</code> in a record id, a text field, a filter value, a header
              or the JSON body, and Send uses the value set here for{' '}
              <strong>{org || 'this environment'}</strong>. Another environment has its own values.
              A secret is kept out of saved requests, run history and the Code tab.
            </Caption1>
            {!org && (
              <MessageBar intent="warning">
                <MessageBarBody>
                  No environment is connected, so these values won&apos;t be kept.
                </MessageBarBody>
              </MessageBar>
            )}
            {rows.length === 0 && (
              <Caption1 style={{ color: tokens.colorNeutralForeground3, fontStyle: 'italic' }}>
                No variables yet.
              </Caption1>
            )}
            {rows.map((r, i) => {
              const show = !r.secret || revealed.has(r.key);
              return (
                <div
                  key={r.key}
                  role="group"
                  aria-label={r.name ? `Variable ${r.name}` : 'New variable'}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '220px 1fr auto auto',
                    gap: 8,
                    alignItems: 'start',
                  }}
                >
                  <Field
                    label={i === 0 ? 'Name' : undefined}
                    validationState={problems[i] ? 'error' : 'none'}
                    validationMessage={problems[i] ?? undefined}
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
                  <Field label={i === 0 ? 'Secret' : undefined}>
                    <Switch
                      aria-label="Secret"
                      checked={!!r.secret}
                      onChange={(_, d) => update(r.key, { secret: d.checked })}
                    />
                  </Field>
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
                Add variable
              </Button>
            </div>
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
