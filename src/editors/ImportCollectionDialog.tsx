// Import a Postman, Insomnia or Bruno collection into the Saved library
// (#230). Opened from the library's Import when the file is a collection:
// lists each request with the mode it opens, or why it can't be imported,
// and saves the ones picked. Nothing is sent.

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  Caption1,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  MessageBar,
  MessageBarBody,
  MessageBarTitle,
  Spinner,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { Dismiss20Regular } from '@fluentui/react-icons';
import {
  COLLECTION_FILE_LABELS,
  readCollectionFile,
  type CollectionFile,
} from '../engine/collectionImport/collectionFile';
import {
  importCollection,
  type CollectionImport,
  type CollectionImportEntry,
} from '../engine/collectionImport/importCollection';
import {
  MAX_SAVED,
  SAVED_SCHEMA_VERSION,
  freeSavedName,
  getOrgScope,
  newSavedId,
  type SavedRequest,
} from '../state/savedRequests';
import { useSavedRequests } from '../state/useSavedRequests';
import { useVariables } from '../host/requestVariables';
import { useScopedEntities } from '../host/useScopedEntities';
import { metadata } from '../host/metadataProvider';
import { actions } from '../host/csdlProvider';
import { getEnv } from '../env/environment';
import { findRequestType } from '../registry/requestTypes';

const useStyles = makeStyles({
  list: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    maxHeight: '380px',
    overflowY: 'auto',
    marginTop: '8px',
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    paddingTop: '4px',
  },
  row: {
    display: 'grid',
    gridTemplateColumns: 'auto auto 1fr',
    gap: '8px',
    alignItems: 'start',
    padding: '4px',
    borderRadius: tokens.borderRadiusMedium,
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  name: {
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  meta: {
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  path: { fontFamily: tokens.fontFamilyMonospace },
  skipped: { fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteRedForeground1 },
  warning: { fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteDarkOrangeForeground1 },
  info: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  method: { fontFamily: tokens.fontFamilyMonospace, minWidth: '56px', justifyContent: 'center' },
});

export interface ImportStatus {
  intent: 'success' | 'warning' | 'error';
  title: string;
  text: string;
}

const refs = (names: string[]) => names.map((n) => `{{${n}}}`).join(', ');

export function ImportCollectionDialog({
  text,
  onClose,
}: {
  /** The file's text; the dialog is open while it's set. */
  text: string | null;
  /** Closed, with what was imported when something was. */
  onClose: (status: ImportStatus | null) => void;
}) {
  const s = useStyles();
  const { saved, importEntries } = useSavedRequests();
  const { map: envVariables } = useVariables();
  const { allEntities: entities, allLoading } = useScopedEntities();
  // Read through a ref: the list's identity can change on any render, and
  // the file is read again only once the tables first arrive.
  const entitiesRef = useRef(entities);
  entitiesRef.current = entities;
  // Read once the tables are in: until then every request would be
  // "no table named …".
  const waitForTables = allLoading && entities.length === 0;
  const [file, setFile] = useState<CollectionFile | null>(null);
  const [result, setResult] = useState<CollectionImport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [saveError, setSaveError] = useState<string | null>(null);
  const readSeq = useRef(0);

  // Names are unique in a library: a request whose name is taken here is
  // saved as "name (2)", and isn't picked until you pick it.
  const takenNames = useMemo(() => new Set(saved.map((e) => e.name.toLowerCase())), [saved]);

  useEffect(() => {
    const seq = ++readSeq.current;
    setFile(null);
    setResult(null);
    setError(null);
    setSaveError(null);
    setPicked(new Set());
    if (text == null || waitForTables) return;
    let f: CollectionFile;
    try {
      f = readCollectionFile(text);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    setFile(f);
    const resolveEntitySet = (set: string) =>
      entitiesRef.current.find((e) => e.entitySetName === set)?.logicalName;
    importCollection(f, {
      host: getEnv().host,
      resolveEntitySet,
      loadTable: (logical) => metadata.getTable(logical),
      findAction: (name) => actions.find(name),
    }).then(
      (r) => {
        if (seq !== readSeq.current) return;
        setResult(r);
        setPicked(
          new Set(
            r.entries
              .filter((e) => e.saved && !e.review && !takenNames.has(e.name.toLowerCase()))
              .map((e) => e.index),
          ),
        );
      },
      (e: unknown) => {
        if (seq === readSeq.current) setError(e instanceof Error ? e.message : String(e));
      },
    );
    // Read once per file (and again once the tables load): the library
    // changing underneath doesn't re-read it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, waitForTables]);

  const importable = useMemo(() => result?.entries.filter((e) => e.saved) ?? [], [result]);
  const chosen = importable.filter((e) => picked.has(e.index));
  const allPicked = importable.length > 0 && chosen.length === importable.length;
  const room = Math.max(0, MAX_SAVED - saved.length);

  // The name each picked request is saved under, in file order.
  const savedNames = useMemo(() => {
    const taken = new Set(takenNames);
    const out = new Map<number, string>();
    for (const e of importable) {
      if (!picked.has(e.index)) continue;
      const name = taken.has(e.name.toLowerCase())
        ? freeSavedName(e.name, (n) => taken.has(n.toLowerCase()))
        : e.name;
      taken.add(name.toLowerCase());
      out.set(e.index, name);
    }
    return out;
  }, [importable, picked, takenNames]);

  // Placeholders the picked requests use that neither the file nor this
  // environment gives a value.
  const toDefine = useMemo(() => {
    const out: string[] = [];
    for (const e of chosen)
      for (const n of e.undefinedVariables)
        if (!envVariables.has(n) && !out.includes(n)) out.push(n);
    return out;
  }, [chosen, envVariables]);
  const ownVariables = chosen.filter((e) => e.saved?.variables?.length).length;

  const toggle = (index: number, on: boolean) =>
    setPicked((p) => {
      const next = new Set(p);
      if (on) next.add(index);
      else next.delete(index);
      return next;
    });

  const onSave = () => {
    if (!chosen.length) return;
    if (chosen.length > room) {
      setSaveError(
        `This connection has room for ${room} more saved request(s) of ${MAX_SAVED}. Pick fewer, or delete some saved requests first.`,
      );
      return;
    }
    const scope = getOrgScope();
    const now = Date.now();
    // Newest first in the library: the file's first request at the top.
    const entries: SavedRequest[] = chosen.map((e, i) => ({
      ...e.saved!,
      id: newSavedId(),
      name: savedNames.get(e.index) ?? e.name,
      orgScope: scope,
      savedAt: now - i,
      // The runner runs oldest first (#267): the file's order.
      createdAt: now + i,
      schemaVersion: SAVED_SCHEMA_VERSION,
    }));
    const r = importEntries(entries);
    if (!r.ok) {
      setSaveError(r.error ?? "Couldn't save the requests.");
      return;
    }
    const renamed = chosen.filter((e) => savedNames.get(e.index) !== e.name).length;
    const skipped = (result?.entries.length ?? 0) - importable.length;
    const notes = [`${r.added} saved to the library.`];
    if (renamed) notes.push(`${renamed} renamed with a (n) suffix: the name was in use.`);
    if (skipped) notes.push(`${skipped} couldn't be imported.`);
    if (toDefine.length) notes.push(`Define ${refs(toDefine)} in Variables before running.`);
    onClose({
      intent: renamed || skipped || toDefine.length ? 'warning' : 'success',
      title: 'Collection imported',
      text: notes.join(' '),
    });
  };

  const modeName = (e: CollectionImportEntry) =>
    e.importModeId ? findRequestType(e.importModeId).name : '';

  return (
    <Dialog open={text != null} onOpenChange={(_, d) => !d.open && onClose(null)}>
      <DialogSurface style={{ maxWidth: 760 }}>
        <DialogBody>
          <DialogTitle
            action={
              <Button
                appearance="subtle"
                icon={<Dismiss20Regular />}
                aria-label="close"
                onClick={() => onClose(null)}
              />
            }
          >
            Import a collection
          </DialogTitle>
          <DialogContent>
            {error ? (
              <MessageBar intent="error" layout="multiline">
                <MessageBarBody>
                  <MessageBarTitle>Can&apos;t import this file</MessageBarTitle>
                  {error}
                </MessageBarBody>
              </MessageBar>
            ) : !file || !result ? (
              <Spinner size="tiny" label="Reading the collection…" />
            ) : (
              <>
                <Caption1 style={{ display: 'block', color: tokens.colorNeutralForeground2 }}>
                  {COLLECTION_FILE_LABELS[file.format]} <strong>{file.name}</strong>:{' '}
                  {importable.length} of {result.entries.length} request(s) can be imported. Picked
                  requests are saved to this connection&apos;s library, not run. Auth, scripts and
                  tests aren&apos;t imported: ToolBox signs you in.
                </Caption1>
                {result.notes.length > 0 && (
                  <MessageBar intent="info" layout="multiline" style={{ marginTop: 8 }}>
                    <MessageBarBody>{result.notes.join(' ')}</MessageBarBody>
                  </MessageBar>
                )}
                <div className={s.list}>
                  <Checkbox
                    label={`${chosen.length} of ${importable.length} selected`}
                    disabled={importable.length === 0}
                    checked={allPicked ? true : chosen.length > 0 ? 'mixed' : false}
                    onChange={(_, d) =>
                      setPicked(
                        d.checked === true ? new Set(importable.map((e) => e.index)) : new Set(),
                      )
                    }
                  />
                  {result.entries.map((e) => {
                    const savedAs = savedNames.get(e.index);
                    const nameInUse = !!e.saved && takenNames.has(e.name.toLowerCase());
                    const details = [...e.warnings, ...e.notes];
                    return (
                      <div key={e.index} className={s.row} title={details.join('\n') || undefined}>
                        <Checkbox
                          checked={picked.has(e.index)}
                          disabled={!e.saved}
                          onChange={(_, d) => toggle(e.index, d.checked === true)}
                          aria-label={`Import ${e.name}`}
                        />
                        <Badge appearance="tint" size="small" className={s.method}>
                          {e.method}
                        </Badge>
                        <div style={{ minWidth: 0 }}>
                          <div className={s.name}>{e.name}</div>
                          <div className={s.meta}>
                            {e.saved && <>{modeName(e)} · </>}
                            <span className={s.path}>{e.path}</span>
                          </div>
                          {e.skipped && <div className={s.skipped}>{e.skipped}</div>}
                          {e.saved && nameInUse && (
                            <div className={s.info}>
                              {savedAs
                                ? `Name in use: saved as "${savedAs}".`
                                : 'Name in use here: picked, it gets a (n) suffix.'}
                            </div>
                          )}
                          {e.saved && e.warnings.length > 0 && (
                            <div className={s.warning}>{e.warnings.join(' ')}</div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {chosen.length > 0 && (ownVariables > 0 || toDefine.length > 0) && (
                  <Caption1
                    style={{
                      display: 'block',
                      marginTop: 8,
                      color: tokens.colorNeutralForeground2,
                    }}
                  >
                    {ownVariables > 0 &&
                      `${ownVariables} request(s) keep the values they use from the file's variables, as their own. `}
                    {toDefine.length > 0 &&
                      `The file gives no value for ${refs(toDefine)}: define them in Variables before running.`}
                  </Caption1>
                )}
                {saveError && (
                  <MessageBar intent="error" layout="multiline" style={{ marginTop: 8 }}>
                    <MessageBarBody>{saveError}</MessageBarBody>
                  </MessageBar>
                )}
              </>
            )}
          </DialogContent>
          <DialogActions>
            <Button appearance="subtle" onClick={() => onClose(null)}>
              Cancel
            </Button>
            <Button appearance="primary" disabled={chosen.length === 0} onClick={onSave}>
              {chosen.length === 1 ? 'Save 1 request' : `Save ${chosen.length} requests`}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
