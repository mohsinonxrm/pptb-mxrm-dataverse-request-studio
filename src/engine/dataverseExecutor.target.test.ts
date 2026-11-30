// Run on both connections (#231): the executors hand the host the connection
// to send to, and leave it off for the primary's usual calls.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { executeCreate, executeRetrieveMultiple, executeRetrieveSingle } from './dataverseExecutor';
import { emptyPrefer } from '../editors/PreferEditor';
import type { RetrieveSingleState } from '../state/readState';
import { createState, registerFixtureTables, retrieveMultipleState } from '../test/fixtures';

const host = vi.hoisted(() => ({ queryData: vi.fn(), create: vi.fn() }));
vi.mock('../host/pptbBridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../host/pptbBridge')>()),
  isEmbedded: () => true,
  dvHost: { queryData: host.queryData, create: host.create },
}));

beforeEach(() => {
  registerFixtureTables();
  host.queryData.mockReset().mockResolvedValue({ value: [] });
  host.create.mockReset().mockResolvedValue({ id: '1' });
});

const single = {
  table: 'account',
  recordId: '00000000-0000-0000-0000-0000000000a1',
  select: [],
  expand: [],
  prefer: emptyPrefer(),
  headers: [],
  dirty: new Set(),
} as unknown as RetrieveSingleState;

describe('connection target (#231)', () => {
  it('reads send it as the third argument', async () => {
    await executeRetrieveMultiple(retrieveMultipleState(), undefined, 'secondary');
    expect(host.queryData.mock.calls[0][2]).toBe('secondary');
    await executeRetrieveMultiple(
      retrieveMultipleState({ countOnly: true }),
      undefined,
      'secondary',
    );
    expect(host.queryData.mock.calls[1][2]).toBe('secondary');
    await executeRetrieveSingle(single, undefined, 'secondary');
    expect(host.queryData.mock.calls[2][2]).toBe('secondary');
  });

  it('Create sends it after the headers', async () => {
    await executeCreate(createState(), undefined, 'secondary');
    expect(host.create.mock.calls[0][3]).toBe('secondary');
  });

  it('left off, the primary is used', async () => {
    await executeRetrieveMultiple(retrieveMultipleState());
    expect(host.queryData.mock.calls[0][2]).toBeUndefined();
  });
});
