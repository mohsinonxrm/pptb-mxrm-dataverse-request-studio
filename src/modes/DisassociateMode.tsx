// Disassociate — cardinality-dependent wire shape:
//
//   • Collection-valued (1:N / N:N):
//       DELETE /<set>(<id>)/<nav>(<targetId>)/$ref   (one per target)
//
//   • Single-valued (N:1):
//       PATCH  /<set>(<id>)   with body { "<nav>@odata.bind": null }
//       — clears the lookup column. Per docs this is the preferred shape;
//       the DELETE /…/$ref form (no target id) also works at the wire BUT
//       isn't reachable through PPTB's dataverseAPI (its .disassociate
//       requires a targetId), so PATCH is the only path that actually
//       executes inside PPTB.
//
// Grounded in:
//   https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/associate-disassociate-entities-using-web-api

import { useEffect, useMemo, useState } from 'react';
import {
  Table20Regular,
  Table20Filled,
  Link20Regular,
  Link20Filled,
  PersonAccounts20Regular,
  PersonAccounts20Filled,
  LineHorizontal320Regular,
  LineHorizontal320Filled,
  Warning20Filled,
} from '@fluentui/react-icons';
import {
  Caption1,
  Badge,
  tokens,
  MessageBar,
  MessageBarBody,
  MessageBarTitle,
  mergeClasses,
  Avatar,
  Spinner,
} from '@fluentui/react-components';
import { Sidebar } from '../shell/Sidebar';
import { MainTabs, type MainTab } from '../shell/MainTabs';
import { UrlBar } from '../shell/UrlBar';
import { ModeShell } from '../shell/ModeShell';
import { notify } from '../shell/dialogs';
import { useStudioStyles } from '../primitives/styles';
import { PaneHead } from '../editors/PaneHead';
import { NavPropertyPicker } from '../editors/NavPropertyPicker';
import { AssociateTargetsEditor, targetsTitle } from '../editors/AssociateTargetsEditor';
import { AllOrNothingOption } from '../editors/AllOrNothingOption';
import { TargetEditor } from '../editors/TargetEditor';
import { HeadersEditor, headerItemsToObject } from '../editors/HeadersEditor';
import { CodeView } from '../views/CodeView';
import { ResultsView } from '../views/ResultsView';
import { findTable } from '../metadata/metadata';
import { findRequestType } from '../registry/requestTypes';
import {
  buildDisassociate,
  buildDisassociateRequests,
  relateRequestHeaders,
} from '../engine/urlBuilder';
import { runtime, type ExecResult } from '../engine/runtime';
import { MAX_CHANGE_SET, relateAsChangeSet, relateDoneCount } from '../engine/dataverseExecutor';
import type { DisassociateState } from '../state/relateState';
import { isCollectionValuedNav, isSingleValuedNav } from '../state/relateState';
import type { RecentRun } from '../state/readState';
import type { ThemeMode } from '../theme/theme';
import { useLiveTable } from '../host/useLiveMetadata';
import { useScopedEntities } from '../host/useScopedEntities';
import {
  serializeDisassociate,
  deserializeDisassociate,
  hashState,
  type SavedRequest,
  type SerializedDisassociateState,
  recentRunAsSavedEntry,
} from '../state/savedRequests';
import { useModeDraft, useStashModeDraft } from '../state/modeDrafts';
import { usePublishSaveContext } from '../state/SaveContext';
import { useLatestCallback } from '../primitives/useLatestCallback';
import { invalidUrlPartReason } from '../primitives/urlParts';
import { disabledReasonFromAdvisories, firstBlocker } from '../primitives/advisories';
import { addRun, useRecentRuns } from '../state/runHistory';
import { useResolvedState } from '../host/requestVariables';
import { isRecordGuid } from '../primitives/guid';
import { initialDisassociateState } from '../state/initialModeStates';
import { useImportedRequest } from '../state/modeHandoff';
import { importDisassociate } from '../engine/curlImport/applyImport';

// Empty initial state — same pattern as MergeMode/AssociateMode. User picks
// the table → source record → nav property → targets (if collection-valued).
const initialState = initialDisassociateState;

type RootClauseId = 'source' | 'nav' | 'target' | 'headers';

/** The source row's current single-valued lookup, as read for the preview. */
interface CurrentLookup {
  id: string;
  name: string | null;
  /** Logical name of the referenced table (`lookuplogicalname` annotation). */
  entity: string | null;
}

export function DisassociateMode({ themeMode }: { themeMode: ThemeMode }) {
  const type = findRequestType('disassociate');
  const draft = useModeDraft('disassociate', deserializeDisassociate, initialState);
  const [state, setState] = useState(draft.state);
  // Variables (#227): `sent` has every {{name}} resolved, for validation and
  // Execute; `shown` keeps secrets as written, for the URL bar, Code tab and
  // run history. Drafts and saved requests keep `state`, placeholders and all.
  const vars = useResolvedState(state);
  const { sent, shown } = vars;
  // Live-metadata subscription so child editors re-render when columns/relationships land.
  // The live table is a memo dependency below: build*() reads metadata via
  // findTable(), which is empty until the fetch lands — keying on `state`
  // alone left the URL / Code tab blank after picking a table (#78).
  const { table: liveTable } = useLiveTable(state.table || null);
  // Every table, not just the pickers' scope: a saved request's table only
  // has to exist (#44).
  const { allEntities: entities } = useScopedEntities();
  const [activePath, setActivePath] = useState<string>('source');
  const [tab, setTab] = useState<MainTab>('builder');
  const [result, setResult] = useState<ExecResult | null>(null);
  const [loading, setLoading] = useState(false);
  // Kept across reloads, per environment (#226).
  const [recents, setRecents] = useRecentRuns('disassociate');

  // Save / Load tracking
  const [lastSavedId, setLastSavedId] = useState<string | undefined>(draft.lastSavedId);
  const [lastSavedHash, setLastSavedHash] = useState<string | null>(draft.lastSavedHash);

  // Source-record primary-name cache — populated when the user picks via
  // TargetEditor. Used for the WriteResultCard narrative + sidebar label.
  const [sourceName, setSourceName] = useState<string>('');

  // For single-valued: we live-fetch the source row's current lookup value so
  // the Target pane can preview "this is what'll be cleared".
  const [currentLookup, setCurrentLookup] = useState<CurrentLookup | null>(null);
  const [currentLookupLoading, setCurrentLookupLoading] = useState(false);
  // Set when the read fails (or can't run outside PPTB). The value is then
  // unknown — warn, but don't treat it as "empty" and block Execute (#57).
  const [currentLookupError, setCurrentLookupError] = useState<string | null>(null);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- liveTable rebuilds the request once its metadata lands (#78)
  const built = useMemo(() => buildDisassociate(shown), [shown, liveTable]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- liveTable rebuilds the request once its metadata lands (#78)
  const requests = useMemo(() => buildDisassociateRequests(shown), [shown, liveTable]);
  const tbl = findTable(state.table);
  const nav = state.navProperty
    ? tbl?.navigationProperties.find((n) => n.name === state.navProperty)
    : undefined;
  const isCollection = nav ? isCollectionValuedNav(nav) : false;
  const isSingle = nav ? isSingleValuedNav(nav) : false;

  // Docs-preferred verb per cardinality (see file header).
  const method: 'DELETE' | 'PATCH' = isSingle ? 'PATCH' : 'DELETE';
  // All or nothing (#224): the targets go as one change set, as Execute sends them.
  const changeSet = isCollection && relateAsChangeSet(state.allOrNothing, requests.length);
  // The source id as sent: a {{name}} resolves to it (#227). Only a GUID is read.
  const sourceId = sent.sourceId;
  const sourceIsGuid = isRecordGuid(sourceId);

  // ── Live source-lookup fetch (single-valued only) ──
  //
  // When single-valued nav is picked, we GET the source row to read the
  // current value of the lookup. The Target pane previews it so the user
  // sees "you're about to clear: Contoso, Ltd." rather than just
  // "PATCH … @odata.bind: null".
  useEffect(() => {
    let cancelled = false;
    setCurrentLookupError(null);
    if (!isSingle || !sourceIsGuid || !tbl || !nav) {
      setCurrentLookup(null);
      setCurrentLookupLoading(false);
      return;
    }
    if (typeof window === 'undefined' || !window.dataverseAPI?.queryData) {
      setCurrentLookup(null);
      setCurrentLookupLoading(false);
      setCurrentLookupError('The PPTB host is not available, so the current value cannot be read.');
      return;
    }
    // Drop the previous record's value while this fetch is in flight.
    setCurrentLookup(null);
    setCurrentLookupLoading(true);
    // The `_<attr>_value` column is named after the lookup ATTRIBUTE, not
    // the nav property. They differ for polymorphic navs
    // (`parentcustomerid_account` → `parentcustomerid`) and for custom navs
    // whose nav name uses SchemaName casing. Selecting `_<nav>_value` there
    // is a 400.
    const col = `_${nav.referencingAttribute || nav.name}_value`;
    // Project the lookup's raw value + formatted-value annotation. The
    // formatted-value gives us the related row's primary-name without a
    // second fetch.
    const url = `/${tbl.entitySetName}(${sourceId})?$select=${col}`;
    window.dataverseAPI
      .queryData(url)
      .then((res) => {
        if (cancelled) return;
        // PPTB returns single-record responses as `{ value: <record> }`,
        // `{ value: [<record>] }` or the bare entity — same unwrap as
        // DeleteMode's record preview.
        const v = (res as { value?: unknown } | null)?.value;
        const row = Array.isArray(v)
          ? ((v[0] as Record<string, unknown> | undefined) ?? null)
          : v && typeof v === 'object'
            ? (v as Record<string, unknown>)
            : res && typeof res === 'object' && (col in res || tbl.primaryKey in res)
              ? (res as Record<string, unknown>)
              : null;
        if (!row) {
          setCurrentLookupError('Dataverse returned no row for the source record.');
        } else {
          const lookupId = String(row[col] ?? '');
          const lookupName = String(row[`${col}@OData.Community.Display.V1.FormattedValue`] ?? '');
          const lookupEntity = String(row[`${col}@Microsoft.Dynamics.CRM.lookuplogicalname`] ?? '');
          setCurrentLookup(
            lookupId
              ? { id: lookupId, name: lookupName || null, entity: lookupEntity || null }
              : null,
          );
        }
        setCurrentLookupLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setCurrentLookup(null);
        setCurrentLookupLoading(false);
        setCurrentLookupError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [isSingle, sourceIsGuid, sourceId, state.navProperty, tbl, nav]);

  const markDirty = (id: string) =>
    setState((s) => {
      const d = new Set(s.dirty);
      d.add(id);
      return { ...s, dirty: d };
    });
  const set = <K extends keyof DisassociateState>(
    k: K,
    v: DisassociateState[K],
    dirtyId?: string,
  ) => {
    setState((s) => ({ ...s, [k]: v }));
    if (dirtyId) markDirty(dirtyId);
  };

  // Ids and names that go into the URL as-is (#221).
  const urlPartProblem = invalidUrlPartReason(
    [
      ['Source record id', sent.sourceId],
      ...sent.targetIds.map((id) => ['Target record id', id] as const),
    ],
    [['Navigation property', sent.navProperty]],
  );
  // Execute blockers, as advisories with a way to the fix (#294).
  const advisories = firstBlocker([
    { when: !tbl, id: 'disassoc-table', title: 'Pick a source table first.', focusNode: 'source' },
    {
      when: !sent.sourceId,
      id: 'disassoc-source',
      title: 'Pick a source record.',
      focusNode: 'source',
    },
    {
      when: !state.navProperty,
      id: 'disassoc-nav',
      title: 'Pick a navigation property.',
      focusNode: 'nav',
    },
    {
      when: isCollection && state.targetIds.length === 0,
      id: 'disassoc-targets',
      title: 'Pick at least one target record to disassociate.',
      focusNode: 'target',
    },
    {
      // Not read for an id that isn't a GUID: the id's own blocker says why.
      when:
        isSingle &&
        sourceIsGuid &&
        currentLookup === null &&
        !currentLookupLoading &&
        !currentLookupError,
      id: 'disassoc-lookup-empty',
      title: "Source's lookup is already empty — nothing to disassociate.",
      focusNode: 'target',
    },
    {
      when: changeSet && requests.length > MAX_CHANGE_SET,
      id: 'disassoc-change-set-cap',
      title: `All or nothing sends at most ${MAX_CHANGE_SET} requests in one change set; this has ${requests.length}. Remove targets or turn it off.`,
      focusNode: 'target',
    },
    {
      when: sent.headers.some((h) => h.enabled && !h.name),
      id: 'disassoc-header-name',
      title: 'Fix empty header name.',
      focusNode: 'headers',
    },
    {
      when: urlPartProblem,
      id: 'disassoc-url-part',
      title: urlPartProblem ?? '',
      focusNode: urlPartProblem?.startsWith('Target')
        ? 'target'
        : urlPartProblem?.startsWith('Navigation')
          ? 'nav'
          : 'source',
    },
  ]);
  const disabledReason = disabledReasonFromAdvisories(advisories);

  const onExecute = async () => {
    setLoading(true);
    const res = await runtime.disassociate(sent, headerItemsToObject(sent.headers, null));
    setResult(res);
    setLoading(false);
    setTab('results');
    setRecents(
      addRun({
        snapshot: currentSerialized,
        modeId: 'disassociate',
        url: built.relativeUrl,
        method,
        status: res.status,
        ms: res.ms,
        rowCount: relateDoneCount(res, requests.length) ?? 0,
        // Recent runs shows no row count for writes (#309); say how many links were done.
        summary: `${relateDoneCount(res, requests.length) ?? 0} of ${requests.length} unlinked`,
      }),
    );
    setState((s) => ({ ...s, dirty: new Set() }));
  };

  // ── Save / Load ──
  const currentSerialized = useMemo(() => serializeDisassociate(state), [state]);
  useStashModeDraft('disassociate', currentSerialized, lastSavedId, lastSavedHash);
  const currentHash = useMemo(() => hashState(currentSerialized), [currentSerialized]);
  const isDirty = lastSavedHash === null ? true : currentHash !== lastSavedHash;

  const onSaved = (saved: SavedRequest) => {
    setLastSavedId(saved.id);
    setLastSavedHash(hashState(saved.state));
  };

  // An imported request (cURL or a collection, #230 follow-up) opens here.
  // Like a recent run, it isn't a saved entry, so the save baseline stays.
  useImportedRequest('disassociate', (request) => {
    if (request.modeId !== 'disassociate') return;
    setState(importDisassociate(initialState(), request));
    setResult(null);
    setSourceName('');
    setTab('builder');
    setActivePath('source');
  });

  const onLoadSaved = (entry: SavedRequest) => {
    if (entry.modeId !== 'disassociate') return false;
    const snap = entry.state as SerializedDisassociateState;
    if (entities.length > 0 && !entities.some((e) => e.logicalName === snap.table)) {
      notify(
        `Can't load "${entry.name}": entity \`${snap.table}\` ` +
          `isn't available in this environment. The solution may have been ` +
          `removed or you may be connected to a different org.`,
      );
      return false;
    }
    setState(deserializeDisassociate(snap));
    setLastSavedId(entry.id);
    setLastSavedHash(hashState(snap));
    setResult(null);
    setSourceName('');
    setActivePath('source');
  };

  // Recent runs (#2) — restore a run's snapshot through the same loader as
  // the Saved library, but keep the current save baseline: a run isn't a
  // saved entry, so Save keeps targeting whatever it targeted before.
  const onRecentClick = (run: RecentRun) => {
    const entry = recentRunAsSavedEntry(run, 'disassociate');
    if (!entry) return;
    const keepId = lastSavedId;
    const keepHash = lastSavedHash;
    onLoadSaved(entry);
    setLastSavedId(keepId);
    setLastSavedHash(keepHash);
  };

  // The header holds on to these; the stable wrappers always run this
  // render's handlers, not the ones from when the context was published.
  const onSavedLatest = useLatestCallback(onSaved);
  const onLoadSavedLatest = useLatestCallback(onLoadSaved);
  usePublishSaveContext(
    useMemo(() => {
      if (!state.table) return null;
      return {
        state: currentSerialized,
        modeId: 'disassociate' as const,
        dirty: isDirty,
        lastSavedId,
        onSaved: onSavedLatest,
        onLoadSaved: onLoadSavedLatest,
      };
    }, [currentSerialized, isDirty, lastSavedId, state.table, onSavedLatest, onLoadSavedLatest]),
  );

  const sections = [
    {
      id: 'source',
      label: 'Target',
      meta: tbl?.displayName ?? 'Pick a table',
      items: [
        {
          id: 'source',
          icon: Table20Regular,
          iconFilled: Table20Filled,
          label: state.sourceId
            ? sourceName || `${tbl?.displayName ?? ''} (selected)`
            : 'Pick a record',
          badge: nav ? method : null,
          badgeAppearance: 'tint' as const,
          badgeColor: 'brand' as const,
          dirty: state.dirty.has('source'),
        },
      ],
    },
    {
      id: 'relationship',
      label: 'Relationship',
      meta: nav ? cardinalityShort(nav.cardinality) : 'pick one',
      items: [
        {
          id: 'nav',
          icon: Link20Regular,
          iconFilled: Link20Filled,
          label: nav ? nav.name : 'Navigation property',
          code: !!nav,
          badge: nav ? cardinalityShort(nav.cardinality) : null,
          badgeAppearance: 'ghost' as const,
          dirty: state.dirty.has('nav'),
        },
      ],
    },
    {
      id: 'target',
      label: 'Related',
      meta: isSingle
        ? currentLookup
          ? `clear: ${currentLookup.name ?? currentLookup.id.slice(0, 8)}…`
          : currentLookupError
            ? 'value unknown'
            : 'lookup empty'
        : state.targetIds.length
          ? `${state.targetIds.length} target${state.targetIds.length === 1 ? '' : 's'}`
          : 'none',
      items: [
        {
          id: 'target',
          icon: PersonAccounts20Regular,
          iconFilled: PersonAccounts20Filled,
          label: isSingle ? 'Target — implicit' : targetsTitle(false, state.targetIds.length),
          badge: isSingle ? '∅' : state.targetIds.length || null,
          badgeAppearance: 'tint' as const,
          badgeColor: state.targetIds.length > 0 ? ('success' as const) : ('subtle' as const),
          dirty: state.dirty.has('target'),
        },
      ],
    },
    {
      id: 'headers',
      label: 'Headers',
      meta: `${state.headers.filter((h) => h.enabled).length} active`,
      items: [
        {
          id: 'headers',
          icon: LineHorizontal320Regular,
          iconFilled: LineHorizontal320Filled,
          label: 'HTTP headers',
          badge: state.headers.filter((h) => h.enabled).length || null,
          dirty: state.dirty.has('headers'),
        },
      ],
    },
  ];

  let pane: React.ReactNode;
  const root = activePath as RootClauseId;
  switch (root) {
    case 'source':
      pane = (
        <TargetEditor
          table={state.table}
          onTableChange={(t) => {
            // Switching/clearing the source entity invalidates the source
            // record + chosen nav property + target ids (all bound to the
            // old entity's relationship set).
            setState((s) => ({
              ...s,
              table: t,
              sourceId: null,
              navProperty: null,
              targetIds: [],
              targetNames: {},
              dirty: new Set(['source', 'nav', 'target']),
            }));
            setSourceName('');
            setCurrentLookup(null);
            setResult(null);
            // New table → fresh draft. Forget the last save so Save can't
            // overwrite an entry that belongs to the old table (#58).
            setLastSavedId(undefined);
            setLastSavedHash(null);
          }}
          recordId={state.sourceId}
          onRecordChange={(id, primary) => {
            set('sourceId', id, 'source');
            setSourceName(primary ?? '');
          }}
          group="relate"
          sub="Pick the source record holding the relationship link to remove."
        />
      );
      break;
    case 'nav':
      pane = (
        <div>
          <NavPropertyPicker
            table={state.table}
            value={state.navProperty}
            onChange={(n) => {
              setState((s) => ({ ...s, navProperty: n, targetIds: [], targetNames: {} }));
              markDirty('nav');
              markDirty('target');
            }}
            group="relate"
            forOperation="disassociate"
            footer={nav && <UrlShapeComparison nav={nav} />}
          />
        </div>
      );
      break;
    case 'target':
      pane = (
        <TargetPane
          state={state}
          setTargetIds={(ids) => set('targetIds', ids, 'target')}
          targetNames={state.targetNames}
          setTargetNames={(n) => set('targetNames', n)}
          setAllOrNothing={(v) => set('allOrNothing', v || undefined, 'target')}
          changeSet={changeSet}
          currentLookup={currentLookup}
          currentLookupLoading={currentLookupLoading}
          currentLookupError={currentLookupError}
        />
      );
      break;
    case 'headers':
      pane = (
        <HeadersEditor
          policy="relate"
          items={state.headers}
          setItems={(h) => set('headers', h, 'headers')}
          group="relate"
        />
      );
      break;
  }

  // Single-valued: the PATCH carries If-Match: *, as DRS sends it (#254).
  const headersMap = relateRequestHeaders(method, headerItemsToObject(shown.headers, null));
  // First request drives the URL bar + Code-tab "primary" snippet; the
  // multiRequests payload carries the rest for the collection-valued
  // multi-target case (one DELETE per target).
  const firstReq = requests[0];
  const codeInputs = {
    method,
    built,
    headers: headersMap,
    body: firstReq?.body,
    entityLogical: built.entityLogical,
    multiRequests:
      requests.length > 1
        ? requests.map((r) => ({
            method: r.method,
            relativeUrl: r.relativeUrl,
            body: r.body as unknown as Record<string, unknown> | undefined,
            description: r.targetId ? `target ${r.targetId}` : 'clear lookup (null)',
          }))
        : undefined,
    changeSet,
  };

  // ── Build the WriteResultCard context. For single-valued, the "targets"
  //    are really "the previous lookup value we just cleared"; for
  //    collection-valued it's the picked target records.
  const writeCtxTargetNames = isSingle
    ? currentLookup?.name
      ? [currentLookup.name]
      : []
    : state.targetIds.map((id) => state.targetNames[id]).filter((n): n is string => !!n);
  const writeCtxTargetCount = isSingle ? (currentLookup ? 1 : 0) : state.targetIds.length;

  return (
    <ModeShell
      sidebar={
        <Sidebar
          type={type}
          urlPreview={built.relativeNoBase}
          sections={sections}
          activeNode={activePath}
          onSelect={(id) => {
            setActivePath(id);
            setTab('builder');
          }}
          recents={recents}
          onRecentClick={onRecentClick}
        />
      }
      urlBar={
        <UrlBar
          method={method}
          url={built.relativeUrl}
          executeVerb={type.executeVerb}
          // What this request changes, for the write confirmation (#241).
          writeConfirm={{
            operation: nav ? `Disassociate (${nav.name})` : 'Disassociate',
            table: state.table,
            scope: { kind: 'records', count: Math.max(1, state.targetIds.length) },
            highImpact: state.targetIds.length > 1,
          }}
          disabledReason={disabledReason}
          loading={loading}
          onExecute={onExecute}
          advisories={advisories}
          onAdvisoryFocus={setActivePath}
          variables={vars}
        />
      }
    >
      <MainTabs
        tab={tab}
        onTabChange={setTab}
        resultCount={relateDoneCount(result, requests.length)}
      >
        {tab === 'builder' && pane}
        {tab === 'code' && <CodeView themeMode={themeMode} inputs={codeInputs} />}
        {tab === 'results' && (
          <ResultsView
            result={result}
            mode="single"
            table={state.table}
            writeContext={{
              operation: 'disassociate',
              table: state.table,
              // The record that was unlinked, not its {{name}} (#227).
              recordId: sent.sourceId,
              recordName: sourceName || null,
              navProperty: state.navProperty ?? undefined,
              targetCount: writeCtxTargetCount,
              targetNames: writeCtxTargetNames,
              targetNameById: state.targetNames,
            }}
          />
        )}
      </MainTabs>
    </ModeShell>
  );
}

// ──────────────────────────────────────────────────────────────
// Target pane — record picker for collection, live-fetched info for single-valued
// ──────────────────────────────────────────────────────────────
function TargetPane({
  state,
  setTargetIds,
  targetNames,
  setTargetNames,
  setAllOrNothing,
  changeSet,
  currentLookup,
  currentLookupLoading,
  currentLookupError,
}: {
  state: DisassociateState;
  setTargetIds: (ids: string[]) => void;
  targetNames: Record<string, string>;
  setTargetNames: (next: Record<string, string>) => void;
  setAllOrNothing: (next: boolean) => void;
  changeSet: boolean;
  currentLookup: CurrentLookup | null;
  currentLookupLoading: boolean;
  currentLookupError: string | null;
}) {
  const tbl = findTable(state.table);
  const nav = state.navProperty
    ? tbl?.navigationProperties.find((n) => n.name === state.navProperty)
    : undefined;
  if (!nav) {
    return (
      <div>
        <PaneHead
          icon={PersonAccounts20Filled}
          title={targetsTitle(false, state.targetIds.length)}
          sub="Pick a navigation property first."
          group="relate"
        />
        <MessageBar layout="multiline" intent="info" style={{ maxWidth: 720 }}>
          <MessageBarBody>
            Switch to the <strong>Relationship</strong> pane and pick a navigation property.
          </MessageBarBody>
        </MessageBar>
      </div>
    );
  }
  const targetTbl = findTable(nav.targetEntity);
  const isSingle = isSingleValuedNav(nav);

  if (isSingle) {
    return (
      <div>
        <PaneHead
          icon={PersonAccounts20Filled}
          title="Target — implicit (single-valued)"
          sub={
            <>
              Single-valued nav props don't take a target id. The <code>PATCH</code> body{' '}
              <code>{`{ "${nav.name}@odata.bind": null }`}</code> clears the lookup on the source
              row.
            </>
          }
          group="relate"
        />
        <MessageBar
          layout="multiline"
          intent="warning"
          icon={<Warning20Filled />}
          style={{ maxWidth: 880, marginBottom: 14 }}
        >
          <MessageBarBody>
            <MessageBarTitle>This clears the lookup.</MessageBarTitle>
            <code>{nav.name}</code> on the source row becomes <code>null</code>. The related row is{' '}
            <strong>not</strong> deleted — only the link is removed.
          </MessageBarBody>
        </MessageBar>
        <div
          style={{
            border: `1px solid ${tokens.colorNeutralStroke2}`,
            borderRadius: tokens.borderRadiusMedium,
            padding: 12,
            maxWidth: 560,
          }}
        >
          <Caption1
            style={{ color: tokens.colorNeutralForeground3, display: 'block', marginBottom: 8 }}
          >
            Current lookup value{currentLookupLoading ? ' (loading…)' : ''}
          </Caption1>
          {currentLookupLoading ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Spinner size="tiny" />
              <Caption1>Fetching the lookup's current value from Dataverse…</Caption1>
            </div>
          ) : currentLookup ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {/* Avatar only: a Persona prints the name as well, and the
                    name is already shown beside it (#123). */}
                <Avatar size={28} name={currentLookup.name ?? undefined} color="colorful" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 600 }}>
                    {currentLookup.name ?? '(name not available)'}
                  </div>
                  <div
                    style={{
                      fontFamily: tokens.fontFamilyMonospace,
                      fontSize: 10,
                      color: tokens.colorNeutralForeground3,
                    }}
                  >
                    /
                    {(currentLookup.entity && findTable(currentLookup.entity)?.entitySetName) ??
                      targetTbl?.entitySetName ??
                      nav.targetEntity}
                    ({currentLookup.id})
                  </div>
                </div>
              </div>
              {/* Polymorphic lookups (Customer / Regarding / multi-table)
                  share one column across several navs. Say so when the
                  column currently points at a different table than this
                  nav's target. */}
              {currentLookup.entity && currentLookup.entity !== nav.targetEntity && (
                <Caption1
                  style={{ display: 'block', marginTop: 8, color: tokens.colorNeutralForeground3 }}
                >
                  The lookup currently references a <code>{currentLookup.entity}</code> row, not{' '}
                  <code>{nav.targetEntity}</code>.
                </Caption1>
              )}
            </>
          ) : currentLookupError ? (
            <MessageBar layout="multiline" intent="warning">
              <MessageBarBody>
                <MessageBarTitle>Couldn&apos;t read the current value.</MessageBarTitle>
                Execute still sends the <code>PATCH</code>; if the lookup is already empty it
                changes nothing. <code>{currentLookupError}</code>
              </MessageBarBody>
            </MessageBar>
          ) : (
            <Caption1 style={{ color: tokens.colorNeutralForeground3, fontStyle: 'italic' }}>
              Source's lookup is already empty — the PATCH would be a no-op.
            </Caption1>
          )}
        </div>
      </div>
    );
  }

  // Collection-valued: reuse the AssociateTargetsEditor for multi-target picking.
  // Same UX as Associate — live RecordPicker, dedupe, name cache. Its pane
  // head carries Disassociate's own wording (DELETE, not POST — #307).
  return (
    <AssociateTargetsEditor
      table={state.table}
      navProperty={state.navProperty}
      targets={state.targetIds}
      setTargets={setTargetIds}
      targetNames={targetNames}
      setTargetNames={setTargetNames}
      group="relate"
      resolvedMethod={null}
      verb="DELETE"
      changeSet={changeSet}
      footer={
        <AllOrNothingOption
          checked={!!state.allOrNothing}
          onChange={setAllOrNothing}
          targets={state.targetIds.length}
          verb="DELETE"
        />
      }
      sub={
        <>
          Pick one or more <code>{targetTbl?.logicalName}</code> rows to remove from the collection.
          {changeSet
            ? 'The DELETE requests go together as one change set'
            : 'Each fires a separate DELETE request per docs'}{' '}
          — the target rows are <strong>not</strong> deleted, only the links.
        </>
      }
    />
  );
}

// ──────────────────────────────────────────────────────────────
// URL shape comparison card — surfaces both wire shapes per cardinality
// ──────────────────────────────────────────────────────────────
function UrlShapeComparison({ nav }: { nav: import('../metadata/metadata').NavProperty }) {
  const s = useStudioStyles();
  const isSingle = isSingleValuedNav(nav);
  return (
    <div className={mergeClasses(s.inlineCard)} style={{ padding: 12 }}>
      <strong style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
        URL shape per cardinality
      </strong>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
        <UrlShapeCard
          label="Collection-valued (1:N / N:N)"
          syntax={'DELETE /<set>(<id>)/<nav>(<related-id>)/$ref'}
          note="One DELETE per target id."
          active={!isSingle}
        />
        <UrlShapeCard
          label="Single-valued (N:1)"
          syntax={`PATCH /<set>(<id>)\n{ "<nav>@odata.bind": null }`}
          note="Clears the lookup — docs-preferred over DELETE/$ref (and the only path PPTB exposes)."
          active={isSingle}
        />
      </div>
    </div>
  );
}

function UrlShapeCard({
  label,
  syntax,
  note,
  active,
}: {
  label: string;
  syntax: string;
  note: string;
  active: boolean;
}) {
  return (
    <div
      style={{
        padding: 10,
        border: `1px solid ${active ? tokens.colorBrandStroke1 : tokens.colorNeutralStroke2}`,
        background: active ? tokens.colorBrandBackground2 : 'transparent',
        borderRadius: tokens.borderRadiusMedium,
        opacity: active ? 1 : 0.55,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
        <strong style={{ fontSize: 11 }}>{label}</strong>
        {active && (
          <Badge
            appearance="tint"
            color="brand"
            size="small"
            style={{ marginLeft: 'auto', fontWeight: 700 }}
          >
            ACTIVE
          </Badge>
        )}
      </div>
      <code
        style={{
          fontFamily: tokens.fontFamilyMonospace,
          fontSize: 11,
          wordBreak: 'break-all',
          display: 'block',
          whiteSpace: 'pre-wrap',
        }}
      >
        {syntax}
      </code>
      <Caption1 style={{ display: 'block', marginTop: 4, color: tokens.colorNeutralForeground3 }}>
        {note}
      </Caption1>
    </div>
  );
}

function cardinalityShort(c: import('../metadata/metadata').NavProperty['cardinality']): string {
  switch (c) {
    case 'OneToMany':
      return '1:N';
    case 'ManyToOne':
      return 'N:1';
    case 'ManyToMany':
      return 'N:N';
  }
}
