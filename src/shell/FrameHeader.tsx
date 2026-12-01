import { lazy, Suspense, useEffect, useState } from 'react';
import { findRequestType } from '../registry/requestTypes';
import {
  Breadcrumb,
  BreadcrumbButton,
  BreadcrumbDivider,
  BreadcrumbItem,
  Button,
  Tooltip,
  ToolbarDivider,
  Menu,
  MenuTrigger,
  MenuPopover,
  MenuList,
  MenuItem,
  Badge,
  tokens,
} from '@fluentui/react-components';
import {
  WeatherSunny20Regular,
  WeatherMoon20Regular,
  Share20Regular,
  MoreHorizontal20Regular,
  Database20Regular,
  Settings20Regular,
  ArrowImport20Regular,
  BracesVariable20Regular,
} from '@fluentui/react-icons';
import { useStudioStyles } from '../primitives/styles';
import { RequestTypePicker } from '../primitives/RequestTypePicker';
import { SettingsDrawer } from './SettingsDrawer';
import { VariablesDialog } from './VariablesDialog';
import { useVariables } from '../host/requestVariables';
import { sameVariables, useRequestVariables } from '../state/requestScopedVariables';
import { useRequestTests } from '../state/requestTests';
import { loadSavedEntry } from '../state/loadSavedEntry';
import { sameTests } from '../engine/tests/requestTests';
import { useSavedRequests } from '../state/useSavedRequests';
import { usePersistedSettings } from '../host/usePersistedSettings';
import { ScopeChip } from './ScopeChip';
import { useAccessMode } from '../host/useAccessMode';
import type { ThemeMode } from '../theme/theme';
import { getEnv } from '../env/environment';
import { useHostSession } from '../host/HostContext';
import { useSaveContext } from '../state/SaveContext';
import { SavedNameTag } from './SavedNameTag';
import { useRegisterModeNavigator } from '../state/modeHandoff';
import { SaveButton, SavedLibraryButton } from '../editors/SavedRequestsDialog';
import { EnvironmentBadge } from './confirmWrite';
import { notify } from './dialogs';
import { isChunkLoadError, STALE_BUILD_MESSAGE } from './chunkLoadError';

// The cURL import (#271) loads when it's first opened (#236). The header has
// no error boundary around it, so a chunk that fails to load (DRS updated
// while open, #187) says so and closes, instead of taking the app down.
const ImportCurlDialog = lazy(() =>
  import('./ImportCurlDialog').then(
    (m) => ({ default: m.ImportCurlDialog }),
    (error: unknown) => {
      const message = isChunkLoadError(error)
        ? STALE_BUILD_MESSAGE
        : `The cURL import couldn't load: ${error instanceof Error ? error.message : String(error)}`;
      return {
        default: (p: { onClose: () => void }) => <ImportUnavailable {...p} message={message} />,
      };
    },
  ),
);

function ImportUnavailable({ onClose, message }: { onClose: () => void; message: string }) {
  useEffect(() => {
    notify(message, { intent: 'error' });
    onClose();
  }, [message, onClose]);
  return null;
}

export function FrameHeader({
  themeMode,
  setThemeMode,
  activeId,
  setActiveId,
}: {
  themeMode: ThemeMode;
  setThemeMode: (m: ThemeMode) => void;
  activeId: string;
  setActiveId: (id: string) => void;
}) {
  const s = useStudioStyles();
  // PPTB owns the env switcher, the tool's chrome, and the theme toggle. Hide
  // those affordances when embedded so we don't duplicate the host chrome — but
  // keep them in standalone mode (the local dev experience needs them).
  const host = useHostSession();
  const embedded = host.embedded;
  // The connection name, else the environment's host name.
  const connectionLabel =
    host.connectionName || host.environmentUrl.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const env = getEnv();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  // The Variables dialog (#227), also opened from the URL bar's Variables button.
  const [variablesOpen, setVariablesOpen] = useState(false);
  const { setOpenDialog } = useVariables();
  useEffect(() => {
    setOpenDialog(() => setVariablesOpen(true));
    return () => setOpenDialog(() => {});
  }, [setOpenDialog]);
  const [settings, updateSettings] = usePersistedSettings();
  const { accessSummary } = useAccessMode();
  // The mode picker lives here, so this is also where result cards switch
  // modes from (e.g. WriteResultCard's "Retrieve this record", #3).
  useRegisterModeNavigator(setActiveId);
  // The current mode (if any) publishes its save context into the
  // SaveContextRoot in App.tsx; we read it here so the top-right Save +
  // Saved-library buttons drive that mode's persistence. If no mode is
  // publishing (e.g. specialty modes with no persistable state), the
  // buttons hide so the header doesn't carry inert chrome.
  const saveCtx = useSaveContext();
  // The request's own variables (#227 PR 3): saved with it, put back on
  // load, and a change to them is an unsaved change.
  const requestVariables = useRequestVariables(activeId);
  const { saved } = useSavedRequests();
  const savedEntry = saveCtx?.lastSavedId
    ? saved.find((e) => e.id === saveCtx.lastSavedId)
    : undefined;
  // Its tests (#267) too.
  const requestTests = useRequestTests(activeId);
  const variablesDirty =
    !!savedEntry &&
    (!sameVariables(savedEntry.variables, requestVariables) ||
      !sameTests(savedEntry.tests, requestTests));
  return (
    <header className={s.header}>
      {!embedded && (
        <>
          <span className={s.brand} style={{ flexShrink: 0 }}>
            <span className={s.brandDot} />
            <span style={{ whiteSpace: 'nowrap' }}>Dataverse Request Studio</span>
          </span>
          <span style={{ color: tokens.colorNeutralForeground3, fontSize: 12, flexShrink: 0 }}>
            ·
          </span>
        </>
      )}
      <div style={{ display: 'flex', minWidth: 0, overflow: 'hidden', flexShrink: 1 }}>
        <Breadcrumb size="small">
          {!embedded && (
            <>
              <BreadcrumbItem>
                <BreadcrumbButton>{env.name}</BreadcrumbButton>
              </BreadcrumbItem>
              <BreadcrumbDivider />
            </>
          )}
          <BreadcrumbItem>
            <RequestTypePicker activeId={activeId} onPick={setActiveId} />
          </BreadcrumbItem>
        </Breadcrumb>
      </div>
      {/* The loaded saved request's name, and "Unsaved" while it has changes (#298). */}
      {saveCtx && <SavedNameTag lastSavedId={saveCtx.lastSavedId} dirty={saveCtx.dirty} />}
      {/* Where the entity pickers' entities come from (#42). */}
      <ScopeChip accessSummary={accessSummary} />
      <div className={s.spacer} />
      {/* The connection the requests go to, also when embedded, with
          Production highlighted (#241). */}
      {embedded && host.connected && (connectionLabel || host.environment) && (
        <Tooltip
          content={`Requests go to ${host.connectionName || 'this connection'}${
            host.environmentUrl ? ` (${host.environmentUrl.replace(/\/$/, '')})` : ''
          }`}
          relationship="description"
        >
          <span
            data-testid="environment-indicator"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              flexShrink: 1,
              minWidth: 0,
              maxWidth: 260,
              marginRight: 8,
            }}
          >
            {connectionLabel && (
              <span
                style={{
                  fontSize: tokens.fontSizeBase200,
                  color: tokens.colorNeutralForeground2,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {connectionLabel}
              </span>
            )}
            <EnvironmentBadge environment={host.environment} />
          </span>
        </Tooltip>
      )}
      {!embedded && (
        <>
          <Badge
            appearance="ghost"
            icon={<Database20Regular />}
            style={{
              flexShrink: 0,
              maxWidth: 280,
              overflow: 'hidden',
              whiteSpace: 'nowrap',
              textOverflow: 'ellipsis',
            }}
          >
            {env.host}
          </Badge>
          <ToolbarDivider />
          <Tooltip
            content={themeMode === 'dark' ? 'Switch to light' : 'Switch to dark'}
            relationship="label"
          >
            <Button
              icon={themeMode === 'dark' ? <WeatherSunny20Regular /> : <WeatherMoon20Regular />}
              appearance="subtle"
              onClick={() => setThemeMode(themeMode === 'dark' ? 'light' : 'dark')}
            />
          </Tooltip>
        </>
      )}
      {/* Save + Saved-library buttons — driven by the current mode's
          SaveContext. Hidden when no mode is publishing (e.g. legacy
          modes without persistable state). The Save button is dirty-
          aware (filled icon when there are unsaved changes, subtle
          when the in-memory state already matches a saved entry). */}
      {saveCtx && (
        <>
          <SavedLibraryButton
            modeId={saveCtx.modeId}
            onLoad={(entry) => {
              // The mode decides first (#456): a refused entry keeps its
              // variables and tests off the request that stays.
              void loadSavedEntry(entry, activeId, saveCtx.onLoadSaved);
            }}
            currentId={saveCtx.lastSavedId}
            dirty={saveCtx.dirty || variablesDirty}
          />
          <SaveButton
            state={saveCtx.state}
            modeId={saveCtx.modeId}
            dirty={saveCtx.dirty || variablesDirty}
            lastSavedId={saveCtx.lastSavedId}
            onSaved={saveCtx.onSaved}
            variables={requestVariables}
            tests={requestTests}
          />
        </>
      )}
      {!embedded && (
        <Tooltip content="Share" relationship="label">
          <Button icon={<Share20Regular />} appearance="subtle" />
        </Tooltip>
      )}
      <Menu>
        <MenuTrigger disableButtonEnhancement>
          <Button
            icon={<MoreHorizontal20Regular />}
            appearance="subtle"
            aria-label="More actions"
            title="More actions"
          />
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            <MenuItem icon={<ArrowImport20Regular />} onClick={() => setImportOpen(true)}>
              Import cURL command…
            </MenuItem>
            <MenuItem icon={<BracesVariable20Regular />} onClick={() => setVariablesOpen(true)}>
              Variables…
            </MenuItem>
            <MenuItem icon={<Settings20Regular />} onClick={() => setSettingsOpen(true)}>
              Settings
            </MenuItem>
          </MenuList>
        </MenuPopover>
      </Menu>
      {importOpen && (
        <Suspense fallback={null}>
          <ImportCurlDialog open onClose={() => setImportOpen(false)} />
        </Suspense>
      )}
      <VariablesDialog
        open={variablesOpen}
        onClose={() => setVariablesOpen(false)}
        modeId={activeId}
        requestName={findRequestType(activeId).name}
      />
      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onSettingsChange={updateSettings}
      />
    </header>
  );
}
