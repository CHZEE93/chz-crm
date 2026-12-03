/**
 * FE-03b TanStack Query 설정 — 조회만 자동 재시도, 변경은 재시도 없음, 캐시 키 규칙, 412 → 재조회 흐름.
 */
import { MutationObserver } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import {
  ApiError,
  createApiClient,
  createQueryClient,
  detailQuery,
  listQuery,
  queryKeys,
  refetchAfterVersionConflict,
  shouldRetryQuery,
  type ApiResponse,
} from '../src/api';
import { fakeFetch, json, problem } from './helpers/fakeFetch';

function setup(...replies: Parameters<typeof fakeFetch>) {
  const f = fakeFetch(...replies);
  const api = createApiClient({ fetch: f.fetch, onUnauthenticated: () => {} });
  const qc = createQueryClient();
  // 테스트에서는 재시도 대기를 없앤다(재시도 여부 판단은 기본값 그대로)
  qc.setDefaultOptions({ ...qc.getDefaultOptions(), queries: { ...qc.getDefaultOptions().queries, retryDelay: 0 } });
  return { api, qc, calls: f.calls };
}

describe('재시도', () => {
  it('조회: 일시 오류(네트워크·503)는 최대 2번 재시도 후 성공', async () => {
    const { api, qc, calls } = setup(new TypeError('offline'), problem(503, 'SERVICE_UNAVAILABLE'), json({ id: 'a', version: 1 }));
    const res = await qc.fetchQuery({ ...detailQuery<{ id: string }>(api, 'accounts', 'a'), retry: qc.getDefaultOptions().queries!.retry });
    expect(res.data.id).toBe('a');
    expect(calls).toHaveLength(3);
  });

  it('조회: 4xx·500은 재시도하지 않는다', async () => {
    for (const r of [problem(404, 'NOT_FOUND'), problem(403, 'FORBIDDEN'), problem(500, 'INTERNAL_ERROR')]) {
      const { api, qc, calls } = setup(r);
      await expect(qc.fetchQuery({ ...detailQuery(api, 'accounts', 'a'), retry: qc.getDefaultOptions().queries!.retry })).rejects.toBeInstanceOf(ApiError);
      expect(calls).toHaveLength(1);
    }
  });

  it('shouldRetryQuery 판단표', () => {
    const net = new ApiError({ kind: 'network', status: null, cause: null, code: null, traceId: null, detail: null, nextAction: null, errors: [], related: [], body: null }, { method: 'GET', url: '/' });
    expect(shouldRetryQuery(0, net)).toBe(true);
    expect(shouldRetryQuery(2, net)).toBe(false);
    expect(shouldRetryQuery(0, new Error('render'))).toBe(false);
  });

  it('변경(mutation): 기본 재시도 없음 — 네트워크 오류에도 1번만 보낸다', async () => {
    const { api, qc, calls } = setup(new TypeError('offline'));
    expect(qc.getDefaultOptions().mutations?.retry).toBe(false);
    const m = new MutationObserver(qc, { mutationFn: (body: object) => api.prepareCreate('/tasks', body).send() });
    await expect(m.mutate({ title: 't' })).rejects.toBeInstanceOf(ApiError);
    expect(calls).toHaveLength(1);
  });
});

describe('캐시 키', () => {
  it('계층 규칙', () => {
    expect(queryKeys.all('accounts')).toEqual(['accounts']);
    expect(queryKeys.lists('accounts')).toEqual(['accounts', 'list']);
    expect(queryKeys.detail('quotations', 'q1', 'revisions', 2)).toEqual(['quotations', 'detail', 'q1', 'revisions', 2]);
    expect(queryKeys.list('accounts', { page: 1, filters: { b: '1', a: '2' } })).toEqual(queryKeys.list('accounts', { filters: { a: '2', b: '1' }, page: 1 }));
    expect(queryKeys.list('accounts', { page: 1 })).not.toEqual(queryKeys.list('accounts', { page: 2 }));
  });

  it('목록 queryFn은 목록 파라미터를 URL로', async () => {
    const { api, qc, calls } = setup(json({ items: [], page: 1, pageSize: 50, total: 0 }));
    await qc.fetchQuery(listQuery(api, 'accounts', { page: 1, pageSize: 50, sort: '-createdAt', filters: { status: 'ACTIVE' } }));
    expect(calls[0]!.url).toBe('/api/v1/accounts?page=1&pageSize=50&sort=-createdAt&status=ACTIVE');
  });
});

describe('412 → 재조회', () => {
  it('단건을 다시 불러오고 목록을 무효화, 최신 값과 currentVersion을 돌려준다(덮어쓰기 없음)', async () => {
    type Account = { id: string; name: string; version: number };
    const { api, qc, calls } = setup(
      json({ id: 'a', name: '옛 이름', version: 3 }, 200, { ETag: '"3"' }),
      problem(412, 'VERSION_CONFLICT', { nextAction: 'RELOAD', currentVersion: 4 }, { ETag: '"4"' }),
      json({ id: 'a', name: '남이 바꾼 이름', version: 4 }, 200, { ETag: '"4"' }),
    );
    const q = detailQuery<Account>(api, 'accounts', 'a');
    const first = await qc.fetchQuery(q);
    qc.setQueryData(queryKeys.list('accounts', { page: 1 }), { items: [] });
    // 화면의 단건 쿼리 구독(관찰자)이 있다고 가정
    const { QueryObserver } = await import('@tanstack/react-query');
    const obs = new QueryObserver(qc, { ...q, staleTime: Infinity });
    const unsub = obs.subscribe(() => {});

    let error: unknown;
    try {
      await api.patch(`/accounts/a`, first.data, { name: '내 이름' });
    } catch (e) {
      error = e;
    }
    const r = await refetchAfterVersionConflict<Account>(qc, error, 'accounts', 'a');
    unsub();
    expect(r?.currentVersion).toBe(4);
    expect((r?.latest as ApiResponse<Account>).data).toEqual({ id: 'a', name: '남이 바꾼 이름', version: 4 });
    expect(r?.latest?.version).toBe(4);
    expect(qc.getQueryState(queryKeys.list('accounts', { page: 1 }))?.isInvalidated).toBe(true);
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PATCH', 'GET']);
    // 다시 보낼 때는 최신 버전으로
    expect(r!.latest!.data.version).toBe(4);
  });

  it('412가 아니면 null', async () => {
    const { qc } = setup(json({}));
    expect(await refetchAfterVersionConflict(qc, new Error('x'), 'accounts', 'a')).toBeNull();
  });
});
