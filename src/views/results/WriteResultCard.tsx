// WriteResultCard — terse success/failure card for write-side operations.
//
// Until now the Results tab routed every "single" mode through the
// RecordDetailCard, which works great for Retrieve Single (a record came
// back in the body) but yields a near-empty pane for write modes that
// return 204 No Content (Delete, Update without return=rep, Merge,
// Upsert "updated" path). The user gets no narrative confirmation of
// what just happened.
//
// This card replaces / wraps that for the write group:
//
//   • A short, operation-specific success line ("Updated <name>",
//     "Merged <sub> into <tgt>", etc.)
//   • Status pill + ms + bytes (same vocabulary as the grid footer)
//   • Action chips: Copy ID / Copy URL / Open in new tab
//   • If the response carries a body (Create 201 with return=rep,
//     Update 200, etc.) we include the existing RecordDetailCard below
//     so the user can drill into the freshly-saved row.
//
// Designed to render correctly for 200 / 201 / 204 success and also the
// common 412 / 404 / 409 failure cases — same component, different copy.

import { SaveAsVariableButton, suggestVariableName } from '../../shell/SaveAsVariableButton';
import { Caption1, Badge, tokens, Button, Tooltip, mergeClasses } from '@fluentui/react-components';
import {
  CheckmarkCircle20Filled,
  ErrorCircle20Filled,
  Warning20Filled,
  Copy20Regular,
  DocumentSearch20Regular,
  Open20Regular,
  BranchFork20Filled,
  CheckmarkCircle16Filled,
  ErrorCircle16Filled,
  SubtractCircle16Regular,
  ArrowUndo16Regular,
  DocumentCopy20Regular,
} from '@fluentui/react-icons';
import { useStudioStyles } from '../../primitives/styles';
import { canOpenInMode, openInMode } from '../../state/modeHandoff';
import { StatusPill } from '../../primitives/StatusPill';
import { RecordDetailCard } from '../detail/RecordDetailCard';
import { ENV } from '../../env/environment';
import { findTable } from '../../metadata/metadata';
import {
  HEADER_CONSENT_DECLINED_CODE,
  HEADER_REJECTED_CODE,
  relateTargetCounts,
  type ExecResult,
  type RelateTargetResult,
} from '../../engine/dataverseExecutor';
import { SERVICE_PROTECTION_SCOPE, serviceProtectionLimit } from '../../engine/serviceProtection';
import { copyText } from '../../shell/copy';
import { errorReport } from './nextSteps';
import { OpenInDataverseButton } from '../../primitives/OpenInDataverseButton';

export type WriteOperation =
  | 'create'
  | 'update'
  | 'upsert'
  | 'delete'
  | 'merge'
  | 'associate'
  | 'disassociate'
  | 'action'
  | 'function'
  | 'workflow'
  | 'manage-file'
  | 'manage-image'
  | 'manage-attachment';

/** How an operation reads in a sentence: "Dataverse didn't run this update". */
const OPERATION_NOUN: Record<WriteOperation, string> = {
  create: 'create',
  update: 'update',
  upsert: 'upsert',
  delete: 'delete',
  merge: 'merge',
  associate: 'associate',
  disassociate: 'disassociate',
  action: 'action call',
  function: 'function call',
  workflow: 'workflow run',
  'manage-file': 'file request',
  'manage-image': 'image request',
  'manage-attachment': 'attachment request',
};

export interface WriteResultContext {
  operation: WriteOperation;
  /** Target table logical name — drives RecordDetailCard if body present. */
  table: string;
  /** GUID of the record operated on. For Create this comes from the
   *  response's `OData-EntityId` header (the executor sets it). For all
   *  other ops, the mode passes its own recordId. */
  recordId?: string | null;
  /** Resolved primary name when known — drives the success narrative. */
  recordName?: string | null;
  /** Delete single-property: which column was cleared. */
  clearedColumn?: string | null;
  /** Merge: the two record names for the success line. */
  targetName?: string | null;
  subordinateName?: string | null;
  /**
   * Update / Upsert asked for `Prefer: return=representation`. ToolBox's
   * update passes no row back, so the card says why there's none (#224).
   */
  returnRepresentation?: boolean;
  /**
   * Associate / Disassociate — the nav property name (e.g.
   * `contact_customer_accounts`) and the count of targets that were
   * (dis)associated. `targetNames` is best-effort: only names captured
   * via the live RecordPicker land here.
   */
  navProperty?: string;
  targetCount?: number;
  targetNames?: string[];
  /** Primary names by target GUID, for the per-target result list (#99). */
  targetNameById?: Record<string, string>;
  /**
   * Execute-group context — action / function / workflow.
   *   • operationName: the CSDL action name (e.g. 'WinOpportunity') or the
   *     workflow's display name.
   *   • boundEntity: the entity the action/function is bound to (when bound).
   */
  operationName?: string;
  boundEntity?: string;
  /**
   * Binary-group context — manage-file / manage-image.
   *   • fileOperation: upload / download / delete
   *   • columnName: the file/image column the operation targeted
   *   • fileName: optional payload filename (upload only)
   */
  fileOperation?: 'upload' | 'download' | 'delete';
  columnName?: string;
  fileName?: string;
}

/** Writes after which the record still exists, so "Retrieve this record" makes sense. */
const RETRIEVABLE_OPS: ReadonlySet<WriteOperation> = new Set<WriteOperation>([
  'create',
  'update',
  'upsert',
  'merge',
]);

export interface WriteResultCardProps {
  result: ExecResult;
  ctx: WriteResultContext;
}

export function WriteResultCard({ result, ctx }: WriteResultCardProps) {
  const s = useStudioStyles();
  const tbl = findTable(ctx.table);
  const entityDisplay = tbl?.displayName ?? ctx.table;

  // Resolve the affected record's GUID. Three fallbacks in priority order:
  //   1. `ctx.recordId` — the caller knows it (Update / Delete / Merge /
  //      Upsert-with-GUID-key all do).
  //   2. `OData-EntityId` response header — set by the host when a fresh
  //      record was created; the URL contains the new GUID in `(<guid>)`.
  //   3. The response body itself — for Create, PPTB's `dataverseAPI.create`
  //      resolves with `{ id: '<guid>', ... }`. We also check for the
  //      entity-specific PK field (`accountid`, `contactid`, etc.) in case
  //      the body carries return=representation. This is critical because
  //      PPTB doesn't surface `OData-EntityId` through its headers map for
  //      `create()`, so without this fallback Create would have an empty
  //      affordance row.
  const odataEntityId = result.headers['OData-EntityId'] ?? result.headers['odata-entityid'];
  const resolvedId =
    ctx.recordId ??
    extractGuidFromOdataEntityId(odataEntityId) ??
    extractGuidFromBody(result.body, tbl?.primaryKey);

  // Status family — drives icon + tone. A multi-target Associate /
  // Disassociate that partly succeeded is a warning, not a success.
  const family: 'success' | 'warning' | 'danger' = result.ok
    ? 'success'
    : result.outcome === 'partial' ||
        result.status === 412 ||
        result.status === 404 ||
        result.status === 429 ||
        result.status === 409
      ? 'warning'
      : 'danger';
  const Icon =
    family === 'success'
      ? CheckmarkCircle20Filled
      : family === 'warning'
        ? Warning20Filled
        : ErrorCircle20Filled;
  const tone =
    family === 'success'
      ? tokens.colorPaletteGreenForeground1
      : family === 'warning'
        ? tokens.colorPaletteDarkOrangeForeground1
        : tokens.colorPaletteRedForeground1;

  const narrative = buildNarrative(ctx, result, resolvedId, entityDisplay);
  // "Retrieve this record" (#3): after a write that leaves the record in
  // place, jump to Retrieve Single with the table + id filled in and run it.
  const canRetrieve =
    family === 'success' &&
    !!resolvedId &&
    !!ctx.table &&
    RETRIEVABLE_OPS.has(ctx.operation) &&
    canOpenInMode();
  const recordUrl =
    resolvedId && tbl
      ? `https://${ENV.host}${ENV.apiBase}/${tbl.entitySetName}(${resolvedId})`
      : null;

  // The body — if Create/Update/Upsert returned a representation, we
  // render the recursive RecordDetailCard underneath the success header.
  // For 204 / null body / non-record body, we just show the header.
  const body = result.body;
  const hasReturnedRecord =
    !!body &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    Object.keys(body as Record<string, unknown>).length > 0 && // Cheap heuristic: real records carry @odata.etag OR the table's primary key
    ('@odata.etag' in (body as object) || (tbl && tbl.primaryKey in (body as object)));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Success / failure header card */}
      <div
        className={mergeClasses(s.inlineCard)}
        style={{
          padding: 16,
          background:
            family === 'success'
              ? tokens.colorPaletteGreenBackground1
              : family === 'warning'
                ? tokens.colorPaletteDarkOrangeBackground1
                : tokens.colorPaletteRedBackground1,
          border:
            family === 'success'
              ? `1px solid ${tokens.colorPaletteGreenBorderActive}`
              : family === 'warning'
                ? `1px solid ${tokens.colorPaletteDarkOrangeBorderActive}`
                : `1px solid ${tokens.colorPaletteRedBorderActive}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Icon style={{ width: 28, height: 28, color: tone, flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 2 }}>{narrative.title}</div>
            {narrative.body && (
              <Caption1 style={{ color: tokens.colorNeutralForeground2 }}>
                {narrative.body}
              </Caption1>
            )}
            {family === 'success' &&
              ctx.returnRepresentation &&
              (ctx.operation === 'update' || ctx.operation === 'upsert') &&
              // A $batch part passes the row back (#225); the typed update doesn't.
              result.transport !== 'batch' &&
              !hasReturnedRecord && (
                <Caption1 style={{ display: 'block', color: tokens.colorNeutralForeground3 }}>
                  You asked for return=representation, but ToolBox&apos;s update doesn&apos;t pass
                  the row back.{canRetrieve && ' Retrieve this record to see it.'}
                </Caption1>
              )}
            {/* How it was sent (#225): the status is the operation's own. */}
            {result.transport === 'batch' && (
              <Caption1 style={{ display: 'block', color: tokens.colorNeutralForeground3 }}>
                Sent through $batch.
              </Caption1>
            )}
          </div>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <StatusPill
              status={
                family === 'success' ? 'success' : family === 'warning' ? 'warning' : 'danger'
              }
              // A partly-successful run has no single HTTP status (D2).
              code={result.outcome === 'partial' ? 'Partial success' : result.status || 'Error'}
              ms={result.ms}
            />
            <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>
              {(result.bytes / 1024).toFixed(1)} KB
            </Caption1>
          </span>
        </div>

        {/* Affordances row.
            Delete's affordances are narrower: the record is gone, so the
            URL would 404 and Open-in-tab is a footgun. We keep Copy ID
            for audit/log purposes only. */}
        {resolvedId && (
          <div
            style={{
              display: 'flex',
              gap: 6,
              marginTop: 12,
              flexWrap: 'wrap',
              paddingTop: 12,
              borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
            }}
          >
            <code
              style={{
                fontFamily: tokens.fontFamilyMonospace,
                fontSize: 11,
                color: tokens.colorNeutralForeground3,
                padding: '4px 8px',
                background: tokens.colorNeutralBackground1,
                borderRadius: tokens.borderRadiusSmall,
                alignSelf: 'center',
              }}
            >
              {tbl?.primaryKey ?? 'id'}: {resolvedId}
            </code>
            <Tooltip content="Copy record GUID" relationship="description">
              <Button
                size="small"
                appearance="subtle"
                icon={<Copy20Regular />}
                onClick={() => void copyText(resolvedId, 'the record ID')}
              >
                Copy ID
              </Button>
            </Tooltip>
            {/* Keep the id for the next request (#227 PR 4). Not after a
                delete: the row is gone. */}
            {!(ctx.operation === 'delete' && !ctx.clearedColumn) && (
              <SaveAsVariableButton
                value={resolvedId}
                suggestedName={suggestVariableName(ctx.table || 'record', 'id')}
                what="the record ID"
              />
            )}
            {/* URL / Open suppressed for Delete success — the URL 404s
                immediately after delete. For single-property "clear" the
                row survives, so we keep them. */}
            {recordUrl && !(ctx.operation === 'delete' && !ctx.clearedColumn) && (
              <>
                <Tooltip content="Copy record URL" relationship="description">
                  <Button
                    size="small"
                    appearance="subtle"
                    icon={<Copy20Regular />}
                    onClick={() => void copyText(recordUrl, 'the record URL')}
                  >
                    Copy URL
                  </Button>
                </Tooltip>
                <Tooltip
                  content="Open the record's Web API URL in a new tab"
                  relationship="description"
                >
                  <Button
                    size="small"
                    appearance="subtle"
                    icon={<Open20Regular />}
                    onClick={() => window.open(recordUrl, '_blank', 'noopener')}
                  >
                    {/* Not just "Open": Open in Dataverse sits next to it (#422). */}
                    Open Web API URL
                  </Button>
                </Tooltip>
                <OpenInDataverseButton table={ctx.table} id={resolvedId} />
              </>
            )}
            {canRetrieve && (
              <Tooltip
                content="Open this record in Retrieve Single and run the request"
                relationship="description"
              >
                <Button
                  size="small"
                  appearance="subtle"
                  icon={<DocumentSearch20Regular />}
                  onClick={() =>
                    openInMode('retrieve-single', {
                      table: ctx.table,
                      recordId: resolvedId,
                      autoExecute: true,
                    })
                  }
                >
                  Retrieve this record
                </Button>
              </Tooltip>
            )}
          </div>
        )}
        {/* Every failure can be copied as a report (#291). */}
        {!result.ok && (
          <div style={{ display: 'flex', gap: 6, marginTop: 12, flexWrap: 'wrap' }}>
            <Button
              size="small"
              appearance="subtle"
              icon={<DocumentCopy20Regular />}
              onClick={() =>
                void copyText(
                  errorReport({
                    result,
                    operation: `${ctx.operation}${ctx.table ? ` on ${ctx.table}` : ''}`,
                  }),
                  'the error report',
                )
              }
            >
              Copy error report
            </Button>
          </div>
        )}
      </div>

      {/* Multi-target Associate / Disassociate: what happened to each target. */}
      {showTargetList(result) && (
        <TargetResultList
          targets={result.targets!}
          operation={ctx.operation}
          names={ctx.targetNameById ?? {}}
        />
      )}

      {/* If the server returned a representation, drill the full record card. */}
      {hasReturnedRecord && (
        <div>
          <Caption1
            style={{
              display: 'block',
              marginBottom: 6,
              color: tokens.colorNeutralForeground3,
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
              fontSize: 10,
            }}
          >
            Returned representation
          </Caption1>
          <RecordDetailCard
            record={body as Record<string, unknown>}
            entityLogical={ctx.table}
            level={0}
            showOpen={false}
          />
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────
// Narrative composition — short, accurate sentence per op + status
// ──────────────────────────────────────────────────────────────
const NOT_SENT = 'Not sent: ';
const STALE_ETAG = 'precondition failed — the ETag is stale: the record has changed since then';

function buildNarrative(
  ctx: WriteResultContext,
  result: ExecResult,
  resolvedId: string | null,
  entityDisplay: string,
): { title: string; body: string | null } {
  const name = ctx.recordName?.trim() || null;
  const ok = result.ok;

  const relate = relateNarrative(ctx, result, name, resolvedId, entityDisplay);
  if (relate) return relate;

  // ── Failure framings — common error codes get specific copy ──
  if (!ok) {
    const err = (result.body as { error?: { code?: string; message?: string } } | null)?.error;
    const errCode = err?.code;
    if (errCode === HEADER_CONSENT_DECLINED_CODE) {
      return {
        title: 'Not sent — headers not approved',
        body: "Power Platform ToolBox didn't send the request because its headers weren't approved, so nothing changed in Dataverse. Execute again and approve the headers when ToolBox asks.",
      };
    }
    if (errCode === HEADER_REJECTED_CODE) {
      // Never sent: the host refused a header before calling Dataverse.
      return {
        title: 'Not sent — header rejected',
        body: err?.message ?? 'Power Platform ToolBox rejected a request header.',
      };
    }
    // DRS refused the request before sending it (a check in the executor
    // or the bridge). The reason is the message; the status is DRS's own.
    const notSent = err?.message?.startsWith(NOT_SENT) ? err.message.slice(NOT_SENT.length) : null;
    if (notSent) {
      return {
        title: 'Not sent',
        body: notSent.charAt(0).toUpperCase() + notSent.slice(1),
      };
    }
    // Service protection limits (#269): Dataverse refused the request
    // before running it, so the write wasn't applied.
    const throttled = serviceProtectionLimit(result);
    if (throttled) {
      return {
        title: `Throttled: ${throttled.limit}`,
        body: `Dataverse didn't run this ${OPERATION_NOUN[ctx.operation]}. ${throttled.advice} ${SERVICE_PROTECTION_SCOPE}`,
      };
    }
    if (result.status === 412) {
      // 0x80060882 is a stale If-Match ETag whatever the operation: an
      // Upsert sends one after "Use as If-Match" (#225).
      const why =
        errCode === '0x80060882'
          ? STALE_ETAG
          : ctx.operation === 'upsert'
            ? "precondition failed — the record's existence state didn't match your selection"
            : ctx.operation === 'delete' || ctx.operation === 'update'
              ? STALE_ETAG
              : 'precondition failed';
      return { title: 'Operation rejected', body: why };
    }
    // #431: the 404 is for the impersonated user, not the record.
    if (result.impersonatedUserNotFound) {
      return {
        title: 'Impersonated user not found',
        body: `The user you're impersonating (${result.impersonatedUserNotFound}) wasn't found. Check the id in HTTP headers.`,
      };
    }
    if (result.status === 404) {
      return {
        title: 'Record not found',
        // Only an alternate-key upsert has no id: its row is named by the key.
        body: `No ${entityDisplay} record matched ${resolvedId ?? (ctx.operation === 'upsert' ? 'the alternate key' : 'the supplied id')}.`,
      };
    }
    if (result.status === 409) {
      return {
        title: 'Conflict',
        body: 'A duplicate-detection rule or related conflict blocked the operation.',
      };
    }
    if (result.status === 401) {
      return {
        title: 'Not authenticated',
        body: 'Your session lost the bearer token. Reconnect and retry.',
      };
    }
    if (result.status === 403) {
      return { title: 'Forbidden', body: 'The calling user lacks the required privilege.' };
    }
    if (result.status === 501) {
      // Never sent: running standalone (no PPTB host), or an operation the
      // host can't run. The executor's message says which.
      return {
        title: 'Not executed',
        body: err?.message ?? 'The PPTB host could not run this request.',
      };
    }
    if (result.status >= 500) {
      return {
        title: 'Server error',
        body: 'Dataverse returned a 5xx. Inspect the JSON body for details.',
      };
    }
    return {
      title: result.status ? `Failed · ${result.status} ${result.statusText}` : 'Failed',
      body: 'See the JSON tab for details.',
    };
  }

  // ── Success framings — operation-specific ──
  const who = name ? (
    <>{name}</>
  ) : resolvedId ? (
    `record ${resolvedId.slice(0, 8)}…`
  ) : (
    `${entityDisplay} record`
  );
  const whoStr = typeof who === 'string' ? who : (name as string);

  switch (ctx.operation) {
    case 'create':
      return {
        title: `Created ${entityDisplay}`,
        body: resolvedId
          ? `New record ${whoStr ? `"${whoStr}"` : ''} created with id ${resolvedId.slice(0, 8)}…`
          : 'Record created.',
      };
    case 'update':
      return {
        title:
          result.status === 200
            ? `Updated ${entityDisplay} (return=representation)`
            : `Updated ${entityDisplay}`,
        body: name
          ? `Saved changes to "${name}".`
          : resolvedId
            ? `Saved changes to ${resolvedId.slice(0, 8)}…`
            : null,
      };
    case 'upsert':
      // Per the Web API docs: with return=representation the server returns
      // 201 if it created and 200 if it updated; without it, 204 either way.
      // A GUID-keyed upsert goes through PPTB's `dataverseAPI.update()`,
      // which resolves with `void`, so the executor reports 204 then too.
      // An alternate-key upsert goes as a one-part $batch (#225) and carries
      // the real status. Use the precise wording when the status says which
      // path ran; otherwise hedge with "completed".
      if (result.status === 201) {
        return {
          title: `Upsert: created new ${entityDisplay}`,
          body: name
            ? `New record "${name}".`
            : resolvedId
              ? `id ${resolvedId.slice(0, 8)}…`
              : null,
        };
      }
      if (result.status === 200 && result.transport === 'batch') {
        return {
          title: `Upsert: updated ${entityDisplay}`,
          body: name ? `Updated "${name}".` : resolvedId ? `id ${resolvedId.slice(0, 8)}…` : null,
        };
      }
      if (result.transport === 'batch') {
        // 204: Dataverse doesn't say whether it created or updated.
        return {
          title: `Upsert completed on ${entityDisplay}`,
          body: 'Dataverse answers 204 whether it created or updated the row. Turn on return=representation in Prefer to tell which (201 created, 200 updated).',
        };
      }
      return {
        title: `Upsert completed on ${entityDisplay}`,
        body: name
          ? `Server resolved the request against "${name}". The PPTB host doesn't surface the distinguishing 201 (created) vs 204 (updated) — copy the URL + body from the Code tab and run outside PPTB if you need to tell which path ran.`
          : resolvedId
            ? `Server resolved the request against id ${resolvedId.slice(0, 8)}…`
            : 'Server resolved the request.',
      };
    case 'delete':
      if (ctx.clearedColumn) {
        return {
          title: `Cleared column on ${entityDisplay}`,
          body: `Set ${ctx.clearedColumn} to null on ${name ? `"${name}"` : `id ${resolvedId?.slice(0, 8) ?? '?'}…`}.`,
        };
      }
      return {
        title: `Deleted ${entityDisplay}`,
        body: name
          ? `"${name}" has been removed. Related records cascaded per CascadeConfiguration.`
          : 'Record removed.',
      };
    case 'merge':
      return {
        title: `Merged ${entityDisplay}`,
        body:
          ctx.subordinateName && ctx.targetName
            ? `"${ctx.subordinateName}" merged into "${ctx.targetName}". Subordinate deactivated; related rows re-parented.`
            : 'Merge completed. Subordinate deactivated; related rows re-parented.',
      };
    case 'associate': {
      const n = ctx.targetCount ?? 0;
      const navLabel = ctx.navProperty ? `via ${ctx.navProperty}` : '';
      const sourceFrag = name
        ? `"${name}"`
        : resolvedId
          ? `id ${resolvedId.slice(0, 8)}…`
          : `the ${entityDisplay} record`;
      // List up to 3 target names inline; rest become "and N more".
      const namesShown = (ctx.targetNames ?? []).slice(0, 3);
      const remaining = Math.max(0, n - namesShown.length);
      const targetsFrag =
        namesShown.length > 0
          ? `${namesShown.map((t) => `"${t}"`).join(', ')}${remaining > 0 ? ` and ${remaining} more` : ''}`
          : n > 0
            ? `${n} target${n === 1 ? '' : 's'}`
            : 'the target';
      return {
        title:
          n > 1 ? `Associated ${n} records to ${entityDisplay}` : `Associated to ${entityDisplay}`,
        body:
          `Linked ${targetsFrag} to ${sourceFrag} ${navLabel}.`.replace(/\s+\./, '.') +
          (result.changeSet ? ' Sent as one change set.' : ''),
      };
    }
    case 'disassociate': {
      const n = ctx.targetCount ?? 0;
      const navLabel = ctx.navProperty ? `via ${ctx.navProperty}` : '';
      const sourceFrag = name
        ? `"${name}"`
        : resolvedId
          ? `id ${resolvedId.slice(0, 8)}…`
          : `the ${entityDisplay} record`;
      return {
        title:
          n > 1
            ? `Disassociated ${n} records from ${entityDisplay}`
            : `Disassociated from ${entityDisplay}`,
        body:
          n > 0
            ? `Removed ${n} link${n === 1 ? '' : 's'} from ${sourceFrag} ${navLabel}.`.replace(
                /\s+\./,
                '.',
              ) + (result.changeSet ? ' Sent as one change set.' : '')
            : `Cleared the lookup on ${sourceFrag} ${navLabel}.`.replace(/\s+\./, '.'),
      };
    }
    case 'action': {
      const opName = ctx.operationName ?? 'action';
      const boundFrag = ctx.boundEntity
        ? ` on ${name ? `${ctx.boundEntity} "${name}"` : `the ${ctx.boundEntity} record`}`
        : '';
      return {
        title: `Action: ${opName}`,
        body:
          result.status === 200 || result.status === 201
            ? `Executed ${opName}${boundFrag}. Server returned a result body — see the JSON tab.`
            : `Executed ${opName}${boundFrag}. Server returned 204 No Content — no return value.`,
      };
    }
    case 'function': {
      const opName = ctx.operationName ?? 'function';
      const boundFrag = ctx.boundEntity
        ? ` bound to ${name ? `${ctx.boundEntity} "${name}"` : `a ${ctx.boundEntity} record`}`
        : '';
      return {
        title: `Function: ${opName}`,
        body: `Invoked ${opName}${boundFrag}. The result body is in the JSON tab.`,
      };
    }
    case 'workflow': {
      const opName = ctx.operationName ?? 'workflow';
      const targetFrag = name
        ? ` on "${name}"`
        : resolvedId
          ? ` on record ${resolvedId.slice(0, 8)}…`
          : '';
      return {
        title: `Workflow: ${opName}`,
        body: `Triggered "${opName}"${targetFrag}. Workflow steps run asynchronously — check the System Jobs grid for progress.`,
      };
    }
    case 'manage-file':
    case 'manage-image':
    case 'manage-attachment': {
      // Binary operations always return 501 inside PPTB (the host doesn't
      // expose the file/image/attachment upload + chunked-download APIs). The
      // failure case is the EXPECTED path here — we frame the narrative as
      // "request was built; run it externally" rather than "something went
      // wrong".
      const kind =
        ctx.operation === 'manage-image'
          ? 'image'
          : ctx.operation === 'manage-attachment'
            ? ctx.columnName === 'documentbody'
              ? 'annotation'
              : 'attachment'
            : 'file';
      const op = ctx.fileOperation ?? 'upload';
      const colFrag = ctx.columnName ? ` · column ${ctx.columnName}` : '';
      const targetFrag = name
        ? ` on ${entityDisplay} "${name}"`
        : resolvedId
          ? ` on record ${resolvedId.slice(0, 8)}…`
          : '';
      const kindLabel = kind.charAt(0).toUpperCase() + kind.slice(1);
      // 501 Not Implemented from the executor's hostNotSupported() is the
      // documented "use the Code tab" path; we frame it positively.
      if (result.status === 501) {
        return {
          title: `${kindLabel} ${op} — request built`,
          body:
            `PPTB's dataverseAPI doesn't expose the ${kind} ${op} endpoint. ` +
            `Your request is ready to run externally — copy a snippet from the Code tab ` +
            `(fetch / curl / C# / PowerShell) and execute it from there.`,
        };
      }
      return {
        title: `${kindLabel} ${op}${colFrag}`,
        body: result.ok
          ? `${kindLabel} ${op} completed${targetFrag}.`
          : `${op} request failed${targetFrag}. See the JSON / Headers tabs for details.`,
      };
    }
  }
}

// ──────────────────────────────────────────────────────────────
// Multi-target Associate / Disassociate (#99)
// ──────────────────────────────────────────────────────────────

/** The per-target list is worth showing when there's more than one target,
 *  or when the one target was skipped or failed. */
function showTargetList(result: ExecResult): boolean {
  const t = result.targets;
  if (!t || t.length === 0) return false;
  return t.length > 1 || t[0].state !== 'done';
}

/**
 * Narrative for a collection-valued Associate / Disassociate whose targets
 * didn't all simply succeed: partial success, skips, or every target
 * failing. `null` falls through to the regular framings (plain success, a
 * single failed target, a run that never reached the host).
 */
function relateNarrative(
  ctx: WriteResultContext,
  result: ExecResult,
  name: string | null,
  resolvedId: string | null,
  entityDisplay: string,
): { title: string; body: string } | null {
  if (ctx.operation !== 'associate' && ctx.operation !== 'disassociate') return null;
  if (!showTargetList(result)) return null;
  const n = result.targets!.length;
  const counts = relateTargetCounts(result);
  const { done, skipped, failed } = counts;
  const rolledBack = counts['rolled-back'];
  // Every target linked / unlinked, or the single target failed: the
  // regular framings say it best.
  if ((failed === 0 && skipped === 0 && rolledBack === 0) || (failed === n && n === 1)) return null;
  const assoc = ctx.operation === 'associate';
  const plural = (k: number) => `${k} record${k === 1 ? '' : 's'}`;
  const sourceFrag = name
    ? `"${name}"`
    : resolvedId
      ? `id ${resolvedId.slice(0, 8)}…`
      : `the ${entityDisplay} record`;
  const navLabel = ctx.navProperty ? ` via ${ctx.navProperty}` : '';
  const skippedFrag =
    skipped > 0
      ? ` ${skipped} ${skipped === 1 ? 'was' : 'were'} already ${assoc ? 'linked' : 'unlinked'}, so no request was sent for ${skipped === 1 ? 'it' : 'them'}.`
      : '';
  // Associate skips targets that are already linked; Disassociate sends
  // every target's DELETE again, so a re-run should list only the failures.
  const rerun = assoc
    ? 'Fix the failures and Execute again: targets that are already linked are skipped.'
    : 'Fix the failures, remove the targets that were unlinked, and Execute again: every listed target is sent again.';

  // All or nothing (#224): the change set failed, so none of it applied.
  if (rolledBack > 0) {
    const op = assoc ? 'Associate' : 'Disassociate';
    const sent = failed + rolledBack;
    const requests = `${sent} request${sent === 1 ? '' : 's'}`;
    if (failed > 0) {
      return {
        title: `${op} failed — nothing changed`,
        body: (
          `The ${requests} went as one change set. One failed, so Dataverse rolled back the ` +
          `other ${rolledBack}: nothing was changed on ${sourceFrag}${navLabel}.` +
          skippedFrag +
          ' Fix the failure and Execute again.'
        ).trim(),
      };
    }
    // The failure isn't tied to one target (or the call itself failed):
    // say what it was, since no target row carries it.
    const message = (result.body as { error?: { message?: string } } | null)?.error?.message;
    return {
      title: `${op} failed — change set not applied`,
      body: (
        `The change set of ${requests} failed${message ? `: ${message.replace(/\.?$/, '.')}` : '.'} ` +
        `Dataverse applies a change set whole or not at all, so none of them should have changed ` +
        `${sourceFrag}${navLabel}.` +
        skippedFrag +
        ' If the connection dropped, check the links before you Execute again.'
      ).trim(),
    };
  }

  if (failed === 0) {
    const verb = assoc ? 'Linked' : 'Removed links to';
    return {
      title:
        done === 0
          ? assoc
            ? `Already associated to ${entityDisplay}`
            : `Already disassociated from ${entityDisplay}`
          : assoc
            ? `Associated ${plural(done)} to ${entityDisplay}`
            : `Disassociated ${plural(done)} from ${entityDisplay}`,
      body: (
        (done > 0 ? `${verb} ${plural(done)} on ${sourceFrag}${navLabel}.` : '') + skippedFrag
      ).trim(),
    };
  }
  if (done === 0) {
    // Nothing changed: every target either failed or was already linked.
    return {
      title:
        failed === n
          ? `${assoc ? 'Associate' : 'Disassociate'} failed for all ${n} targets`
          : `${assoc ? 'Associate' : 'Disassociate'} failed for ${failed} of ${plural(n)}`,
      body: (
        `Nothing was changed on ${sourceFrag}.` +
        skippedFrag +
        ` Each failed target's error is listed below.`
      ).trim(),
    };
  }
  return {
    title: `${assoc ? 'Associated' : 'Disassociated'} ${done} of ${plural(n)} — ${failed} failed`,
    body: (
      `${assoc ? 'Linked' : 'Removed links to'} ${plural(done)} on ${sourceFrag}${navLabel}; those changes are saved.` +
      skippedFrag +
      ` ${rerun}`
    ).trim(),
  };
}

function TargetResultList({
  targets,
  operation,
  names,
}: {
  targets: RelateTargetResult[];
  operation: WriteOperation;
  names: Record<string, string>;
}) {
  const s = useStudioStyles();
  const assoc = operation === 'associate';
  const label = (t: RelateTargetResult): string =>
    t.state === 'done'
      ? assoc
        ? 'Linked'
        : 'Unlinked'
      : t.state === 'skipped'
        ? 'Already linked · skipped'
        : t.state === 'rolled-back'
          ? 'Not applied'
          : t.status
            ? `Failed · ${t.status} ${t.statusText ?? ''}`.trim()
            : 'Failed';
  return (
    <div className={s.inlineCard} style={{ padding: 12 }}>
      <Caption1
        style={{
          display: 'block',
          marginBottom: 8,
          color: tokens.colorNeutralForeground3,
          fontWeight: 600,
          textTransform: 'uppercase',
          letterSpacing: '0.04em',
          fontSize: 10,
        }}
      >
        Targets
      </Caption1>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {targets.map((t) => {
          const Icon =
            t.state === 'done'
              ? CheckmarkCircle16Filled
              : t.state === 'skipped'
                ? SubtractCircle16Regular
                : t.state === 'rolled-back'
                  ? ArrowUndo16Regular
                  : ErrorCircle16Filled;
          const color =
            t.state === 'done'
              ? tokens.colorPaletteGreenForeground1
              : t.state === 'skipped'
                ? tokens.colorNeutralForeground3
                : t.state === 'rolled-back'
                  ? tokens.colorPaletteDarkOrangeForeground1
                  : tokens.colorPaletteRedForeground1;
          const name = names[t.targetId];
          return (
            <div key={t.targetId} style={{ display: 'flex', gap: 8, minWidth: 0 }}>
              <Icon style={{ color, flexShrink: 0, marginTop: 2 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
                  {name && <span style={{ fontWeight: 600 }}>{name}</span>}
                  <code
                    style={{
                      fontFamily: tokens.fontFamilyMonospace,
                      fontSize: 11,
                      color: tokens.colorNeutralForeground3,
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {t.targetId}
                  </code>
                  <Badge
                    size="small"
                    appearance="tint"
                    color={
                      t.state === 'done'
                        ? 'success'
                        : t.state === 'skipped'
                          ? 'informative'
                          : t.state === 'rolled-back'
                            ? 'warning'
                            : 'danger'
                    }
                  >
                    {label(t)}
                  </Badge>
                </div>
                {t.error && (
                  <Caption1
                    style={{
                      display: 'block',
                      marginTop: 2,
                      color: tokens.colorNeutralForeground2,
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {/* The host's message usually starts with the code already. */}
                    {t.error.code && !t.error.message.includes(t.error.code)
                      ? `${t.error.code}: ${t.error.message}`
                      : t.error.message}
                  </Caption1>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Pulls the GUID out of an `OData-EntityId` header value:
 *    "https://<host>/api/data/v9.2/accounts(<guid>)" → "<guid>" */
function extractGuidFromOdataEntityId(header: string | undefined | null): string | null {
  if (!header) return null;
  const m = header.match(/\(([0-9a-fA-F-]{36})\)/);
  return m ? m[1] : null;
}

/** Extracts the new record's GUID from the response body.
 *
 * PPTB's `dataverseAPI.create` resolves with `{ id: '<guid>' }` even on a
 * minimal 201 (no return=representation). With return=representation on,
 * the body is the full record with the entity-typed primary key field
 * (e.g. `accountid`, `contactid`). We check both forms — `id` first
 * (matches PPTB's resolved shape), then the table's actual primaryKey
 * column.
 *
 * Returns null if the body isn't a record-shaped object. */
function extractGuidFromBody(body: unknown, primaryKey?: string): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const obj = body as Record<string, unknown>;
  const candidate =
    (typeof obj.id === 'string' && /^[0-9a-fA-F-]{36}$/.test(obj.id) ? obj.id : null) ??
    (primaryKey &&
    typeof obj[primaryKey] === 'string' &&
    /^[0-9a-fA-F-]{36}$/.test(obj[primaryKey] as string)
      ? (obj[primaryKey] as string)
      : null);
  return candidate ?? null;
}

// Suppress unused imports kept for parity
void BranchFork20Filled;
