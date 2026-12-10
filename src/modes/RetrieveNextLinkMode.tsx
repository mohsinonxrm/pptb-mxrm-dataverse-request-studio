// RetrieveNextLink — paste an `@odata.nextLink` URL and follow it.
//
// Design notes:
//
//   1. The URL is OPAQUE. Dataverse encodes paging state in a `$skiptoken`
//      cookie. Mutating any other clause (or even URL-decoding + recoding the
//      skiptoken) invalidates the cursor. So this mode has no clause editor —
//      just paste, validate, execute.
//
//   2. NO save/load. Skiptokens are server-side cursors that go stale. Saving
//      one for re-use later is meaningless. This is the one mode that doesn't
//      publish a SaveContext.
//
//   3. CROSS-ORG SAFETY. Pasted URLs come from anywhere — a Teams chat, a
//      log file, an old browser tab. If the URL's host doesn't match the
//      currently-connected Dataverse env, executing it would either:
//        a. 401/403 (token doesn't match audience), or
//        b. silently hit a DIFFERENT tenant (if the user happens to have
//           multi-tenant auth set up).
//      Both outcomes are confusing. We block execute with a clear error and
//      surface the mismatch loudly.
//
//   4. NO MOCK SAMPLE. v2 had a hardcoded `contoso-dev` URL. Per the
//      "metadata-driven, no mock data" directive we start empty; users paste.

import { useMemo, useState } from 'react';
import {
  Settings20Regular,
  Settings20Filled,
  LineHorizontal320Regular,
  LineHorizontal320Filled,
  ChevronRight20Regular,
  ChevronRight20Filled,
  Open20Regular,
  ClipboardPaste20Regular,
  Dismiss20Regular,
} from '@fluentui/react-icons';
import {
  Field,
  Textarea,
  MessageBar,
  MessageBarBody,
  MessageBarTitle,
  Caption1,
  tokens,
  Button,
  Tooltip,
} from '@fluentui/react-components';
import { Sidebar } from '../shell/Sidebar';
import { MainTabs, type MainTab } from '../shell/MainTabs';
import { UrlBar } from '../shell/UrlBar';
import { ModeShell } from '../shell/ModeShell';
import { PaneHead } from '../editors/PaneHead';
import { FirstStep } from '../primitives/FirstStep';
import { PreferEditor, emptyPrefer, preferToHeaderString } from '../editors/PreferEditor';
import { HeadersEditor, defaultReadHeaders, headerItemsToObject } from '../editors/HeadersEditor';
import { CodeView } from '../views/CodeView';
import { ResultsView } from '../views/ResultsView';
import { replacePathSegment } from '../views/results/nextSteps';
import { topLevelRowCount } from '../views/results/flattenExpansions';
import { findRequestType } from '../registry/requestTypes';
import { runtime, type ExecResult } from '../engine/runtime';
import { buildRetrieveNextLink } from '../engine/urlBuilder';
import type { RetrieveNextLinkState } from '../state/readState';
import type { ThemeMode } from '../theme/theme';
import { getEnv } from '../env/environment';
import { useScopedEntities } from '../host/useScopedEntities';
import type { Advisory } from '../primitives/advisories';
import { decodeForDisplay } from '../primitives/decodeForDisplay';
import { readClipboardText } from '../host/pptbBridge';
import { notify } from '../shell/dialogs';
import { addRun, useRecentRuns } from '../state/runHistory';
import { useResolvedState } from '../host/requestVariables';
import { useUrlSuggest } from '../primitives/useUrlSuggest';

const initialState = (): RetrieveNextLinkState => ({
  url: '',
  prefer: emptyPrefer(),
  headers: defaultReadHeaders(),
  dirty: new Set(),
});

type ClauseId = 'url' | 'prefer' | 'headers';

// ── URL analysis ──────────────────────────────────────────────────────
// Centralized so the same parse drives the read-only fragments panel,
// the cross-org check, the advisory drawer, and the execute gate.

interface NextLinkAnalysis {
  ok: boolean;
  url: URL | null;
  host: string;
  path: string;
  /** Entity-set segment, e.g. "accounts" from /api/data/v9.2/accounts. */
  entitySet: string | null;
  /** Decoded skiptoken value, or null if not present. */
  skiptoken: string | null;
  /** All query params as a flat list (preserves order). */
  params: { key: string; value: string }[];
  /** Reasons the URL is unsafe to execute, if any. */
  errors: string[];
}

function analyzeNextLink(raw: string, currentHost: string): NextLinkAnalysis {
  const empty: NextLinkAnalysis = {
    ok: false,
    url: null,
    host: '',
    path: '',
    entitySet: null,
    skiptoken: null,
    params: [],
    errors: [],
  };
  if (!raw.trim()) return empty;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ...empty, errors: ['Not a valid URL — paste the full https://… string.'] };
  }
  const errors: string[] = [];
  if (url.protocol !== 'https:') errors.push('Must be https:// — Dataverse rejects plain HTTP.');
  // Web-API path shape: /api/data/v<n>.<n>/<entitySet>[?...]
  const apiMatch = url.pathname.match(/^\/api\/data\/v\d+\.\d+\/([^/?]+)/);
  if (!apiMatch) {
    errors.push(
      "Path doesn't look like a Dataverse Web API URL (expected /api/data/v<x>.<x>/<entityset>).",
    );
  }
  // Cross-org check — pasted URL must point at the currently-connected host.
  if (currentHost && url.host && url.host.toLowerCase() !== currentHost.toLowerCase()) {
    errors.push(
      `URL host (${url.host}) doesn't match the connected environment (${currentHost}). ` +
        'Switch connections or paste a URL from the current org.',
    );
  }
  const params: { key: string; value: string }[] = [];
  url.searchParams.forEach((v, k) => params.push({ key: k, value: v }));
  const skiptoken = url.searchParams.get('$skiptoken');
  return {
    ok: errors.length === 0,
    url,
    host: url.host,
    path: url.pathname,
    entitySet: apiMatch ? apiMatch[1] : null,
    skiptoken,
    params,
    errors,
  };
}

export function RetrieveNextLinkMode({ themeMode }: { themeMode: ThemeMode }) {
  const type = findRequestType('retrieve-nextlink');
  const env = getEnv();
  const [state, setState] = useState(initialState);
  // Variables (#227): `sent` has every {{name}} resolved, for validation and
  // Execute; `shown` keeps secrets as written, for the URL bar, Code tab and
  // run history. The editors keep `state`, placeholders and all.
  const vars = useResolvedState(state);
  const { sent, shown } = vars;
  const [activeNode, setActiveNode] = useState<ClauseId>('url');
  const [tab, setTab] = useState<MainTab>('builder');
  const [result, setResult] = useState<ExecResult | null>(null);
  // The URL the shown result came from: the builder may have changed since (#291).
  const [runUrl, setRunUrl] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  // Kept across reloads, per environment (#226).
  const [recents, setRecents] = useRecentRuns('retrieve-nextlink');

  // Any table can come back in a nextLink, in scope or not (#44).
  const { allEntities } = useScopedEntities();
  const built = useMemo(
    () =>
      buildRetrieveNextLink(
        shown,
        (set) => allEntities.find((e) => e.entitySetName === set)?.logicalName,
      ),
    [shown, allEntities],
  );
  // The execute gate checks the URL that's sent; the parsed panel shows the
  // URL with secrets kept as {{name}} (the same parse when there are none).
  const analysis = useMemo(() => analyzeNextLink(sent.url, env.host), [sent.url, env.host]);
  const shownAnalysis = useMemo(
    () => (shown.url === sent.url ? analysis : analyzeNextLink(shown.url, env.host)),
    [analysis, shown.url, sent.url, env.host],
  );
  // The table the shown result came from, by the entity set in the URL that
  // ran: the grid keeps its hidden columns and widths per table, and offers
  // Open in Dataverse only when it knows the table (#416).
  const runTable = useMemo(() => {
    const set = runUrl ? analyzeNextLink(runUrl, '').entitySet : null;
    return set ? allEntities.find((e) => e.entitySetName === set)?.logicalName : undefined;
  }, [runUrl, allEntities]);
  // Completion when the link is typed or edited rather than pasted (#268)
  const urlSuggest = useUrlSuggest({
    value: state.url,
    onChange: (v) => set('url', v, 'url'),
    mode: 'url',
    multiline: true,
  });

  const markDirty = (id: ClauseId) =>
    setState((s) => {
      const d = new Set(s.dirty);
      d.add(id);
      return { ...s, dirty: d };
    });
  const set = <K extends keyof RetrieveNextLinkState>(
    k: K,
    v: RetrieveNextLinkState[K],
    dirtyId?: ClauseId,
  ) => {
    setState((s) => ({ ...s, [k]: v }));
    if (dirtyId) markDirty(dirtyId);
  };

  // Aggregate advisories — surfaced via the AdvisoryDrawer in the URL bar.
  // For NextLink, the only signals are URL-shape problems; everything funnels
  // through analyzeNextLink so the drawer chip count == errors list.
  const advisories: Advisory[] = useMemo(() => {
    return analysis.errors.map<Advisory>((msg, i) => ({
      id: `nl-err-${i}`,
      severity: 'error',
      source: 'validation',
      focusNode: 'url',
      title: 'Invalid next-link URL',
      body: msg,
    }));
  }, [analysis]);

  const onExecute = async () => {
    if (!analysis.ok) return;
    setLoading(true);
    setRunUrl(shown.url.trim());
    const res = await runtime.nextLink(sent, headerItemsToObject(sent.headers, null));
    setResult(res);
    setLoading(false);
    setTab('results');
    setRecents(
      addRun({
        body: res.body,
        modeId: 'retrieve-nextlink',
        url: shown.url,
        method: 'GET',
        status: res.status,
        ms: res.ms,
        rowCount: topLevelRowCount(res.body) ?? 0,
      }),
    );
    setState((s) => ({ ...s, dirty: new Set() }));
  };

  const disabledReason = !state.url.trim()
    ? 'Paste an @odata.nextLink URL first.'
    : !analysis.ok
      ? (analysis.errors[0] ?? 'URL is not safe to follow.')
      : null;

  const onPaste = async () => {
    // ToolBox has no clipboard read, and the webview may refuse the
    // browser's: say so rather than doing nothing (#242).
    const text = await readClipboardText();
    if (text?.trim()) set('url', text.trim(), 'url');
    else if (text === null)
      notify("The clipboard couldn't be read here. Click in the URL box and press Ctrl+V.", {
        title: "Couldn't paste",
        intent: 'warning',
      });
    else
      notify('The clipboard has no text to paste.', { title: 'Nothing to paste', intent: 'info' });
  };

  const sections = [
    {
      id: 'url',
      label: 'Target',
      meta: 'Server-issued',
      items: [
        {
          id: 'url',
          icon: ChevronRight20Regular,
          iconFilled: ChevronRight20Filled,
          label: '@odata.nextLink',
          badge: shownAnalysis.entitySet ?? (state.url ? 'invalid' : 'empty'),
          badgeAppearance: 'ghost' as const,
          badgeColor: analysis.errors.length
            ? ('danger' as const)
            : shownAnalysis.entitySet
              ? ('informative' as const)
              : ('subtle' as const),
          dirty: state.dirty.has('url'),
        },
      ],
    },
    {
      id: 'prefer',
      label: 'Prefer',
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
  switch (activeNode) {
    case 'url':
      pane = (
        <div>
          <PaneHead
            icon={ChevronRight20Filled}
            title="Next-link URL"
            sub="Paste the @odata.nextLink returned by the previous page. The URL is opaque — clauses are not editable here."
          />

          {!state.url && (
            <FirstStep
              step="Paste a next link"
              onStart={() => urlSuggest.fieldProps.ref.current?.focus()}
            />
          )}

          <MessageBar layout="multiline" intent="info" style={{ marginBottom: 12 }}>
            <MessageBarBody>
              <MessageBarTitle>Why no clause editor?</MessageBarTitle>
              The next page must use the <strong>same shape</strong> as the original query.
              Dataverse encodes paging state in a <code>$skiptoken</code> cookie — editing any other
              clause invalidates the cursor.
            </MessageBarBody>
          </MessageBar>

          <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
            <Tooltip content="Paste from clipboard" relationship="description">
              <Button
                icon={<ClipboardPaste20Regular />}
                appearance="outline"
                size="small"
                onClick={onPaste}
              >
                Paste
              </Button>
            </Tooltip>
            <Tooltip content="Clear the URL field" relationship="description">
              <Button
                icon={<Dismiss20Regular />}
                appearance="subtle"
                size="small"
                disabled={!state.url}
                onClick={() => set('url', '', 'url')}
              >
                Clear
              </Button>
            </Tooltip>
          </div>

          <Field
            label="@odata.nextLink"
            hint="The full URL including https://. Skiptoken cookies are URL-encoded inside."
          >
            <Textarea
              rows={6}
              value={state.url}
              {...urlSuggest.fieldProps}
              placeholder={`https://${env.host}${env.apiBase}/<entityset>?$select=…&$skiptoken=…`}
              style={{ fontFamily: tokens.fontFamilyMonospace, fontSize: 11 }}
            />
          </Field>
          {urlSuggest.list}

          {/* Errors stack — one MessageBar per error so each is independently readable.
            Mirrors what the URL-bar AdvisoryDrawer shows; redundancy is intentional
            because the pane is where users land when they click an advisory's "Open". */}
          {analysis.errors.map((err, i) => (
            <MessageBar key={i} intent="error" layout="multiline" style={{ marginTop: 12 }}>
              <MessageBarBody>
                <MessageBarTitle>Can&apos;t follow this URL</MessageBarTitle>
                {err}
              </MessageBarBody>
            </MessageBar>
          ))}

          {shownAnalysis.url && analysis.ok && (
            <div
              style={{
                marginTop: 16,
                padding: 12,
                border: `1px solid ${tokens.colorNeutralStroke2}`,
                borderRadius: tokens.borderRadiusMedium,
                background: tokens.colorNeutralBackground1,
              }}
            >
              <Caption1
                style={{
                  display: 'block',
                  fontWeight: 600,
                  marginBottom: 8,
                  color: tokens.colorNeutralForeground2,
                }}
              >
                Parsed (read-only)
              </Caption1>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '120px 1fr',
                  rowGap: 4,
                  columnGap: 12,
                  fontFamily: tokens.fontFamilyMonospace,
                  fontSize: 11,
                }}
              >
                <span style={{ color: tokens.colorNeutralForeground3 }}>host</span>
                <span>{shownAnalysis.host}</span>
                <span style={{ color: tokens.colorNeutralForeground3 }}>entityset</span>
                <span>{shownAnalysis.entitySet ?? '—'}</span>
                {shownAnalysis.params.map((p, i) => (
                  <span key={i} style={{ display: 'contents' }}>
                    <span style={{ color: tokens.colorBrandForeground1 }}>{p.key}</span>
                    <span style={{ wordBreak: 'break-all' }}>{decodeForDisplay(p.value)}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {analysis.ok && (
            <div style={{ marginTop: 16 }}>
              <Tooltip
                content="Open the parsed URL in a new tab (auth will be required)"
                relationship="description"
              >
                <Button
                  icon={<Open20Regular />}
                  appearance="outline"
                  onClick={() => window.open(sent.url, '_blank', 'noopener')}
                >
                  Open in new tab
                </Button>
              </Tooltip>
            </div>
          )}
        </div>
      );
      break;
    case 'prefer':
      pane = (
        <PreferEditor
          spec={state.prefer}
          setSpec={(p) => set('prefer', p, 'prefer')}
          sendsPageSize
        />
      );
      break;
    case 'headers':
      pane = (
        <HeadersEditor
          policy="read"
          items={state.headers}
          setItems={(h) => set('headers', h, 'headers')}
        />
      );
      break;
  }

  const headersMap = headerItemsToObject(shown.headers, preferToHeaderString(shown.prefer));
  const codeInputs = {
    method: 'GET',
    built,
    headers: headersMap,
    isNextLink: true,
    rawNextLink: shown.url,
  };

  return (
    <ModeShell
      sidebar={
        <Sidebar
          type={type}
          urlPreview={built.relativeNoBase}
          sections={sections}
          activeNode={activeNode}
          onSelect={(id) => {
            setActiveNode(id as ClauseId);
            setTab('builder');
          }}
          recents={recents}
        />
      }
      urlBar={
        <UrlBar
          method="GET"
          url={built.relativeUrl}
          executeVerb={type.executeVerb}
          disabledReason={disabledReason}
          loading={loading}
          onExecute={onExecute}
          advisories={advisories}
          onAdvisoryFocus={(nodeId) => setActiveNode(nodeId as ClauseId)}
          variables={vars}
        />
      }
    >
      <MainTabs
        tab={tab}
        onTabChange={setTab}
        resultCount={(result?.body as { value?: unknown[] } | null)?.value?.length ?? null}
      >
        {tab === 'builder' && pane}
        {tab === 'code' && <CodeView themeMode={themeMode} inputs={codeInputs} />}
        {tab === 'results' && (
          <ResultsView
            result={result}
            mode="next"
            table={runTable}
            requestUrl={runUrl || undefined}
            onUseEntitySet={(segment, entitySet) => {
              // Fix the URL in the builder; if it was edited since the run and no
              // longer has the segment, fix the URL that ran instead.
              const fixed = replacePathSegment(state.url, segment, entitySet);
              set(
                'url',
                fixed !== state.url ? fixed : replacePathSegment(runUrl ?? '', segment, entitySet),
                'url',
              );
              setTab('builder');
            }}
          />
        )}
      </MainTabs>
    </ModeShell>
  );
}
