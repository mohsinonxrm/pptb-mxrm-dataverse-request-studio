// Two responses side by side (#231): what differs, by row or by field, and
// the bodies as a JSON diff. Used by Compare runs; the left side is the
// older or reference response, the right side the one compared with it.

import { useMemo, useState } from 'react';
import {
  Badge,
  Caption1,
  Checkbox,
  Dropdown,
  Field,
  Option,
  Tab,
  TabList,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  Text,
  tokens,
} from '@fluentui/react-components';
import MonacoDiff from '../../monaco/MonacoDiff';
import {
  cellText,
  contextEntitySet,
  diffFields,
  diffRows,
  hasMorePages,
  keyCandidates,
  objectOf,
  rowsOf,
  stableJson,
  type CellChange,
  type Row,
} from '../../engine/compare/compareResponses';
import { estimateSize } from '../../state/runBodies';

export interface CompareSide {
  /** Column heading: "Older run", "Primary", … */
  label: string;
  status: number;
  body: unknown;
}

/** Rows a section lists before saying how many more there are. */
export const ROWS_SHOWN = 100;
/** JSON text (both sides) above which the JSON diff isn't drawn. */
export const MAX_JSON_DIFF_CHARS = 4_000_000;

const mono = { fontFamily: tokens.fontFamilyMonospace, fontSize: 12 } as const;

function CellsTable({ cells, left, right }: { cells: CellChange[]; left: string; right: string }) {
  return (
    <Table size="extra-small" aria-label="Changed columns" style={{ tableLayout: 'fixed' }}>
      <TableHeader>
        <TableRow>
          <TableHeaderCell style={{ width: '28%' }}>Column</TableHeaderCell>
          <TableHeaderCell>{left}</TableHeaderCell>
          <TableHeaderCell>{right}</TableHeaderCell>
        </TableRow>
      </TableHeader>
      <TableBody>
        {cells.map((c) => (
          <TableRow key={c.column}>
            <TableCell style={mono} title={c.column}>
              {c.column}
            </TableCell>
            <TableCell
              style={{ ...mono, color: tokens.colorPaletteRedForeground1 }}
              title={cellText(c.left, 4000)}
            >
              {cellText(c.left)}
            </TableCell>
            <TableCell
              style={{ ...mono, color: tokens.colorPaletteGreenForeground1 }}
              title={cellText(c.right, 4000)}
            >
              {cellText(c.right)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function RowList({ title, rows, keyName }: { title: string; rows: Row[]; keyName: string }) {
  if (rows.length === 0) return null;
  return (
    <section aria-label={title} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <Text weight="semibold">{title}</Text>
      {rows.slice(0, ROWS_SHOWN).map((r, i) => (
        <div
          key={`${String(r[keyName])}-${i}`}
          style={{ ...mono, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          title={cellText(r, 4000)}
        >
          <strong>{cellText(r[keyName])}</strong> {cellText(stripKey(r, keyName), 300)}
        </div>
      ))}
      {rows.length > ROWS_SHOWN && (
        <Caption1>
          {(rows.length - ROWS_SHOWN).toLocaleString()} more; the JSON tab has every row.
        </Caption1>
      )}
    </section>
  );
}

function stripKey(r: Row, key: string): Row {
  const { [key]: _k, ...rest } = r;
  return Object.fromEntries(Object.entries(rest).filter(([c]) => !c.includes('@')));
}

const isObject = (v: unknown) => !!v && typeof v === 'object';

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function ResponseCompare({
  left,
  right,
  preferredKey,
}: {
  left: CompareSide;
  right: CompareSide;
  /** The table's primary key, when known: rows are matched on it first. */
  preferredKey?: string | null;
}) {
  const [annotations, setAnnotations] = useState(false);
  const [pickedKey, setPickedKey] = useState<string | null>(null);

  const leftRows = useMemo(() => rowsOf(left.body), [left.body]);
  const rightRows = useMemo(() => rowsOf(right.body), [right.body]);
  const bothRows = leftRows && rightRows;
  const leftObj = useMemo(() => objectOf(left.body), [left.body]);
  const rightObj = useMemo(() => objectOf(right.body), [right.body]);
  const bothObjects = leftObj && rightObj;

  const candidates = useMemo(
    () =>
      leftRows && rightRows
        ? keyCandidates(leftRows, rightRows, {
            preferred: preferredKey,
            entitySet: contextEntitySet(left.body) ?? contextEntitySet(right.body),
          })
        : [],
    [leftRows, rightRows, preferredKey, left.body, right.body],
  );
  const key = pickedKey && candidates.includes(pickedKey) ? pickedKey : (candidates[0] ?? null);

  const rowDiff = useMemo(
    () =>
      leftRows && rightRows && key ? diffRows(leftRows, rightRows, key, { annotations }) : null,
    [leftRows, rightRows, key, annotations],
  );
  const fieldDiff = useMemo(
    () => (leftObj && rightObj ? diffFields(leftObj, rightObj, { annotations }) : null),
    [leftObj, rightObj, annotations],
  );

  const structured = !!(bothRows || bothObjects);
  const [tab, setTab] = useState<'diff' | 'json'>(structured ? 'diff' : 'json');
  const shownTab = structured ? tab : 'json';

  // Measured before serializing: a body kept for comparing can be ~20 M
  // characters, too large to pretty-print just to say so.
  const jsonTooLarge = useMemo(
    () => estimateSize(left.body) + estimateSize(right.body) > MAX_JSON_DIFF_CHARS,
    [left.body, right.body],
  );
  const showJson = shownTab === 'json' && !jsonTooLarge;
  const leftJson = useMemo(
    () => (showJson ? stableJson(left.body, { annotations }) : ''),
    [showJson, left.body, annotations],
  );
  const rightJson = useMemo(
    () => (showJson ? stableJson(right.body, { annotations }) : ''),
    [showJson, right.body, annotations],
  );
  // Neither rows nor objects: the badge says whether the bodies match.
  const sameBody = useMemo(
    () =>
      structured
        ? null
        : showJson
          ? leftJson === rightJson
          : stableJson(left.body, { annotations }) === stableJson(right.body, { annotations }),
    [structured, showJson, leftJson, rightJson, left.body, right.body, annotations],
  );
  const morePages = [left, right].filter((s) => hasMorePages(s.body)).map((s) => s.label);

  const theme =
    typeof document !== 'undefined' &&
    document.documentElement.getAttribute('data-theme') === 'dark'
      ? 'vs-dark'
      : 'light';

  // ── Summary ──
  const badges: Array<{
    text: string;
    color: 'success' | 'danger' | 'warning' | 'informative' | 'subtle';
  }> = [];
  if (left.status !== right.status)
    badges.push({
      text: `Status ${left.status || 'error'} → ${right.status || 'error'}`,
      color: 'informative',
    });
  if (rowDiff) {
    if (rowDiff.added.length)
      badges.push({ text: `${rowDiff.added.length.toLocaleString()} added`, color: 'success' });
    if (rowDiff.removed.length)
      badges.push({ text: `${rowDiff.removed.length.toLocaleString()} removed`, color: 'danger' });
    if (rowDiff.changed.length)
      badges.push({ text: `${rowDiff.changed.length.toLocaleString()} changed`, color: 'warning' });
    badges.push({ text: `${rowDiff.unchanged.toLocaleString()} unchanged`, color: 'subtle' });
  } else if (fieldDiff) {
    badges.push(
      fieldDiff.length
        ? {
            text: `${plural(fieldDiff.length, 'column')} differ${fieldDiff.length === 1 ? 's' : ''}`,
            color: 'warning',
          }
        : { text: 'Same values', color: 'subtle' },
    );
  } else if (sameBody !== null) {
    badges.push(
      sameBody
        ? { text: 'Same body', color: 'subtle' }
        : { text: 'Bodies differ', color: 'warning' },
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0 }}>
      <div
        style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}
        aria-label="Differences"
        role="group"
      >
        {badges.map((b) => (
          <Badge key={b.text} appearance="tint" color={b.color}>
            {b.text}
          </Badge>
        ))}
      </div>

      {/* The JSON tab follows the checkbox too, so any JSON object offers it. */}
      {(structured || isObject(left.body) || isObject(right.body)) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 12 }}>
          {bothRows && candidates.length > 0 && (
            <Field label="Match rows on" size="small">
              <Dropdown
                size="small"
                value={key ?? ''}
                selectedOptions={key ? [key] : []}
                onOptionSelect={(_, d) => d.optionValue && setPickedKey(d.optionValue)}
                style={{ minWidth: 200 }}
              >
                {candidates.map((c) => (
                  <Option key={c} value={c}>
                    {c}
                  </Option>
                ))}
              </Dropdown>
            </Field>
          )}
          <Checkbox
            label="Compare annotations (etag, formatted values)"
            checked={annotations}
            onChange={(_, d) => setAnnotations(!!d.checked)}
          />
        </div>
      )}

      {structured && (
        <TabList
          size="small"
          selectedValue={shownTab}
          onTabSelect={(_, d) => setTab(d.value as 'diff' | 'json')}
        >
          <Tab value="diff">{bothRows ? 'Rows' : 'Columns'}</Tab>
          <Tab value="json">JSON</Tab>
        </TabList>
      )}

      {bothRows && morePages.length > 0 && (
        <Caption1>
          {morePages.join(' and ')} {morePages.length === 1 ? 'has' : 'have'} more pages that
          weren’t loaded, so rows on them show as added or removed. Retrieve all loads every page.
        </Caption1>
      )}

      {shownTab === 'diff' && bothRows && !key && (
        <Caption1>
          No column is present and distinct in every row of both responses, so rows can’t be
          matched. Add the primary key to $select, or compare the JSON.
        </Caption1>
      )}

      {shownTab === 'diff' && rowDiff && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            overflow: 'auto',
            maxHeight: 460,
          }}
        >
          {rowDiff.added.length + rowDiff.removed.length + rowDiff.changed.length === 0 && (
            <Caption1>Every row matches.</Caption1>
          )}
          {rowDiff.changed.length > 0 && (
            <section
              aria-label="Changed rows"
              style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
            >
              <Text weight="semibold">Changed</Text>
              {rowDiff.changed.slice(0, ROWS_SHOWN).map((c) => (
                <div key={c.key} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <Caption1 style={mono}>
                    {rowDiff.key} {c.key}
                  </Caption1>
                  <CellsTable cells={c.cells} left={left.label} right={right.label} />
                </div>
              ))}
              {rowDiff.changed.length > ROWS_SHOWN && (
                <Caption1>
                  {(rowDiff.changed.length - ROWS_SHOWN).toLocaleString()} more; the JSON tab has
                  every row.
                </Caption1>
              )}
            </section>
          )}
          <RowList
            title={`Added (only in ${right.label})`}
            rows={rowDiff.added}
            keyName={rowDiff.key}
          />
          <RowList
            title={`Removed (only in ${left.label})`}
            rows={rowDiff.removed}
            keyName={rowDiff.key}
          />
        </div>
      )}

      {shownTab === 'diff' && fieldDiff && (
        <div style={{ overflow: 'auto', maxHeight: 460 }}>
          {fieldDiff.length === 0 ? (
            <Caption1>Every column has the same value.</Caption1>
          ) : (
            <CellsTable cells={fieldDiff} left={left.label} right={right.label} />
          )}
        </div>
      )}

      {shownTab === 'json' &&
        (!showJson || leftJson.length + rightJson.length > MAX_JSON_DIFF_CHARS ? (
          <Caption1>
            These bodies are too large for the JSON diff.
            {bothRows ? ' The Rows tab compares them.' : ''}
          </Caption1>
        ) : (
          <div style={{ border: `1px solid ${tokens.colorNeutralStroke2}`, height: 460 }}>
            <MonacoDiff
              height={460}
              language="json"
              original={leftJson}
              modified={rightJson}
              theme={theme}
              options={{
                readOnly: true,
                originalEditable: false,
                renderSideBySide: true,
                minimap: { enabled: false },
                scrollBeyondLastLine: false,
                fontSize: 12,
                automaticLayout: true,
              }}
            />
          </div>
        ))}
    </div>
  );
}
