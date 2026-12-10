// Collection import (#230): requests from a Postman, Insomnia or Bruno file
// become saved requests, checked like a pasted curl command. A collection DRS
// exported imports back to the same requests.
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../env/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../env/environment')>()),
  ENV: { name: 'Test', host: 'contoso.crm.dynamics.com', apiBase: '/api/data/v9.2', user: '' },
}));

const FUNCTIONS = vi.hoisted(() => ({
  GetTimeZoneCodeByLocalizedName: {
    name: 'GetTimeZoneCodeByLocalizedName',
    kind: 'Function',
    namespace: 'Microsoft.Dynamics.CRM',
    binding: { kind: 'unbound' },
    parameters: [
      { name: 'LocalizedStandardName', type: 'Edm.String', required: true },
      { name: 'LocaleId', type: 'Edm.Int32', required: true },
    ],
    returnType: { kind: 'none' },
    source: 'oob',
  },
}));
vi.mock('../../host/csdlProvider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../host/csdlProvider')>()),
  findActionSync: (name: string) => (FUNCTIONS as Record<string, unknown>)[name],
}));

import { importCollection, savedStateFor } from './importCollection';
import type { CsdlAction } from '../../metadata/actionsCsdl';
import { readCollectionFile, type CollectionFile } from './collectionFile';
import type { CurlImportContext } from '../curlImport/curlImport';
import { buildCollection, type CollectionFormat } from '../collectionFormats';
import { collectionVariables, savedToCollectionItem } from '../savedToCollection';
import { variableMap } from '../variables';
import {
  importedEntryProblem,
  serializeAssociate,
  serializeDisassociate,
  serializeExecuteFunction,
  serializeCreate,
  serializeDelete,
  serializeRetrieveMultiple,
  serializeRetrieveSingle,
  serializeUpdate,
  type SavedRequest,
} from '../../state/savedRequests';
import {
  initialAssociateState,
  initialCreateState,
  initialDisassociateState,
  initialExecuteFunctionState,
  initialDeleteState,
  initialRetrieveMultipleState,
  initialRetrieveSingleState,
  initialUpdateState,
} from '../../state/initialModeStates';
import {
  account,
  contact,
  group,
  registerFixtureTables,
  retrieveMultipleState,
  rule,
} from '../../test/fixtures';

beforeAll(() => registerFixtureTables());

const ID = '5cd8cc5b-dbe6-f111-84e9-000d3a34d16f';

const ctx: CurlImportContext = {
  host: 'contoso.crm.dynamics.com',
  resolveEntitySet: (set) => ({ accounts: 'account', contacts: 'contact' })[set],
  loadTable: async (logical) => ({ account, contact })[logical as 'account'],
  findAction: async (name) =>
    (FUNCTIONS as unknown as Record<string, CsdlAction>)[name] ?? undefined,
};

const entry = (name: string, modeId: SavedRequest['modeId'], state: unknown): SavedRequest => ({
  id: `s-${name}`,
  name,
  modeId,
  orgScope: 'contoso.crm.dynamics.com',
  savedAt: 1,
  state,
});

/** A library like one a user saves: reads, writes, and variables (#227). */
function library(): SavedRequest[] {
  return [
    entry(
      'Active accounts in a city',
      'retrieve-multiple',
      serializeRetrieveMultiple({
        ...retrieveMultipleState({
          select: ['name', 'accountnumber'],
          filter: group('and', [rule('name', 'eq', '{{city}}')]),
          top: 10,
        }),
        // The mode's own header rows (the fixture has none).
        headers: initialRetrieveMultipleState().headers,
      }),
    ),
    entry(
      'One account',
      'retrieve-single',
      serializeRetrieveSingle({
        ...initialRetrieveSingleState(),
        table: 'account',
        recordId: '{{acct}}',
        select: ['name'],
      }),
    ),
    entry(
      'New account',
      'create',
      serializeCreate({
        ...initialCreateState(),
        table: 'account',
        rawBody: '{\n  "name": "Contoso",\n  "revenue": {{amount}}\n}',
      }),
    ),
    entry(
      'Rename an account',
      'update',
      serializeUpdate({
        ...initialUpdateState(),
        table: 'account',
        recordId: ID,
        rawBody: '{\n  "name": "{{city}} branch"\n}',
      }),
    ),
    entry(
      'Delete a contact',
      'delete',
      serializeDelete({ ...initialDeleteState(), table: 'contact', recordId: '{{contactId}}' }),
    ),
  ];
}

const ENV = variableMap([
  { name: 'city', value: 'Redmond' },
  { name: 'acct', value: ID },
  { name: 'amount', value: '12', secret: true },
]);

function exportAs(fmt: CollectionFormat, entries: SavedRequest[]): string {
  const converted = entries.map(savedToCollectionItem);
  return buildCollection(fmt, {
    name: 'DRS library',
    baseUrl: 'https://contoso.crm.dynamics.com',
    items: converted.flatMap((c) => (c.ok ? [c.item] : [])),
    variables: collectionVariables(entries, converted, ENV),
  });
}

/** What a saved request sends, as an export writes it: method, path, headers, body. */
const wire = (e: Pick<SavedRequest, 'name' | 'modeId' | 'state'>) => {
  const c = savedToCollectionItem({ ...entry(e.name, e.modeId, e.state) });
  if (!c.ok) throw new Error(c.reason);
  return c.item;
};

describe('a DRS export imports back unchanged', () => {
  for (const fmt of ['postman', 'insomnia', 'bruno'] as const) {
    it(`${fmt}`, async () => {
      const lib = library();
      const file = readCollectionFile(exportAs(fmt, lib));
      expect(file.format).toBe(fmt);
      const { entries, notes } = await importCollection(file, ctx);
      expect(notes).toEqual([]);
      expect(entries.map((e) => e.skipped)).toEqual(lib.map(() => undefined));
      entries.forEach((e, i) => {
        expect(e.name).toBe(lib[i].name);
        expect(e.saved!.modeId).toBe(lib[i].modeId);
        expect(wire({ name: e.name, ...e.saved! })).toEqual(wire(lib[i]));
      });
    });
  }

  it('keeps the file values the request uses as its own variables; a secret is left out', async () => {
    const file = readCollectionFile(exportAs('postman', library()));
    const { entries } = await importCollection(file, ctx);
    const byName = Object.fromEntries(entries.map((e) => [e.name, e]));
    expect(byName['Active accounts in a city'].saved!.variables).toEqual([
      { name: 'city', value: 'Redmond' },
    ]);
    expect(byName['One account'].saved!.variables).toEqual([{ name: 'acct', value: ID }]);
    // The secret was exported empty: the environment has to define it.
    expect(byName['New account'].saved!.variables).toBeUndefined();
    expect(byName['New account'].undefinedVariables).toEqual(['amount']);
    expect(byName['Delete a contact'].undefinedVariables).toEqual(['contactId']);
  });

  it('a {{name}} record id passes the library check', async () => {
    const file = readCollectionFile(exportAs('bruno', library()));
    const { entries } = await importCollection(file, ctx);
    const one = entries.find((e) => e.name === 'One account')!;
    expect((one.saved!.state as { recordId: string }).recordId).toBe('{{acct}}');
    expect(importedEntryProblem({ ...entry('x', 'retrieve-single', one.saved!.state) })).toBeNull();
  });
});

const file = (over: Partial<CollectionFile>): CollectionFile => ({
  format: 'postman',
  name: 'C',
  variables: [],
  requests: [],
  notes: [],
  ...over,
});
const req = (url: string, more: Partial<CollectionFile['requests'][number]> = {}) => ({
  folders: [],
  name: 'R',
  method: 'GET',
  url,
  headers: [],
  ...more,
});

describe('importCollection', () => {
  it('reads the base URL variable as the environment, and says where the file was for', async () => {
    const r = await importCollection(
      file({
        variables: [{ name: 'baseUrl', value: 'https://other.crm4.dynamics.com' }],
        requests: [req('{{baseUrl}}/api/data/v9.2/accounts?$select=name')],
      }),
      ctx,
    );
    expect(r.entries[0].saved?.modeId).toBe('retrieve-multiple');
    expect(r.entries[0].warnings).toEqual([]);
    expect(r.notes[0]).toContain('other.crm4.dynamics.com');
  });

  it("reads {{webapiurl}}-style bases, from the file or as the Web API when it isn't there", async () => {
    const fromFile = await importCollection(
      file({
        variables: [
          { name: 'url', value: 'https://contoso.crm.dynamics.com' },
          { name: 'webapiurl', value: '{{url}}/api/data/v9.2/' },
        ],
        requests: [req('{{webapiurl}}accounts')],
      }),
      ctx,
    );
    expect(fromFile.entries[0].saved?.modeId).toBe('retrieve-multiple');
    expect(fromFile.notes).toEqual([]);
    const missing = await importCollection(file({ requests: [req('{{webapiurl}}contacts')] }), ctx);
    expect(missing.entries[0].saved?.modeId).toBe('retrieve-multiple');
    expect(missing.entries[0].warnings[0]).toContain('Read {{webapiurl}} as the Web API address');
  });

  it('skips what the cURL import refuses, with its reason, placeholders put back', async () => {
    const r = await importCollection(
      file({
        requests: [
          req('https://contoso.crm.dynamics.com/api/data/v9.2/nopes'),
          req('https://contoso.crm.dynamics.com/api/data/v9.2/accounts({{acct}})/{{nav}}/$ref', {
            method: 'POST',
          }),
          req('https://contoso.crm.dynamics.com/api/data/v9.2/accounts', {
            method: 'POST',
            problem: 'it sends a formdata body, not JSON',
          }),
          req('https://example.com/api/things'),
        ],
      }),
      ctx,
    );
    expect(r.entries.map((e) => !!e.saved)).toEqual([false, false, false, false]);
    expect(r.entries[0].skipped).toContain('No table or function named "nopes"');
    expect(r.entries[1].skipped).not.toContain('zzdrsvar');
    expect(r.entries[2].skipped).toBe('It sends a formdata body, not JSON.');
    expect(r.entries[2].path).toBe('accounts');
    expect(r.entries[3].skipped).toContain('/api/data/v9.x/');
  });

  it('drops credentials and keeps other headers, placeholders included', async () => {
    const r = await importCollection(
      file({
        variables: [{ name: 'accessToken', value: 'secret-token' }],
        requests: [
          req(`https://contoso.crm.dynamics.com/api/data/v9.2/accounts(${ID})`, {
            headers: [
              { name: 'Authorization', value: 'Bearer {{accessToken}}' },
              { name: 'If-None-Match', value: '{{etag}}' },
            ],
          }),
        ],
      }),
      ctx,
    );
    const saved = r.entries[0].saved!;
    const state = saved.state as { headers: { name: string; value: string; enabled: boolean }[] };
    expect(state.headers.some((h) => h.name === 'Authorization')).toBe(false);
    expect(state.headers.find((h) => h.name === 'If-None-Match')).toMatchObject({
      value: '{{etag}}',
      enabled: true,
    });
    expect(JSON.stringify(saved)).not.toContain('secret-token');
    expect(r.entries[0].notes.join(' ')).toContain('Left out Authorization');
  });

  it('names a request after its folders', async () => {
    const r = await importCollection(
      file({
        requests: [
          req('https://contoso.crm.dynamics.com/api/data/v9.2/accounts', {
            folders: ['Sales', 'Reads'],
            name: 'All',
          }),
        ],
      }),
      ctx,
    );
    expect(r.entries[0].name).toBe('Sales / Reads / All');
  });

  it('an action call saves under Execute Action with its category', () => {
    const s = savedStateFor({
      modeId: 'exec-customapi',
      actionName: 'new_Ping',
      boundRecordId: null,
      paramValues: {},
      headers: [],
    });
    expect(s.modeId).toBe('exec-action');
    expect(s.state).toMatchObject({ actionName: 'new_Ping', category: 'custom-api' });
  });
});

describe('an untrusted file', () => {
  const API = 'https://contoso.crm.dynamics.com/api/data/v9.2';

  it("leaves out a variable value with a line break, so it can't reach a request line", async () => {
    const r = await importCollection(
      file({
        variables: [{ name: 'p', value: 'accounts HTTP/1.1\r\n\r\nDELETE accounts(x)' }],
        requests: [req(`${API}/accounts?$filter=name eq '{{p}}'`)],
      }),
      ctx,
    );
    expect(r.notes[0]).toContain('Left out the value of {{p}}');
    expect(r.entries[0].saved?.variables).toBeUndefined();
    expect(r.entries[0].undefinedVariables).toEqual(['p']);
  });

  it('points out impersonation and bypass headers, and leaves the row to review', async () => {
    const r = await importCollection(
      file({
        requests: [
          req(`${API}/accounts`, {
            method: 'POST',
            body: '{"name":"x"}',
            headers: [
              { name: 'CallerObjectId', value: '00000000-0000-0000-0000-000000000002' },
              { name: 'MSCRM.BypassBusinessLogicExecution', value: 'CustomSync,CustomAsync' },
            ],
          }),
          req(`${API}/accounts`),
        ],
      }),
      ctx,
    );
    expect(r.entries[0].review).toBe(true);
    expect(r.entries[0].warnings.join(' ')).toContain('runs as another user');
    expect(r.entries[0].warnings.join(' ')).toContain('bypasses business logic');
    expect(r.entries[1].review).toBeUndefined();
  });

  it("doesn't keep a credential-like value as the request's own variable", async () => {
    const r = await importCollection(
      file({
        variables: [{ name: 'apiKey', value: 's3cr3t' }],
        requests: [
          req(`${API}/accounts`, { headers: [{ name: 'X-Api-Key', value: '{{apiKey}}' }] }),
        ],
      }),
      ctx,
    );
    expect(JSON.stringify(r.entries[0].saved)).not.toContain('s3cr3t');
    expect(r.entries[0].undefinedVariables).toEqual(['apiKey']);
  });

  it('skips a request that already has the import tokens in it', async () => {
    const r = await importCollection(
      file({
        variables: [{ name: 'q', value: 'x' }],
        requests: [
          req(`${API}/accounts?$filter=name eq '{{q}}'`, {
            headers: [{ name: 'X-Note', value: 'zzdrsvar0x' }],
          }),
        ],
      }),
      ctx,
    );
    expect(r.entries[0].skipped).toContain('zzdrsvar');
  });

  it("flags a record-id variable whose value isn't a GUID", async () => {
    const r = await importCollection(
      file({
        variables: [{ name: 'acct', value: "accountnumber='A1')/x(" }],
        requests: [req(`${API}/accounts({{acct}})`, { method: 'DELETE' })],
      }),
      ctx,
    );
    expect(r.entries[0].review).toBe(true);
    expect(r.entries[0].warnings[0]).toContain(
      "{{acct}} is a record id, but its value in the file isn't a GUID",
    );
  });

  it('joins a base variable with a key, a missing slash, or a query', async () => {
    const r = await importCollection(
      file({
        variables: [
          { name: 'accts', value: `${API}/accounts` },
          { name: 'top1', value: `${API}/accounts?$top=1` },
        ],
        requests: [
          req(`{{accts}}(${ID})`),
          req('{{url}}api/data/v9.2/contacts'),
          req('{{top1}}'),
          req('{{host}}/contacts'),
        ],
      }),
      ctx,
    );
    expect(r.entries.map((e) => e.saved?.modeId)).toEqual([
      'retrieve-single',
      'retrieve-multiple',
      'retrieve-multiple',
      'retrieve-multiple',
    ]);
    expect((r.entries[2].saved!.state as { top: number }).top).toBe(1);
    expect(r.entries[1].review).toBeUndefined();
    // A guessed address is worth a look before saving.
    expect(r.entries[3].review).toBe(true);
  });

  it('a value that refers to itself stops growing', async () => {
    const t = Date.now();
    const r = await importCollection(
      file({
        variables: [{ name: 'a', value: Array(30).fill('{{a}}').join('') }],
        requests: [req('{{a}}/api/data/v9.2/accounts')],
      }),
      ctx,
    );
    expect(Date.now() - t).toBeLessThan(2000);
    expect(r.entries[0].saved?.modeId).toBe('retrieve-multiple');
  });
});

describe('relate, functions and single-column PUT export and import back (#230 follow-up)', () => {
  const CONTACT = '00000000-0000-0000-0000-0000000000c1';
  const more = (): SavedRequest[] => [
    entry(
      'Link a contact',
      'associate',
      serializeAssociate({
        ...initialAssociateState(),
        table: 'account',
        sourceId: ID,
        navProperty: 'contact_customer_accounts',
        targets: [CONTACT],
      }),
    ),
    entry(
      'Unlink a contact',
      'disassociate',
      serializeDisassociate({
        ...initialDisassociateState(),
        table: 'account',
        sourceId: '{{acct}}',
        navProperty: 'contact_customer_accounts',
        targetIds: [CONTACT],
      }),
    ),
    entry(
      'Clear the primary contact',
      'disassociate',
      serializeDisassociate({
        ...initialDisassociateState(),
        table: 'account',
        sourceId: ID,
        navProperty: 'primarycontactid',
      }),
    ),
    entry(
      'Time zone code',
      'exec-function',
      serializeExecuteFunction({
        ...initialExecuteFunctionState(),
        functionName: 'GetTimeZoneCodeByLocalizedName',
        paramValues: { LocalizedStandardName: "Pacific 'Standard' Time", LocaleId: 1033 },
      }),
    ),
    entry(
      'Set employees',
      'update',
      serializeUpdate({
        ...initialUpdateState(),
        table: 'account',
        recordId: ID,
        method: 'PUT',
        putColumn: 'numberofemployees',
        fieldValues: { numberofemployees: 42 },
      }),
    ),
  ];

  for (const fmt of ['postman', 'insomnia', 'bruno'] as const) {
    it(`${fmt}`, async () => {
      const lib = more();
      const { entries } = await importCollection(readCollectionFile(exportAs(fmt, lib)), ctx);
      expect(entries.map((e) => e.skipped)).toEqual(lib.map(() => undefined));
      entries.forEach((e, i) => {
        // Clearing a lookup is sent as PATCH <nav>@odata.bind: null, so it
        // comes back as the Update that sends that PATCH.
        if (lib[i].name === 'Clear the primary contact') {
          expect(e.saved!.modeId).toBe('update');
          const { method, path, body } = wire({ name: e.name, ...e.saved! }) as {
            method: string;
            path: string;
            body: unknown;
          };
          expect({ method, path, body }).toMatchObject({
            method: 'PATCH',
            path: `/api/data/v9.2/accounts(${ID})`,
          });
          expect(JSON.stringify(body)).toContain('"primarycontactid@odata.bind":null');
          return;
        }
        expect(e.saved!.modeId).toBe(lib[i].modeId);
        expect(wire({ name: e.name, ...e.saved! })).toEqual(wire(lib[i]));
      });
    });
  }
});
