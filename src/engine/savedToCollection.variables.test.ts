// Collection exports keep {{name}} (#227 PR 2): the builders see a token
// they pass through, the placeholder is put back afterwards, and each format
// defines the variables the requests use, a secret with an empty value.
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../env/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../env/environment')>()),
  ENV: { name: 'Test', host: 'contoso.crm.dynamics.com', apiBase: '/api/data/v9.2', user: '' },
}));

import { buildCollection, type CollectionItem, type CollectionRequest } from './collectionFormats';
import { savedToCollectionItem } from './savedToCollection';
import { tokenizeDeep, untokenize } from './variables';
import {
  serializeRetrieveMultiple,
  serializeUpdate,
  type SavedRequest,
} from '../state/savedRequests';
import { emptyPrefer } from '../editors/PreferEditor';
import { defaultWriteHeaders } from '../editors/HeadersEditor';
import { group, registerFixtureTables, retrieveMultipleState, rule } from '../test/fixtures';
import { defaultBypassOptions, type UpdateState } from '../state/writeState';

beforeAll(() => registerFixtureTables());

const entry = (modeId: SavedRequest['modeId'], state: unknown): SavedRequest => ({
  id: 's1',
  name: 'With variables',
  modeId,
  orgScope: 'default',
  savedAt: 1,
  state,
});

function update(over: Partial<UpdateState> = {}): UpdateState {
  return {
    table: 'account',
    recordId: '{{acct}}',
    method: 'PATCH',
    putColumn: null,
    fieldValues: {},
    nullFields: [],
    rawBody: '{ "name": "{{city}}", "revenue": {{amount}} }',
    prefer: emptyPrefer(),
    headers: [
      ...defaultWriteHeaders(),
      { id: 'tag', name: 'X-Tag', value: 'run-{{tag}}', enabled: true },
    ],
    returnSelect: [],
    concurrency: { kind: 'none' },
    bypass: defaultBypassOptions(),
    dirty: new Set(),
    ...over,
  };
}

function convert(modeId: SavedRequest['modeId'], state: unknown) {
  const c = savedToCollectionItem(entry(modeId, state));
  if (!c.ok) throw new Error(c.reason);
  return c;
}
const request = (item: CollectionItem): CollectionRequest => {
  if (item.kind !== 'request') throw new Error('expected a request');
  return item;
};

describe('tokens', () => {
  it('round-trip text, JSON strings and JSON values', () => {
    const t = tokenizeDeep(
      { id: '{{a}}', body: '{ "s": "x {{b}}", "n": {{c}} }', list: ['{{a}}'] },
      ['body'],
    );
    expect(t.names).toEqual(['a', 'b', 'c']);
    expect(JSON.stringify(t.value)).not.toContain('{{');
    expect(JSON.parse(t.value.body)).toEqual({ s: 'x zzdrsvar1x', n: 'zzdrsvar2q' });
    expect(untokenize(t.value.id, t.names)).toBe('{{a}}');
    expect(untokenize(JSON.stringify(JSON.parse(t.value.body)), t.names)).toBe(
      '{"s":"x {{b}}","n":{{c}}}',
    );
    expect(untokenize('zzdrsvar0x', t.names, (n) => `{{ _.${n} }}`)).toBe('{{ _.a }}');
  });

  it('leave a state without placeholders as it is', () => {
    const s = { id: 'x', body: '{}' };
    expect(tokenizeDeep(s, ['body']).value).toBe(s);
  });
});

describe('savedToCollectionItem keeps {{name}}', () => {
  it('Update: in the path, a header and the JSON body (a number unquoted)', () => {
    const c = convert('update', serializeUpdate(update()));
    expect(c.variables).toEqual(['acct', 'city', 'amount', 'tag']);
    const r = request(c.item);
    expect(r.path).toBe('/api/data/v9.2/accounts({{acct}})');
    expect(r.headers['X-Tag']).toBe('run-{{tag}}');
    expect(r.json).toBe(true);
    expect(r.body).toBe('{\n  "name": "{{city}}",\n  "revenue": {{amount}}\n}');
  });

  it('Retrieve Multiple: a $filter value is not percent-encoded', () => {
    const s = retrieveMultipleState({
      select: ['name'],
      filter: group('and', [rule('name', 'eq', '{{city}}')]),
    });
    const c = convert('retrieve-multiple', serializeRetrieveMultiple(s));
    const r = request(c.item);
    expect(r.path).toContain("$filter=name eq '{{city}}'");
    expect(r.path).not.toContain('%7B');
    expect(c.variables).toEqual(['city']);
  });

  it('a request without variables converts as before', () => {
    const c = convert(
      'update',
      serializeUpdate(
        update({
          recordId: '00000000-0000-0000-0000-0000000000a1',
          rawBody: '{ "name": "x" }',
          headers: defaultWriteHeaders(),
        }),
      ),
    );
    expect(c.variables).toEqual([]);
    expect(request(c.item).body).toEqual({ name: 'x' });
  });
});

describe('the collection defines the variables', () => {
  // Built inside each test: the fixture tables load in beforeAll.
  const item = () => convert('update', serializeUpdate(update())).item;
  const variables = [
    { name: 'acct', value: '5cd8cc5b-dbe6-f111-84e9-000d3a34d16f' },
    { name: 'city', value: `O'Hare` },
    { name: 'amount', value: '12', secret: true },
    { name: 'tag', value: '' },
    { name: 'baseUrl', value: 'https://evil.example' },
  ];
  const build = (fmt: 'postman' | 'insomnia' | 'bruno') =>
    JSON.parse(
      buildCollection(fmt, {
        name: 'C',
        baseUrl: 'https://contoso.crm.dynamics.com',
        items: [item()],
        variables,
      }),
    );

  it('Postman: {{name}} references, definitions, a secret empty', () => {
    const out = build('postman');
    const vars = Object.fromEntries(
      (out.variable as { key: string; value: string }[]).map((v) => [v.key, v.value]),
    );
    expect(vars).toMatchObject({
      baseUrl: 'https://contoso.crm.dynamics.com',
      acct: '5cd8cc5b-dbe6-f111-84e9-000d3a34d16f',
      city: `O'Hare`,
      amount: '',
      tag: '',
    });
    const req = out.item[0].request;
    expect(req.url.raw).toBe('{{baseUrl}}/api/data/v9.2/accounts({{acct}})');
    expect(req.body.raw).toContain('"revenue": {{amount}}');
    expect(req.body.options.raw.language).toBe('json');
    // The secret's value appears nowhere (the random _postman_id left out:
    // a uuid can contain the digits).
    expect(JSON.stringify({ ...out, info: undefined })).not.toContain('"12"');
  });

  it('Insomnia: {{ _.name }} references in URL, headers and body', () => {
    const out = build('insomnia');
    const env = out.resources.find((r: { _type: string }) => r._type === 'environment');
    expect(env.data).toMatchObject({ acct: '5cd8cc5b-dbe6-f111-84e9-000d3a34d16f', amount: '' });
    expect(env.data.baseUrl).toBe('https://contoso.crm.dynamics.com');
    const req = out.resources.find((r: { _type: string }) => r._type === 'request');
    expect(req.url).toBe('{{ _.baseUrl }}/api/data/v9.2/accounts({{ _.acct }})');
    expect(req.headers).toContainEqual({ name: 'X-Tag', value: 'run-{{ _.tag }}' });
    expect(req.body.text).toContain('"name": "{{ _.city }}"');
    expect(req.body.mimeType).toBe('application/json');
  });

  it('Bruno: definitions with the secret flag', () => {
    const out = build('bruno');
    const vars = out.environments[0].variables as {
      name: string;
      value: string;
      secret: boolean;
    }[];
    expect(vars.find((v) => v.name === 'amount')).toMatchObject({ value: '', secret: true });
    expect(vars.find((v) => v.name === 'city')).toMatchObject({ value: `O'Hare`, secret: false });
    expect(vars.filter((v) => v.name === 'baseUrl')).toHaveLength(1);
    expect(out.items[0].request.body).toMatchObject({ mode: 'json' });
    expect(out.items[0].request.body.json).toContain('{{amount}}');
  });
});
