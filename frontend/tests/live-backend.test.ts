/**
 * 실제 백엔드와의 형식 확인 (FE-03b, 선택 실행). 평소 `npm test`·CI에서는 건너뛴다.
 *
 *   CRM_LIVE_API=http://127.0.0.1:18080 npx vitest run tests/live-backend.test.ts
 *
 * 백엔드는 저장소 방법대로 띄운다(`docker compose up -d --build` 또는 `CRM_KEEP=1 bash scripts/compose-smoke.sh`).
 */
import { describe, expect, it } from 'vitest';
import { ApiError, createApiClient, describeError } from '../src/api';
import type { MeOut } from '../src/api/generated';
import { flattenMenu, visibleMenu } from '../src/app/menu';
import { PERMISSION_CATALOG } from '../src/auth/permissionCatalog';
import { sessionFromMe } from '../src/auth/me';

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

// ------------------------------------------------------------------ FE-04: 로그인 → /auth/me → 로그아웃
// 시드 사용자: ci.sh live 단계가 만든 최초 관리자(ADMIN). 이메일·비밀번호는 환경 변수로만 받는다(저장소·로그에 두지 않는다).
//   CRM_LIVE_API=… CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_ADMIN_PASSWORD=… npx vitest run tests/live-backend.test.ts
// 노드에는 쿠키 저장소가 없어 Set-Cookie를 직접 들고 다닌다(브라우저의 같은 출처 쿠키 대신).
const adminEmail = process.env.CRM_LIVE_ADMIN_EMAIL;
const adminPassword = process.env.CRM_LIVE_ADMIN_PASSWORD;

describe.skipIf(!base || !adminEmail || !adminPassword)('실제 백엔드 — 로그인·세션 (FE-04)', () => {
  /** 쿠키 병·로그인 출처 확인용 Origin을 붙이는 fetch */
  function client() {
    let cookie = '';
    let csrf: string | null = null;
    const origin = new URL(base!).origin;
    const f: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      if (cookie) headers.set('Cookie', cookie);
      headers.set('Origin', origin);
      const res = await fetch(input, { ...init, headers });
      const set = res.headers.getSetCookie?.() ?? [];
      for (const c of set) {
        const [pair] = c.split(';');
        const [name, value] = pair!.split('=');
        // 지우는 쿠키(만료·빈 값)면 비운다
        cookie = /max-age=0|expires=thu, 01 jan 1970/i.test(c) || !value ? '' : `${name}=${value}`;
      }
      return res;
    };
    const api = createApiClient({ baseUrl: `${base}/api/v1`, fetch: f, getCsrfToken: () => csrf, onUnauthenticated: () => {} });
    return { api, setCsrf: (t: string | null) => (csrf = t), hasCookie: () => cookie !== '' };
  }

  const login = (c: ReturnType<typeof client>, password = adminPassword!) =>
    c.api.post<MeOut>('/auth/login', { email: adminEmail, password });

  it('세션 없이 GET /auth/me → 401 UNAUTHENTICATED', async () => {
    const err = await failure(client().api.get('/auth/me'));
    expect(err.problem).toMatchObject({ kind: 'unauthenticated', status: 401, code: 'UNAUTHENTICATED' });
  });

  it('틀린 비밀번호 → 401(이유를 구분하지 않는 같은 문구), 쿠키 없음', async () => {
    const c = client();
    const err = await failure(login(c, 'definitely-wrong-password'));
    expect(err.problem).toMatchObject({ kind: 'unauthenticated', status: 401, code: 'UNAUTHENTICATED', detail: '이메일 또는 비밀번호가 올바르지 않습니다.' });
    expect(c.hasCookie()).toBe(false);
  });

  it('로그인 → /auth/me: 사용자·기업·권한(accessLevel)·기업 설정·단계·CSRF → 화면용 세션과 ADMIN 메뉴', async () => {
    const c = client();
    const res = await login(c);
    expect(res.status).toBe(200);
    expect(c.hasCookie()).toBe(true);
    const me = (await c.api.get<MeOut>('/auth/me')).data;
    expect(me.user).toMatchObject({ email: adminEmail });
    expect(me.roles).toEqual(['ADMIN']);
    expect(me.csrfToken.length).toBeGreaterThan(10);
    expect(me.companySettings).toMatchObject({ baseCurrency: expect.any(String), timezone: expect.any(String), locale: expect.any(String) });
    expect(me.stages.length).toBeGreaterThan(0);
    expect(me.stages.map((s) => s.sortOrder)).toEqual([...me.stages.map((s) => s.sortOrder)].sort((a, b) => a - b));
    // 권한: 확정 목록 안의 문자열 + 범위·접근 수준 값
    const known = new Set<string>(PERMISSION_CATALOG);
    expect(me.permissions.length).toBeGreaterThan(0);
    for (const p of me.permissions) {
      expect(known.has(p.permission), `확정 목록에 없는 권한 ${p.permission}`).toBe(true);
      expect(['OWN', 'COMPANY']).toContain(p.scope);
      expect(['FULL', 'SUMMARY']).toContain(p.accessLevel);
    }
    const s = sessionFromMe(me);
    expect(flattenMenu(visibleMenu(s.user)).map((l) => l.label)).toEqual(['고객사', '담당자', '상품', '사용자', '역할·권한', '기업 설정', '공통 코드', '파이프라인 단계', 'Audit Log']);
    // 로그인 응답의 CSRF 토큰과 /auth/me의 토큰은 같은 세션의 값
    expect((res.data as MeOut).csrfToken).toBe(me.csrfToken);
  });

  it('로그아웃: CSRF 토큰 없이 → 403 CSRF_FAILED(세션 유지), 토큰과 함께 → 204 뒤 /auth/me 401', async () => {
    const c = client();
    const me = (await login(c)).data;
    const denied = await failure(c.api.post('/auth/logout', undefined));
    expect(denied.problem).toMatchObject({ kind: 'forbidden', status: 403, code: 'CSRF_FAILED' });
    expect((await c.api.get('/auth/me')).status).toBe(200);
    c.setCsrf(me.csrfToken);
    const out = await c.api.post('/auth/logout', undefined);
    expect(out.status).toBe(204);
    const after = await failure(c.api.get('/auth/me'));
    expect(after.problem).toMatchObject({ kind: 'unauthenticated', status: 401 });
  });

  it('로그인은 자기 출처 확인(Origin)을 한다: 다른 출처면 403 CSRF_FAILED', async () => {
    const res = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ email: adminEmail, password: adminPassword }),
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe('CSRF_FAILED');
  });
});
