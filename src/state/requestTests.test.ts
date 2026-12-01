// Request tests (#267) while editing, and with a saved entry.
import { beforeEach, describe, expect, it } from 'vitest';
import { clearRequestTests, getRequestTests, setRequestTests } from './requestTests';
import { parseSavedImport } from './savedRequests';

beforeEach(() => clearRequestTests());

describe('request tests store', () => {
  it('keeps a list per mode, cleaned', () => {
    setRequestTests('create', [
      { id: '1', kind: 'assert', source: 'status', op: 'equals', value: '201' },
      { id: '2', kind: 'assert', source: 'status', op: 'nope', value: '1' } as never,
    ]);
    expect(getRequestTests('create').map((t) => t.id)).toEqual(['1']);
    expect(getRequestTests('update')).toEqual([]);
    setRequestTests('create', []);
    expect(getRequestTests('create')).toEqual([]);
  });
});

describe('import', () => {
  it("cleans an entry's tests and drops an empty list", () => {
    const entry = (id: string, tests: unknown) => ({
      id,
      name: id,
      modeId: 'retrieve-multiple',
      orgScope: 'o',
      savedAt: 1,
      state: { table: 'account' },
      tests,
    });
    const file = JSON.stringify({
      format: 'drs-saved-requests',
      schemaVersion: 1,
      exportedAt: '',
      orgScope: 'o',
      entries: [
        entry('a', [
          { id: 't', kind: 'assert', source: 'status', op: 'equals', value: '200' },
          { id: 'u', kind: 'set', variable: 'bad name', source: 'body', path: 'x' },
        ]),
        entry('b', [{ kind: 'nope' }]),
      ],
    });
    const { entries } = parseSavedImport(file);
    expect(entries.find((e) => e.id === 'a')?.tests).toEqual([
      { id: 't', kind: 'assert', source: 'status', op: 'equals', value: '200' },
    ]);
    expect('tests' in (entries.find((e) => e.id === 'b') ?? {})).toBe(false);
  });
});
