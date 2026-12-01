// Upsert Record — PATCH /<entitySet>(<id>|<altKey=val>) that creates if
// missing and updates if present.
//
// Sidebar:
//   • Target          — pick the entity set
//   • Key             — by GUID, or by an alternate (business) key
//   • Field set       — body (changed values; alt-key cols stay out per docs)
//   • Concurrency     — None (default for true upsert) / If-Match: * / If-None-Match: * / etag
//   • Prefer          — return=representation disambiguates 201 (created) vs 200 (updated)
//   • Return $select  — scopes the echoed row when return=representation
//   • Headers
//
// Grounded in:
//   https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/update-delete-entities-using-web-api#upsert-a-table-row
//   https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/use-upsert-insert-update-record

import { useMemo, useState } from 'react';
import {
  Table20Regular,
  Table20Filled,
  Key20Regular,
  Key20Filled,
  FormNew20Regular,
  FormNew20Filled,
  TextBulletList20Regular,
  TextBulletList20Filled,
  Settings20Regular,
  Settings20Filled,
  LineHorizontal320Regular,
  LineHorizontal320Filled,
  ShieldLock20Regular,
  ShieldLock20Filled,
  Warning20Filled,
  BranchCompare20Regular,
  BranchCompare20Filled,
} from '@fluentui/react-icons';
import { Sidebar } from '../shell/Sidebar';
import { MainTabs, type MainTab } from '../shell/MainTabs';
import { UrlBar } from '../shell/UrlBar';
import { ModeShell } from '../shell/ModeShell';
import { notify } from '../shell/dialogs';
import { getSession } from '../host/pptbBridge';
import { TargetEditor } from '../editors/TargetEditor';
import { SelectEditor } from '../editors/SelectEditor';
import { FieldSetEditor } from '../editors/FieldSetEditor';
import { AlternateKeyEditor } from '../editors/AlternateKeyEditor';
import { PreferEditor, preferToHeaderString } from '../editors/PreferEditor';
import { HeadersEditor, headerItemsToObject } from '../editors/HeadersEditor';
import { BypassEditor, summarize as summarizeBypass } from '../editors/BypassEditor';
import { detectBypassAdvisories } from '../engine/bypassAdvisories';
import { disabledReasonFromAdvisories, type Advisory } from '../primitives/advisories';
import { PreconditionEditor, etagProblem } from '../editors/PreconditionEditor';
import { CodeView } from '../views/CodeView';
import { ResultsView } from '../views/ResultsView';
import { BeforeAfterPane } from '../editors/BeforeAfterPane';
import { BeforeAfter, type BeforeAfterRun } from '../shell/compare/BeforeAfter';
import { writeResultName } from '../views/results/writeResultName';
import { findTable } from '../metadata/metadata';
import { findRequestType } from '../registry/requestTypes';
import {
  altKeyReservedCharColumns,
  altKeyUnknownTypeColumns,
  buildUpsert,
  buildUpsertBody,
} from '../engine/urlBuilder';
import { runtime, type ExecResult } from '../engine/runtime';
import { type UpsertState, type CreateFieldValue } from '../state/writeState';
import type { RecentRun } from '../state/readState';
import type { ThemeMode } from '../theme/theme';
import { useLiveTable } from '../host/useLiveMetadata';
import { useScopedEntities } from '../host/useScopedEntities';
import {
  serializeUpsert,
  deserializeUpsert,
  hashState,
  type SavedRequest,
  type SerializedUpsertState,
  recentRunAsSavedEntry,
} from '../state/savedRequests';
import { useModeDraft, useStashModeDraft } from '../state/modeDrafts';
import { usePublishSaveContext } from '../state/SaveContext';
import { useLatestCallback } from '../primitives/useLatestCallback';
import { missingRequiredColumns, rawBodyBlocker } from '../engine/fieldBody';
import { isRecordGuid } from '../primitives/guid';
import { addRun, useRecentRuns } from '../state/runHistory';
import { useImportedRequest } from '../state/modeHandoff';
import { useResolvedState } from '../host/requestVariables';
import { importUpsert } from '../engine/curlImport/applyImport';
import { composeHeaderItems } from '../engine/requestHeaders';
import { initialUpsertState } from '../state/initialModeStates';

// Empty initial state — user picks the table first, which then re-seeds
// the key shape (GUID by default; switches to first alternate key once
// the entity is known to have any). No mock fieldValues or returnSelect.
const initialState = initialUpsertState;

// GUID validator — matches the Update / Delete approach.
const isValidGuid = isRecordGuid;

type RootClauseId =
  | 'target'
  | 'key'
  | 'fieldset'
  | 'precondition'
  | 'prefer'
  | 'returnselect'
  | 'headers'
  | 'bypass'
  | 'beforeafter';

export function UpsertMode({ themeMode }: { themeMode: ThemeMode }) {
  const type = findRequestType('upsert');
  const draft = useModeDraft('upsert', deserializeUpsert, initialState);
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
  // Before and after (#231): this run's reads, when switched on.
  const [beforeAfter, setBeforeAfter] = useState<BeforeAfterRun | null>(null);
  // Whether the request that produced `result` asked for return=representation.
  const [sentReturnRep, setSentReturnRep] = useState(false);
  const [loading, setLoading] = useState(false);
  // Kept across reloads, per environment (#226).
  const [recents, setRecents] = useRecentRuns('upsert');

  // Save / Load tracking (Save button dirty/clean, library checkmark).
  const [lastSavedId, setLastSavedId] = useState<string | undefined>(draft.lastSavedId);
  const [lastSavedHash, setLastSavedHash] = useState<string | null>(draft.lastSavedHash);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- liveTable rebuilds the request once its metadata lands (#78)
  const built = useMemo(() => buildUpsert(shown), [shown, liveTable]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- liveTable rebuilds the request once its metadata lands (#78)
  const body = useMemo(() => buildUpsertBody(shown), [shown, liveTable]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- liveTable rebuilds the request once its metadata lands (#78)
  const sentBody = useMemo(() => buildUpsertBody(sent), [sent, liveTable]);
  const tbl = findTable(state.table);

  const markDirty = (id: string) =>
    setState((s) => {
      const d = new Set(s.dirty);
      d.add(id);
      return { ...s, dirty: d };
    });
  const set = <K extends keyof UpsertState>(k: K, v: UpsertState[K], dirtyId?: string) => {
    setState((s) => ({ ...s, [k]: v }));
    if (dirtyId) markDirty(dirtyId);
  };

  // Checked on the resolved request (#227): that's what Execute sends.
  const keyOk = (() => {
    const k = sent.key;
    if (k.kind === 'guid') return !!k.recordId;
    const def = tbl?.alternateKeys?.find((d) => d.name === k.keyName);
    if (!def) return false;
    return def.columns.every((c) => (k.keyValues[c] ?? '').trim() !== '');
  })();

  // JSON mode: the typed body is what's sent, so count its keys.
  const fieldCount =
    sent.rawBody != null ? Object.keys(sentBody).length : Object.keys(sent.fieldValues).length;

  // Required-field guard — conditional on disposition mode.
  //
  //   create-only (If-None-Match: *) — server WILL create. Enforce same
  //     ApplicationRequired rule as Create mode.
  //   update-only (If-Match: *) — server WILL update an existing row.
  //     Required fields are already on the row; don't gate.
  //   none / etag — true upsert. Server decides at runtime whether to
  //     create or update. Required fields might or might not be needed.
  //     Don't hard-gate; leave it to the server's clear error response.
  //
  // ApplicationRequired only (same call as Create mode). SystemRequired
  // columns that survive the create filter are server-defaulted.
  // The rule is `missingRequiredColumns`, shared with Create and the
  // field-set editor, run on what will be sent in either body mode (#124).
  const missingRequired = useMemo(() => {
    if (!tbl) return [] as string[];
    if (sent.concurrency.kind !== 'create-only') return [];
    return missingRequiredColumns(
      tbl,
      tbl.columns,
      sent.rawBody,
      sent.fieldValues,
      sent.nullFields,
    ).map((c) => c.logicalName);
  }, [tbl, sent.concurrency.kind, sent.rawBody, sent.fieldValues, sent.nullFields]);

  const jsonBlocker = rawBodyBlocker(sent.rawBody);

  const disabledReason = !tbl
    ? 'Pick a target table first.'
    : !keyOk
      ? sent.key.kind === 'guid'
        ? 'Pick a record (or switch to alternate key).'
        : 'Fill in every alternate-key column.'
      : sent.key.kind === 'guid' && sent.key.recordId && !isValidGuid(sent.key.recordId)
        ? 'Record id is not a valid GUID.'
        : jsonBlocker
          ? jsonBlocker
          : missingRequired.length > 0
            ? `${missingRequired.length} required field${missingRequired.length === 1 ? '' : 's'} unset for create-only: ${missingRequired.slice(0, 3).join(', ')}${missingRequired.length > 3 ? '…' : ''}`
            : Object.keys(sentBody).length === 0
              ? 'Body is empty — set at least one field.'
              : sent.concurrency.kind === 'etag' && etagProblem(sent.concurrency.etag)
                ? etagProblem(sent.concurrency.etag)
                : sent.headers.some((h) => h.enabled && !h.name)
                  ? 'Fix empty header name.'
                  : null;

  const onExecute = async () => {
    setLoading(true);
    // Before and after (#231): the whole row, by its GUID or alternate key,
    // read around the upsert. No row before is an upsert that creates it.
    // Built from `sent`: the URL bar's `built` keeps a secret {{variable}} as
    // written, which would read a row that isn't the one written.
    const rowPath = sent.beforeAfter
      ? buildUpsert(sent).relativeNoBase.split('?')[0] || null
      : null;
    const confirmedEnv = getSession().environmentUrl;
    setBeforeAfter(rowPath ? { before: null, after: null } : null);
    const before = rowPath ? await runtime.readRow(rowPath) : null;
    // The read takes time: send only to the environment the user confirmed
    // (the URL bar checked it just before calling this).
    if (rowPath && getSession().environmentUrl !== confirmedEnv) {
      setBeforeAfter(null);
      setLoading(false);
      notify(
        'The connection changed while the row was being read. Send again to confirm the new target.',
        { title: 'Not sent' },
      );
      return;
    }
    const res = await runtime.upsert(sent, headerItemsToObject(composeHeaderItems(sent), null));
    setResult(res);
    setSentReturnRep(state.prefer.returnRepresentation);
    // The outcome shows now; the after read fills in under it.
    setTab('results');
    if (rowPath && before) {
      setBeforeAfter({
        before,
        after: null,
        ...(res.ok ? {} : { skipped: 'The upsert failed, so the row wasn’t read again.' }),
      });
      if (res.ok) setBeforeAfter({ before, after: await runtime.readRow(rowPath) });
    }
    setLoading(false);
    setRecents(
      addRun({
        body: res.body,
        snapshot: currentSerialized,
        modeId: 'upsert',
        url: built.relativeUrl,
        method: 'PATCH',
        status: res.status,
        ms: res.ms,
        rowCount: res.ok ? 1 : 0,
      }),
    );
    setState((s) => ({ ...s, dirty: new Set() }));
  };

  // ── Compose effective headers ──
  const effectiveHeaders = useMemo(() => composeHeaderItems(shown), [shown]);

  // ── Advisories — bypass + GUID + alternate-key values ──
  // Upsert by alternate key runs: Execute sends it as a one-part $batch (#225).
  const advisories = useMemo<Advisory[]>(() => {
    const out: Advisory[] = [...detectBypassAdvisories(state.bypass, 'bypass')];

    // Checked on the resolved key (#227); a secret id stays {{name}} in the text.
    const sentKey = sent.key;
    if (sentKey.kind === 'guid' && sentKey.recordId && !isValidGuid(sentKey.recordId)) {
      const shownId = shown.key.kind === 'guid' ? shown.key.recordId : sentKey.recordId;
      out.push({
        id: 'ups-bad-guid',
        severity: 'error',
        source: 'validation',
        focusNode: 'key',
        title: 'Invalid record id',
        body: `"${shownId}" isn't a valid GUID. The upsert will fail at the wire.`,
      });
    }

    if (sentKey.kind === 'alternate') {
      const key = sentKey;
      const def = tbl?.alternateKeys?.find((d) => d.name === key.keyName);
      const reserved = def ? altKeyReservedCharColumns(state.table, def, key.keyValues) : [];
      const unknownType = def ? altKeyUnknownTypeColumns(state.table, def) : [];
      if (unknownType.length > 0) {
        out.push({
          id: 'ups-altkey-unknown-type',
          severity: 'info',
          source: 'validation',
          focusNode: 'key',
          title: 'Key column type unknown — quoted as string',
          body: (
            <>
              {unknownType.map((c, i) => (
                <span key={c}>
                  {i > 0 && ', '}
                  <code>{c}</code>
                </span>
              ))}{' '}
              couldn&apos;t be found in the table metadata, so its value is quoted as a string
              literal. If the column is numeric, a choice, a date or a GUID, remove the quotes from
              the key segment before running the request.
            </>
          ),
        });
      }
      if (reserved.length > 0) {
        out.push({
          id: 'ups-altkey-reserved-chars',
          severity: 'warning',
          source: 'validation',
          focusNode: 'key',
          title: 'Alternate-key value has characters Dataverse rejects',
          body: (
            <>
              {reserved.map((c, i) => (
                <span key={c}>
                  {i > 0 && ', '}
                  <code>{c}</code>
                </span>
              ))}{' '}
              contains one of <code>/ &lt; &gt; * % &amp; : \ ? + #</code>. DRS percent-encodes the
              value, but Dataverse still rejects these characters inside an alternate-key URL. Look
              the row up with <code>$filter</code> instead (for example{' '}
              <code>?$filter=accountnumber eq &apos;…&apos;&amp;$select=…id</code>), then upsert by
              its GUID.
            </>
          ),
        });
      }
    }

    return out;
  }, [state.bypass, sent.key, shown.key, state.table, tbl]);
  const bypassBlocker = disabledReasonFromAdvisories(advisories);

  // ── Save / Load ──
  const currentSerialized = useMemo(() => serializeUpsert(state), [state]);
  useStashModeDraft('upsert', currentSerialized, lastSavedId, lastSavedHash);
  const currentHash = useMemo(() => hashState(currentSerialized), [currentSerialized]);
  const isDirty = lastSavedHash === null ? true : currentHash !== lastSavedHash;

  const onSaved = (saved: SavedRequest) => {
    setLastSavedId(saved.id);
    setLastSavedHash(hashState(saved.state));
  };

  const onLoadSaved = (entry: SavedRequest) => {
    if (entry.modeId !== 'upsert') return false;
    const snap = entry.state as SerializedUpsertState;
    if (entities.length > 0 && !entities.some((e) => e.logicalName === snap.table)) {
      notify(
        `Can't load "${entry.name}": entity \`${snap.table}\` ` +
          `isn't available in this environment. The solution may have been ` +
          `removed or you may be connected to a different org.`,
      );
      return false;
    }
    setState(deserializeUpsert(snap));
    setLastSavedId(entry.id);
    setLastSavedHash(hashState(snap));
    setResult(null);
    setActivePath('target');
  };

  // Recent runs (#2) — restore a run's snapshot through the same loader as
  // the Saved library, but keep the current save baseline: a run isn't a
  // saved entry, so Save keeps targeting whatever it targeted before.
  const onRecentClick = (run: RecentRun) => {
    const entry = recentRunAsSavedEntry(run, 'upsert');
    if (!entry) return;
    const keepId = lastSavedId;
    const keepHash = lastSavedHash;
    onLoadSaved(entry);
    setLastSavedId(keepId);
    setLastSavedHash(keepHash);
  };

  // Publish — hidden until a table is picked.
  // The header holds on to these; the stable wrappers always run this
  // render's handlers, not the ones from when the context was published.
  const onSavedLatest = useLatestCallback(onSaved);
  // cURL import (#271): a command pasted anywhere opens here. Like a recent
  // run, it isn't a saved entry, so the save baseline stays as it was.
  useImportedRequest('upsert', (request) => {
    if (request.modeId !== 'upsert') return;
    setState(importUpsert(initialState(), request));
    setResult(null);
    setTab('builder');
    setActivePath('target');
  });
  const onLoadSavedLatest = useLatestCallback(onLoadSaved);
  usePublishSaveContext(
    useMemo(() => {
      if (!state.table) return null;
      return {
        state: currentSerialized,
        modeId: 'upsert' as const,
        dirty: isDirty,
        lastSavedId,
        onSaved: onSavedLatest,
        onLoadSaved: onLoadSavedLatest,
      };
    }, [currentSerialized, isDirty, lastSavedId, state.table, onSavedLatest, onLoadSavedLatest]),
  );

  const returnRep = state.prefer.returnRepresentation;
  const keyBadge = state.key.kind === 'guid' ? 'GUID' : 'alt key';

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
          // Method already lives on the URL bar pill; no sidebar badge needed.
          dirty: state.dirty.has('target'),
        },
      ],
    },
    {
      id: 'key',
      label: 'Key',
      meta: keyBadge,
      items: [
        {
          id: 'key',
          icon: Key20Regular,
          iconFilled: Key20Filled,
          label: state.key.kind === 'guid' ? 'By GUID' : 'By alternate key',
          status: keyOk ? ('set' as const) : undefined,
          badgeAppearance: 'ghost' as const,
          dirty: state.dirty.has('key'),
        },
      ],
    },
    {
      // Write modes use "Field set" as the section label.
      id: 'body',
      label: 'Field set',
      meta: `${fieldCount} field${fieldCount === 1 ? '' : 's'}`,
      items: [
        {
          id: 'fieldset',
          icon: FormNew20Regular,
          iconFilled: FormNew20Filled,
          label: 'Field set',
          badge: fieldCount || null,
          badgeAppearance: 'tint' as const,
          badgeColor: fieldCount > 0 ? ('success' as const) : ('subtle' as const),
          dirty: state.dirty.has('fieldset'),
        },
      ],
    },
    // Unified Precondition — previously split into "Mode" (disposition)
    // and "Advanced" (etag input), both editing the same state.concurrency
    // field. PreconditionEditor folds them: radio cards for the four
    // kinds, inline etag input under the etag card.
    {
      id: 'precondition',
      label: 'Precondition',
      meta:
        state.concurrency.kind === 'none'
          ? 'None — server decides'
          : state.concurrency.kind === 'create-only'
            ? 'Require absent record'
            : state.concurrency.kind === 'update-only'
              ? 'Require existing record'
              : 'Match specific ETag',
      items: [
        {
          id: 'precondition',
          icon: ShieldLock20Regular,
          iconFilled: ShieldLock20Filled,
          label: 'Optimistic concurrency',
          badge:
            state.concurrency.kind === 'none'
              ? 'none'
              : state.concurrency.kind === 'create-only'
                ? 'If-None-Match: *'
                : state.concurrency.kind === 'update-only'
                  ? 'If-Match: *'
                  : 'If-Match: etag',
          badgeAppearance: 'ghost' as const,
          dirty: state.dirty.has('precondition'),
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
      id: 'beforeafter',
      label: 'Compare',
      meta: state.beforeAfter ? 'before and after' : 'off',
      items: [
        {
          id: 'beforeafter',
          icon: BranchCompare20Regular,
          iconFilled: BranchCompare20Filled,
          label: 'Before and after',
          badge: state.beforeAfter ? 'on' : null,
          badgeAppearance: 'ghost' as const,
          dirty: state.dirty.has('beforeafter'),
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
        {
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
            // Switching/clearing the target invalidates the key (alt-key
            // columns belong to the old entity), the body, and the
            // response $select. Re-seed the key for the new entity's
            // first alternate key (or empty GUID mode).
            const newTbl = findTable(t);
            const firstAltKey = newTbl?.alternateKeys?.[0];
            setState((s) => ({
              ...s,
              table: t,
              key: firstAltKey
                ? { kind: 'alternate', keyName: firstAltKey.name, keyValues: {} }
                : { kind: 'guid', recordId: null },
              fieldValues: {},
              rawBody: null,
              returnSelect: [],
              dirty: new Set(['target', 'key', 'fieldset']),
            }));
            setResult(null);
            // New table → fresh draft. Forget the last save so Save can't
            // overwrite an entry that belongs to the old table (#58).
            setLastSavedId(undefined);
            setLastSavedHash(null);
          }}
          group="write"
          sub="Pick the entity set for the upsert. Switching the target clears the key and field set."
        />
      );
      break;
    case 'key':
      pane = (
        <AlternateKeyEditor
          table={state.table}
          keyMode={state.key}
          setKeyMode={(k) => set('key', k, 'key')}
          group="write"
        />
      );
      break;
    // Mode + Advanced collapsed into Precondition — see case 'precondition' below.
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
          // Intersection of IsValidForCreate AND IsValidForUpdate — the
          // body has to be acceptable on both paths since Upsert decides
          // at runtime which it is (unless concurrency=create-only /
          // update-only, but the picker filter stays conservative).
          purpose="upsert"
        />
      );
      break;
    case 'precondition':
      pane = (
        <PreconditionEditor
          mode={state.concurrency}
          setMode={(m) => set('concurrency', m, 'precondition')}
          // Upsert is the only mode that surfaces all four kinds — the
          // create-only / update-only options control the disposition
          // semantically (server creates vs updates only); 'none' is true
          // upsert (server decides).
          available={['none', 'create-only', 'update-only', 'etag']}
          group="write"
        />
      );
      break;
    case 'prefer':
      pane = (
        <PreferEditor
          spec={state.prefer}
          setSpec={(p) => set('prefer', p, 'prefer')}
          group="write"
          // By alternate key, Execute sends this Prefer (#225).
          sentWithRequest={state.key.kind === 'alternate'}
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
    case 'beforeafter':
      pane = (
        <BeforeAfterPane
          checked={!!state.beforeAfter}
          // Off is no field at all, so a save made before it existed stays clean.
          onChange={(on) => set('beforeAfter', on || undefined, 'beforeafter')}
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

  const headersMap = headerItemsToObject(effectiveHeaders, preferToHeaderString(state.prefer));
  const codeInputs = {
    method: 'PATCH',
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
          method="PATCH"
          url={built.relativeUrl}
          executeVerb={type.executeVerb}
          // What this request changes, for the write confirmation (#241).
          writeConfirm={{
            operation: 'Upsert Record',
            table: state.table,
            scope: { kind: 'records', count: 1 },
            highImpact: false,
          }}
          disabledReason={disabledReason ?? bypassBlocker}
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
              operation: 'upsert',
              table: state.table,
              // GUID mode → known id. Alt-key mode → unknown until the
              // response comes back: the card reads it from the returned
              // row (return=representation) when there is one.
              recordId: sent.key.kind === 'guid' ? sent.key.recordId : null,
              recordName: writeResultName(tbl?.primaryName, result?.body, shown.fieldValues),
              returnRepresentation: sentReturnRep,
            }}
            afterWriteCard={beforeAfter && <BeforeAfter run={beforeAfter} />}
            // An alternate-key upsert's response carries the row's ETag
            // (#225): offer it as the next Send's If-Match.
            onUseEtag={(etag) => set('concurrency', { kind: 'etag', etag }, 'precondition')}
          />
        )}
      </MainTabs>
    </ModeShell>
  );
}
