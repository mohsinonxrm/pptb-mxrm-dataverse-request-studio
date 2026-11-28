// Create Record — POST to /<entitySet> with the user's field set as the JSON body.
//
// Sidebar:
//   • Target — pick the entity set
//   • Field set — every populated column, with required-field guard
//   • Prefer — return=representation toggles 201/body vs 204/header
//   • Return $select — only meaningful when return=representation is on
//   • Headers — Content-Type / OData-* / impersonation / duplicate detection
//
// Grounded in: https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/create-entity-web-api
//
// Notes:
//   • Body shape is built by engine/urlBuilder.buildCreateBody (lookups become
//     `<col>@odata.bind`, multi-select choice becomes a comma-separated string).
//   • Required-field validation gates the Execute button — same rule a real
//     Dataverse POST would enforce.
//   • A read-only JSON preview lives next to the field set so the user can see
//     the wire shape forming as they edit.

import { useMemo, useState } from 'react';
import {
  Table20Regular,
  Table20Filled,
  FormNew20Regular,
  FormNew20Filled,
  TextBulletList20Regular,
  TextBulletList20Filled,
  Settings20Regular,
  Settings20Filled,
  LineHorizontal320Regular,
  LineHorizontal320Filled,
} from '@fluentui/react-icons';
import { Sidebar } from '../shell/Sidebar';
import { MainTabs, type MainTab } from '../shell/MainTabs';
import { UrlBar } from '../shell/UrlBar';
import { ModeShell } from '../shell/ModeShell';
import { notify } from '../shell/dialogs';
import { TargetEditor } from '../editors/TargetEditor';
import { SelectEditor } from '../editors/SelectEditor';
import { FieldSetEditor, seedRequiredFieldValues } from '../editors/FieldSetEditor';
import { PreferEditor, emptyPrefer, preferToHeaderString } from '../editors/PreferEditor';
import { HeadersEditor, defaultWriteHeaders, headerItemsToObject } from '../editors/HeadersEditor';
import { BypassEditor, summarize as summarizeBypass } from '../editors/BypassEditor';
import { detectBypassAdvisories } from '../engine/bypassAdvisories';
import { disabledReasonFromAdvisories, firstBlocker } from '../primitives/advisories';
import { Warning20Filled } from '@fluentui/react-icons';
import { CodeView } from '../views/CodeView';
import { ResultsView } from '../views/ResultsView';
import { writeResultName } from '../views/results/writeResultName';
import { findTable } from '../metadata/metadata';
import { findRequestType } from '../registry/requestTypes';
import { buildCreate, buildCreateBody } from '../engine/urlBuilder';
import { runtime, type ExecResult } from '../engine/runtime';
import { defaultBypassOptions, type CreateState, type CreateFieldValue } from '../state/writeState';
import type { RecentRun } from '../state/readState';
import type { ThemeMode } from '../theme/theme';
import { useLiveTable } from '../host/useLiveMetadata';
import { useScopedEntities } from '../host/useScopedEntities';
import {
  serializeCreate,
  deserializeCreate,
  hashState,
  type SavedRequest,
  type SerializedCreateState,
  recentRunAsSavedEntry,
} from '../state/savedRequests';
import { useModeDraft, useStashModeDraft } from '../state/modeDrafts';
import { usePublishSaveContext } from '../state/SaveContext';
import { useLatestCallback } from '../primitives/useLatestCallback';
import { missingRequiredColumns, rawBodyBlocker } from '../engine/fieldBody';
import { addRun, useRecentRuns } from '../state/runHistory';
import { useImportedRequest } from '../state/modeHandoff';
import { useResolvedState } from '../host/requestVariables';
import { importCreate } from '../engine/curlImport/applyImport';
import { composeHeaderItems } from '../engine/requestHeaders';
import { requiredStatus } from '../primitives/clauseStatus';

// ──────────────────────────────────────────────────────────────
// Initial state
// ──────────────────────────────────────────────────────────────
// Empty initial state — the user must pick the target table first, which
// then triggers required-field seeding (see Target onTableChange below).
// Previously this seeded "account" with a hardcoded sample name, which
// was active misinformation against a live org that may not even have
// the account entity provisioned.
const initialState = (): CreateState => ({
  table: '',
  fieldValues: {},
  nullFields: [],
  rawBody: null,
  prefer: { ...emptyPrefer(), formattedValues: true, returnRepresentation: true },
  headers: defaultWriteHeaders(),
  returnSelect: [],
  duplicateDetection: false,
  bypass: defaultBypassOptions(),
  dirty: new Set(),
});

type RootClauseId = 'target' | 'fieldset' | 'prefer' | 'returnselect' | 'headers' | 'bypass';

export function CreateMode({ themeMode }: { themeMode: ThemeMode }) {
  const type = findRequestType('create');
  const draft = useModeDraft('create', deserializeCreate, initialState);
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
  const [activePath, setActivePath] = useState<string>('target');
  const [tab, setTab] = useState<MainTab>('builder');
  const [result, setResult] = useState<ExecResult | null>(null);
  const [loading, setLoading] = useState(false);
  // Kept across reloads, per environment (#226).
  const [recents, setRecents] = useRecentRuns('create');

  // ── Save / Load tracking ──
  const [lastSavedId, setLastSavedId] = useState<string | undefined>(draft.lastSavedId);
  const [lastSavedHash, setLastSavedHash] = useState<string | null>(draft.lastSavedHash);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- liveTable rebuilds the request once its metadata lands (#78)
  const built = useMemo(() => buildCreate(shown), [shown, liveTable]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- liveTable rebuilds the request once its metadata lands (#78)
  const body = useMemo(() => buildCreateBody(shown), [shown, liveTable]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- liveTable rebuilds the request once its metadata lands (#78)
  const sentBody = useMemo(() => buildCreateBody(sent), [sent, liveTable]);
  const tbl = findTable(state.table);

  const markDirty = (id: string) =>
    setState((s) => {
      const d = new Set(s.dirty);
      d.add(id);
      return { ...s, dirty: d };
    });
  const set = <K extends keyof CreateState>(k: K, v: CreateState[K], dirtyId?: string) => {
    setState((s) => ({ ...s, [k]: v }));
    if (dirtyId) markDirty(dirtyId);
  };

  // ── Required-field guard ──
  //
  // Empirically validated against `account` (264 attrs). Two require-
  // levels reach this code:
  //
  //   ApplicationRequired — the maker explicitly marked the column as
  //     "Business Required" in the form/column editor. Dataverse expects
  //     you to provide a value; no server-side default.
  //   SystemRequired — platform-managed required. ALMOST ALWAYS server-
  //     defaulted (ownerid → calling user; statecode/statuscode → 0/1;
  //     accountid → fresh GUID). The user doesn't need to provide one.
  //
  // Old behavior gated Execute on BOTH levels. That produced wrong UX:
  // on a fresh `accounts` form, `ownerid` is SystemRequired + valid for
  // create → DRS demanded the user pick an owner before Execute, but
  // Dataverse would have just assigned them automatically. The maker
  // didn't ask for ownership input; the platform did, and the platform
  // already knows the answer.
  //
  // New behavior: gate ONLY on ApplicationRequired. SystemRequired
  // columns that survive the create filter are server-defaulted; the
  // server fills them in if absent. If a power-user wants to override
  // an auto-default (e.g., assign the new account to a different
  // owner), they enable that field manually — it's still visible in
  // the form, just not gating.
  //
  // (Recommended-level columns are still excluded — those are UI hints
  // in model-driven forms, not server-enforced at all.)
  //
  // The rule lives in `missingRequiredColumns`, shared with the field-set
  // editor's warning, and runs on what will be sent: the typed body in JSON
  // mode, the form values (explicit nulls included) otherwise (#124).
  const missingRequired = useMemo(() => {
    if (!tbl) return [];
    return missingRequiredColumns(
      tbl,
      tbl.columns,
      sent.rawBody,
      sent.fieldValues,
      sent.nullFields,
    ).map((c) => c.logicalName);
  }, [tbl, sent.rawBody, sent.fieldValues, sent.nullFields]);

  const jsonBlocker = rawBodyBlocker(sent.rawBody);
  // Execute blockers, as advisories with a way to the fix (#294).
  const blockers = firstBlocker([
    { when: !tbl, id: 'create-table', title: 'Pick a target table first.', focusNode: 'target' },
    { when: jsonBlocker, id: 'create-json', title: jsonBlocker ?? '', focusNode: 'fieldset' },
    {
      when: missingRequired.length > 0,
      id: 'create-required',
      title: `${missingRequired.length} required field${missingRequired.length === 1 ? '' : 's'} unset: ${missingRequired.slice(0, 3).join(', ')}${missingRequired.length > 3 ? '…' : ''}`,
      focusNode: 'fieldset',
    },
    {
      when: state.headers.some((h) => h.enabled && !h.name),
      id: 'create-header-name',
      title: 'Fix empty header name.',
      focusNode: 'headers',
    },
    {
      when: Object.keys(sentBody).length === 0,
      id: 'create-empty-body',
      title: 'Body is empty — set at least one field.',
      focusNode: 'fieldset',
    },
  ]);

  // ── Execute ──
  const onExecute = async () => {
    setLoading(true);
    const res = await runtime.create(sent, headerItemsToObject(composeHeaderItems(sent), null));
    setResult(res);
    setLoading(false);
    setTab('results');
    setRecents(
      addRun({
        snapshot: currentSerialized,
        modeId: 'create',
        url: built.relativeUrl,
        method: 'POST',
        status: res.status,
        ms: res.ms,
        rowCount: res.ok ? 1 : 0,
      }),
    );
    setState((s) => ({ ...s, dirty: new Set() }));
  };

  // ── Headers (auto-toggle MSCRM.SuppressDuplicateDetection + bypass composer) ──
  const headers = useMemo(() => composeHeaderItems(shown), [shown]);

  // ── Advisories — bypass family ──
  const bypassAdvisories = useMemo(
    () => detectBypassAdvisories(state.bypass, 'bypass'),
    [state.bypass],
  );
  const advisories = [...blockers, ...bypassAdvisories];
  // The tooltip names the checklist blocker first, as before; bypass errors
  // only when nothing else blocks (#294).
  const disabledReason = blockers[0]?.title ?? disabledReasonFromAdvisories(bypassAdvisories);

  // ── Save / Load ──
  const currentSerialized = useMemo(() => serializeCreate(state), [state]);
  useStashModeDraft('create', currentSerialized, lastSavedId, lastSavedHash);
  const currentHash = useMemo(() => hashState(currentSerialized), [currentSerialized]);
  const isDirty = lastSavedHash === null ? true : currentHash !== lastSavedHash;

  const onSaved = (saved: SavedRequest) => {
    setLastSavedId(saved.id);
    setLastSavedHash(hashState(saved.state));
  };

  const onLoadSaved = (entry: SavedRequest) => {
    if (entry.modeId !== 'create') return;
    const snap = entry.state as SerializedCreateState;
    if (entities.length > 0 && !entities.some((e) => e.logicalName === snap.table)) {
      notify(
        `Can't load "${entry.name}": entity \`${snap.table}\` ` +
          `isn't available in this environment. The solution may have been ` +
          `removed or you may be connected to a different org.`,
      );
      return;
    }
    setState(deserializeCreate(snap));
    setLastSavedId(entry.id);
    setLastSavedHash(hashState(snap));
    setResult(null);
    setActivePath('target');
  };

  // Recent runs (#2) — restore a run's snapshot through the same loader as
  // the Saved library, but keep the current save baseline: a run isn't a
  // saved entry, so Save keeps targeting whatever it targeted before.
  const onRecentClick = (run: RecentRun) => {
    const entry = recentRunAsSavedEntry(run, 'create');
    if (!entry) return;
    const keepId = lastSavedId;
    const keepHash = lastSavedHash;
    onLoadSaved(entry);
    setLastSavedId(keepId);
    setLastSavedHash(keepHash);
  };

  // Publish — hidden until table picked, no point persisting empty shell.
  // The header holds on to these; the stable wrappers always run this
  // render's handlers, not the ones from when the context was published.
  const onSavedLatest = useLatestCallback(onSaved);
  // cURL import (#271): a command pasted anywhere opens here. Like a recent
  // run, it isn't a saved entry, so the save baseline stays as it was.
  useImportedRequest('create', (request) => {
    if (request.modeId !== 'create') return;
    setState(importCreate(initialState(), request));
    setResult(null);
    setTab('builder');
    setActivePath('fieldset');
  });
  const onLoadSavedLatest = useLatestCallback(onLoadSaved);
  usePublishSaveContext(
    useMemo(() => {
      if (!state.table) return null;
      return {
        state: currentSerialized,
        modeId: 'create' as const,
        dirty: isDirty,
        lastSavedId,
        onSaved: onSavedLatest,
        onLoadSaved: onLoadSavedLatest,
      };
    }, [currentSerialized, isDirty, lastSavedId, state.table, onSavedLatest, onLoadSavedLatest]),
  );

  // ── Sidebar config ──
  // JSON mode: the typed body is what's sent, so count its keys.
  const populatedCount =
    state.rawBody != null ? Object.keys(body).length : Object.keys(state.fieldValues).length;
  const returnRep = state.prefer.returnRepresentation;
  const sections = [
    {
      id: 'target',
      label: 'Target',
      meta: tbl ? `${tbl.displayName} · ${tbl.entitySetName}` : 'Pick a table',
      items: [
        {
          id: 'target',
          icon: Table20Regular,
          iconFilled: Table20Filled,
          label: tbl?.displayName ?? 'Pick a table',
          // Method already lives on the URL bar pill; showing it as a sidebar
          // badge would duplicate the signal in a different color (sidebar
          // badge is brand, pill is method-color).
          dirty: state.dirty.has('target'),
        },
      ],
    },
    {
      // Write modes use "Field set" as the section label, not "Request body".
      id: 'body',
      label: 'Field set',
      meta: `${populatedCount} field${populatedCount === 1 ? '' : 's'}`,
      items: [
        {
          id: 'fieldset',
          icon: FormNew20Regular,
          iconFilled: FormNew20Filled,
          label: 'Field set',
          // The one badge rule (#296, #417): required while a required field is unset.
          status: requiredStatus(missingRequired.length),
          badge: `${populatedCount} populated`,
          badgeAppearance: 'tint' as const,
          badgeColor: 'success' as const,
          dirty: state.dirty.has('fieldset'),
        },
      ],
    },
    {
      id: 'prefer',
      label: 'Prefer',
      meta: returnRep ? 'return=representation' : '204 No Content',
      items: [
        {
          id: 'prefer',
          icon: Settings20Regular,
          iconFilled: Settings20Filled,
          label: 'Prefer header',
          badge: preferToHeaderString(state.prefer) ? 'on' : null,
          badgeAppearance: 'ghost' as const,
          dirty: state.dirty.has('prefer'),
        },
        ...(returnRep
          ? [
              {
                id: 'returnselect',
                icon: TextBulletList20Regular,
                iconFilled: TextBulletList20Filled,
                label: '$select (response)',
                code: true,
                badge: state.returnSelect.length || null,
                dirty: state.dirty.has('returnselect'),
              },
            ]
          : []),
      ],
    },
    {
      id: 'headers',
      label: 'Headers',
      meta: `${headers.filter((h) => h.enabled).length} active`,
      items: [
        {
          id: 'headers',
          icon: LineHorizontal320Regular,
          iconFilled: LineHorizontal320Filled,
          label: 'HTTP headers',
          badge: headers.filter((h) => h.enabled).length || null,
          dirty: state.dirty.has('headers'),
        },
        {
          // Compliance audit B-1..B-5 / P-1..P-3 — bypass family pane.
          id: 'bypass',
          icon: Warning20Filled,
          iconFilled: Warning20Filled,
          label: 'Bypass logic',
          badge: summarizeBypass(state.bypass),
          badgeAppearance:
            state.bypass.businessLogic !== 'none' || state.bypass.suppressFlows
              ? ('tint' as const)
              : ('ghost' as const),
          badgeColor:
            state.bypass.businessLogic !== 'none' || state.bypass.suppressFlows
              ? ('warning' as const)
              : ('subtle' as const),
          dirty: state.dirty.has('bypass'),
        },
      ],
    },
  ];

  // ── Builder pane router ──
  let pane: React.ReactNode;
  const root = activePath as RootClauseId;
  switch (root) {
    case 'target':
      pane = (
        <TargetEditor
          table={state.table}
          onTableChange={(t) => {
            const newTbl = findTable(t);
            const newSeed = newTbl ? seedRequiredFieldValues(newTbl) : {};
            // Switching/clearing the target invalidates every column-bound
            // clause: fieldValues (body) + returnSelect (response shape).
            // Re-seed required fields for the new entity (if any).
            setState((s) => ({
              ...s,
              table: t,
              fieldValues: newSeed,
              rawBody: null,
              returnSelect: [],
              dirty: new Set(['target', 'fieldset']),
            }));
            setResult(null);
            // New table → fresh draft. Forget the last save so Save can't
            // overwrite an entry that belongs to the old table (#58).
            setLastSavedId(undefined);
            setLastSavedHash(null);
          }}
          group="write"
          sub="Pick the entity set the new row will be written to. Switching the target clears the body."
        />
      );
      break;
    case 'fieldset':
      pane = (
        <FieldSetEditor
          table={state.table}
          values={state.fieldValues}
          setValues={(next) =>
            set('fieldValues', next as Record<string, CreateFieldValue>, 'fieldset')
          }
          nullFields={state.nullFields}
          setNullFields={(n) => set('nullFields', n, 'fieldset')}
          rawBody={state.rawBody ?? null}
          setRawBody={(t) => set('rawBody', t, 'fieldset')}
          group="write"
          themeMode={themeMode}
          purpose="create"
        />
      );
      break;
    case 'prefer':
      pane = (
        <PreferEditor
          spec={state.prefer}
          setSpec={(p) => set('prefer', p, 'prefer')}
          group="write"
        />
      );
      break;
    case 'returnselect':
      pane = (
        <SelectEditor
          table={state.table}
          selectedIds={state.returnSelect}
          setSelectedIds={(ids) => set('returnSelect', ids, 'returnselect')}
          group="write"
        />
      );
      break;
    case 'headers':
      pane = (
        <HeadersEditor
          items={state.headers}
          setItems={(h) => set('headers', h, 'headers')}
          group="write"
        />
      );
      break;
    case 'bypass':
      pane = (
        <BypassEditor
          value={state.bypass}
          onChange={(b) => set('bypass', b, 'bypass')}
          group="write"
        />
      );
      break;
  }

  const headersMap = headerItemsToObject(headers, preferToHeaderString(state.prefer));
  const codeInputs = {
    method: 'POST',
    built,
    headers: headersMap,
    body,
    entityLogical: built.entityLogical,
  };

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
          method="POST"
          url={built.relativeUrl}
          executeVerb={type.executeVerb}
          // What this request changes, for the write confirmation (#241).
          writeConfirm={{
            operation: 'Create Record',
            table: state.table,
            scope: { kind: 'records', count: 1 },
            highImpact: false,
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
      <MainTabs tab={tab} onTabChange={setTab} resultCount={result?.ok ? 1 : null}>
        {tab === 'builder' && pane}
        {tab === 'code' && <CodeView themeMode={themeMode} inputs={codeInputs} />}
        {tab === 'results' && (
          <ResultsView
            result={result}
            mode="single"
            table={state.table}
            writeContext={{
              operation: 'create',
              table: state.table,
              // Create has no recordId pre-execute — WriteResultCard
              // pulls the new GUID from the response's `OData-EntityId`
              // header. recordName: the returned row's primary name (a
              // computed one like a contact's fullname is never sent), else
              // the value we sent (#209).
              recordId: null,
              recordName: writeResultName(tbl?.primaryName, result?.body, state.fieldValues),
            }}
          />
        )}
      </MainTabs>
    </ModeShell>
  );
}
