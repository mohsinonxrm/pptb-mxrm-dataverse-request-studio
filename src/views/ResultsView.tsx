import { lazy, Suspense, useState, type ReactNode } from 'react';
import { SaveAsVariableButton, suggestVariableName } from '../shell/SaveAsVariableButton';
import {
  TabList,
  Tab,
  Button,
  Caption1,
  Text,
  tokens,
  Tooltip,
  Spinner,
  MessageBar,
  MessageBarBody,
  MessageBarActions,
  Link,
} from '@fluentui/react-components';
import {
  Dismiss20Regular,
  Copy20Regular,
  DocumentSearch20Regular,
  ErrorCircle20Regular,
  LockClosed20Regular,
  ShieldDismiss20Regular,
  Filter20Regular,
  FilterDismiss20Regular,
  Link20Regular,
  DocumentCopy20Regular,
  Clock20Regular,
  ArrowClockwise20Regular,
} from '@fluentui/react-icons';
import {
  SERVICE_PROTECTION_DOCS,
  SERVICE_PROTECTION_SCOPE,
  serviceProtectionLimit,
} from '../engine/serviceProtection';
import { useStudioStyles } from '../primitives/styles';
import { ResultsSummaryBar } from './results/ResultsSummaryBar';
import { useAnnounceResult } from '../primitives/announce';
import {
  HEADER_CONSENT_DECLINED_CODE,
  HEADER_REJECTED_CODE,
  readCount,
  type ExecResult,
} from '../engine/dataverseExecutor';
import { noStatusAdvice } from './results/noStatusAdvice';
import { ResultsGrid } from './results/ResultsGrid';
import { ResultsCommandBar } from './results/ResultsCommandBar';
import { ChangeTrackingBar } from './results/ChangeTrackingBar';
import { deletedRowCount } from '../engine/changeTracking';
import type { GridExportView } from './results/exportResults';
import { usePersistedSettings } from '../host/usePersistedSettings';
import { RecordDetailCard } from './detail/RecordDetailCard';
import type { WriteResultContext } from './results/WriteResultCard';
import type { ExpandSpec } from '../editors/ExpandEditor';
import type { OrderbySpec } from '../editors/OrderbyEditor';
import { copyText } from '../shell/copy';
import { TestsButton, useRequestTestRun } from '../shell/tests/RequestTests';
import { ENV } from '../env/environment';
import { useScopedEntities } from '../host/useScopedEntities';
import {
  describeMissingPrivilege,
  errorReport,
  missingPrivilege,
  notFoundSegment,
  suggestEntitySet,
} from './results/nextSteps';

// The write-result card only shows after a write, so it isn't in the
// startup bundle with Retrieve Multiple (#236).
const WriteResultCard = lazy(() =>
  import('./results/WriteResultCard').then((m) => ({ default: m.WriteResultCard })),
);

/** The request URL as sent: modes pass it relative to the org host. Like the
 *  URL bar, it reads `https:///…` when there's no connection. */
function absoluteUrl(url: string | undefined): string | undefined {
  return url && url.startsWith('/') ? `https://${ENV.host}${url}` : url;
}

export type ResultsTab = 'data' | 'json' | 'headers';

export function ResultsView({
  result,
  table,
  mode,
  select,
  expand,
  orderby,
  requestUrl,
  isLoadingMore,
  onRefresh,
  onLoadMore,
  onRetrieveAll,
  onStopLoadingMore,
  loadMoreError,
  onRetryLoadMore,
  onDismissLoadMoreError,
  loadMoreNotice,
  onContinueLoadMore,
  onDismissLoadMoreNotice,
  writeContext,
  afterWriteCard,
  preferredColumnOrder,
  method = 'GET',
  onEditFilter,
  onRunWithoutFilter,
  onUseEntitySet,
  notice,
  loading = false,
  changeTracking,
  onUseEtag,
}: {
  result: ExecResult | null;
  table?: string;
  /** 'multi' shows DataGrid; 'single' shows a Detail card; 'next' shows Grid like multi */
  mode: 'multi' | 'single' | 'next';
  /** Active root $select — drives column order in the grid. */
  select?: string[];
  /** Active $expand — drives nested-column header labels in the grid. */
  expand?: ExpandSpec[];
  /** Active $orderby — drives sort-indicator arrows on the grid headers. */
  orderby?: OrderbySpec[];
  /** Full resolved URL for Copy URL in the command bar. */
  requestUrl?: string;
  /** True while a follow-up page is being fetched. */
  isLoadingMore?: boolean;
  /** Re-run the request. */
  onRefresh?: () => void;
  /** Fetch the next page via @odata.nextLink (called by the grid near bottom). */
  onLoadMore?: () => void;
  /** Walk every page until exhausted. */
  onRetrieveAll?: () => void;
  /** Stop an in-flight next-page fetch / Retrieve all, keeping rows loaded so far. */
  onStopLoadingMore?: () => void;
  /** Last next-page failure; rendered as an error bar above the grid. */
  loadMoreError?: string | null;
  /** Retry the failed next page. */
  onRetryLoadMore?: () => void;
  onDismissLoadMoreError?: () => void;
  /** Why Retrieve all paused with pages left (#223); rendered with Continue. */
  loadMoreNotice?: string | null;
  onContinueLoadMore?: () => void;
  onDismissLoadMoreNotice?: () => void;
  /**
   * Write-mode context. When supplied AND `mode === 'single'`, the
   * results pane renders WriteResultCard (operation-specific success /
   * failure narrative + actions) instead of the bare RecordDetailCard.
   * 204 No Content responses (Delete / Update / Merge / Upsert-updated)
   * still get a meaningful confirmation card this way.
   */
  writeContext?: WriteResultContext;
  /** Shown under the write's result card: Before and after (#231). */
  afterWriteCard?: React.ReactNode;
  /**
   * Column-order hint forwarded to ResultsGrid. Modes whose projection
   * isn't expressed via $select (Predefined Query reads from layoutxml)
   * pass this to keep the grid columns aligned with the source view's
   * column order. Ignored when `select` is non-empty.
   */
  preferredColumnOrder?: string[];
  /** HTTP method of the request, for the error report (#291). */
  method?: string;
  /** 0 rows: open the $filter node in the builder (#291). */
  onEditFilter?: () => void;
  /** 0 rows: drop the $filter and run again (#291). */
  onRunWithoutFilter?: () => void;
  /** 404 on an unknown entity set: switch the request to the suggested
   *  set (#291). Without it the suggestion is shown as text only. */
  onUseEntitySet?: (segment: string, entitySet: string) => void;
  /** A message bar above the results, e.g. "Ran without $filter". */
  notice?: ReactNode;
  /** A run is in flight: Try again waits for it (#269). */
  loading?: boolean;
  /**
   * Change tracking (#233): the newest `@odata.deltaLink`, with Get changes.
   * Kept when Get changes fails, so it can be tried again.
   */
  changeTracking?: {
    deltaLink: string;
    onGetChanges?: () => void;
    gettingChanges?: boolean;
    /** The results are a delta link's: the changes since the previous one. */
    isDelta?: boolean;
  };
  /**
   * Put a returned ETag into this mode's Precondition as If-Match (#225).
   * The Headers tab offers it when the response has an `etag` header, or
   * failing that a body `@odata.etag`. Without it, no button.
   */
  onUseEtag?: (etag: string) => void;
}) {
  const [tab, setTab] = useState<ResultsTab>('data');
  // Grid-local UI state. We hoist it here (not inside ResultsGrid) so the
  // command bar can drive it without prop-drilling through the grid.
  const [searchQuery, setSearchQuery] = useState('');
  // Row density is a persisted display setting (#16).
  const [settings, setSettings] = usePersistedSettings();
  const density = settings.gridDensity;
  // What the grid lists (columns + rows after search) — CSV export writes this.
  const [gridView, setGridView] = useState<GridExportView | null>(null);
  const [showFilterRow, setShowFilterRow] = useState(false);
  const s = useStudioStyles();
  useAnnounceResult(result);
  // Request tests (#267): every response, whatever its shape or outcome.
  const testRun = useRequestTestRun(result);

  if (!result) {
    return (
      <div className={s.emptyState}>
        <DocumentSearch20Regular style={{ width: 48, height: 48, opacity: 0.5 }} />
        <Text size={400} weight="semibold">
          Nothing run yet
        </Text>
        <Caption1>
          Click <strong>Execute</strong> in the URL bar to run the request.
        </Caption1>
      </div>
    );
  }

  // Read-mode errors (multi / next) still go through the generic ErrorState —
  // it has the 401 / 403 / 404 icon families and a JSON-body preview. Write
  // modes (`writeContext` present) have operation-specific failure copy
  // baked into WriteResultCard (412 = "ETag stale" / "precondition failed",
  // 409 = duplicate-detect, etc.), so we fall through and let it render.
  const changeBar = changeTracking && <ChangeTrackingBar {...changeTracking} />;
  const testsButton = <TestsButton result={result} run={testRun} />;
  const testsRow = <div style={{ display: 'flex', justifyContent: 'flex-end' }}>{testsButton}</div>;

  if (!result.ok && !writeContext) {
    // The notice stays above an error too: after a failed "Run without
    // $filter" it's the only way to get the $filter back. So does Get
    // changes, with the delta link that failed, to try again.
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {notice}
        {changeBar}
        {testsRow}
        <ErrorState
          result={result}
          method={method}
          requestUrl={absoluteUrl(requestUrl)}
          onUseEntitySet={onUseEntitySet}
          onRetry={onRefresh}
          retrying={loading}
        />
      </div>
    );
  }

  // Count only (#272): the body is the number of matching rows.
  if (typeof result.body === 'number')
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {testsRow}
        <CountResult result={result} count={result.body} />
      </div>
    );

  // 0 rows (#291): the grid's empty state offers the next step.
  const emptyActions = (onEditFilter || onRunWithoutFilter || requestUrl) && (
    <>
      {onEditFilter && (
        <Button icon={<Filter20Regular />} onClick={onEditFilter}>
          Edit $filter
        </Button>
      )}
      {onRunWithoutFilter && (
        <Button icon={<FilterDismiss20Regular />} onClick={onRunWithoutFilter}>
          Run without $filter
        </Button>
      )}
      {requestUrl && (
        <Button
          icon={<Link20Regular />}
          onClick={() => void copyText(absoluteUrl(requestUrl) ?? '', 'the request URL')}
        >
          Copy request URL
        </Button>
      )}
    </>
  );

  // Detect more-pages from the envelope's @odata.nextLink annotation,
  // and the server-emitted @odata.count (when $count=true was set), with
  // whether Dataverse stopped counting at its limit (#414).
  const env = result.body as {
    '@odata.nextLink'?: string;
    value?: unknown[];
  } | null;
  const nextLink = env?.['@odata.nextLink'];
  const hasMore = !!nextLink;
  const serverCount = readCount(result.body);
  // A delta response's deleted rows (#233).
  const deleted = deletedRowCount(result.body);

  const isGrid = tab === 'data' && mode !== 'single';
  // The summary at the top of every results view (#290)
  // Write results keep their own status card (WriteResultCard: outcome-aware,
  // e.g. "Partial success"), so the bar would only repeat it — or contradict it.
  const summary = writeContext ? null : (
    <ResultsSummaryBar
      code={result.status}
      ms={result.ms}
      bytes={result.bytes}
      rows={Array.isArray(env?.value) ? env.value.length : undefined}
      total={serverCount?.count}
      totalCapped={serverCount?.limitExceeded === true}
      more={hasMore}
      deleted={deleted || undefined}
    />
  );

  if (result.outcome === 'empty') {
    return (
      <div
        style={{ display: 'flex', flexDirection: 'column', gap: 8, height: '100%', minHeight: 0 }}
      >
        {summary}
        {changeBar}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <TabList
            selectedValue={tab}
            onTabSelect={(_, d) => setTab(d.value as ResultsTab)}
            size="small"
            appearance="subtle"
          >
            <Tab value="data">{mode === 'single' ? 'Detail' : 'Grid'}</Tab>
            <Tab value="json">JSON</Tab>
            <Tab value="headers">Headers</Tab>
          </TabList>
          <span style={{ marginLeft: 'auto' }}>{testsButton}</span>
        </div>
        <div className={s.emptyState}>
          <DocumentSearch20Regular style={{ width: 48, height: 48, opacity: 0.5 }} />
          <Text size={400} weight="semibold">
            No results
          </Text>
          <Caption1>The query returned 0 rows.</Caption1>
        </div>
      </div>
    );
  }

  return (
    // Fill exactly the mainBody content area. Earlier we used a
    // `calc(100vh - …)` value that didn't match the actual mainBody
    // height — when it was even a few pixels too tall, the outer
    // mainBody scrolled AND the grid scrolled, giving the user two
    // vertical scrollbars. `height: 100%` resolves to the flex-sized
    // mainBody, so there's only the grid's internal scroll.
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        height: '100%',
        minHeight: 0,
      }}
    >
      {summary}
      {changeBar}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <TabList
          selectedValue={tab}
          onTabSelect={(_, d) => setTab(d.value as ResultsTab)}
          size="small"
          appearance="subtle"
        >
          <Tab value="data">{mode === 'single' ? 'Detail' : 'Grid'}</Tab>
          <Tab value="json">JSON</Tab>
          <Tab value="headers">Headers</Tab>
        </TabList>
        <span style={{ marginLeft: 'auto' }}>{testsButton}</span>
      </div>

      {isGrid && (
        <ResultsCommandBar
          hasMore={hasMore}
          isLoading={false}
          isLoadingMore={!!isLoadingMore}
          requestUrl={requestUrl}
          body={result.body}
          onRefresh={onRefresh ?? (() => {})}
          onRetrieveAll={onRetrieveAll}
          onStopLoadingMore={onStopLoadingMore}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          showFilterRow={showFilterRow}
          onShowFilterRowChange={setShowFilterRow}
          density={density}
          onDensityChange={(d) => setSettings({ ...settings, gridDensity: d })}
          table={table}
          exportView={gridView}
        />
      )}

      {notice}

      {loadMoreError && (
        <MessageBar intent="error" layout="multiline">
          <MessageBarBody>{loadMoreError} Rows already loaded are kept.</MessageBarBody>
          <MessageBarActions
            containerAction={
              onDismissLoadMoreError && (
                <Button
                  appearance="transparent"
                  aria-label="Dismiss"
                  icon={<Dismiss20Regular />}
                  onClick={onDismissLoadMoreError}
                />
              )
            }
          >
            {onRetryLoadMore && <Button onClick={onRetryLoadMore}>Retry</Button>}
          </MessageBarActions>
        </MessageBar>
      )}

      {loadMoreNotice && (
        <MessageBar intent="info" layout="multiline">
          <MessageBarBody>{loadMoreNotice}</MessageBarBody>
          <MessageBarActions
            containerAction={
              onDismissLoadMoreNotice && (
                <Button
                  appearance="transparent"
                  aria-label="Dismiss"
                  icon={<Dismiss20Regular />}
                  onClick={onDismissLoadMoreNotice}
                />
              )
            }
          >
            {onContinueLoadMore && <Button onClick={onContinueLoadMore}>Continue</Button>}
          </MessageBarActions>
        </MessageBar>
      )}

      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: isGrid ? 'hidden' : 'auto',
        }}
      >
        {tab === 'data' &&
          (mode === 'single' ? (
            writeContext ? (
              <Suspense fallback={<Spinner size="small" label="Loading the result…" />}>
                <WriteResultCard result={result} ctx={writeContext} />
                {afterWriteCard}
              </Suspense>
            ) : (
              <DetailPane body={result.body} table={table ?? ''} />
            )
          ) : (
            <ResultsGrid
              body={result.body}
              table={table}
              select={select}
              expand={expand}
              orderby={orderby}
              hasMore={hasMore}
              isLoadingMore={isLoadingMore}
              onLoadMore={onLoadMore}
              searchQuery={searchQuery}
              onClearSearch={() => setSearchQuery('')}
              showFilterRow={showFilterRow}
              density={density}
              preferredColumnOrder={preferredColumnOrder}
              onViewChange={setGridView}
              emptyActions={emptyActions}
              emptyText={
                changeTracking?.isDelta
                  ? {
                      title: 'No changes',
                      body: 'Nothing was created, updated or deleted since the previous delta link.',
                    }
                  : undefined
              }
            />
          ))}
        {tab === 'json' && <JsonPane body={result.body} />}
        {tab === 'headers' && (
          <HeadersPane
            headers={result.headers}
            status={result.status}
            statusText={result.statusText}
            transport={result.transport}
            batchHeaders={result.batchHeaders}
            body={result.body}
            onUseEtag={onUseEtag}
            table={table}
          />
        )}
      </div>
    </div>
  );
}

// The status, time, size and row counts live in ResultsSummaryBar, at the
// top of every results view (#290).

/** Dataverse's count limits (standard, elastic), for a response that doesn't say it hit one. */
const COUNT_CAPS = new Set([5000, 500]);

/** A Count only result (#272): the number, and whether Dataverse stopped counting. */
function CountResult({ result, count }: { result: ExecResult; count: number }) {
  const s = useStudioStyles();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <ResultsSummaryBar code={result.status} ms={result.ms} bytes={result.bytes} />
      <div className={s.emptyState} role="status">
        <Text size={900} weight="semibold" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {count.toLocaleString()}
        </Text>
        <Caption1>matching row{count === 1 ? '' : 's'}</Caption1>
        {(result.countLimitExceeded ?? COUNT_CAPS.has(count)) && (
          <Caption1 style={{ color: tokens.colorNeutralForeground3, maxWidth: 440 }}>
            Dataverse stops counting at 5,000 rows (500 for elastic tables),{' '}
            {result.countLimitExceeded ? 'and more rows match.' : 'so there may be more.'} The{' '}
            <code>RetrieveTotalRecordCount</code> function gives a total from the last 24 hours.
          </Caption1>
        )}
        <Button
          appearance="subtle"
          icon={<Copy20Regular />}
          onClick={() => void copyText(String(count), 'the count')}
        >
          Copy count
        </Button>
      </div>
    </div>
  );
}

function DetailPane({ body, table }: { body: unknown; table: string }) {
  if (!body || typeof body !== 'object') return null;
  const rec = body as Record<string, unknown>;
  // The new RecordDetailCard handles:
  //   • scalar / lookup / formatted-value pairing in one grid
  //   • N:1 expanded nav objects as recursive sub-cards
  //   • 1:N / N:N expanded collections as a sub-grid (with per-row deep-
  //     expand toggles for chained expands like 1:N → N:1 → ...)
  //   • OData annotations (etag, context, etc.) tucked behind a collapsed
  //     section so the main grid stays clean
  //
  // No depth cap on recursion — depth is whatever the response carries.
  return <RecordDetailCard record={rec} entityLogical={table} level={0} />;
}

function JsonPane({ body }: { body: unknown }) {
  const json = JSON.stringify(body, null, 2);
  return (
    <div style={{ position: 'relative' }}>
      <Tooltip content="Copy JSON" relationship="label">
        <Button
          icon={<Copy20Regular />}
          appearance="subtle"
          size="small"
          style={{ position: 'absolute', top: 6, right: 6, zIndex: 1 }}
          onClick={() => void copyText(json, 'the JSON')}
        />
      </Tooltip>
      <pre
        style={{
          margin: 0,
          padding: 16,
          background: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
          borderRadius: tokens.borderRadiusMedium,
          fontFamily: tokens.fontFamilyMonospace,
          fontSize: 12,
          lineHeight: 1.6,
          color: tokens.colorNeutralForeground1,
          maxHeight: 540,
          overflow: 'auto',
        }}
      >
        {json}
      </pre>
    </div>
  );
}

/** The response's ETag: the `etag` header, else the row's `@odata.etag`. */
export function responseEtag(
  headers: Record<string, string>,
  body: unknown,
): { etag: string; from: 'header' | 'body' } | null {
  const h = headers.etag?.trim();
  if (h) return { etag: h, from: 'header' };
  const b =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)['@odata.etag']
      : undefined;
  return typeof b === 'string' && b.trim() ? { etag: b.trim(), from: 'body' } : null;
}

function HeaderLines({ lines }: { lines: [string, string][] }) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '220px 1fr',
        gap: 6,
        fontFamily: tokens.fontFamilyMonospace,
        fontSize: 12,
      }}
    >
      {lines.map(([k, v]) => (
        <span key={k} style={{ display: 'contents' }}>
          <span style={{ color: tokens.colorBrandForeground1, fontWeight: 600 }}>{k}:</span>
          <span style={{ color: tokens.colorNeutralForeground1, wordBreak: 'break-all' }}>{v}</span>
        </span>
      ))}
    </div>
  );
}

function HeadersPane({
  headers,
  status,
  statusText,
  transport,
  batchHeaders,
  body,
  onUseEtag,
  table,
}: {
  headers: Record<string, string>;
  status: number;
  statusText: string;
  transport?: 'batch';
  batchHeaders?: Record<string, string>;
  body?: unknown;
  onUseEtag?: (etag: string) => void;
  /** For the suggested variable name (#227 PR 4). */
  table?: string;
}) {
  const s = useStudioStyles();
  const [usedEtag, setUsedEtag] = useState<string | null>(null);
  const lines = Object.entries(headers).filter(([, v]) => v !== '');
  const outer = Object.entries(batchHeaders ?? {}).filter(([, v]) => v !== '');
  const responseLine = status ? `HTTP/1.1 ${status} ${statusText}` : statusText;
  const etag = responseEtag(headers, body);
  const muted = { display: 'block', color: tokens.colorNeutralForeground3 } as const;
  return (
    <div
      className={s.inlineCard}
      style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      <Caption1 style={{ ...muted, fontFamily: tokens.fontFamilyMonospace }}>
        {responseLine}
      </Caption1>
      {transport === 'batch' && (
        <Caption1 style={muted}>
          Sent through $batch: these are Dataverse&apos;s headers for this request, from its part of
          the batch response.
        </Caption1>
      )}
      {lines.length === 0 && (
        <Caption1 style={{ color: tokens.colorNeutralForeground3, fontStyle: 'italic' }}>
          {transport === 'batch'
            ? 'Dataverse sent no headers for this request.'
            : "Response headers aren't exposed by the PPTB host, so none can be shown here."}
        </Caption1>
      )}
      {lines.length > 0 && <HeaderLines lines={lines} />}
      {etag && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Caption1 style={{ color: tokens.colorNeutralForeground2 }}>
            ETag <code>{etag.etag}</code>
            {etag.from === 'body' && (
              <>
                {' '}
                (the row&apos;s <code>@odata.etag</code>)
              </>
            )}
          </Caption1>
          <SaveAsVariableButton
            value={etag.etag}
            suggestedName={suggestVariableName(table || 'record', 'etag')}
            what="the ETag"
          />
        </div>
      )}
      {etag && onUseEtag && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Button
            size="small"
            appearance="outline"
            disabled={usedEtag === etag.etag}
            onClick={() => {
              onUseEtag?.(etag.etag);
              setUsedEtag(etag.etag);
            }}
          >
            Use as If-Match
          </Button>
          <Caption1 role="status" style={{ color: tokens.colorNeutralForeground2 }}>
            {usedEtag === etag.etag ? (
              <>
                Precondition set: the next Send fails with 412 if the row has changed since{' '}
                <code>{etag.etag}</code>.
              </>
            ) : etag.from === 'header' ? (
              'Makes the next Send fail with 412 if the row has changed since this response.'
            ) : (
              <>
                From the row&apos;s <code>@odata.etag</code>. Makes the next Send fail with 412 if
                the row has changed since.
              </>
            )}
          </Caption1>
        </div>
      )}
      {outer.length > 0 && (
        <>
          <Caption1 style={{ ...muted, marginTop: 6, fontWeight: 600 }}>
            From the $batch response
          </Caption1>
          <Caption1 style={muted}>
            The batch&apos;s own headers that ToolBox passes on. The rate-limit counts are for
            reading, not for pacing requests.
          </Caption1>
          <HeaderLines lines={outer} />
        </>
      )}
    </div>
  );
}

/**
 * True when the host refused the response because of its per-response size
 * cap ("... exceeds the maximum size", or the 16 MB Buffer limit) (#126).
 */
function isResponseSizeLimitError(message: string | undefined): boolean {
  return !!message && /16777216|exceeds the maximum size/i.test(message);
}

/** "Did you mean …?" for a 404 on an entity set the user mistyped (#291).
 *  Only tables inside the current scope are offered. Its own component, so
 *  the entity list is read only when there's a segment to match. */
function EntitySetSuggestion({
  segment,
  onUse,
}: {
  segment: string;
  onUse?: (segment: string, entitySet: string) => void;
}) {
  const { entities } = useScopedEntities();
  const match = suggestEntitySet(segment, entities);
  if (!match) return null;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <Caption1 style={{ color: tokens.colorNeutralForeground1 }}>
        Did you mean <code>{match.entitySetName}</code> ({match.displayName || match.logicalName})?
      </Caption1>
      {onUse && (
        <Button size="small" onClick={() => onUse(segment, match.entitySetName)}>
          Use {match.entitySetName}
        </Button>
      )}
    </div>
  );
}

function ErrorState({
  result,
  method,
  requestUrl,
  onUseEntitySet,
  onRetry,
  retrying = false,
}: {
  result: ExecResult;
  method?: string;
  requestUrl?: string;
  onUseEntitySet?: (segment: string, entitySet: string) => void;
  /** Run the request again; offered when Dataverse throttled it (#269). */
  onRetry?: () => void;
  /** The retry is running. Dataverse asks clients not to send more until it ends. */
  retrying?: boolean;
}) {
  const Icon =
    result.status === 401
      ? LockClosed20Regular
      : result.status === 403
        ? ShieldDismiss20Regular
        : result.status === 429
          ? Clock20Regular
          : ErrorCircle20Regular;
  const err = (result.body as { error?: { code?: string; message?: string } } | null)?.error;
  // #126 — the host caps response size; say how to shrink the response.
  const sizeHint = isResponseSizeLimitError(err?.message)
    ? 'The response is larger than the host allows. Narrow it: add $select on the table and ' +
      'inside each $expand, filter the expanded rows, or ' +
      'lower Prefer: odata.maxpagesize (or set $top when no page size is set).'
    : null;
  // #126 — 0x80060888 (a generic OData code, so match on the message):
  // top-level $top with a collection $expand that has a nested $expand.
  const nestedExpandTopHint = /at top level while doing \$expand on nested one-to-many/i.test(
    err?.message ?? '',
  )
    ? 'Dataverse rejects top-level $top when a 1:N or N:N $expand has its own nested ' +
      '$expand. ' +
      'Remove $top and set Prefer: odata.maxpagesize instead to limit the rows per page.'
    : null;
  // Never sent: ToolBox refused the headers before calling Dataverse, so the
  // 403 / 400 isn't a privilege or request problem (#257).
  const notSent =
    err?.code === HEADER_CONSENT_DECLINED_CODE
      ? {
          title: 'Not sent — headers not approved',
          advice:
            "Power Platform ToolBox didn't send the request because its headers weren't approved, so nothing changed in Dataverse. Execute again and approve the headers when ToolBox asks.",
        }
      : err?.code === HEADER_REJECTED_CODE
        ? {
            title: 'Not sent — header rejected',
            advice:
              'Power Platform ToolBox rejected a request header. Fix it in the Headers or Prefer pane.',
          }
        : null;
  // #269: Dataverse's service protection limits (429).
  const throttled = notSent ? null : serviceProtectionLimit(result);
  const title = notSent
    ? notSent.title
    : throttled
      ? `Throttled: ${throttled.limit} · ${result.status || 429}`
      : result.status === 401
        ? 'Unauthorized · 401'
        : result.status === 403
          ? 'Forbidden · 403'
          : result.status === 404
            ? 'Not Found · 404'
            : result.status === 501
              ? 'Not Implemented · 501'
              : result.status === 0
                ? 'Request failed'
                : `Error · ${result.status}`;
  // #291: name the missing privilege when the 403 message has one.
  const privilege = !notSent && result.status === 403 ? missingPrivilege(err?.message) : null;
  // #291: an entity set Dataverse couldn't resolve. Matched on the message,
  // since the host often reports no status for it.
  const segment = notSent ? null : notFoundSegment(err?.message);
  const advice = notSent
    ? notSent.advice
    : throttled
      ? `${throttled.advice} ${SERVICE_PROTECTION_SCOPE}`
      : result.status === 401
        ? 'Your sign-in for this connection has expired or was revoked. Open Connection Manager in Power Platform ToolBox, sign in to the connection again, then run the request again.'
        : result.status === 403
          ? privilege
            ? describeMissingPrivilege(privilege)
            : 'Your user is missing a privilege this request needs. Check your security roles with a Dataverse administrator.'
          : result.status === 404
            ? 'Record (or entity) not found. Verify the GUID and entity set.'
            : result.status === 501
              ? 'The request was not sent. See the message below.'
              : result.status === 0
                ? noStatusAdvice(err)
                : 'Inspect the error message below for details.';
  // #431: the 404 is for the impersonated user, not the record.
  const caller = notSent || throttled ? undefined : result.impersonatedUserNotFound;
  const impersonation = caller
    ? {
        title: 'Impersonated user not found',
        advice: `The user you're impersonating (${caller}) wasn't found. Check the id in HTTP headers.`,
      }
    : null;
  // Any failure is 'danger', including a status the host didn't report (0).
  const kind: 'success' | 'danger' | 'warning' = !result.ok
    ? 'danger'
    : result.status >= 300
      ? 'warning'
      : 'success';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <ResultsSummaryBar kind={kind} code={result.status} ms={result.ms} bytes={result.bytes} />
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          padding: 32,
          textAlign: 'center',
          alignItems: 'center',
          // Containment: `minWidth: 0` lets flex children shrink below their
          // intrinsic content size; `overflow: hidden` clamps any rogue
          // overflow (e.g. a long unbroken token like a GUID-with-trailing-
          // text); `maxWidth: 100%` keeps the card inside the parent column.
          minWidth: 0,
          maxWidth: '100%',
          overflow: 'hidden',
          border: `1px solid ${tokens.colorPaletteRedBorder2}`,
          borderRadius: tokens.borderRadiusLarge,
          background: tokens.colorPaletteRedBackground1,
        }}
      >
        <Icon style={{ width: 48, height: 48, color: tokens.colorPaletteRedForeground1 }} />
        <Text size={500} weight="semibold">
          {impersonation?.title ?? title}
        </Text>
        <Caption1 style={{ color: tokens.colorNeutralForeground2, maxWidth: 420 }}>
          {impersonation?.advice ?? advice}
        </Caption1>
        {sizeHint && (
          <Caption1 style={{ color: tokens.colorNeutralForeground1, maxWidth: 420 }}>
            {sizeHint}
          </Caption1>
        )}
        {nestedExpandTopHint && (
          <Caption1 style={{ color: tokens.colorNeutralForeground1, maxWidth: 420 }}>
            {nestedExpandTopHint}
          </Caption1>
        )}
        {segment && <EntitySetSuggestion segment={segment} onUse={onUseEntitySet} />}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
          {throttled && onRetry && (
            <Button
              appearance="primary"
              icon={retrying ? <Spinner size="tiny" /> : <ArrowClockwise20Regular />}
              disabled={retrying}
              onClick={onRetry}
            >
              {retrying ? 'Trying again…' : 'Try again'}
            </Button>
          )}
          {throttled && (
            <Link
              href={SERVICE_PROTECTION_DOCS}
              target="_blank"
              rel="noopener noreferrer"
              style={{ alignSelf: 'center' }}
            >
              About the limits
            </Link>
          )}
          <Button
            icon={<DocumentCopy20Regular />}
            onClick={() =>
              void copyText(errorReport({ result, method, requestUrl }), 'the error report')
            }
          >
            Copy error report
          </Button>
          {requestUrl && (
            <Button
              icon={<Link20Regular />}
              onClick={() => void copyText(requestUrl, 'the request URL')}
            >
              Copy request URL
            </Button>
          )}
        </div>
        {err && (
          // `whiteSpace: pre-wrap` keeps `\n` breaks but wraps the rest;
          // `wordBreak: break-word` + `overflowWrap: anywhere` break long
          // unbreakable strings (URLs, GUIDs, exception traces) so the
          // <pre> never expands past its container. `minWidth: 0` lets
          // it shrink inside the flex column.
          <pre
            style={{
              margin: 0,
              padding: 12,
              background: tokens.colorNeutralBackground1,
              border: `1px solid ${tokens.colorNeutralStroke2}`,
              borderRadius: tokens.borderRadiusMedium,
              fontFamily: tokens.fontFamilyMonospace,
              fontSize: 11,
              color: tokens.colorNeutralForeground1,
              textAlign: 'left',
              width: '100%',
              maxWidth: '100%',
              minWidth: 0,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              overflowWrap: 'anywhere',
              boxSizing: 'border-box',
            }}
          >
            {err.code ? `code: ${err.code}\nmessage: ${err.message}` : `message: ${err.message}`}
          </pre>
        )}
      </div>
    </div>
  );
}
