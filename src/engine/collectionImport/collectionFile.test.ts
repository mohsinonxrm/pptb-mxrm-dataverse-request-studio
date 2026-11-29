// Reading collection files (#230): what's read from each format, and what
// isn't.
import { describe, expect, it } from 'vitest';
import { collectionFormatOf, readCollectionFile, MAX_FILE_REQUESTS } from './collectionFile';

const read = (doc: unknown) => readCollectionFile(JSON.stringify(doc));
const POSTMAN = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

describe('collectionFormatOf', () => {
  it('tells the formats apart, and refuses anything else', () => {
    expect(collectionFormatOf({ info: { schema: POSTMAN }, item: [] })).toBe('postman');
    expect(
      collectionFormatOf({
        info: { schema: 'https://schema.postman.com/json/collection/v2.0.0/collection.json' },
      }),
    ).toBe('postman');
    expect(collectionFormatOf({ _type: 'export', __export_format: 4, resources: [] })).toBe(
      'insomnia',
    );
    expect(collectionFormatOf({ name: 'B', items: [], brunoConfig: {} })).toBe('bruno');
    expect(collectionFormatOf({ format: 'drs-saved-requests', entries: [] })).toBeNull();
    expect(collectionFormatOf([])).toBeNull();
  });

  it('readCollectionFile says what it needs', () => {
    expect(() => readCollectionFile('{')).toThrow('not valid JSON');
    expect(() => read({ entries: [] })).toThrow('not a Postman, Insomnia or Bruno collection');
    expect(() => read({ _type: 'export', __export_format: 3, resources: [] })).toThrow(
      'Insomnia v4',
    );
  });
});

describe('Postman', () => {
  it('reads folders, turned-on headers, raw bodies and variables', () => {
    const f = read({
      info: { name: ' Dataverse ', schema: POSTMAN },
      variable: [
        { key: 'city', value: 'Redmond' },
        { key: 'n', value: 3 },
        { key: 'off', value: 'x', disabled: true },
        { key: 'bad name', value: 'x' },
      ],
      item: [
        {
          name: 'Accounts',
          item: [
            {
              name: 'Create',
              request: {
                method: 'post',
                header: [
                  { key: 'Prefer', value: 'return=representation' },
                  { key: 'X-Off', value: '1', disabled: true },
                ],
                url: { raw: '{{baseUrl}}/api/data/v9.2/accounts' },
                body: { mode: 'raw', raw: '{"name":"{{city}}"}' },
              },
            },
          ],
        },
        { name: 'Just a URL', request: 'https://contoso.crm.dynamics.com/api/data/v9.2/WhoAmI' },
        {
          name: 'Form',
          request: { method: 'POST', url: 'https://x/api/data/v9.2/a', body: { mode: 'formdata' } },
        },
      ],
    });
    expect(f.name).toBe('Dataverse');
    expect(f.variables).toEqual([
      { name: 'city', value: 'Redmond' },
      { name: 'n', value: '3' },
    ]);
    expect(f.requests[0]).toEqual({
      folders: ['Accounts'],
      name: 'Create',
      method: 'POST',
      url: '{{baseUrl}}/api/data/v9.2/accounts',
      headers: [{ name: 'Prefer', value: 'return=representation' }],
      body: '{"name":"{{city}}"}',
    });
    expect(f.requests[1]).toMatchObject({ method: 'GET', url: expect.stringContaining('WhoAmI') });
    expect(f.requests[2].problem).toBe('it sends a formdata body, not JSON');
  });

  it('puts a URL without raw back together from its parts', () => {
    const f = read({
      info: { schema: POSTMAN },
      item: [
        {
          name: 'Parts',
          request: {
            url: {
              protocol: 'https',
              host: ['contoso', 'crm', 'dynamics', 'com'],
              path: ['api', 'data', 'v9.2', 'accounts'],
              query: [
                { key: '$top', value: '5' },
                { key: '$skip', value: '1', disabled: true },
              ],
            },
          },
        },
      ],
    });
    expect(f.requests[0].url).toBe(
      'https://contoso.crm.dynamics.com/api/data/v9.2/accounts?$top=5',
    );
  });

  it(`reads at most ${MAX_FILE_REQUESTS} requests`, () => {
    const f = read({
      info: { schema: POSTMAN },
      item: Array.from({ length: MAX_FILE_REQUESTS + 2 }, (_, i) => ({
        name: `R${i}`,
        request: 'https://x/api/data/v9.2/accounts',
      })),
    });
    expect(f.requests).toHaveLength(MAX_FILE_REQUESTS);
    expect(f.notes[0]).toContain(`first ${MAX_FILE_REQUESTS}`);
  });
});

describe('Insomnia v4', () => {
  it('rewrites {{ _.name }}, adds query parameters and keeps sort order', () => {
    const f = read({
      _type: 'export',
      __export_format: 4,
      resources: [
        { _id: 'wrk_1', _type: 'workspace', parentId: null, name: 'Work' },
        {
          _id: 'env_1',
          _type: 'environment',
          parentId: 'wrk_1',
          data: { baseUrl: 'https://contoso.crm.dynamics.com', acct: 'a1' },
        },
        { _id: 'env_2', _type: 'environment', parentId: 'env_1', data: { acct: 'b2' } },
        { _id: 'fld_1', _type: 'request_group', parentId: 'wrk_1', name: 'Folder' },
        {
          _id: 'req_2',
          _type: 'request',
          parentId: 'fld_1',
          name: 'Second',
          method: 'GET',
          url: '{{ _.baseUrl }}/api/data/v9.2/accounts({{ _.acct }})',
          metaSortKey: 2,
          headers: [{ name: 'X-Off', value: '1', disabled: true }],
        },
        {
          _id: 'req_1',
          _type: 'request',
          parentId: 'fld_1',
          name: 'First',
          method: 'PATCH',
          url: '{{ _.baseUrl }}/api/data/v9.2/accounts',
          parameters: [
            { name: '$select', value: 'name' },
            { name: '$top', value: '1', disabled: true },
          ],
          body: { mimeType: 'application/json', text: '{"name":"{{ _.acct }}"}' },
          metaSortKey: 1,
        },
        {
          _id: 'req_3',
          _type: 'request',
          parentId: 'wrk_1',
          name: 'Form',
          method: 'POST',
          url: 'https://x/api/data/v9.2/accounts',
          body: { mimeType: 'multipart/form-data', params: [{ name: 'a', value: 'b' }] },
        },
      ],
    });
    expect(f.name).toBe('Work');
    expect(f.variables).toEqual([
      { name: 'baseUrl', value: 'https://contoso.crm.dynamics.com' },
      { name: 'acct', value: 'a1' },
    ]);
    expect(f.notes[0]).toContain('sub-environment');
    expect(f.requests.map((r) => r.name)).toEqual(['First', 'Second', 'Form']);
    expect(f.requests[0]).toMatchObject({
      folders: ['Folder'],
      url: '{{baseUrl}}/api/data/v9.2/accounts?$select=name',
      body: '{"name":"{{acct}}"}',
    });
    expect(f.requests[1].url).toBe('{{baseUrl}}/api/data/v9.2/accounts({{acct}})');
    expect(f.requests[1].headers).toEqual([]);
    expect(f.requests[2].problem).toContain('multipart/form-data');
  });
});

describe('Bruno', () => {
  it('reads requests in sequence, the first environment, and refuses other request types', () => {
    const f = read({
      name: 'B',
      version: '1',
      items: [
        {
          type: 'http-request',
          name: 'Two',
          seq: 2,
          request: {
            url: '{{baseUrl}}/api/data/v9.2/accounts',
            method: 'POST',
            headers: [
              { name: 'Prefer', value: 'return=representation', enabled: true },
              { name: 'X-Off', value: '1', enabled: false },
            ],
            body: { mode: 'json', json: '{"name":"x"}' },
          },
        },
        {
          type: 'folder',
          name: 'F',
          seq: 1,
          items: [{ type: 'graphql-request', name: 'Q', request: { url: 'https://x/graphql' } }],
        },
      ],
      environments: [
        {
          name: 'Dev',
          variables: [
            { name: 'baseUrl', value: 'https://contoso.crm.dynamics.com', enabled: true },
            { name: 'token', value: 'shh', enabled: true, secret: true },
          ],
        },
        { name: 'Prod', variables: [] },
      ],
    });
    expect(f.requests.map((r) => r.name)).toEqual(['Q', 'Two']);
    expect(f.requests[0].problem).toBe("it's a graphql-request request");
    expect(f.requests[1]).toMatchObject({
      method: 'POST',
      headers: [{ name: 'Prefer', value: 'return=representation' }],
      body: '{"name":"x"}',
    });
    expect(f.variables).toEqual([
      { name: 'baseUrl', value: 'https://contoso.crm.dynamics.com' },
      { name: 'token', value: '' },
    ]);
    expect(f.notes[0]).toContain('"Dev"');
  });
});
