// Execute Action — one component, three modes:
//   • exec-action       — OOB actions (WinOpportunity, AddToQueue, GrantAccess, …)
//   • exec-customapi    — Custom APIs (modern message replacement)
//   • exec-customaction — Custom process actions (legacy)
//
// All three share the same OData wire shape (POST /<name> or POST /<set>(<id>)/
// Microsoft.Dynamics.CRM.<name>) and the same metadata-driven param form. The
// only thing that varies is which subset of the CSDL the picker lists.
//
// Reference:
//   https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/use-web-api-actions

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Flash20Regular,
  Flash20Filled,
  Settings20Regular,
  Settings20Filled,
  Table20Regular,
  Table20Filled,
  LineHorizontal320Regular,
  LineHorizontal320Filled,
} from '@fluentui/react-icons';
import { MessageBar, MessageBarBody, MessageBarTitle } from '@fluentui/react-components';
import { Sidebar } from '../shell/Sidebar';
import { MainTabs, type MainTab } from '../shell/MainTabs';
import { UrlBar } from '../shell/UrlBar';
import { ModeShell } from '../shell/ModeShell';
import { notify } from '../shell/dialogs';
import { ActionPicker } from '../editors/ActionPicker';
import { ActionParamForm } from '../editors/ActionParamForm';
import { RequestBodyPreview } from '../editors/RequestBodyPreview';
import { ResponsePropertiesCard } from '../editors/ResponsePropertiesCard';
import { TargetEditor } from '../editors/TargetEditor';
import { HeadersEditor, headerItemsToObject } from '../editors/HeadersEditor';
import { CodeView } from '../views/CodeView';
import { ResultsView } from '../views/ResultsView';
import { type CsdlAction } from '../metadata/actionsCsdl';
import { actions as actionsProvider, fetchSourceClassificationStatus } from '../host/csdlProvider';
import { findRequestType } from '../registry/requestTypes';
import { buildExecuteAction, buildExecuteActionBody } from '../engine/urlBuilder';
import { runtime, type ExecResult } from '../engine/runtime';
import type { ExecuteActionState } from '../state/executeState';
import type { RecentRun } from '../state/readState';
import type { ThemeMode } from '../theme/theme';
import { useScopedEntities } from '../host/useScopedEntities';
import { useLiveTable } from '../host/useLiveMetadata';
import {
  serializeExecuteAction,
  deserializeExecuteAction,
  hashState,
  type SavedRequest,
  type SerializedExecuteActionState,
  recentRunAsSavedEntry,
} from '../state/savedRequests';
import { useModeDraft, useStashModeDraft } from '../state/modeDrafts';
import { usePublishSaveContext } from '../state/SaveContext';
import { useLatestCallback } from '../primitives/useLatestCallback';
import { invalidUrlPartReason } from '../primitives/urlParts';
import { recordStatus, requiredStatus } from '../primitives/clauseStatus';
import { disabledReasonFromAdvisories, firstBlocker } from '../primitives/advisories';
import { addRun, useRecentRuns } from '../state/runHistory';
import { useResolvedState } from '../host/requestVariables';
import { useImportedRequest } from '../state/modeHandoff';
import { importExecuteAction } from '../engine/curlImport/applyImport';
import { initialExecuteActionState, type ActionCategory } from '../state/initialModeStates';

export type { ActionCategory };

interface ModeConfig {
  registryId: string;
  picker: { title: string; sub: string };
  /** The sidebar's label until one is picked (#301). */
  pickLabel: string;
  filter: (a: CsdlAction) => boolean;
}

const CONFIGS: Record<ActionCategory, ModeConfig> = {
  oob: {
    registryId: 'exec-action',
    picker: {
      title: 'Browse OOB actions',
      sub: 'Out-of-the-box Dataverse actions exposed via the Microsoft.Dynamics.CRM namespace.',
    },
    pickLabel: 'Pick an action',
    filter: (a) => a.kind === 'Action' && a.source === 'oob',
  },
  'custom-api': {
    registryId: 'exec-customapi',
    picker: {
      title: 'Browse Custom APIs',
      sub: 'Custom API messages — modern replacement for custom process actions. Definition lives in the customapi table.',
    },
    pickLabel: 'Pick a Custom API',
    filter: (a) => a.kind === 'Action' && a.source === 'custom-api',
  },
  'custom-action': {
    registryId: 'exec-customaction',
    picker: {
      title: 'Browse Custom Process Actions',
      sub: 'Legacy custom process actions — defined in Workflow designer with Category = Action.',
    },
    pickLabel: 'Pick a custom action',
    filter: (a) => a.kind === 'Action' && a.source === 'custom-action',
  },
};

// Empty initial state — no pre-seeded action. User picks from the live CSDL
// once it loads. Matches the empty-start pattern used across every mode.
const initialState = initialExecuteActionState;

type RootClauseId = 'pick' | 'target' | 'params' | 'headers';

export interface ExecuteActionModeProps {
  themeMode: ThemeMode;
  category: ActionCategory;
}

export function ExecuteActionMode({ themeMode, category }: ExecuteActionModeProps) {
  const config = CONFIGS[category];
  const type = findRequestType(config.registryId);
  const draft = useModeDraft(`exec-action:${category}`, deserializeExecuteAction, () =>
    initialState(category),
  );
  const [state, setState] = useState(draft.state);
  // Variables (#227): `sent` has every {{name}} resolved, for validation and
  // Execute; `shown` keeps secrets as written, for the URL bar, Code tab and
  // run history. Drafts and saved requests keep `state`, placeholders and all.
  const vars = useResolvedState(state);
  const { sent, shown } = vars;
  const [activePath, setActivePath] = useState<string>('pick');
  const [tab, setTab] = useState<MainTab>('builder');
  const [result, setResult] = useState<ExecResult | null>(null);
  const [loading, setLoading] = useState(false);
  // Kept across reloads, per environment (#226).
  const [recents, setRecents] = useRecentRuns(config.registryId);

  // Async live action lookup. The actionsProvider caches the parsed CSDL for
  // the session, so this is one fetch on first action pick — every subsequent
  // pick is synchronous-fast. We resolve to `undefined` while loading; the
  // sidebar / URL bar handle the placeholder state.
  const [action, setAction] = useState<CsdlAction | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    if (!state.actionName) {
      setAction(undefined);
      return;
    }
    actionsProvider.find(state.actionName).then((a) => {
      if (!cancelled) setAction(a);
    });
    return () => {
      cancelled = true;
    };
  }, [state.actionName]);

  // Bound actions (entity OR collection) need the binding table's metadata
  // for the real entity set name in the URL. Load it, and rebuild the URL
  // when it (or the action itself) resolves — otherwise a cold session shows
  // a placeholder set name until some unrelated state change (#55).
  const bindingEntity =
    action && action.binding.kind !== 'unbound' ? action.binding.entityType : null;
  const { table: bindingTable } = useLiveTable(bindingEntity);
  const built = useMemo(
    () => buildExecuteAction(shown),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, action, bindingTable],
  );
  const body = useMemo(
    () => buildExecuteActionBody(shown),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, action],
  );

  // Save / Load tracking
  // Every table, not just the pickers' scope: a saved request's table only
  // has to exist (#44).
  const { allEntities: entities } = useScopedEntities();
  const [lastSavedId, setLastSavedId] = useState<string | undefined>(draft.lastSavedId);
  const [lastSavedHash, setLastSavedHash] = useState<string | null>(draft.lastSavedHash);
  // Bound-record name cache — populated when the user picks via TargetEditor.
  const [boundRecordName, setBoundRecordName] = useState<string>('');

  const markDirty = (id: string) =>
    setState((s) => {
      const d = new Set(s.dirty);
      d.add(id);
      return { ...s, dirty: d };
    });
  const set = <K extends keyof ExecuteActionState>(
    k: K,
    v: ExecuteActionState[K],
    dirtyId?: string,
  ) => {
    setState((s) => ({ ...s, [k]: v }));
    if (dirtyId) markDirty(dirtyId);
  };

  // Custom API / Custom Action membership comes from the customapis and
  // workflows tables (#54). When a lookup fails (no read privilege), that
  // half falls back to a name guess — say so in the sub-modes it affects.
  const [classificationNotice, setClassificationNotice] = useState<string | null>(null);
  // Publisher groups (#248) need the solution table; without it the list is flat.
  const [publishersMissing, setPublishersMissing] = useState(false);
  useEffect(() => {
    if (category === 'oob') return;
    let cancelled = false;
    fetchSourceClassificationStatus()
      .then((st) => {
        if (cancelled) return;
        setPublishersMissing(!st.publishers);
        const missing = [
          !st.customApis ? 'customapis' : null,
          !st.customActions ? 'workflows' : null,
        ].filter(Boolean);
        setClassificationNotice(
          missing.length > 0
            ? `${missing.join(' and ')} table${missing.length > 1 ? 's' : ''}`
            : null,
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [category]);

  // Bound action requires a record id
  const requiresBoundRecord = action?.binding.kind === 'entity';
  const boundEntity = action?.binding.kind === 'entity' ? action.binding.entityType : null;

  const paramCount = action?.parameters.length ?? 0;
  const setParamCount = Object.values(state.paramValues).filter((v) => {
    if (v == null) return false;
    if (typeof v === 'string' && v === '') return false;
    if (Array.isArray(v) && v.length === 0) return false;
    return true;
  }).length;
  const missingRequired = (action?.parameters ?? [])
    .filter((p) => p.required)
    .filter((p) => {
      const v = sent.paramValues[p.name];
      return (
        v == null || (typeof v === 'string' && v === '') || (Array.isArray(v) && v.length === 0)
      );
    });

  // Ids and names that go into the URL as-is (#221).
  const urlPartProblem = invalidUrlPartReason(
    requiresBoundRecord ? [['Bound record id', sent.boundRecordId]] : [],
  );
  // Execute blockers, as advisories with a way to the fix (#294).
  const advisories = firstBlocker([
    { when: !action, id: 'action-pick', title: 'Pick an action.', focusNode: 'pick' },
    {
      when: requiresBoundRecord && !sent.boundRecordId,
      id: 'action-bound-record',
      title: `Action '${action?.name}' is bound to ${boundEntity} — supply a source record.`,
      focusNode: 'target',
    },
    {
      when: bindingEntity && !bindingTable,
      id: 'action-binding-metadata',
      title: `Can't build the URL yet — ${bindingEntity} table metadata isn't loaded.`,
      // The source record when one is needed; otherwise the action picker.
      focusNode: requiresBoundRecord ? 'target' : 'pick',
    },
    {
      when: missingRequired.length > 0,
      id: 'action-required',
      title: `${missingRequired.length} required param${missingRequired.length === 1 ? '' : 's'} unset: ${missingRequired
        .slice(0, 3)
        .map((p) => p.name)
        .join(', ')}${missingRequired.length > 3 ? '…' : ''}`,
      // The first unset one: each required param is its own sidebar node.
      focusNode: missingRequired[0] ? `param:${missingRequired[0].name}` : 'params',
    },
    {
      when: sent.headers.some((h) => h.enabled && !h.name),
      id: 'action-header-name',
      title: 'Fix empty header name.',
      focusNode: 'headers',
    },
    {
      when: urlPartProblem,
      id: 'action-url-part',
      title: urlPartProblem ?? '',
      focusNode: 'target',
    },
  ]);
  const disabledReason = disabledReasonFromAdvisories(advisories);

  const onExecute = async () => {
    setLoading(true);
    const res = await runtime.action(sent, headerItemsToObject(sent.headers, null));
    setResult(res);
    setLoading(false);
    setTab('results');
    setRecents(
      addRun({
        body: res.body,
        snapshot: currentSerialized,
        modeId: config.registryId,
        url: built.relativeUrl,
        method: 'POST',
        status: res.status,
        ms: res.ms,
        rowCount: res.ok ? 1 : 0,
      }),
    );
    setState((s) => ({ ...s, dirty: new Set() }));
  };

  // ── Save / Load ──
  // Execute-Action / Custom API / Custom Action all serialize under the same
  // `exec-action` saved-mode id (the inner `category` field distinguishes
  // which sub-mode they belong to). Library entries can be loaded into any
  // of the three so the loader doesn't gatekeep on category.
  const currentSerialized = useMemo(() => serializeExecuteAction(state), [state]);
  useStashModeDraft(`exec-action:${category}`, currentSerialized, lastSavedId, lastSavedHash);
  const currentHash = useMemo(() => hashState(currentSerialized), [currentSerialized]);
  const isDirty = lastSavedHash === null ? true : currentHash !== lastSavedHash;

  const onSaved = (saved: SavedRequest) => {
    setLastSavedId(saved.id);
    setLastSavedHash(hashState(saved.state));
  };
  // A load still resolving its action when a newer one starts, or when the
  // mode closes, doesn't apply: it returns false, so the header leaves the
  // request's variables and tests alone too (#456).
  const loadSeq = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const onLoadSaved = async (entry: SavedRequest) => {
    if (entry.modeId !== 'exec-action') return false;
    const seq = ++loadSeq.current;
    const snap = entry.state as SerializedExecuteActionState;
    // Entity-existence guard only matters for bound actions; unbound is fine
    // even on orgs that don't have the source's entity provisioned (rare).
    // Resolve the SNAPSHOT's action — not the one currently selected (#56).
    // A CSDL load failure skips the guard; the picker surfaces that error.
    const snapAction = snap.actionName
      ? await actionsProvider.find(snap.actionName).catch(() => undefined)
      : undefined;
    if (!mounted.current || seq !== loadSeq.current) return false;
    const snapEntity =
      snapAction && snapAction.binding.kind !== 'unbound' ? snapAction.binding.entityType : null;
    if (snapEntity && entities.length > 0 && !entities.some((e) => e.logicalName === snapEntity)) {
      notify(
        `Can't load "${entry.name}": bound entity \`${snapEntity}\` ` +
          `isn't available in this environment.`,
      );
      return false;
    }
    setState(deserializeExecuteAction(snap));
    setLastSavedId(entry.id);
    setLastSavedHash(hashState(snap));
    setResult(null);
    setBoundRecordName('');
    setActivePath('pick');
  };

  // Recent runs (#2) — restore a run's snapshot through the same loader as
  // the Saved library, but keep the current save baseline: a run isn't a
  // saved entry, so Save keeps targeting whatever it targeted before.
  // The load is async (it resolves the action first), so the baseline is put
  // back once it's done; restored straight away, the load's own
  // `setLastSavedId(run.id)` landed after it (#459). A refused or overtaken
  // load changed nothing, so there's nothing to put back.
  const onRecentClick = async (run: RecentRun) => {
    const entry = recentRunAsSavedEntry(run, 'exec-action');
    if (!entry) return;
    const keepId = lastSavedId;
    const keepHash = lastSavedHash;
    if ((await onLoadSaved(entry)) === false) return;
    setLastSavedId(keepId);
    setLastSavedHash(keepHash);
  };

  // The header holds on to these; the stable wrappers always run this
  // render's handlers, not the ones from when the context was published.
  const onSavedLatest = useLatestCallback(onSaved);
  // cURL import (#271): a command pasted anywhere opens here. Like a recent
  // run, it isn't a saved entry, so the save baseline stays as it was.
  useImportedRequest(config.registryId, (request) => {
    if (
      request.modeId !== 'exec-action' &&
      request.modeId !== 'exec-customapi' &&
      request.modeId !== 'exec-customaction'
    )
      return;
    setState(importExecuteAction(initialState(category), request));
    setResult(null);
    setBoundRecordName('');
    setTab('builder');
    setActivePath('pick');
  });
  const onLoadSavedLatest = useLatestCallback(onLoadSaved);
  usePublishSaveContext(
    useMemo(() => {
      if (!state.actionName) return null;
      return {
        state: currentSerialized,
        modeId: 'exec-action' as const,
        dirty: isDirty,
        lastSavedId,
        onSaved: onSavedLatest,
        onLoadSaved: onLoadSavedLatest,
      };
    }, [
      currentSerialized,
      isDirty,
      lastSavedId,
      state.actionName,
      onSavedLatest,
      onLoadSavedLatest,
    ]),
  );

  const sections = [
    {
      id: 'action',
      label: 'Action',
      meta: action
        ? action.binding.kind === 'unbound'
          ? 'unbound'
          : action.binding.kind === 'collection'
            ? `bound to ${bindingEntity} collection`
            : `bound to ${boundEntity}`
        : 'pick one',
      items: [
        {
          id: 'pick',
          icon: Flash20Regular,
          iconFilled: Flash20Filled,
          label: action?.displayName ?? action?.name ?? config.pickLabel,
          code: !!action,
          // Method already lives on the URL bar pill; no sidebar badge needed.
          dirty: state.dirty.has('pick'),
        },
      ],
    },
    ...(requiresBoundRecord && boundEntity
      ? [
          {
            id: 'binding',
            label: `Bound to ${boundEntity}`,
            meta: state.boundRecordId ? '✓ record selected' : 'pick a record',
            items: [
              {
                id: 'target',
                icon: Table20Regular,
                iconFilled: Table20Filled,
                label: 'Source record',
                // The one badge rule (#296, #417): the binding needs a record.
                status: recordStatus(sent.boundRecordId, true),
                badgeAppearance: 'ghost' as const,
                dirty: state.dirty.has('target'),
              },
            ],
          },
        ]
      : []),
    {
      // Execute group uses "Parameters" as the section label, not "Request body".
      id: 'request',
      label: 'Parameters',
      meta: `${setParamCount} of ${paramCount} param${paramCount === 1 ? '' : 's'}`,
      items: [
        {
          id: 'params',
          icon: Settings20Regular,
          iconFilled: Settings20Filled,
          label: 'Parameters',
          // Like its required children (#296, #417); otherwise the count set.
          status: requiredStatus(missingRequired.length),
          badge: setParamCount || null,
          badgeAppearance: 'tint' as const,
          badgeColor: 'success' as const,
          dirty: state.dirty.has('params'),
          // Sidebar surfaces ONLY REQUIRED params as sub-items so the user's
          // attention goes to what's blocking the request. Optional params
          // live in the accordion inside the main Parameters pane.
          children:
            action?.parameters
              .filter((p) => p.required)
              .map((p) => {
                const v = sent.paramValues[p.name];
                const isSet = !(v == null || v === '' || (Array.isArray(v) && v.length === 0));
                return {
                  id: `param:${p.name}`,
                  icon: Settings20Regular,
                  label: p.name,
                  code: true,
                  status: isSet ? ('set' as const) : ('required' as const),
                };
              }) ?? [],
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

  // ── Builder pane router ──
  // Param sub-items (param:<name>) all route to the same Parameters pane.
  let pane: React.ReactNode;
  const root = (activePath.startsWith('param:') ? 'params' : activePath) as RootClauseId;
  switch (root) {
    case 'pick':
      pane = (
        <>
          {classificationNotice && (
            <MessageBar layout="multiline" intent="warning" style={{ marginBottom: 12 }}>
              <MessageBarBody>
                <MessageBarTitle>Classification is approximate.</MessageBarTitle>
                Couldn't read the {classificationNotice} (you may lack read privilege), so Custom
                APIs, custom process actions and OOB actions are partly told apart by name prefix.
                Some messages may be listed under a different Execute mode.
              </MessageBarBody>
            </MessageBar>
          )}
          {category !== 'oob' && publishersMissing && (
            <MessageBar layout="multiline" intent="info" style={{ marginBottom: 12 }}>
              <MessageBarBody>
                Couldn't read the solution table (you may lack read privilege), so operations aren't
                grouped by publisher or badged with one.
              </MessageBarBody>
            </MessageBar>
          )}
          <ActionPicker
            filter={config.filter}
            title={config.picker.title}
            sub={config.picker.sub}
            value={state.actionName}
            onChange={(name) => {
              setState((s) => ({
                ...s,
                actionName: name ?? '',
                paramValues: {},
                boundRecordId: null,
              }));
              markDirty('pick');
              markDirty('params');
              markDirty('target');
            }}
            group="execute"
          />
        </>
      );
      break;
    case 'target':
      pane = boundEntity ? (
        <TargetEditor
          table={boundEntity}
          onTableChange={() => undefined /* fixed by action binding */}
          recordId={state.boundRecordId}
          onRecordChange={(id, primary) => {
            set('boundRecordId', id, 'target');
            setBoundRecordName(primary ?? '');
          }}
          group="execute"
          sub={`Pick the ${boundEntity} record this action operates on. The id slots into the URL: /${bindingTable?.entitySetName ?? `${boundEntity}s`}(<id>)/Microsoft.Dynamics.CRM.${action?.name}.`}
        />
      ) : (
        <MessageBar layout="multiline" intent="info">
          <MessageBarBody>
            {action?.binding.kind === 'collection'
              ? `The selected action is bound to the ${bindingEntity} collection — no source record required.`
              : 'The selected action is unbound — no source record required.'}
          </MessageBarBody>
        </MessageBar>
      );
      break;
    case 'params':
      pane = action ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <ActionParamForm
            action={action}
            values={state.paramValues}
            setValue={(name, v) =>
              set('paramValues', { ...state.paramValues, [name]: v }, 'params')
            }
            setValues={(next) => set('paramValues', next, 'params')}
            group="execute"
            themeMode={themeMode}
          />
          {/* Body preview card under the form */}
          <RequestBodyPreview body={body} pillText="from $metadata" />
          {/* Response properties card for context */}
          <ResponsePropertiesCard action={action} />
        </div>
      ) : (
        <MessageBar layout="multiline" intent="info">
          <MessageBarBody>
            <MessageBarTitle>Pick an action first.</MessageBarTitle>
          </MessageBarBody>
        </MessageBar>
      );
      break;
    case 'headers':
      pane = (
        <HeadersEditor
          items={state.headers}
          setItems={(h) => set('headers', h, 'headers')}
          group="execute"
          sendsHeaders
        />
      );
      break;
  }

  const headersMap = headerItemsToObject(shown.headers, null);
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
          writeConfirm={
            action
              ? {
                  operation: `${type.name} ${action.name}`,
                  table: bindingEntity ?? undefined,
                  scope:
                    action.binding.kind === 'entity'
                      ? { kind: 'records', count: 1 }
                      : action.binding.kind === 'collection'
                        ? { kind: 'text', text: `Bound to the ${bindingEntity} collection` }
                        : { kind: 'text', text: 'Unbound: runs against the environment' },
                  highImpact: true,
                  confirmWord: action.name,
                }
              : null
          }
          executeIcon={Flash20Filled}
          disabledReason={disabledReason}
          loading={loading}
          onExecute={onExecute}
          // Run on both connections (#231): the same request, to a chosen connection.
          runOnBoth={(t) => runtime.action(sent, headerItemsToObject(sent.headers, null), t)}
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
            table={boundEntity ?? ''}
            writeContext={{
              operation: 'action',
              table: boundEntity ?? '',
              // The record the action ran on, not its {{name}} (#227).
              recordId: sent.boundRecordId,
              recordName: boundRecordName || null,
              operationName: action?.name ?? state.actionName ?? undefined,
              boundEntity: boundEntity ?? undefined,
            }}
          />
        )}
      </MainTabs>
    </ModeShell>
  );
}
