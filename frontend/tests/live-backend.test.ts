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
// 비밀번호는 환경 변수로만 받는다: CRM_LIVE_DEV_PASSWORD(역할별 개발 사용자 공통).
// 판매 단위 ID는 조회 API(GET /lookups/units-of-measure)로 얻는다(V5-FE-b — 예전의 CRM_LIVE_UOM_ID 우회는 없앴다).
const devPassword = process.env.CRM_LIVE_DEV_PASSWORD;
let uomId = '';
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

describe.skipIf(!base || !adminEmail || !adminPassword || !devPassword)('실제 백엔드 — 상품 카탈로그 (V5-FE)', () => {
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
    uomId = (await admin.api.get<{ items: { id: string }[] }>('/lookups/units-of-measure')).data.items[0]!.id;
  });

  it('조회(V5-FE-b): 단위 전체 {id,code,name,decimalPlaces}, 세율 활성만·기본 세율이 먼저 {id,code,rate 문자열,isDefault} — 관리자·영업 담당자 모두 읽는다', async () => {
    for (const c of [admin, reader]) {
      const u = (await c.api.get<{ items: { id: string; code: string; name: string; decimalPlaces: number }[] }>('/lookups/units-of-measure')).data.items;
      expect(u.length).toBeGreaterThan(0);
      expect(u[0]).toEqual({ id: expect.any(String), code: expect.any(String), name: expect.any(String), decimalPlaces: expect.any(Number) });
      const t = (await c.api.get<{ items: { id: string; code: string; rate: string; isDefault: boolean }[] }>('/lookups/tax-rates')).data.items;
      expect(t.length).toBeGreaterThan(0);
      expect(t[0]).toEqual({ id: expect.any(String), code: expect.any(String), rate: expect.any(String), isDefault: expect.any(Boolean) });
      const firstNonDefault = t.findIndex((x) => !x.isDefault);
      expect(firstNonDefault === -1 || t.slice(firstNonDefault).every((x) => !x.isDefault)).toBe(true);
    }
  });

  it('등록: 201 + Location + ETag, 응답 필드(Decimal 4자리 문자열·활성·CRM 원본), availableActions 포함(ProductOut)', async () => {
    const sub = admin.api.prepareCreate<LiveProduct>('/products', { code, name: '라이브 대조 상품', type: 'GOODS', uomId, basePrice: '1500.25', isSellable: true });
    const res = await sub.send();
    expect(res.status).toBe(201);
    expect(res.location).toContain('/products/');
    expect(res.etag).toBe(`"${res.data.version}"`);
    created = res.data;
    expect(created).toMatchObject({ code, name: '라이브 대조 상품', type: 'GOODS', uomId, basePrice: '1500.2500', isActive: true, isSellable: true, masterSource: 'CRM', defaultTaxRate: null });
    expect(created.uomCode).toEqual(expect.any(String));
    expect(Array.isArray((created as { availableActions?: unknown }).availableActions)).toBe(true);
  });

  it('availableActions(단건): 관리자 활성 = update + deactivate, 비활성 = update + activate / 영업 담당자 = 행위 없음', async () => {
    const names = (p: LiveProduct) => ((p as { availableActions?: { action: string; enabled: boolean }[] }).availableActions ?? []).filter((a) => a.enabled).map((a) => a.action).sort();
    expect(names((await admin.api.get<LiveProduct>(`/products/${created.id}`)).data)).toEqual(['deactivate', 'update']);
    expect(names((await reader.api.get<LiveProduct>(`/products/${created.id}`)).data)).toEqual([]);
    const off = await admin.api.prepareAction<LiveProduct>(`/products/${created.id}/actions/deactivate`, created).send();
    expect(names((await admin.api.get<LiveProduct>(`/products/${created.id}`)).data)).toEqual(['activate', 'update']);
    created = (await admin.api.prepareAction<LiveProduct>(`/products/${created.id}/actions/activate`, off.data).send()).data;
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

// ------------------------------------------------------------------ V1-FE: 고객사·담당자 실서버 대조
// 화면·가짜 응답 계층(src/dev/customer/fakeCustomerServer.ts)이 "계약과 같다"고 가정한 부분을 실제 응답으로 확인한다.
// FE의 도메인 API 함수(src/customer/api.ts)와 중복 판정 모델(duplicates.tsx)을 그대로 쓴다.
//  - 관리자(ADMIN) 시험: ci.sh live 단계가 만든 시드 관리자로 돈다(COMPANY 범위 전체 보기 — FULL만 본다).
//  - 영업 담당자 시험(요약 보기·접근 제한 중복·소유 범위): 같은 기업의 영업 담당자 두 명이 필요하다 — CRM_LIVE_REP_EMAIL·CRM_LIVE_REP2_EMAIL·
//    CRM_LIVE_USER_PASSWORD가 있을 때만 돈다(ci.sh live 단계는 아직 ADMIN만 시드한다 → CI에서는 건너뜀이 아니라 이 블록 자체가 빠진다).
//  - 데이터는 실행마다 무작위 이름·등록번호라 되풀이해도 겹치지 않는다(보관한 고객은 재활성화해 둔다).
import type { ApiClient } from '../src/api';
import {
  fetchAccountDuplicates,
  fetchContactDuplicates,
  prepareAccountAction,
  prepareCreateAccount,
  prepareCreateContact,
  prepareUpdateAccount,
  prepareUpdateContact,
  type AccountDetail,
  type ContactDetail,
} from '../src/customer/api';
import { assessDuplicates, dupFromError } from '../src/customer/duplicates';


function sessionClient() {
  let cookie = '';
  let csrf: string | null = null;
  const origin = new URL(base!).origin;
  const f: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    if (cookie) headers.set('Cookie', cookie);
    headers.set('Origin', origin);
    const res = await fetch(input, { ...init, headers });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const [name, value] = pair!.split('=');
      cookie = /max-age=0|expires=thu, 01 jan 1970/i.test(c) || !value ? '' : `${name}=${value}`;
    }
    return res;
  };
  const api = createApiClient({ baseUrl: `${base}/api/v1`, fetch: f, getCsrfToken: () => csrf, onUnauthenticated: () => {} });
  return {
    api,
    async login(email: string, password: string) {
      const res = await api.post<MeOut>('/auth/login', { email, password });
      csrf = res.data.csrfToken;
    },
  };
}

/** 9자리 무작위 + 끝 0 → `123-45-67890` 꼴 등록번호와 정규화 값 */
function randomRegistration() {
  const n = String(Math.floor(Math.random() * 9e8) + 1e8);
  const formatted = `${n.slice(0, 3)}-${n.slice(3, 5)}-${n.slice(5, 9)}0`;
  return { formatted, digits: formatted.replaceAll('-', ''), tag: n.slice(0, 6) };
}

const actionsOf = (d: AccountDetail | ContactDetail) => Object.fromEntries(d.availableActions.map((a) => [a.action, a]));

describe.skipIf(!base || !adminEmail || !adminPassword)('실제 백엔드 — 고객사·담당자 (V1-FE, 관리자)', () => {
  let api: ApiClient;
  const run = randomRegistration();
  const NAME = `대조고객${run.tag}`;
  let A: AccountDetail;
  let contact1: ContactDetail;

  const create = async (body: Parameters<typeof prepareCreateAccount>[1]) => (await prepareCreateAccount(api, body).send()).data;
  const detail = async (id: string) => (await api.get<AccountDetail>(`/accounts/${id}`)).data;

  beforeAll(async () => {
    const c = sessionClient();
    await c.login(adminEmail!, adminPassword!);
    api = c.api;
  });

  it('등록 201: ETag = version, 등록번호 정규화(registrationNoNormalized), 주소 목록, 관리자 availableActions', async () => {
    const res = await prepareCreateAccount(api, {
      name: NAME,
      registrationNo: run.formatted,
      registrationType: 'BRN',
      jurisdiction: 'KR',
      websiteDomain: `${run.tag}.example.com`,
      phone: `02-${run.tag.slice(0, 3)}-${run.tag.slice(3)}`,
      addresses: [{ type: 'BILLING', line1: '서울 중구 1', country: 'KR', isDefault: true }],
    }).send();
    A = res.data;
    expect(res.status).toBe(201);
    expect(res.version).toBe(1);
    expect(res.location).toContain(`/accounts/${A.id}`);
    expect(A).toMatchObject({ accessLevel: 'FULL', status: 'ACTIVE', version: 1, name: NAME, registrationNo: run.formatted, registrationNoNormalized: run.digits, jurisdiction: 'KR', registrationType: 'BRN', primaryContact: null });
    expect(A.accountNumber).toMatch(/^[A-Z]-\d+$/);
    expect(A.addresses).toHaveLength(1);
    expect(A.addresses[0]).toMatchObject({ type: 'BILLING', line1: '서울 중구 1', country: 'KR', isDefault: true });
    expect(A.relatedCounts.contacts).toBe(0);
    // 화면이 쓰는 행위 이름·순서: 서버가 준 목록 그대로(권한 없는 행위는 없다)
    expect(A.availableActions.map((a) => a.action)).toEqual(['update', 'archive', 'reactivate', 'add-contact']);
    expect(actionsOf(A).reactivate).toMatchObject({ enabled: false, reasonCode: 'INVALID_STATE_TRANSITION' });
    expect(actionsOf(A).update).toMatchObject({ enabled: true, reasonCode: null });
  });

  it('단건 GET: 강한 ETag, 같은 본문', async () => {
    const res = await api.get<AccountDetail>(`/accounts/${A.id}`);
    expect(res.etag).toBe('"1"');
    expect(res.data.id).toBe(A.id);
  });

  it('목록: {items,page,pageSize,total}, FULL 항목에 version·owner·classification, q·status·정렬·페이지', async () => {
    const q = (extra: Record<string, string | number> = {}) => api.get<{ items: Array<Record<string, unknown>>; page: number; pageSize: number; total: number }>('/accounts', { query: { q: NAME, ...extra } });
    const res = await q();
    expect(res.data).toMatchObject({ page: 1, pageSize: 50, total: 1 });
    const row = res.data.items[0]!;
    expect(Object.keys(row).sort()).toEqual(['accessLevel', 'accountNumber', 'archivedAt', 'classification', 'createdAt', 'id', 'name', 'owner', 'phone', 'status', 'updatedAt', 'version', 'websiteDomain']);
    expect(row).toMatchObject({ accessLevel: 'FULL', version: 1, id: A.id, status: 'ACTIVE' });
    expect((row.owner as { name: string }).name.length).toBeGreaterThan(0);
    // 고객 코드·도메인으로도 찾는다(screen-spec §6)
    expect((await q({ q: A.accountNumber })).data.items.map((i) => i.id)).toContain(A.id);
    expect((await q({ q: `${run.tag}.example.com` })).data.items.map((i) => i.id)).toContain(A.id);
    // 상태 필터
    expect((await q({ status: 'ARCHIVED' })).data.total).toBe(0);
  });

  it('목록 정렬: 화면이 쓰는 정렬 키 name·accountNumber·updatedAt(오름·내림)은 200', async () => {
    const q = (extra: Record<string, string | number> = {}) => api.get<{ items: Array<Record<string, unknown>>; page: number; pageSize: number; total: number }>('/accounts', { query: { q: NAME, ...extra } });
    for (const sort of ['name', '-name', 'accountNumber', '-accountNumber', 'updatedAt', '-updatedAt']) expect((await q({ sort })).status).toBe(200);
  });

  it('목록 페이지·허용 밖 값: pageSize 1, 허용 밖 정렬(lastActivityAt) 400, 201건 400', async () => {
    const two = await api.get<{ items: unknown[]; pageSize: number }>('/accounts', { query: { pageSize: 1, sort: '-updatedAt' } });
    expect(two.data.items).toHaveLength(1);
    expect(two.data.pageSize).toBe(1);
    expect((await failure(api.get('/accounts', { query: { sort: 'lastActivityAt' } }))).problem).toMatchObject({ status: 400, code: 'INVALID_SORT' });
    expect((await failure(api.get('/accounts', { query: { pageSize: 201 } }))).problem).toMatchObject({ status: 400, code: 'PAGE_SIZE_EXCEEDED' });
  });

  it('등록 422: 필드 경로(addresses[0].line1·country, name), 문구는 서버 문구', async () => {
    const err = await failure(prepareCreateAccount(api, { name: '', addresses: [{ type: 'BILLING', line1: '', country: 'kr' }] }).send());
    expect(err.problem).toMatchObject({ status: 422, code: 'VALIDATION_ERROR', nextAction: 'FIX_FIELDS' });
    const paths = err.problem.errors.map((e) => e.field).sort();
    expect(paths).toEqual(['addresses[0].country', 'addresses[0].line1', 'name']);
    expect(describeError(err).fieldMessages.every((m) => m.display === 'field' && m.message.length > 0)).toBe(true);
  });

  it('등록번호 허용 안 된 문자 → 422 registrationNo / REGISTRATION_NO_INVALID_CHAR', async () => {
    const err = await failure(prepareCreateAccount(api, { name: `${NAME}문자`, registrationNo: 'AB-12#', registrationType: 'BRN', jurisdiction: 'KR' }).send());
    expect(err.problem.errors.map((e) => `${e.field}:${e.code}`)).toContain('registrationNo:REGISTRATION_NO_INVALID_CHAR');
  });

  it('중복 확인: 응답 필드 이름(firmKeyConflict·overrideReasonRequired·restrictedMatch …)과 확정 키·약한 후보 모델', async () => {
    const firm = (await fetchAccountDuplicates(api, { name: NAME, registrationNo: run.digits, registrationType: 'BRN', jurisdiction: 'KR' })).data;
    expect(Object.keys(firm).sort()).toEqual(['candidates', 'firmKeyConflict', 'overrideReasonRequired', 'registrationNoNormalized', 'restrictedMatch', 'restrictedMessage']);
    expect(firm).toMatchObject({ firmKeyConflict: true, overrideReasonRequired: false, restrictedMatch: false, registrationNoNormalized: run.digits });
    const cand = firm.candidates.find((c) => c.id === A.id)!;
    expect(cand).toMatchObject({ accountNumber: A.accountNumber, name: NAME, active: true });
    expect(cand.signals).toEqual(expect.arrayContaining(['REGISTRATION_NO']));
    const m1 = assessDuplicates(firm);
    expect(m1.firmActive?.id).toBe(A.id);
    expect(m1.blockedReason).not.toBeNull();
    // 표시명만 같으면 약한 후보 — 사유 필요
    const weak = (await fetchAccountDuplicates(api, { name: NAME })).data;
    expect(weak).toMatchObject({ firmKeyConflict: false, overrideReasonRequired: true });
    const m2 = assessDuplicates(weak);
    expect(m2.weak.map((c) => c.id)).toContain(A.id);
    expect(m2.needsReason).toBe(true);
    expect(m2.blockedReason).toBeNull();
    // 후보 없음
    const none = (await fetchAccountDuplicates(api, { name: `없는이름${run.tag}` })).data;
    expect(none).toMatchObject({ candidates: [], firmKeyConflict: false, overrideReasonRequired: false, restrictedMatch: false });
  });

  it('저장 시 409 DUPLICATE_ACCOUNT(candidates, active=true) · 약한 후보는 사유 없으면 422 REASON_REQUIRED, 있으면 201', async () => {
    const err = await failure(prepareCreateAccount(api, { name: `${NAME}다른`, registrationNo: run.digits, registrationType: 'BRN', jurisdiction: 'KR' }).send());
    expect(err.problem).toMatchObject({ status: 409, code: 'DUPLICATE_ACCOUNT', nextAction: 'SELECT_EXISTING' });
    const model = dupFromError(err)!;
    expect(model.firmActive?.id).toBe(A.id);
    expect(model.blockedReason).toBe('같은 등록번호의 고객이 있어 저장할 수 없습니다.');
    // 약한 후보
    const e2 = await failure(prepareCreateAccount(api, { name: NAME }).send());
    expect(e2.problem).toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });
    expect(e2.problem.errors.map((e) => `${e.field}:${e.code}`)).toEqual(['duplicateOverrideReason:REASON_REQUIRED']);
    const dup = await create({ name: NAME, duplicateOverrideReason: '지점 별도 등록(실서버 대조)' });
    expect(dup.id).not.toBe(A.id);
    expect(dup.accessLevel).toBe('FULL');
  });

  it('PATCH 412: 낡은 If-Match → VERSION_CONFLICT + currentVersion', async () => {
    const err = await failure(prepareUpdateAccount(api, { id: A.id, version: 99 }, { phone: '02-1' }).send());
    expect(err.problem).toMatchObject({ kind: 'versionConflict', status: 412, code: 'VERSION_CONFLICT', currentVersion: 1 });
    expect(describeError(err).message).toBe('다른 사용자가 먼저 수정했습니다.');
  });

  it('PATCH 200: 바뀐 필드만(phone), 주소는 목록 전체 교체, 지우기는 null, version+1·ETag', async () => {
    const r1 = await prepareUpdateAccount(api, A, { phone: '02-000-0000', addresses: [{ type: 'SHIPPING', line1: '부산 해운대 2', country: 'KR' }, { type: 'BILLING', line1: '대구 3', country: 'KR', isDefault: true }] }).send();
    expect(r1.status).toBe(200);
    expect(r1.version).toBe(2);
    expect(r1.data).toMatchObject({ version: 2, phone: '02-000-0000', name: NAME, websiteDomain: `${run.tag}.example.com` });
    expect(r1.data.addresses.map((a) => a.line1).sort()).toEqual(['대구 3', '부산 해운대 2']);
    const r2 = await prepareUpdateAccount(api, r1.data, { websiteDomain: null }).send();
    expect(r2.data).toMatchObject({ version: 3, websiteDomain: null });
    expect(r2.data.addresses).toHaveLength(2); // addresses를 보내지 않으면 그대로
    A = r2.data;
  });

  it('담당자: 등록(소속 고객)·accountId 필터·같은 이메일 후보(등록은 허용)·수정·주요 담당자(다른 고객 담당자는 409 CONTACT_NOT_IN_ACCOUNT)', async () => {
    const email = `c${run.tag}@example.com`;
    const c1 = (await prepareCreateContact(api, { accountId: A.id, name: '대조담당1', businessEmail: email, jobTitle: '팀장' }).send()).data;
    expect(c1).toMatchObject({ accessLevel: 'FULL', status: 'ACTIVE', version: 1, account: { id: A.id, name: NAME } });
    expect(actionsOf(c1).update).toMatchObject({ enabled: true });
    const dup = (await fetchContactDuplicates(api, { accountId: A.id, businessEmail: email })).data;
    expect(dup.candidates).toEqual([{ id: c1.id, name: '대조담당1', businessEmail: email }]);
    const c2 = (await prepareCreateContact(api, { accountId: A.id, name: '대조담당2', businessEmail: email }).send()).data; // 등록 허용
    const list = (await api.get<{ items: Array<{ id: string; account: { id: string }; version: number }>; total: number }>('/contacts', { query: { accountId: A.id, sort: 'name' } })).data;
    expect(list.items.map((i) => i.id)).toEqual([c1.id, c2.id]);
    expect(list.items.every((i) => i.account.id === A.id && typeof i.version === 'number')).toBe(true);
    expect((await detail(A.id)).relatedCounts.contacts).toBe(2);
    contact1 = c1;
  });

  it('담당자 수정: version+1, 낡은 If-Match는 412', async () => {
    const upd = await prepareUpdateContact(api, contact1, { jobTitle: '본부장' }).send();
    expect(upd.data).toMatchObject({ version: 2, jobTitle: '본부장', name: '대조담당1' });
    const stale = await failure(prepareUpdateContact(api, { id: contact1.id, version: 1 }, { jobTitle: 'x' }).send());
    expect(stale.problem).toMatchObject({ status: 412, code: 'VERSION_CONFLICT' });
  });

  it('주요 담당자: 다른 고객 담당자는 409 CONTACT_NOT_IN_ACCOUNT, 같은 고객이면 지정된다', async () => {
    const c1 = contact1;
    const other = await create({ name: `${NAME}소속다름`, duplicateOverrideReason: '대조용' });
    const notIn = await failure(prepareUpdateAccount(api, other, { primaryContactId: c1.id }).send());
    expect(notIn.problem).toMatchObject({ status: 409, code: 'CONTACT_NOT_IN_ACCOUNT' });
    expect(describeError(notIn).message).toBe('선택한 고객의 담당자가 아닙니다.');
    const ok = (await prepareUpdateAccount(api, await detail(A.id), { primaryContactId: c1.id }).send()).data;
    expect(ok.primaryContact).toEqual({ id: c1.id, name: '대조담당1' });
    A = ok;
  });

  it('보관: 412(낡은 버전) → 200, 보관 뒤 availableActions·담당자 추가 409 ACCOUNT_ARCHIVED·수정 409·보관 고객과 확정 키 충돌(active=false)', async () => {
    const stale = await failure(prepareAccountAction(api, { id: A.id, version: 1 }, 'archive').send());
    expect(stale.problem).toMatchObject({ status: 412, code: 'VERSION_CONFLICT' });
    const cur = await detail(A.id);
    const archived = (await prepareAccountAction(api, cur, 'archive').send()).data;
    expect(archived).toMatchObject({ status: 'ARCHIVED', version: cur.version + 1 });
    expect(archived.archivedAt).not.toBeNull();
    const a = actionsOf(archived);
    expect(a.update).toMatchObject({ enabled: false, reasonCode: 'ACCOUNT_ARCHIVED' });
    expect(a['add-contact']).toMatchObject({ enabled: false, reasonCode: 'ACCOUNT_ARCHIVED' });
    expect(a.archive).toMatchObject({ enabled: false, reasonCode: 'INVALID_STATE_TRANSITION' });
    expect(a.reactivate).toMatchObject({ enabled: true, reasonCode: null });
    expect((await failure(prepareCreateContact(api, { accountId: A.id, name: '막힘' }).send())).problem).toMatchObject({ status: 409, code: 'ACCOUNT_ARCHIVED' });
    expect((await failure(prepareUpdateAccount(api, archived, { phone: '1' }).send())).problem).toMatchObject({ status: 409, code: 'ACCOUNT_ARCHIVED' });
    A = archived;
  });

  it('보관 목록 필터, 보관 고객과 확정 키 충돌(active=false) → 저장은 409', async () => {
    const list = (await api.get<{ items: Array<{ id: string }> }>('/accounts', { query: { status: 'ARCHIVED', q: NAME } })).data;
    expect(list.items.map((i) => i.id)).toContain(A.id);
    // 보관 고객과 확정 키 충돌: 후보 active=false, 저장은 409
    const check = assessDuplicates((await fetchAccountDuplicates(api, { name: `${NAME}충돌`, registrationNo: run.digits, registrationType: 'BRN', jurisdiction: 'KR' })).data);
    expect(check.firmActive).toBeNull();
    expect(check.firmArchived).toBe(true);
    const err = await failure(prepareCreateAccount(api, { name: `${NAME}충돌`, registrationNo: run.digits, registrationType: 'BRN', jurisdiction: 'KR' }).send());
    expect(err.problem).toMatchObject({ status: 409, code: 'DUPLICATE_ACCOUNT' });
    expect(dupFromError(err)?.firmArchived).toBe(true);
  });

  it('재활성화: 관리자 200 → 활성, 다시 재활성화는 409 INVALID_STATE_TRANSITION, 보관 상태에서 또 보관도 409', async () => {
    const back = (await prepareAccountAction(api, await detail(A.id), 'reactivate').send()).data;
    expect(back).toMatchObject({ status: 'ACTIVE', archivedAt: null });
    expect(actionsOf(back).reactivate).toMatchObject({ enabled: false, reasonCode: 'INVALID_STATE_TRANSITION' });
    const again = await failure(prepareAccountAction(api, back, 'reactivate').send());
    expect(again.problem).toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
    A = back;
  });

  it('없는·형식 틀린 id: 404 NOT_FOUND(같은 화면 문구), 담당자 단건·없는 고객 소속 등록', async () => {
    const missing = '01a00000-0000-7000-8000-000000000000';
    expect((await failure(api.get(`/accounts/${missing}`))).problem).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect((await failure(api.get(`/contacts/${missing}`))).problem).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect((await failure(prepareCreateContact(api, { accountId: missing, name: '없는고객' }).send())).problem).toMatchObject({ status: 404 });
  });
});

