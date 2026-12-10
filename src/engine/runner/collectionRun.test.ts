// The collection runner (#267): order, variables, tests, stopping, and the
// report, with the host calls faked.
import { describe, expect, it, vi } from 'vitest';
import { runCollection, reportMarkdown, summarize, type RunDeps } from './collectionRun';
import { newItem, type WireRequest } from '../batch/batchModel';
import type { ExecResult } from '../dataverseExecutor';
import type { SavedModeId, SavedRequest } from '../../state/savedRequests';
import type { RequestSnapshot } from '../batch/savedToBatch';
import type { TestRule } from '../tests/requestTests';

const ok = (status: number, body: unknown = null): ExecResult => ({
  status,
  statusText: '',
  ms: 3,
  bytes: 0,
  ok: status < 400,
  outcome: status < 400 ? 'ok' : 'error',
  body: status < 400 ? body : { error: { message: `HTTP ${status}` } },
  headers: { etag: 'W/"1"' },
  transport: 'batch',
});

/** A saved request whose state is just the method, URL and body the fake converter sends. */
function entry(
  id: string,
  modeId: SavedModeId,
  url: string,
  opts: { tests?: TestRule[]; variables?: { name: string; value: string }[]; body?: string } = {},
): SavedRequest {
  return {
    id,
    name: `Req ${id}`,
    modeId,
    orgScope: 'o',
    savedAt: 1,
    state: { url, body: opts.body ?? '' },
    ...(opts.tests ? { tests: opts.tests } : {}),
    ...(opts.variables ? { variables: opts.variables } : {}),
  };
}

function deps(answer: (w: WireRequest) => ExecResult, over: Partial<RunDeps> = {}) {
  const sent: WireRequest[] = [];
  const d: RunDeps = {
    convert: async (snap: RequestSnapshot) => {
      const st = snap.state as { url: string; body: string };
      const method = snap.modeId === 'create' ? 'POST' : 'GET';
      return { ok: true, items: [newItem('custom', { method, url: st.url, body: st.body })] };
    },
    send: async (w) => {
      sent.push(w);
      return answer(w);
    },
    orgUrl: 'https://org.crm.dynamics.com',
    connectionChanged: () => false,
    ...over,
  };
  return { d, sent };
}

const setId: TestRule = {
  id: 's',
  kind: 'set',
  variable: 'acct',
  source: 'body',
  path: 'accountid',
};

describe('runCollection', () => {
  it('runs in order, and a value one request sets feeds the next', async () => {
    const { d, sent } = deps((w) =>
      w.method === 'POST' ? ok(201, { accountid: 'a1' }) : ok(200, { name: 'A' }),
    );
    const onSet = vi.fn();
    const report = await runCollection(
      [
        entry('1', 'create', 'accounts', { tests: [setId], body: '{"name":"A"}' }),
        entry('2', 'retrieve-single', 'accounts({{acct}})'),
      ],
      { variables: [{ name: 'acct', value: 'old' }], stopOnFailure: false, onSet },
      d,
    );
    expect(sent.map((w) => `${w.method} ${w.path}`)).toEqual(['POST accounts', 'GET accounts(a1)']);
    expect(report.steps.map((s) => s.status)).toEqual(['pass', 'pass']);
    expect(report.variables).toEqual([{ name: 'acct', value: 'a1' }]);
    expect(onSet).toHaveBeenCalledWith('acct', 'a1');
  });

  it("uses a request's own variables before the environment's", async () => {
    const { d, sent } = deps(() => ok(200, {}));
    await runCollection(
      [
        entry('1', 'retrieve-single', 'accounts({{id}})', {
          variables: [{ name: 'id', value: 'own' }],
        }),
      ],
      { variables: [{ name: 'id', value: 'env' }], stopOnFailure: false },
      d,
    );
    expect(sent[0].path).toBe('accounts(own)');
  });

  it("doesn't send a request with an undefined variable, or one the runner can't send", async () => {
    const { d, sent } = deps(() => ok(200, {}));
    const report = await runCollection(
      [entry('1', 'retrieve-single', 'accounts({{nope}})'), entry('2', 'manage-file', 'x')],
      { variables: [], stopOnFailure: false },
      d,
    );
    expect(sent).toHaveLength(0);
    expect(report.steps[0]).toMatchObject({ status: 'not-sent' });
    expect(report.steps[0].message).toContain('nope');
    expect(report.steps[1]).toMatchObject({ status: 'skipped' });
  });

  it('a failed response fails the step, unless its tests check the status', async () => {
    const { d } = deps(() => ok(404));
    const expect404: TestRule = {
      id: 't',
      kind: 'assert',
      source: 'status',
      op: 'equals',
      value: '404',
    };
    const report = await runCollection(
      [
        entry('1', 'retrieve-single', 'a(1)'),
        entry('2', 'retrieve-single', 'a(2)', { tests: [expect404] }),
      ],
      { variables: [], stopOnFailure: false },
      d,
    );
    expect(report.steps.map((s) => s.status)).toEqual(['fail', 'pass']);
    expect(report.steps[0].message).toBe('HTTP 404');
  });

  it('header tests work: every response has its headers', async () => {
    const { d } = deps(() => ok(200, {}));
    const etag: TestRule = {
      id: 'h',
      kind: 'assert',
      source: 'header',
      path: 'ETag',
      op: 'exists',
    };
    const report = await runCollection(
      [entry('1', 'retrieve-single', 'a(1)', { tests: [etag] })],
      { variables: [], stopOnFailure: false },
      d,
    );
    expect(report.steps[0].outcomes[0].status).toBe('pass');
  });

  it('stops at the first failure when asked, and skips the rest', async () => {
    const { d, sent } = deps((w) => (w.path === 'bad' ? ok(500) : ok(200, {})));
    const report = await runCollection(
      [entry('1', 'retrieve-single', 'bad'), entry('2', 'retrieve-single', 'good')],
      { variables: [], stopOnFailure: true },
      d,
    );
    expect(sent).toHaveLength(1);
    expect(report.stopped).toBe('failure');
    expect(report.steps.map((s) => s.status)).toEqual(['fail', 'skipped']);
  });

  it('stops on Stop, and when the connection changes', async () => {
    let n = 0;
    const { d } = deps(() => ok(200, {}), { connectionChanged: () => n++ >= 2 });
    const report = await runCollection(
      [entry('1', 'retrieve-single', 'a'), entry('2', 'retrieve-single', 'b')],
      { variables: [], stopOnFailure: false },
      d,
    );
    expect(report.stopped).toBe('connection');
    expect(report.steps.map((s) => s.status)).toEqual(['pass', 'skipped']);

    const stop = await runCollection(
      [entry('1', 'retrieve-single', 'a')],
      { variables: [], stopOnFailure: false, shouldStop: () => true },
      deps(() => ok(200, {})).d,
    );
    expect(stop.stopped).toBe('user');
    expect(stop.steps[0].status).toBe('skipped');
  });

  it('never shows a secret value in the path it reports', async () => {
    const { d, sent } = deps(() => ok(200, {}));
    const report = await runCollection(
      [entry('1', 'retrieve-single', 'accounts({{token}})')],
      { variables: [{ name: 'token', value: 's3cret', secret: true }], stopOnFailure: false },
      d,
    );
    expect(sent[0].path).toBe('accounts(s3cret)');
    expect(report.steps[0].path).toBe('accounts({{token}})');
    expect(reportMarkdown(report, 'Dev')).not.toContain('s3cret');
  });

  it('summarizes, and reports as Markdown with escaped cells', async () => {
    const { d } = deps(() => ok(200, {}));
    const report = await runCollection(
      [
        { ...entry('1', 'retrieve-single', 'a'), name: 'A | B' },
        { ...entry('2', 'retrieve-single', 'b'), name: 'C\\' },
      ],
      { variables: [], stopOnFailure: false },
      d,
    );
    expect(summarize(report)).toMatchObject({ pass: 2, fail: 0 });
    const md = reportMarkdown(report, 'Dev');
    expect(md).toContain('# Collection run — Dev');
    expect(md).toContain('A \\| B');
    // A trailing backslash is escaped, so it can't escape the cell's `|`.
    expect(md).toContain('| C\\\\ | Passed |');
  });
});

describe('review fixes', () => {
  it('a value set earlier in the run wins over the request’s own (an imported collection’s file value)', async () => {
    const { d, sent } = deps((w) =>
      w.method === 'POST' ? ok(201, { accountid: 'new' }) : ok(200, {}),
    );
    await runCollection(
      [
        entry('1', 'create', 'accounts', { tests: [setId], body: '{}' }),
        entry('2', 'retrieve-single', 'accounts({{acct}})', {
          variables: [{ name: 'acct', value: 'file-value' }],
        }),
      ],
      { variables: [], stopOnFailure: false },
      d,
    );
    expect(sent[1].path).toBe('accounts(new)');
  });

  it('refuses what Execute refuses: a bad id from a variable, and impersonation it can’t send', async () => {
    const { d, sent } = deps(() => ok(200, {}));
    const r = await runCollection(
      [
        { ...entry('1', 'retrieve-single', 'x'), state: { url: 'x', recordId: '{{id}}' } },
        {
          ...entry('2', 'retrieve-single', 'y'),
          state: { url: 'y', headers: 'zero' },
        },
      ],
      { variables: [{ name: 'id', value: '1)/x' }], stopOnFailure: false },
      {
        ...d,
        convert: async (snap) => {
          const st = snap.state as { url: string; headers?: string };
          return {
            ok: true,
            items: [
              newItem('custom', {
                method: 'GET',
                url: st.url,
                headers: st.headers
                  ? [
                      {
                        name: 'MSCRMCallerID',
                        value: '00000000-0000-0000-0000-000000000000',
                        enabled: true,
                      },
                    ]
                  : [],
              }),
            ],
          };
        },
      },
    );
    expect(sent).toHaveLength(0);
    expect(r.steps[0]).toMatchObject({ status: 'not-sent' });
    expect(r.steps[0].message).toContain("isn't a GUID");
    expect(r.steps[1]).toMatchObject({ status: 'not-sent' });
  });

  it('checks the connection before every part: a switch during conversion stops the run', async () => {
    let calls = 0;
    const { d, sent } = deps(() => ok(200, {}), {
      // The check before the request passes; the one before its part doesn't.
      connectionChanged: () => calls++ >= 1,
    });
    const r = await runCollection(
      [entry('1', 'create', 'accounts', { body: '{}' }), entry('2', 'retrieve-single', 'b')],
      { variables: [], stopOnFailure: false },
      d,
    );
    expect(sent).toHaveLength(0);
    expect(r.stopped).toBe('connection');
    expect(r.steps.map((s) => s.status)).toEqual(['skipped', 'skipped']);
  });

  it('an earlier part that failed fails the step, even when a status test passes on the last', async () => {
    let n = 0;
    const { d } = deps(() => (n++ === 0 ? ok(500) : ok(204)), {
      convert: async () => ({
        ok: true,
        items: [
          newItem('custom', { method: 'DELETE', url: 'a(1)/x/$ref' }),
          newItem('custom', { method: 'DELETE', url: 'a(1)/x(2)/$ref' }),
        ],
      }),
    });
    const status: TestRule = {
      id: 't',
      kind: 'assert',
      source: 'status',
      op: 'equals',
      value: '2xx',
    };
    const r = await runCollection(
      [entry('1', 'disassociate', 'x', { tests: [status] })],
      { variables: [], stopOnFailure: false },
      d,
    );
    expect(r.steps[0]).toMatchObject({ status: 'fail', parts: 2, message: 'HTTP 500' });
  });

  it('masks secret values in messages', async () => {
    const { d } = deps(() => ({ ...ok(400), body: { error: { message: 'Bad id s3cret here' } } }));
    const r = await runCollection(
      [entry('1', 'retrieve-single', 'accounts({{token}})')],
      { variables: [{ name: 'token', value: 's3cret', secret: true }], stopOnFailure: false },
      d,
    );
    expect(r.steps[0].message).toBe('Bad id •••• here');
  });

  it('a failure on the last request isn’t reported as a stop', async () => {
    const { d } = deps(() => ok(500));
    const r = await runCollection(
      [entry('1', 'retrieve-single', 'a')],
      { variables: [], stopOnFailure: true },
      d,
    );
    expect(r.stopped).toBeUndefined();
  });
});
