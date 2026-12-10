// Request variables (#227 PR 3): the per-mode session store, cleaning, the
// merge with the environment, and what an export defines.
import { afterEach, describe, expect, it, vi } from 'vitest';

const scope = vi.hoisted(() => ({ org: 'org1.crm.dynamics.com' }));
vi.mock('./savedRequests', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./savedRequests')>()),
  getOrgScope: () => scope.org,
}));

import {
  clearRequestVariables,
  getRequestVariables,
  normalizeRequestVariables,
  sameVariables,
  setRequestVariables,
} from './requestScopedVariables';
import { mergeVariables } from '../host/requestVariables';
import { collectionVariables, type SavedConversion } from '../engine/savedToCollection';
import { variableMap } from '../engine/variables';
import { parseSavedImport, type SavedRequest } from './savedRequests';

afterEach(() => {
  scope.org = 'org1.crm.dynamics.com';
  clearRequestVariables();
});

describe('the store', () => {
  it('keeps one list per mode, cleaned', () => {
    setRequestVariables('update', [
      { name: 'acct', value: '1' },
      { name: 'bad name', value: 'x' },
      { name: 'acct', value: '2', secret: true },
    ]);
    expect(getRequestVariables('update')).toEqual([{ name: 'acct', value: '2' }]);
    expect(getRequestVariables('create')).toEqual([]);
  });

  it('is dropped when the connection changes', () => {
    setRequestVariables('update', [{ name: 'acct', value: '1' }]);
    scope.org = 'org2.crm.dynamics.com';
    expect(getRequestVariables('update')).toEqual([]);
  });

  it('an empty list clears the mode', () => {
    setRequestVariables('update', [{ name: 'a', value: '1' }]);
    setRequestVariables('update', []);
    expect(getRequestVariables('update')).toEqual([]);
  });
});

describe('normalizeRequestVariables / sameVariables', () => {
  it('keeps string name/value pairs with valid names', () => {
    expect(
      normalizeRequestVariables([
        { name: 'a', value: 'x' },
        { name: 'a b', value: 'x' },
        { name: 'b', value: 3 },
        null,
        'c',
      ]),
    ).toEqual([{ name: 'a', value: 'x' }]);
    expect(normalizeRequestVariables(undefined)).toEqual([]);
  });

  it('compares names and values in order; missing equals empty', () => {
    expect(sameVariables(undefined, [])).toBe(true);
    expect(sameVariables([{ name: 'a', value: '1' }], [{ name: 'a', value: '1' }])).toBe(true);
    expect(sameVariables([{ name: 'a', value: '1' }], [{ name: 'a', value: '2' }])).toBe(false);
  });
});

describe('mergeVariables', () => {
  it("the request's value wins over the environment's, and isn't secret", () => {
    const env = variableMap([
      { name: 'acct', value: 'env' },
      { name: 'callerId', value: 's', secret: true },
    ]);
    const m = mergeVariables(env, [{ name: 'callerId', value: 'mine' }]);
    expect(m.get('acct')?.value).toBe('env');
    expect(m.get('callerId')).toEqual({ name: 'callerId', value: 'mine' });
    expect(mergeVariables(env, [])).toBe(env);
  });
});

describe('collectionVariables', () => {
  const entry = (id: string, variables?: SavedRequest['variables']): SavedRequest => ({
    id,
    name: id,
    modeId: 'update',
    orgScope: 'o',
    state: {},
    savedAt: 1,
    ...(variables ? { variables } : {}),
  });
  const ok = (variables: string[]): SavedConversion => ({
    ok: true,
    item: { kind: 'request', name: 'x', method: 'GET', path: '/', headers: {} },
    variables,
  });

  it("uses the first entry's own value, else the environment's; a secret keeps its flag", () => {
    const env = variableMap([
      { name: 'acct', value: 'env-acct' },
      { name: 'token', value: 't', secret: true },
    ]);
    const out = collectionVariables(
      [entry('a', [{ name: 'acct', value: 'a-acct' }]), entry('b', [{ name: 'acct', value: 'b' }])],
      [ok(['acct', 'token']), ok(['acct', 'city'])],
      env,
    );
    expect(out).toEqual([
      { name: 'acct', value: 'a-acct' },
      { name: 'token', value: 't', secret: true },
      { name: 'city', value: '' },
    ]);
  });
});

describe('import', () => {
  it("cleans an entry's variables and drops an empty list", () => {
    const file = JSON.stringify({
      format: 'drs-saved-requests',
      schemaVersion: 1,
      exportedAt: '',
      orgScope: 'o',
      entries: [
        {
          id: 'a',
          name: 'A',
          modeId: 'retrieve-multiple',
          orgScope: 'o',
          savedAt: 1,
          state: { table: 'account' },
          variables: [
            { name: 'acct', value: '1', secret: true },
            { name: 'x y', value: '2' },
          ],
        },
        {
          id: 'b',
          name: 'B',
          modeId: 'retrieve-multiple',
          orgScope: 'o',
          savedAt: 1,
          state: { table: 'account' },
          variables: [{ name: 'bad name', value: '1' }],
        },
      ],
    });
    const { entries } = parseSavedImport(file);
    expect(entries.find((e) => e.id === 'a')?.variables).toEqual([{ name: 'acct', value: '1' }]);
    expect('variables' in (entries.find((e) => e.id === 'b') ?? {})).toBe(false);
  });
});
