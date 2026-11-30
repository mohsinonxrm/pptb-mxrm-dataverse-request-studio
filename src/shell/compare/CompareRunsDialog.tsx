// Compare runs (#231): pick two of a mode's runs from this session and see
// how their responses differ. Only runs whose body this session kept can be
// compared (state/runBodies): history keeps no bodies.

import { useMemo, useState } from 'react';
import {
  Button,
  Caption1,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Field,
  Option,
  tokens,
} from '@fluentui/react-components';
import type { RecentRun } from '../../state/readState';
import { getRunBody, useRunBodiesVersion } from '../../state/runBodies';
import { tableNameFromState } from '../../state/savedRequests';
import { metadata } from '../../host/metadataProvider';
import { runDetail } from '../runLabels';
import { ResponseCompare } from './ResponseCompare';

/** "GET 10:41:22 · 200 · 12 rows": the time to the second, so close runs differ. */
export function runOptionText(r: RecentRun): string {
  const time = new Date(r.ts).toLocaleTimeString();
  return `${r.method} ${time} · ${r.status || 'error'}${runDetail(r)}`;
}

/** The runs this session kept a body for (or found too large). */
export function comparableRuns(runs: readonly RecentRun[]): RecentRun[] {
  return runs.filter((r) => getRunBody(r.modeId, r.id) !== undefined);
}

export function CompareRunsDialog({
  open,
  onOpenChange,
  modeName,
  runs,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  modeName: string;
  /** The mode's runs, newest first. */
  runs: readonly RecentRun[];
}) {
  const version = useRunBodiesVersion();
  const listed = useMemo(
    () => comparableRuns(runs),
    // `version`: a body kept or forgotten changes the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [runs, version],
  );
  const usable = listed.filter((r) => !getRunBody(r.modeId, r.id)?.tooLarge);
  const [aId, setAId] = useState<string | null>(null);
  const [bId, setBId] = useState<string | null>(null);

  // Opening picks the two newest, the older as A, before the first render
  // (so the last pair never flashes). Later runs don't move the picks.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setBId(usable[0]?.id ?? null);
      setAId(usable[1]?.id ?? null);
    }
  }

  const a = listed.find((r) => r.id === aId);
  const b = listed.find((r) => r.id === bId);
  const aBody = a ? getRunBody(a.modeId, a.id) : undefined;
  const bBody = b ? getRunBody(b.modeId, b.id) : undefined;
  const table = tableNameFromState(b?.snapshot ?? a?.snapshot);
  const preferredKey = table !== '—' ? (metadata.peekTable(table)?.primaryKey ?? null) : null;

  const picker = (label: string, value: RecentRun | undefined, set: (id: string) => void) => (
    <Field label={label} style={{ flex: 1, minWidth: 0 }}>
      <Dropdown
        value={value ? runOptionText(value) : ''}
        selectedOptions={value ? [value.id] : []}
        placeholder="Pick a run"
        onOptionSelect={(_, d) => d.optionValue && set(d.optionValue)}
      >
        {listed.map((r) => {
          const tooLarge = !!getRunBody(r.modeId, r.id)?.tooLarge;
          return (
            <Option key={r.id} value={r.id} text={runOptionText(r)} disabled={tooLarge}>
              {runOptionText(r)}
              {tooLarge ? ' · too large to compare' : ''}
            </Option>
          );
        })}
      </Dropdown>
    </Field>
  );

  return (
    <Dialog open={open} onOpenChange={(_, d) => onOpenChange(d.open)}>
      <DialogSurface style={{ maxWidth: 1100, width: 'calc(100vw - 48px)' }}>
        <DialogBody>
          <DialogTitle>Compare {modeName} runs</DialogTitle>
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>
              Runs from this session. Their responses are kept in memory only, until DRS closes or
              history is cleared.
            </Caption1>
            {usable.length < 2 ? (
              <Caption1>
                Run the request at least twice in this session to compare the responses.
              </Caption1>
            ) : (
              <>
                <div style={{ display: 'flex', gap: 12 }}>
                  {picker('Run A', a, setAId)}
                  {picker('Run B', b, setBId)}
                </div>
                {a && b && a.url !== b.url && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <Caption1>The runs sent different URLs:</Caption1>
                    {[a, b].map((r, i) => (
                      <Caption1
                        key={r.id}
                        style={{ fontFamily: tokens.fontFamilyMonospace, wordBreak: 'break-all' }}
                      >
                        {i === 0 ? 'A' : 'B'}: {r.url}
                      </Caption1>
                    ))}
                  </div>
                )}
                {a && b && a.id === b.id && <Caption1>Pick two different runs.</Caption1>}
                {/* A run can grow too large while open (Retrieve all loading pages). */}
                {aBody?.tooLarge && (
                  <Caption1>Run A is too large to compare. Pick another run.</Caption1>
                )}
                {bBody?.tooLarge && (
                  <Caption1>Run B is too large to compare. Pick another run.</Caption1>
                )}
                {a &&
                  b &&
                  a.id !== b.id &&
                  aBody &&
                  bBody &&
                  !aBody.tooLarge &&
                  !bBody.tooLarge && (
                    <ResponseCompare
                      // A new pair starts with its own key and tab.
                      key={`${a.id}|${b.id}`}
                      left={{ label: 'Run A', status: a.status, body: aBody.body }}
                      right={{ label: 'Run B', status: b.status, body: bBody.body }}
                      preferredKey={preferredKey}
                    />
                  )}
              </>
            )}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
