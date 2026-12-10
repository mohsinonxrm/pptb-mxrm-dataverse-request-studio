// A fresh state for each mode an import can open (#271, #230). The modes
// start from these, and so do imports that never mount a mode: a collection
// import builds saved requests straight from them.

import { emptyApply } from '../editors/ApplyEditor';
import { emptyPrefer } from '../editors/PreferEditor';
import { defaultReadHeaders, defaultWriteHeaders } from '../editors/HeadersEditor';
import { newId } from '../editors/filter/filterTree';
import type { RetrieveMultipleState, RetrieveSingleState } from './readState';
import type { ExecuteActionState, ExecuteFunctionState } from './executeState';
import type { AssociateState, DisassociateState } from './relateState';
import {
  defaultBypassOptions,
  type CreateState,
  type DeleteState,
  type UpdateState,
  type UpsertState,
} from './writeState';

export type ActionCategory = ExecuteActionState['category'];

// No table and no rules: a pre-filled query against a table the user didn't
// pick confused people. `top: 50` stays: a query-shape preference, not
// metadata that would mislead anyone.
export const emptyFilter = () => ({
  id: newId('root'),
  type: 'group' as const,
  combinator: 'and' as const,
  rules: [],
});

export const initialRetrieveMultipleState = (): RetrieveMultipleState => ({
  table: '',
  select: [],
  filter: emptyFilter(),
  orderby: [],
  top: 50,
  countOn: false,
  expand: [],
  apply: emptyApply(),
  prefer: emptyPrefer(),
  headers: defaultReadHeaders(),
  dirty: new Set(),
});

export const initialRetrieveSingleState = (): RetrieveSingleState => ({
  table: '',
  recordId: null,
  select: [],
  expand: [],
  prefer: { ...emptyPrefer(), formattedValues: true },
  // If-None-Match used to be on (`null`) by default. Execute sends it now
  // (#109), and `null` never matches an etag, so it's off until you add one.
  headers: defaultReadHeaders(),
  dirty: new Set(),
});

export const initialCreateState = (): CreateState => ({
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

export const initialUpdateState = (): UpdateState => ({
  table: '',
  recordId: null,
  method: 'PATCH',
  putColumn: null,
  fieldValues: {},
  nullFields: [],
  rawBody: null,
  prefer: { ...emptyPrefer(), formattedValues: true, returnRepresentation: false },
  headers: defaultWriteHeaders(),
  returnSelect: [],
  concurrency: { kind: 'update-only' }, // If-Match: * default
  bypass: defaultBypassOptions(),
  dirty: new Set(),
});

export const initialUpsertState = (): UpsertState => ({
  table: '',
  key: { kind: 'guid', recordId: null },
  fieldValues: {},
  nullFields: [],
  rawBody: null,
  prefer: { ...emptyPrefer(), formattedValues: true, returnRepresentation: true },
  headers: defaultWriteHeaders(),
  returnSelect: [],
  // 'none' = full upsert (create or update — server decides based on
  // whether the row already exists at the addressed key).
  concurrency: { kind: 'none' },
  bypass: defaultBypassOptions(),
  dirty: new Set(),
});

export const initialDeleteState = (): DeleteState => ({
  table: '',
  recordId: null,
  scope: { kind: 'whole-row' },
  concurrency: { kind: 'none' },
  headers: defaultWriteHeaders(),
  bypassCustomPlugins: false,
  bypass: defaultBypassOptions(),
  confirmText: '',
  acknowledged: false,
  dirty: new Set(),
});

export const initialExecuteActionState = (cat: ActionCategory): ExecuteActionState => ({
  actionName: null,
  boundRecordId: null,
  paramValues: {},
  headers: defaultWriteHeaders(),
  category: cat,
  dirty: new Set(),
});

export const initialExecuteFunctionState = (): ExecuteFunctionState => ({
  functionName: null,
  boundRecordId: null,
  paramValues: {},
  useParamAliases: true,
  headers: defaultReadHeaders(),
  category: 'oob',
  dirty: new Set(),
});

export const initialAssociateState = (): AssociateState => ({
  table: '',
  sourceId: null,
  navProperty: null,
  targets: [],
  targetNames: {},
  headers: defaultWriteHeaders(),
  dirty: new Set(),
});

export const initialDisassociateState = (): DisassociateState => ({
  table: '',
  sourceId: null,
  navProperty: null,
  targetIds: [],
  targetNames: {},
  headers: defaultWriteHeaders(),
  dirty: new Set(),
});
