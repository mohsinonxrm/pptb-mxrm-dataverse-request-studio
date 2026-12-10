// Before and after (#231): one whole row, read with no headers.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { executeReadRow } from './dataverseExecutor';

const host = vi.hoisted(() => ({ queryData: vi.fn() }));
vi.mock('../host/pptbBridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../host/pptbBridge')>()),
  dvHost: { queryData: host.queryData },
}));

beforeEach(() => host.queryData.mockReset());

describe('executeReadRow', () => {
  it('reads the row as is, with no headers', async () => {
    host.queryData.mockResolvedValue({ accountid: 'a', name: 'A' });
    const r = await executeReadRow('/accounts(a)');
    expect(host.queryData).toHaveBeenCalledWith('/accounts(a)');
    expect(r).toMatchObject({ ok: true, status: 200, body: { name: 'A' } });
  });

  it('unwraps a host’s { value: row }, and nothing else', async () => {
    host.queryData.mockResolvedValue({ value: { accountid: 'a', name: 'A' } });
    expect((await executeReadRow('/accounts(a)')).body).toEqual({ accountid: 'a', name: 'A' });
    host.queryData.mockResolvedValue({ value: 5, accountid: 'a' });
    expect((await executeReadRow('/accounts(a)')).body).toEqual({ value: 5, accountid: 'a' });
  });

  it('no row is a 404', async () => {
    host.queryData.mockResolvedValue(null);
    expect(await executeReadRow('/accounts(a)')).toMatchObject({ ok: false, status: 404 });
  });

  it('a host 404 is a 404', async () => {
    host.queryData.mockRejectedValueOnce(
      new Error('Dataverse queryData failed: HTTP 404 Not Found'),
    );
    expect(await executeReadRow('/accounts(a)')).toMatchObject({ ok: false, status: 404 });
  });
});
