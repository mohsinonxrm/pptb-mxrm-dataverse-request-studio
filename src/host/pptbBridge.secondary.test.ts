// The tool's second connection (#231): read with the primary, kept through a
// failed read, and the target the typed calls take.
import { afterEach, describe, expect, it, vi } from 'vitest';

const win = window as unknown as { toolboxAPI?: unknown; dataverseAPI?: unknown };
type Handler = (e: unknown, payload: { event: string; data?: unknown }) => void;

const PRIMARY = { id: 'c1', name: 'Dev', url: 'https://dev.crm.dynamics.com', environment: 'Dev' };
const SECOND = {
  id: 'c2',
  name: 'Test',
  url: 'https://test.crm.dynamics.com',
  environment: 'Test',
};
const flush = () => new Promise((r) => setTimeout(r, 0));

async function loadBridge(
  getConnection: ((t: unknown) => Promise<unknown>) | undefined,
  dataverseAPI: Record<string, unknown> = {},
) {
  vi.resetModules();
  let handler: Handler | null = null;
  win.toolboxAPI = {
    utils: { getCurrentTheme: async () => 'light' },
    connections: { getActiveConnection: async () => PRIMARY, getConnection },
    events: { on: (h: Handler) => (handler = h) },
  };
  win.dataverseAPI = dataverseAPI;
  const bridge = await import('./pptbBridge');
  await flush();
  return { bridge, fire: (event: string) => handler?.(null, { event, data: { id: 'c1' } }) };
}

afterEach(() => {
  delete win.toolboxAPI;
  delete win.dataverseAPI;
});

describe('second connection (#231)', () => {
  it('is read with the primary', async () => {
    const getConnection = vi.fn(async (t: unknown) => (t === 'secondary' ? SECOND : null));
    const { bridge } = await loadBridge(getConnection);
    expect(getConnection).toHaveBeenCalledWith('secondary');
    expect(bridge.getSession().secondary).toEqual({
      name: 'Test',
      url: 'https://test.crm.dynamics.com',
      environment: 'Test',
    });
  });

  it('is null without one, or on a ToolBox without getConnection', async () => {
    expect((await loadBridge(async () => null)).bridge.getSession().secondary).toBeNull();
    expect((await loadBridge(undefined)).bridge.getSession().secondary).toBeNull();
  });

  // ToolBox may already route 'secondary' elsewhere: an unknown one is none.
  it('a failed read drops it; a changed one is picked up', async () => {
    let answer: () => Promise<unknown> = async () => SECOND;
    const { bridge, fire } = await loadBridge(() => answer());
    answer = async () => {
      throw new Error('IPC hiccup');
    };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fire('connection:updated');
    await flush();
    expect(bridge.getSession().secondary).toBeNull();
    answer = async () => ({ ...SECOND, name: 'UAT', url: 'https://uat.crm.dynamics.com' });
    fire('connection:updated');
    await flush();
    expect(bridge.getSession().secondary?.name).toBe('UAT');
  });

  it('readSecondaryConnection reads it now and updates the session', async () => {
    let answer: unknown = SECOND;
    const { bridge } = await loadBridge(async () => answer);
    answer = { ...SECOND, name: 'Prod', url: 'https://prod.crm.dynamics.com' };
    await expect(bridge.readSecondaryConnection()).resolves.toMatchObject({ name: 'Prod' });
    expect(bridge.getSession().secondary?.name).toBe('Prod');
    answer = null;
    await expect(bridge.readSecondaryConnection()).resolves.toBeNull();
    expect(bridge.getSession().secondary).toBeNull();
  });
});

describe('dvHost connection target (#231)', () => {
  it('passes the target to queryData, create and execute; omitted, the call is unchanged', async () => {
    const queryData = vi.fn(async () => ({ value: [] }));
    const create = vi.fn(async () => ({ id: '1' }));
    const execute = vi.fn(async () => ({}));
    const { bridge } = await loadBridge(async () => SECOND, { queryData, create, execute });
    const { dvHost } = bridge;
    await dvHost.queryData('accounts', undefined, 'secondary');
    await dvHost.queryData('accounts', { Prefer: 'x' }, 'secondary');
    await dvHost.queryData('accounts');
    expect(queryData.mock.calls).toEqual([
      ['accounts', 'secondary', undefined],
      ['accounts', 'secondary', { Prefer: 'x' }],
      ['accounts'],
    ]);
    await dvHost.create('account', { name: 'A' }, undefined, 'secondary');
    expect(create).toHaveBeenLastCalledWith('account', { name: 'A' }, 'secondary', undefined);
    const req = { operationName: 'WhoAmI', operationType: 'function' as const };
    await dvHost.execute(req, undefined, 'secondary');
    expect(execute).toHaveBeenLastCalledWith(req, 'secondary', undefined);
  });
});
