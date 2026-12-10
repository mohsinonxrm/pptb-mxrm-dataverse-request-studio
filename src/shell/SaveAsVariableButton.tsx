// "Save as variable" (#227 PR 4): keep a value from a response, such as a
// created record's id or its ETag, as an environment variable, so the next
// request can use it as {{name}}.
//
// The name is asked for in a popover, prefilled with a suggestion. An
// existing variable of that name gets the new value (a secret stays
// secret); otherwise one is added to the active environment's list.

import { useState } from 'react';
import {
  Button,
  Caption1,
  Field,
  Input,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  tokens,
} from '@fluentui/react-components';
import { BracesVariable20Regular } from '@fluentui/react-icons';
import { useVariables, variableNameProblem } from '../host/requestVariables';
import { announce } from '../primitives/announce';
import type { RequestVariable } from '../engine/variables';

/** `list` with `name` set to `value`: replaced in place (secret kept), else appended. */
export function withVariable(
  list: readonly RequestVariable[],
  name: string,
  value: string,
): RequestVariable[] {
  const i = list.findIndex((v) => v.name === name);
  if (i < 0) return [...list, { name, value }];
  return list.map((v, j) => (j === i ? { ...v, value } : v));
}

/** A variable name from free text: `account id` → `accountId`. */
export function suggestVariableName(...parts: string[]): string {
  const words = parts
    .join(' ')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  const name = words
    .map((w, i) =>
      i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1),
    )
    .join('');
  return /^[A-Za-z_]/.test(name) ? name : `v${name}`;
}

export function SaveAsVariableButton({
  value,
  suggestedName,
  what,
}: {
  value: string;
  suggestedName: string;
  /** What's saved, for the button's description: "the record ID". */
  what: string;
}) {
  const { variables, setVariables, org } = useVariables();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(suggestedName);
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const trimmed = name.trim();
  const existing = variables.find((v) => v.name === trimmed);
  // Reusing a name is the point here, so only the name's shape is checked.
  const problem = variableNameProblem(trimmed, []);

  const save = () => {
    if (problem) return;
    setVariables(withVariable(variables, trimmed, value));
    setSavedAs(trimmed);
    setOpen(false);
    announce(`Saved as {{${trimmed}}}`);
  };

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <Popover
        open={open}
        onOpenChange={(_, d) => {
          setOpen(d.open);
          if (d.open) setName(savedAs ?? suggestedName);
        }}
        positioning="below-start"
        trapFocus
      >
        <PopoverTrigger disableButtonEnhancement>
          <Button
            size="small"
            appearance="subtle"
            icon={<BracesVariable20Regular />}
            title={`Keep ${what} as a {{variable}} for ${org || 'this environment'}`}
          >
            Save as variable
          </Button>
        </PopoverTrigger>
        <PopoverSurface style={{ display: 'flex', flexDirection: 'column', gap: 10, width: 340 }}>
          <Field
            label="Variable name"
            validationState={problem ? 'error' : 'none'}
            validationMessage={problem ?? undefined}
            hint={
              existing
                ? existing.secret
                  ? `Replaces the secret {{${trimmed}}}'s value; it stays secret.`
                  : `Replaces {{${trimmed}}}'s current value.`
                : `Added to ${org || 'this environment'}'s variables.`
            }
          >
            <Input
              value={name}
              onChange={(_, d) => setName(d.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') save();
              }}
              style={{ fontFamily: tokens.fontFamilyMonospace }}
            />
          </Field>
          <Caption1
            style={{
              color: tokens.colorNeutralForeground3,
              fontFamily: tokens.fontFamilyMonospace,
              wordBreak: 'break-all',
            }}
          >
            {value}
          </Caption1>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Button size="small" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button size="small" appearance="primary" disabled={!!problem} onClick={save}>
              Save
            </Button>
          </div>
        </PopoverSurface>
      </Popover>
      {savedAs && (
        <Caption1 role="status" style={{ color: tokens.colorNeutralForeground2 }}>
          Saved as <code>{`{{${savedAs}}}`}</code>
        </Caption1>
      )}
    </span>
  );
}
