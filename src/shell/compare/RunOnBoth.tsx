// Run on both connections (#231): send the request to the primary and the
// second connection picked in ToolBox, then compare the two responses. Shown
// in the URL bar beside Execute, only when ToolBox gave the tool a second
// connection. A write asks first, naming both environments. Nothing here
// touches the mode's own results or Recent runs.

import { useEffect, useRef, useState } from 'react';
import {
  Button,
  Caption1,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Spinner,
  Text,
  Tooltip,
  tokens,
} from '@fluentui/react-components';
import { BranchCompare20Regular } from '@fluentui/react-icons';
import {
  getSession,
  readSecondaryConnection,
  type ConnectionTarget,
  type HostSession,
  type SecondaryConnection,
} from '../../host/pptbBridge';
import { useHostSession } from '../../host/HostContext';
import type { ExecResult } from '../../engine/dataverseExecutor';
import type { WriteConfirmSpec } from '../../engine/writeConfirm';
import { confirmWrite, EnvironmentBadge, type WriteTarget } from '../confirmWrite';
import { notify } from '../dialogs';
import { ResponseCompare } from './ResponseCompare';

/** Sends the mode's request to one connection. */
export type SendTo = (target: ConnectionTarget) => Promise<ExecResult>;

interface Side {
  target: WriteTarget;
  result?: ExecResult;
}

const primaryOf = (s: HostSession): WriteTarget => ({
  connectionName: s.connectionName,
  environmentUrl: s.environmentUrl,
  environment: s.environment,
});

const targetOf = (c: SecondaryConnection | null): WriteTarget | null =>
  c ? { connectionName: c.name, environmentUrl: c.url, environment: c.environment } : null;
const secondaryOf = (s: HostSession): WriteTarget | null => targetOf(s.secondary);

const hostOf = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');
const sameHost = (a: string, b: string | undefined) =>
  hostOf(a).toLowerCase() === hostOf(b ?? '').toLowerCase();
const nameOf = (t: WriteTarget) => t.connectionName || hostOf(t.environmentUrl) || 'connection';

/** A side that wasn't sent, shown like a failed request. */
const notSent = (message: string): ExecResult => ({
  status: 0,
  statusText: 'Not sent',
  ms: 0,
  bytes: 0,
  ok: false,
  outcome: 'error',
  body: { error: { message } },
  headers: {},
});

/** The error message of a failed result, if it has one. */
function errorText(r: ExecResult): string | null {
  if (r.ok) return null;
  const e = (r.body as { error?: { message?: unknown } } | null)?.error;
  return typeof e?.message === 'string' ? e.message : null;
}

function SideStatus({ label, side }: { label: string; side: Side }) {
  const r = side.result;
  const err = r ? errorText(r) : null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <Text weight="semibold">{label}</Text>
        <Text>{nameOf(side.target)}</Text>
        <EnvironmentBadge environment={side.target.environment} />
        {!r && <Spinner size="extra-tiny" label="Sending…" labelPosition="after" />}
        {r && (
          <Caption1
            style={{
              color: r.ok ? tokens.colorPaletteGreenForeground1 : tokens.colorPaletteRedForeground1,
            }}
          >
            {r.status || 'Error'} {r.statusText} · {r.ms} ms
          </Caption1>
        )}
      </div>
      {err && (
        <Caption1 style={{ color: tokens.colorPaletteRedForeground1, wordBreak: 'break-word' }}>
          {err}
        </Caption1>
      )}
    </div>
  );
}

export function RunOnBoth({
  send,
  disabledReason,
  loading,
  method,
  writeConfirm,
  verb,
  productionSafeMode,
  onBusyChange,
}: {
  send: SendTo;
  disabledReason: string | null | undefined;
  /** The mode's own Execute is running. */
  loading: boolean;
  /** A write asks first, naming both environments; GET is the only read. */
  method: string;
  /** What the write changes, for the confirmation. */
  writeConfirm: WriteConfirmSpec | null | undefined;
  verb: string;
  productionSafeMode: boolean;
  /** True from the click until both answers are in (or it stops): Execute waits. */
  onBusyChange?: (busy: boolean) => void;
}) {
  const session = useHostSession();
  const [open, setOpen] = useState(false);
  const [sides, setSides] = useState<{ primary: Side; secondary: Side } | null>(null);
  const busy = useRef(false);
  const mounted = useRef(true);
  // A run's answers land only in the dialog that started them.
  const runId = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const secondary = secondaryOf(session);
  const hasSecondary = !!secondary;
  const running = !!sides && (!sides.primary.result || !sides.secondary.result);
  // The second connection removed in ToolBox: forget the dialog and its run,
  // so it can't come back by itself, with old names, when one is added again.
  useEffect(() => {
    if (hasSecondary) return;
    runId.current++;
    setOpen(false);
    setSides(null);
  }, [hasSecondary]);
  if (!secondary) return null;
  const primary = primaryOf(session);

  const setBusy = (b: boolean) => {
    busy.current = b;
    onBusyChange?.(b);
  };
  const changed = () =>
    notify('A connection changed in ToolBox. Run on both again to confirm the new targets.', {
      title: 'Not sent',
    });

  const start = async () => {
    if (busy.current || loading || disabledReason) return;
    setBusy(true);
    try {
      // The second connection as ToolBox routes it now, not as last heard.
      const s = targetOf(await readSecondaryConnection());
      const at = getSession();
      const p = primaryOf(at);
      if (!s || !mounted.current) return;
      // Any write asks, even one whose mode has no spec to give yet.
      const spec: WriteConfirmSpec | null =
        writeConfirm ??
        (method === 'GET'
          ? null
          : { operation: verb, scope: { kind: 'text', text: 'One request' }, highImpact: true });
      if (spec) {
        const ok = await confirmWrite(spec, [p, s], {
          productionSafeMode,
          verb: `${verb} on both`,
        });
        if (!ok || !mounted.current) return;
        // Send only to the environments the dialog named.
        const again = await readSecondaryConnection();
        if (!mounted.current) return;
        if (
          getSession().environmentUrl !== at.environmentUrl ||
          !sameHost(s.environmentUrl, again?.url)
        ) {
          changed();
          return;
        }
      }
      const id = ++runId.current;
      setSides({ primary: { target: p }, secondary: { target: s } });
      setOpen(true);
      // One after the other: each can raise the host's header prompt.
      const first = await send('primary');
      if (!mounted.current || id !== runId.current) return;
      setSides((v) => (v ? { ...v, primary: { ...v.primary, result: first } } : v));
      // ToolBox routes 'secondary' to whatever slot 2 holds when the call is
      // made: check it's still the one shown (and confirmed) before sending.
      const still = await readSecondaryConnection();
      if (!mounted.current || id !== runId.current) return;
      const second = sameHost(s.environmentUrl, still?.url)
        ? await send('secondary')
        : notSent(
            'Not sent: the second connection changed in ToolBox after this run started. Run on both again.',
          );
      if (!mounted.current || id !== runId.current) return;
      setSides((v) => (v ? { ...v, secondary: { ...v.secondary, result: second } } : v));
    } catch (e) {
      console.error('Run on both connections failed', e);
    } finally {
      if (mounted.current) setBusy(false);
      else busy.current = false;
    }
  };

  const tip =
    disabledReason ??
    `Send this request to ${nameOf(primary)} and ${nameOf(secondary)}, and compare the responses`;
  const done = sides?.primary.result && sides?.secondary.result;

  return (
    <>
      <Tooltip content={tip} relationship={disabledReason ? 'description' : 'label'}>
        <Button
          appearance="secondary"
          size="medium"
          icon={running ? <Spinner size="tiny" /> : <BranchCompare20Regular />}
          disabled={!!disabledReason || loading || running}
          onClick={() => void start()}
        >
          Run on both
        </Button>
      </Tooltip>
      {/* It stays open until both answers are in: closed mid-run, they'd be
          lost, and seeing them again would mean sending the request again. */}
      <Dialog open={open} onOpenChange={(_, d) => (d.open || !running) && setOpen(d.open)}>
        <DialogSurface style={{ maxWidth: 1100, width: 'calc(100vw - 48px)' }}>
          <DialogBody>
            <DialogTitle>Compare connections</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>
                The same request, sent to each connection, headers included (an impersonated user
                must exist in both). The request is built from the primary&rsquo;s metadata. These
                responses aren&rsquo;t added to Recent runs.
              </Caption1>
              {sides && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <SideStatus label="Primary" side={sides.primary} />
                  <SideStatus label="Secondary" side={sides.secondary} />
                </div>
              )}
              {done && sides && (
                <ResponseCompare
                  left={{
                    label: 'Primary',
                    status: sides.primary.result!.status,
                    body: sides.primary.result!.body,
                  }}
                  right={{
                    label: 'Secondary',
                    status: sides.secondary.result!.status,
                    body: sides.secondary.result!.body,
                  }}
                />
              )}
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" disabled={running} onClick={() => setOpen(false)}>
                Close
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  );
}
