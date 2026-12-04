/**
 * 실제 백엔드와의 형식 확인 (FE-03b, 선택 실행). 평소 `npm test`·CI에서는 건너뛴다.
 *
 *   CRM_LIVE_API=http://127.0.0.1:18080 npx vitest run tests/live-backend.test.ts
 *
 * 백엔드는 저장소 방법대로 띄운다(`docker compose up -d --build` 또는 `CRM_KEEP=1 bash scripts/compose-smoke.sh`).
 */
import { beforeAll, describe, expect, it } from 'vitest';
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

describe.skipIf(!base || !adminEmail || !adminPassword)('실제 백엔드 — 로그인·세션 (FE-04)', () => {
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

// ------------------------------------------------------------------ V5-FE: 상품 카탈로그 대조
// 운영 관리자(시드 관리자)와 읽기 전용 역할(영업 담당자 개발 사용자)로 /products를 실제 서버에 대조한다.
// 비밀번호·단위 ID는 환경 변수로만 받는다: CRM_LIVE_DEV_PASSWORD(역할별 개발 사용자 공통), CRM_LIVE_UOM_ID(시드된 판매 단위 UUID).
// 단위·세율 조회 API가 계약에 없어 단위 ID는 ci.sh가 DB에서 읽어 넘긴다 — 화면은 이 값을 모른다(등록 화면 미연결).
const devPassword = process.env.CRM_LIVE_DEV_PASSWORD;
const uomId = process.env.CRM_LIVE_UOM_ID;
const readerEmail = process.env.CRM_LIVE_READER_EMAIL ?? 'sales-rep@example.invalid';

interface LiveProduct {
  version: number;
  id: string;
  code: string;
  name: string;
  type: string;
  uomId: string;
  uomCode: string;
  uomName: string;
  basePrice: string;
  isActive: boolean;
  isSellable: boolean;
  masterSource: string;
  [k: string]: unknown;
}

describe.skipIf(!base || !adminEmail || !adminPassword || !devPassword || !uomId)('실제 백엔드 — 상품 카탈로그 (V5-FE)', () => {
  const code = `V5-${Date.now().toString(36)}`;
  let admin: ReturnType<typeof client>;
  let reader: ReturnType<typeof client>;
  let created: LiveProduct;

  async function signIn(email: string, password: string) {
    const c = client();
    const me = (await c.api.post<MeOut>('/auth/login', { email, password })).data;
    c.setCsrf(me.csrfToken);
    return c;
  }

  beforeAll(async () => {
    admin = await signIn(adminEmail!, adminPassword!);
    reader = await signIn(readerEmail, devPassword!);
  });

  it('등록: 201 + Location + ETag, 응답 필드(Decimal 4자리 문자열·활성·CRM 원본), availableActions 없음(계약 차이)', async () => {
    const sub = admin.api.prepareCreate<LiveProduct>('/products', { code, name: '라이브 대조 상품', type: 'GOODS', uomId, basePrice: '1500.25', isSellable: true });
    const res = await sub.send();
    expect(res.status).toBe(201);
    expect(res.location).toContain('/products/');
    expect(res.etag).toBe(`"${res.data.version}"`);
    created = res.data;
    expect(created).toMatchObject({ code, name: '라이브 대조 상품', type: 'GOODS', uomId, basePrice: '1500.2500', isActive: true, isSellable: true, masterSource: 'CRM', defaultTaxRate: null });
    expect(created.uomCode).toEqual(expect.any(String));
    expect('availableActions' in created).toBe(false);
  });

  it('코드 중복: 422 VALIDATION_ERROR + errors[{field:code, code:INVALID_VALUE}] — 서버 문구가 중복임을 알려 준다(새 오류 코드 없음)', async () => {
    const err = await failure(admin.api.prepareCreate('/products', { code, name: '다른 이름', type: 'GOODS', uomId, basePrice: '1' }).send());
    expect(err.problem).toMatchObject({ kind: 'validation', status: 422, code: 'VALIDATION_ERROR', nextAction: 'FIX_FIELDS' });
    expect(err.problem.errors).toEqual([expect.objectContaining({ field: 'code', code: 'INVALID_VALUE', message: '이미 사용 중인 상품 코드입니다.' })]);
    expect(describeError(err).fieldMessages).toEqual([expect.objectContaining({ field: 'code', display: 'field', message: '이미 사용 중인 상품 코드입니다.' })]);
  });

  it('필수 누락·형식: 422 필드 경로(name 없음, basePrice JSON number 불가)', async () => {
    const missing = await failure(admin.api.prepareCreate('/products', { code: `${code}-x`, type: 'GOODS', uomId, basePrice: '1' }).send());
    expect(missing.problem.errors.map((e) => e.field)).toContain('name');
    const num = await failure(admin.api.prepareCreate('/products', { code: `${code}-y`, name: 'n', type: 'GOODS', uomId, basePrice: 1 }).send());
    expect(num.problem).toMatchObject({ status: 422 });
    expect(num.problem.errors.map((e) => e.field)).toContain('basePrice');
  });

  it('목록: 검색(q)·필터(isActive·type)·정렬·페이지·version, total, 200 초과 pageSize는 400', async () => {
    const res = await admin.api.get<{ items: LiveProduct[]; page: number; pageSize: number; total: number }>('/products', { query: { q: code, isActive: true, type: 'GOODS', sort: '-basePrice', page: 1, pageSize: 5 } });
    expect(res.data).toMatchObject({ page: 1, pageSize: 5, total: 1 });
    expect(res.data.items[0]).toMatchObject({ id: created.id, version: created.version });
    const none = await admin.api.get<{ total: number }>('/products', { query: { q: code, isActive: false } });
    expect(none.data.total).toBe(0);
    const over = await failure(admin.api.get('/products', { query: new URLSearchParams({ pageSize: '201' }) }));
    expect(over.problem).toMatchObject({ status: 400, code: 'PAGE_SIZE_EXCEEDED' });
    const asc = await admin.api.get<{ items: LiveProduct[] }>('/products', { query: { sort: 'code', pageSize: 50 } });
    const desc = await admin.api.get<{ items: LiveProduct[] }>('/products', { query: { sort: '-code', pageSize: 50 } });
    expect(desc.data.items.map((p) => p.id)).toEqual([...asc.data.items].reverse().map((p) => p.id));
  });

  it('단건: ETag = 본문 version', async () => {
    const res = await admin.api.get<LiveProduct>(`/products/${created.id}`);
    expect(res.etag).toBe(`"${res.data.version}"`);
    expect(res.data).toMatchObject({ id: created.id, code });
  });

  it('수정: If-Match → 200 + version+1(바꾼 필드만), 옛 version → 412 + currentVersion, isActive는 PATCH로 못 바꾼다(422)', async () => {
    const ok = await admin.api.patch<LiveProduct>(`/products/${created.id}`, created, { name: '라이브 대조 상품(수정)', basePrice: '2000' });
    expect(ok.data).toMatchObject({ name: '라이브 대조 상품(수정)', basePrice: '2000.0000', version: created.version + 1, code });
    const stale = await failure(admin.api.patch(`/products/${created.id}`, created, { name: '또 수정' }));
    expect(stale.problem).toMatchObject({ kind: 'versionConflict', status: 412, currentVersion: ok.data.version });
    const act = await failure(admin.api.patch(`/products/${created.id}`, ok.data, { isActive: false }));
    expect(act.problem).toMatchObject({ status: 422 });
    created = ok.data;
  });

  it('활성/비활성: 비활성 → 같은 상태로 다시 호출하면 200·version 그대로 → 활성', async () => {
    const off = await admin.api.prepareAction<LiveProduct>(`/products/${created.id}/actions/deactivate`, created).send();
    expect(off.data).toMatchObject({ isActive: false, version: created.version + 1 });
    const again = await admin.api.prepareAction<LiveProduct>(`/products/${created.id}/actions/deactivate`, off.data).send();
    expect(again.status).toBe(200);
    expect(again.data).toMatchObject({ isActive: false, version: off.data.version });
    const on = await admin.api.prepareAction<LiveProduct>(`/products/${created.id}/actions/activate`, again.data).send();
    expect(on.data).toMatchObject({ isActive: true });
    created = on.data;
  });

  it('읽기 전용 역할(영업 담당자): 목록·단건 200, 등록·수정·행위는 403(catalog.manage 없음)', async () => {
    expect((await reader.api.get(`/products/${created.id}`)).status).toBe(200);
    expect((await reader.api.get('/products', { query: { q: code } })).status).toBe(200);
    const post = await failure(reader.api.prepareCreate('/products', { code: `${code}-r`, name: 'n', type: 'GOODS', uomId, basePrice: '1' }).send());
    expect(post.problem).toMatchObject({ kind: 'forbidden', status: 403 });
    const patch = await failure(reader.api.patch(`/products/${created.id}`, created, { name: 'x' }));
    expect(patch.problem).toMatchObject({ kind: 'forbidden', status: 403 });
    const act = await failure(reader.api.prepareAction(`/products/${created.id}/actions/deactivate`, created).send());
    expect(act.problem).toMatchObject({ kind: 'forbidden', status: 403 });
  });

  it('없는 상품: 404 NOT_FOUND', async () => {
    const err = await failure(admin.api.get('/products/00000000-0000-4000-8000-0000000000ff'));
    expect(err.problem).toMatchObject({ kind: 'notFound', status: 404 });
  });
});
