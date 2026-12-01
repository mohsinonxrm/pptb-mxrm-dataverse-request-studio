// The collection runner's transport (#267): one request as a one-part
// `$batch` (`dvHost.rawRequest`, #225), so the response carries its real
// status, body and headers. Never rejects.
import { dvHost } from '../../host/pptbBridge';
import { fromRaw, mapError, type ExecResult } from '../dataverseExecutor';
import type { WireRequest } from '../batch/batchModel';

export async function sendWire(w: WireRequest): Promise<ExecResult> {
  const t0 = performance.now();
  const headers = Object.keys(w.headers).length > 0 ? w.headers : undefined;
  try {
    const r = await dvHost.rawRequest({
      method: w.method,
      path: w.path,
      ...(headers ? { headers } : {}),
      ...(w.body !== undefined ? { body: w.body } : {}),
    });
    return fromRaw(r, Math.round(performance.now() - t0), headers);
  } catch (e) {
    return mapError(e, Math.round(performance.now() - t0), headers);
  }
}
