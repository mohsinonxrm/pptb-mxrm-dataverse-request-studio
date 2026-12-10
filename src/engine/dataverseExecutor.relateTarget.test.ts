// An Associate that runs before its target table's metadata is loaded (a
// saved or imported request, #230 follow-up): the executor loads it first,
// since the requests name the target's entity set.
import { beforeEach, expect, it, vi } from 'vitest';
import { executeAssociate } from './dataverseExecutor';
import type { AssociateState } from '../state/relateState';

const state = vi.hoisted(() => ({ loaded: new Set<string>(['contact']) }));
const host = vi.hoisted(() => ({ retrieve: vi.fn(), update: vi.fn() }));

vi.mock('../host/pptbBridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../host/pptbBridge')>()),
  isEmbedded: () => true,
  dvHost: { retrieve: host.retrieve, update: host.update },
}));
vi.mock('../host/metadataProvider', () => ({
  metadata: {
    peekTable: (logical: string) =>
      state.loaded.has(logical)
        ? {
            logicalName: logical,
            primaryKey: `${logical}id`,
            navigationProperties: [
              {
                name: 'parentcustomerid_account',
                cardinality: 'ManyToOne',
                targetEntity: 'account',
              },
            ],
          }
        : undefined,
    getTable: vi.fn(async (logical: string) => {
      state.loaded.add(logical);
      return undefined;
    }),
  },
}));
// The builders need the target table; without it they build nothing.
vi.mock('./urlBuilder', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./urlBuilder')>()),
  buildAssociateRequests: () =>
    state.loaded.has('account')
      ? [
          {
            method: 'PATCH',
            relativeUrl: '/api/data/v9.2/contacts(src)',
            relativeNoBase: '/contacts(src)',
            body: { 'parentcustomerid_account@odata.bind': 'accounts(tgt)' },
            targetId: 'tgt',
          },
        ]
      : [],
}));

const SRC = '00000000-0000-0000-0000-00000000c0de';

beforeEach(() => {
  state.loaded = new Set(['contact']);
  host.retrieve.mockReset().mockResolvedValue({ contactid: SRC });
  host.update.mockReset().mockResolvedValue(undefined);
});

it("loads the target table before building, so a fresh request isn't 'Pick at least one target'", async () => {
  const r = await executeAssociate({
    table: 'contact',
    sourceId: SRC,
    navProperty: 'parentcustomerid_account',
    targets: ['00000000-0000-0000-0000-0000000000a1'],
  } as unknown as AssociateState);
  expect(state.loaded.has('account')).toBe(true);
  expect(r.status).toBe(204);
  expect(host.update).toHaveBeenCalledTimes(1);
});
