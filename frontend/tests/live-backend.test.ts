/**
 * 실제 백엔드와의 형식 확인 (FE-03b, 선택 실행). 평소 `npm test`·CI에서는 건너뛴다.
 *
 *   CRM_LIVE_API=http://127.0.0.1:18080 npx vitest run tests/live-backend.test.ts
 *
 * 백엔드는 저장소 방법대로 띄운다(`docker compose up -d --build` 또는 `CRM_KEEP=1 bash scripts/compose-smoke.sh`).
 */
import { describe, expect, it } from 'vitest';
import { ApiError, createApiClient, describeError } from '../src/api';

const base = process.env.CRM_LIVE_API;
const HEX32 = /^[0-9a-f]{32}$/;

async function failure(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error('실패해야 하는데 성공했습니다');
}

describe.skipIf(!base)('실제 백엔드 (CRM_LIVE_API)', () => {
  const api = createApiClient({ baseUrl: `${base}/api/v1`, onUnauthenticated: () => {} });
  const FIELDS = ['type', 'title', 'status', 'code', 'detail', 'traceId', 'errors', 'nextAction', 'related'];

  it('GET /health → 200 {status, database} + X-Trace-Id', async () => {
    const res = await api.get<{ status: string; database: string }>('/health');
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ status: 'ok', database: 'ok' });
    expect(res.traceId).toMatch(HEX32);
  });

  it('없는 경로 → 404 problem+json (필드 항상 포함, traceId 32자 16진 = 헤더와 같음)', async () => {
    const err = await failure(api.get('/no-such-path'));
    expect(err.problem).toMatchObject({ kind: 'notFound', status: 404, code: 'NOT_FOUND', errors: [], related: [], nextAction: null });
    expect(err.traceId).toMatch(HEX32);
    expect(Object.keys(err.problem.body!).sort()).toEqual([...FIELDS].sort());
    expect(describeError(err).message).toBe('찾을 수 없습니다. 삭제되었거나 접근할 수 없습니다.');
  });

  it('허용되지 않은 메서드 → 405 METHOD_NOT_ALLOWED (client)', async () => {
    const err = await failure(api.post('/health', {}));
    expect(err.problem).toMatchObject({ kind: 'client', status: 405, code: 'METHOD_NOT_ALLOWED' });
    expect(err.traceId).toMatch(HEX32);
    expect(Object.keys(err.problem.body!).sort()).toEqual([...FIELDS].sort());
  });
});
