// Before and after (#231): the row read just before an Update or Upsert and
// just after it, compared field by field. Shown in Results under the write's
// result card.
import { Caption1, Spinner, Text, tokens } from '@fluentui/react-components';
import type { ExecResult } from '../../engine/dataverseExecutor';
import { ResponseCompare } from './ResponseCompare';

export interface BeforeAfterRun {
  /** The read before sending; null while it runs. */
  before: ExecResult | null;
  /** The read after; null while it runs, or when it wasn't made. */
  after: ExecResult | null;
  /** Why there's no after read (the write failed), when there isn't one. */
  skipped?: string;
}

/**
 * A new row's columns that got a value. Every other column of a created row
 * is null, so listing them as "— → null" says nothing.
 */
const withValues = (row: unknown): unknown =>
  row && typeof row === 'object' && !Array.isArray(row)
    ? Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null))
    : row;

const errorText = (r: ExecResult): string => {
  const e = (r.body as { error?: { message?: unknown } } | null)?.error;
  return typeof e?.message === 'string' ? e.message : `${r.status || 'Error'} ${r.statusText}`;
};

export function BeforeAfter({ run }: { run: BeforeAfterRun }) {
  const { before, after, skipped } = run;
  const noRowBefore = before?.status === 404;
  const beforeFailed = !!before && !before.ok && !noRowBefore;
  const afterFailed = !!after && !after.ok;
  const note = (text: string, error = false) => (
    <Caption1
      style={{
        color: error ? tokens.colorPaletteRedForeground1 : tokens.colorNeutralForeground3,
        wordBreak: 'break-word',
      }}
    >
      {text}
    </Caption1>
  );

  return (
    <section
      aria-label="Before and after"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        marginTop: 16,
        paddingTop: 12,
        borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
      }}
    >
      <Text weight="semibold">Before and after</Text>
      {(!before || (!after && !skipped)) && (
        <Spinner
          size="extra-tiny"
          label={before ? 'Reading the row after…' : 'Reading the row before…'}
          labelPosition="after"
        />
      )}
      {noRowBefore &&
        note(
          after?.ok
            ? 'There was no row before: this request created it. Columns it left empty aren’t listed.'
            : 'There was no row before.',
        )}
      {beforeFailed && note(`Couldn’t read the row before: ${errorText(before!)}`, true)}
      {skipped && note(skipped)}
      {afterFailed && note(`Couldn’t read the row after: ${errorText(after!)}`, true)}
      {before && after && after.ok && (before.ok || noRowBefore) && (
        <ResponseCompare
          // No row before: every column is new, and the 404 isn't a status change.
          left={{
            label: 'Before',
            status: before.ok ? before.status : after.status,
            body: before.ok ? before.body : {},
          }}
          right={{
            label: 'After',
            status: after.status,
            body: before.ok ? after.body : withValues(after.body),
          }}
        />
      )}
    </section>
  );
}
