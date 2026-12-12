// @vitest-environment jsdom
/**
 * V9-FE 기업 설정 · 공통 코드 · 감사 기록 · 권한별 메뉴. 가짜 서버(fetch 대역)는 이 파일 안, 값은 모두 가상.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../src/api/query';
import { flattenMenu, visibleMenu } from '../src/app/menu';
import { buildRoutes } from '../src/app/routes';
import { FAKE_USERS } from '../src/auth/fakeUsers';
import { PERM, type CurrentUser } from '../src/auth/user';
import { UserProvider } from '../src/auth/UserContext';
import { summarizeChanges } from '../src/admin/audit';
import { zonedDayStartIso } from '../src/admin/format';
import { json, problem } from './helpers/fakeFetch';

const ADMIN: CurrentUser = FAKE_USERS.ADMIN;
const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: unknown;
}

// ------------------------------------------------------------------ 가짜 서버

const company = { id: ID(1), name: '데모 기업(가상)', baseCurrency: 'KRW', baseCurrencyMinorUnit: 0, timezone: 'Asia/Seoul', locale: 'ko-KR', settings: {}, version: 4 };

interface V {
  id: string;
  codeSetId: string;
  code: string;
  label: string;
  isActive: boolean;
  isSystem: boolean;
  requiresNote: boolean;
  sortOrder: number;
  version: number;
}
const val = (n: number, over: Partial<V> = {}): V => ({ id: ID(30 + n), codeSetId: ID(20), code: `C${n}`, label: `코드 ${n}`, isActive: true, isSystem: false, requiresNote: false, sortOrder: n, version: 1, ...over });

function fakeServer() {
  const calls: Call[] = [];
  const co = { ...company };
  const values: V[] = [val(1, { isSystem: true, requiresNote: true }), val(2), val(3, { isActive: false })];
  const mode = { companyPatch: null as null | 'locked' | 'invalid' | 'conflict', deleteFail: null as null | 'SYSTEM_CODE_PROTECTED' | 'CODE_IN_USE', usedId: ID(32), auditFail: false };
  const audit = [
    { id: ID(50), occurredAt: '2026-12-05T01:00:00Z', actor: { id: ID(2), name: '관리자 갑' }, actorType: 'USER', action: 'account.update', entityType: 'account', entityId: ID(60), changes: { name: ['가 회사', '나 회사'], businessEmail: ['a@example.test', 'b@example.test'], evidenceBody: ['원본', '변경'], phone: ['***', '***'] }, reason: '정정', requestRef: 'req-0001', traceId: 'trace-0001' },
    { id: ID(51), occurredAt: '2026-12-04T01:00:00Z', actor: { id: ID(2), name: '관리자 갑' }, actorType: 'USER', action: 'company_membership.update', entityType: 'company_membership', entityId: ID(61), changes: {}, reason: null, requestRef: null, traceId: 'trace-0002' },
  ];
  const fetchFake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const path = url.pathname.replace('/api/v1', '');
    calls.push({ method, path, query: url.searchParams, headers, body });
    const actions = (extra: object[]) => extra;
    if (path === '/admin/company') {
      if (method === 'GET') return json({ ...co, availableActions: actions([{ action: 'update', enabled: true, reasonCode: null }]) }, 200, { ETag: `"${co.version}"` });
      if (mode.companyPatch === 'locked') return problem(409, 'BASE_CURRENCY_LOCKED');
      if (mode.companyPatch === 'invalid') return problem(422, 'VALIDATION_ERROR', { errors: [{ field: 'timezone', code: 'INVALID_CHOICE', message: '지원하지 않는 시간대입니다.' }], nextAction: 'FIX_FIELDS' });
      if (mode.companyPatch === 'conflict') {
        mode.companyPatch = null;
        co.version += 1;
        co.name = '다른 사용자가 바꾼 이름';
        return problem(412, 'VERSION_CONFLICT', { currentVersion: co.version });
      }
      if (headers.get('If-Match') !== `"${co.version}"`) return problem(412, 'VERSION_CONFLICT', { currentVersion: co.version });
      Object.assign(co, body, { version: co.version + 1 });
      return json({ ...co, availableActions: [{ action: 'update', enabled: true, reasonCode: null }] }, 200, { ETag: `"${co.version}"` });
    }
    if (path === '/admin/code-sets') {
      return json({ items: [{ id: ID(20), code: 'LOSS_REASON', name: '실패 사유', isSystem: true, valueCount: values.length }, { id: ID(21), code: 'INDUSTRY', name: '업종', isSystem: false, valueCount: 0 }] });
    }
    const sv = /^\/admin\/code-sets\/([^/]+)\/values(?:\/([^/]+)(?:\/actions\/(activate|deactivate))?)?$/.exec(path);
    if (sv) {
      const setId = sv[1]!;
      if (!sv[2]) {
        if (method === 'GET') return json({ items: setId === ID(20) ? values : [] });
        const b = body as Partial<V>;
        const created = val(9, { ...b, codeSetId: setId, id: ID(39), version: 1 });
        values.push(created);
        return json({ ...created, availableActions: [] }, 201, { ETag: '"1"' });
      }
      const v = values.find((x) => x.id === sv[2]);
      if (!v) return problem(404, 'NOT_FOUND');
      const acts = [
        { action: 'update', enabled: true, reasonCode: null },
        { action: v.isActive ? 'deactivate' : 'activate', enabled: true, reasonCode: null },
        { action: 'delete', enabled: !v.isSystem && v.id !== mode.usedId, reasonCode: v.isSystem ? 'SYSTEM_CODE_PROTECTED' : v.id === mode.usedId ? 'CODE_IN_USE' : null },
      ];
      if (method === 'GET') return json({ ...v, availableActions: acts }, 200, { ETag: `"${v.version}"` });
      if (headers.get('If-Match') !== `"${v.version}"`) return problem(412, 'VERSION_CONFLICT', { currentVersion: v.version });
      if (method === 'DELETE') {
        if (mode.deleteFail) return problem(409, mode.deleteFail);
        values.splice(values.indexOf(v), 1);
        return new Response(null, { status: 204 });
      }
      if (sv[3]) v.isActive = sv[3] === 'activate';
      else Object.assign(v, body);
      v.version += 1;
      return json({ ...v, availableActions: acts }, 200, { ETag: `"${v.version}"` });
    }
    if (path === '/admin/users') return json({ items: [{ id: ID(2), displayName: '관리자 갑' }], page: 1, pageSize: 200, total: 1 });
    if (path === '/audit-logs') {
      if (mode.auditFail) return problem(500, 'INTERNAL_ERROR');
      const cursor = url.searchParams.get('cursor');
      if (!cursor) return json({ items: [audit[0]], nextCursor: 'cur-2' });
      return json({ items: [audit[1]], nextCursor: null });
    }
    return problem(404, 'NOT_FOUND');
  }) as typeof fetch;
  return { calls, mode, co, values, fetch: fetchFake };
}

let server: ReturnType<typeof fakeServer>;

function renderAt(path: string, user: CurrentUser = ADMIN) {
  vi.stubGlobal('fetch', server.fetch);
  const router = createMemoryRouter(buildRoutes([], [], { auth: false }), { initialEntries: [path] });
  const utils = render(
    <QueryClientProvider client={createQueryClient()}>
      <UserProvider initialUser={user} settings={{ baseCurrency: 'KRW', currencyMinorUnit: 0, locale: 'ko-KR', timezone: 'Asia/Seoul' } as never}>
        <RouterProvider router={router} />
      </UserProvider>
    </QueryClientProvider>,
  );
  return { router, ...utils };
}

const calls = (method: string, re: RegExp) => server.calls.filter((c) => c.method === method && re.test(c.path));

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  sessionStorage.clear();
  server = fakeServer();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// ------------------------------------------------------------------ 기업 설정

describe('기업 설정', () => {
  const save = () => screen.getByRole('button', { name: /변경사항 저장|저장 중/ }) as HTMLButtonElement;

  it('값과 읽기 전용 표시, 바꾸기 전에는 저장이 꺼져 있다', async () => {
    renderAt('/admin/company');
    expect(await screen.findByDisplayValue('데모 기업(가상)')).toBeTruthy();
    expect(save().disabled).toBe(true);
    expect(document.querySelector('[data-slot="locale"]')!.textContent).toBe('ko-KR');
    expect(document.querySelector('[data-slot="minor-unit"]')!.textContent).toBe('0');
  });

  it('기업명만 바꾸면 그 필드만 PATCH(If-Match) — 확인 창 없이', async () => {
    const user = userEvent.setup();
    renderAt('/admin/company');
    const box = await screen.findByDisplayValue('데모 기업(가상)');
    await user.clear(box);
    await user.type(box, '새 이름');
    await user.click(save());
    await waitFor(() => expect(calls('PATCH', /company/)).toHaveLength(1));
    const c = calls('PATCH', /company/)[0]!;
    expect(c.body).toEqual({ name: '새 이름' });
    expect(c.headers.get('If-Match')).toBe('"4"');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('기준 통화를 바꾸면 확인 창을 거친다 → 409 BASE_CURRENCY_LOCKED 문구를 창 안에 보이고 입력은 유지', async () => {
    server.mode.companyPatch = 'locked';
    const user = userEvent.setup();
    renderAt('/admin/company');
    const cur = await screen.findByDisplayValue('KRW');
    await user.clear(cur);
    await user.type(cur, 'usd');
    await user.click(save());
    const dlg = await screen.findByRole('dialog', { name: /기업 설정을 변경합니다/ });
    expect(within(dlg).getByText(/KRW에서 USD\(으\)로/)).toBeTruthy();
    expect(calls('PATCH', /company/)).toHaveLength(0);
    await user.click(within(dlg).getByRole('button', { name: '변경하기' }));
    await waitFor(() => expect(calls('PATCH', /company/)).toHaveLength(1));
    expect(calls('PATCH', /company/)[0]!.body).toEqual({ baseCurrency: 'USD' });
    expect(await screen.findByText('영업기회나 견적이 있어 기준 통화를 바꿀 수 없습니다.')).toBeTruthy();
    expect((screen.getByDisplayValue('usd') as HTMLInputElement).value).toBe('usd');
  });

  it('422 INVALID_CHOICE는 시간대 칸 아래, 412는 최신 내용 불러오기', async () => {
    server.mode.companyPatch = 'invalid';
    const user = userEvent.setup();
    renderAt('/admin/company');
    await screen.findByDisplayValue('데모 기업(가상)');
    await user.selectOptions(screen.getByLabelText(/시간대/), 'Asia/Tokyo');
    await user.click(save());
    await user.click(await screen.findByRole('button', { name: '변경하기' }));
    const msg = await screen.findByText('지원하지 않는 시간대입니다.');
    expect(msg.closest('[data-field="timezone"]')).toBeTruthy();

    server.mode.companyPatch = 'conflict';
    await user.click(save());
    await user.click(await screen.findByRole('button', { name: '변경하기' }));
    await user.click(await screen.findByRole('button', { name: '최신 내용 불러오기' }));
    await waitFor(() => expect(calls('GET', /^\/admin\/company$/).length).toBeGreaterThan(1));
    // 입력은 지워지지 않았고, 다시 저장하면 최신 버전(5)으로 보낸다
    expect((screen.getByLabelText(/시간대/) as HTMLSelectElement).value).toBe('Asia/Tokyo');
    server.mode.companyPatch = null;
    await user.click(save());
    await user.click(await screen.findByRole('button', { name: '변경하기' }));
    await waitFor(() => expect(calls('PATCH', /company/).at(-1)!.headers.get('If-Match')).toBe('"5"'));
  });

  it('권한이 없으면 화면 대신 권한 없음', async () => {
    renderAt('/admin/company', { ...ADMIN, permissions: ADMIN.permissions.filter((p) => p !== PERM.adminCompanyManage) });
    expect(await screen.findByText(/권한이 없습니다/)).toBeTruthy();
  });
});

// ------------------------------------------------------------------ 공통 코드

describe('공통 코드', () => {
  const region = () => document.querySelector<HTMLElement>('[data-state-region="code-values"]')!;
  async function open(path = '/admin/codes') {
    const user = userEvent.setup();
    const utils = renderAt(path);
    await waitFor(() => expect(region().querySelectorAll('tr[data-row-id]')).toHaveLength(3));
    return { user, ...utils };
  }

  it('코드 그룹과 값 표(순서·시스템·상태), 그룹 선택은 URL', async () => {
    const { user, router } = await open();
    expect([...region().querySelectorAll('tbody tr')].map((tr) => tr.querySelector('td')!.textContent)).toEqual(['C1 시스템', 'C2', 'C3']);
    await user.click(screen.getByRole('button', { name: /업종/ }));
    await waitFor(() => expect(router.state.location.search).toBe('?set=INDUSTRY'));
    await waitFor(() => expect(region().dataset.state).toBe('empty'));
  });

  it('코드 추가: POST 본문·멱등 키, 순서는 숫자', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: /코드 추가/ }));
    const dlg = await screen.findByRole('dialog', { name: /코드를 추가합니다/ });
    await user.type(within(dlg).getByLabelText(/^코드/), 'NEW');
    await user.type(within(dlg).getByLabelText(/표시명/), '새 코드');
    await user.clear(within(dlg).getByLabelText(/순서/));
    await user.type(within(dlg).getByLabelText(/순서/), '7');
    await user.click(within(dlg).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(calls('POST', /values$/)).toHaveLength(1));
    const c = calls('POST', /values$/)[0]!;
    expect(c.body).toEqual({ code: 'NEW', label: '새 코드', sortOrder: 7, requiresNote: false });
    expect(c.headers.get('Idempotency-Key')).toBeTruthy();
  });

  it('시스템 코드값 편집: 코드·메모 필수가 잠기고, 삭제는 SYSTEM_CODE_PROTECTED 사유로 비활성, 바꾼 필드만 PATCH', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: '코드 편집: 코드 1' }));
    const dlg = await screen.findByRole('dialog', { name: /코드를 수정합니다/ });
    expect((within(dlg).getByLabelText(/^코드/) as HTMLInputElement).disabled).toBe(true);
    expect((within(dlg).getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
    const del = await within(dlg).findByRole('button', { name: '삭제' });
    expect(del.getAttribute('aria-disabled')).toBe('true');
    expect(del.getAttribute('title')).toMatch(/시스템 코드는 삭제하거나/);
    await user.clear(within(dlg).getByLabelText(/표시명/));
    await user.type(within(dlg).getByLabelText(/표시명/), '바뀐 표시명');
    await user.click(within(dlg).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(calls('PATCH', /values\//)).toHaveLength(1));
    expect(calls('PATCH', /values\//)[0]!.body).toEqual({ label: '바뀐 표시명' });
    expect(calls('PATCH', /values\//)[0]!.headers.get('If-Match')).toBe('"1"');
  });

  it('사용 안 함으로 바꾸기: 확인 → 행위 POST', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: '코드 편집: 코드 2' }));
    const dlg = await screen.findByRole('dialog', { name: /코드를 수정합니다/ });
    await user.click(await within(dlg).findByRole('button', { name: '사용 안 함으로 바꾸기' }));
    const confirm = await screen.findByRole('dialog', { name: /사용 안 함으로 바꿉니다/ });
    await user.click(within(confirm).getByRole('button', { name: '사용 안 함으로 바꾸기' }));
    await waitFor(() => expect(calls('POST', /actions\/deactivate$/)).toHaveLength(1));
    expect(calls('POST', /actions\/deactivate$/)[0]!.headers.get('If-Match')).toBe('"1"');
  });

  it('삭제: 확인 창 → DELETE(If-Match) → 목록에서 빠진다', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: '코드 편집: 코드 3' }));
    const dlg = await screen.findByRole('dialog', { name: /코드를 수정합니다/ });
    await user.click(await within(dlg).findByRole('button', { name: '삭제' }));
    const confirm = await screen.findByRole('dialog', { name: /코드를 삭제합니다/ });
    await user.click(within(confirm).getByRole('button', { name: '삭제' }));
    await waitFor(() => expect(calls('DELETE', /values\//)).toHaveLength(1));
    expect(calls('DELETE', /values\//)[0]!.headers.get('If-Match')).toBe('"1"');
    await waitFor(() => expect(region().querySelectorAll('tr[data-row-id]')).toHaveLength(2));
  });

  it('사용 중인 코드는 삭제 버튼이 CODE_IN_USE 사유로 막히고, 서버 409(SYSTEM_CODE_PROTECTED·CODE_IN_USE)는 확인 창 안에 문구로', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: '코드 편집: 코드 2' }));
    const dlg = await screen.findByRole('dialog', { name: /코드를 수정합니다/ });
    const del = await within(dlg).findByRole('button', { name: '삭제' });
    expect(del.getAttribute('title')).toBe('사용 중인 코드는 삭제할 수 없습니다. 대신 사용 안 함으로 바꿔주세요.');
    await user.keyboard('{Escape}');
    // 사이에 버튼이 열려 있던 경합: 서버가 409
    server.mode.usedId = '';
    server.mode.deleteFail = 'CODE_IN_USE';
    await user.click(screen.getByRole('button', { name: '코드 편집: 코드 3' }));
    const dlg2 = await screen.findByRole('dialog', { name: /코드를 수정합니다/ });
    await user.click(await within(dlg2).findByRole('button', { name: '삭제' }));
    const confirm = await screen.findByRole('dialog', { name: /코드를 삭제합니다/ });
    await user.click(within(confirm).getByRole('button', { name: '삭제' }));
    expect(await within(confirm).findByText(/사용 중인 코드는 삭제할 수 없습니다/)).toBeTruthy();
    expect(screen.getByRole('dialog', { name: /코드를 삭제합니다/ })).toBeTruthy();
  });

  it('권한이 없으면 화면 대신 권한 없음', async () => {
    renderAt('/admin/codes', { ...ADMIN, permissions: ADMIN.permissions.filter((p) => p !== PERM.adminCodeManage) });
    expect(await screen.findByText(/권한이 없습니다/)).toBeTruthy();
  });
});

// ------------------------------------------------------------------ 감사 기록

describe('감사 기록', () => {
  const region = () => document.querySelector<HTMLElement>('[data-state-region="audit-list"]')!;
  const lastAudit = () => server.calls.filter((c) => c.path === '/audit-logs').at(-1)!.query;

  it('읽기 전용 표: 열·정렬 -occurredAt·limit, 수정·삭제 버튼 없음', async () => {
    renderAt('/admin/audit-log');
    await waitFor(() => expect(region().querySelectorAll('tr[data-row-id]')).toHaveLength(1));
    const heads = [...region().querySelectorAll('thead th')].map((th) => th.textContent);
    expect(heads).toEqual(['시각', '행위자', '대상', '변경 요약', '사유', '요청 참조']);
    const q = lastAudit();
    expect(q.get('sort')).toBe('-occurredAt');
    expect(q.get('limit')).toBe('50');
    for (const re of [/수정/, /삭제/, /저장/]) expect(within(region()).queryByRole('button', { name: re })).toBeNull();
    expect(screen.queryByRole('button', { name: /신규|등록|추가/ })).toBeNull();
  });

  it('민감 항목은 화면에 풀리지 않는다: 연락처·증빙 키는 ***, 일반 필드는 이전 → 이후', async () => {
    renderAt('/admin/audit-log');
    await waitFor(() => expect(region().querySelectorAll('tr[data-row-id]')).toHaveLength(1));
    const cell = region().querySelector('[data-slot="changes"]')!.textContent!;
    expect(cell).toContain('이름: 가 회사 → 나 회사');
    expect(cell).toContain('업무 이메일: ***');
    expect(cell).not.toContain('example.test');
    expect(cell).not.toContain('원본');
    expect(summarizeChanges({ password: ['a', 'b'], token: 'x' }).masked).toBe(2);
    // 실서버 모양(V9-FE 결합): 역할은 코드 배열 → 이름 나열, 참조 id는 풀어 쓰지 않음, 증빙 참조·입력 해시는 가림, 담당자명(contact_name)은 가리지 않음
    const names = { SALES_REP: '영업 담당자', SALES_MANAGER: '영업 관리자' };
    expect(summarizeChanges({ roles: [['SALES_REP'], ['SALES_REP', 'SALES_MANAGER']] }, { roleNames: names }).text).toBe('역할: 영업 담당자 → 영업 담당자, 영업 관리자');
    expect(summarizeChanges({ roles: [null, ['SALES_REP']], status: [null, 'ACTIVE'] }, { roleNames: names }).text).toBe('역할: 없음 → 영업 담당자, 상태: 없음 → 활성');
    expect(summarizeChanges({ owner_user_id: ['u1', 'u2'], classification_code: [null, '00000000-0000-4000-8000-000000000001'] }).text).toBe('담당자: 변경됨, 분류: 지정');
    expect(summarizeChanges({ base_currency: ['KRW', 'USD'] }).text).toBe('기준 통화: KRW → USD');
    expect(summarizeChanges({ acceptance_evidence_ref: [null, 'x'], acceptance_input_hash: [null, 'y'], contact_name: ['가', '나'] }, { max: 5 })).toEqual({ text: 'acceptance_evidence_ref: ***, acceptance_input_hash: ***, 담당자명: 가 → 나', masked: 2 });
  });

  it('더 보기: nextCursor로 이어 붙이고, 끝나면 버튼이 사라진다', async () => {
    const user = userEvent.setup();
    renderAt('/admin/audit-log');
    await waitFor(() => expect(region().querySelectorAll('tr[data-row-id]')).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: '더 보기' }));
    await waitFor(() => expect(region().querySelectorAll('tr[data-row-id]')).toHaveLength(2));
    expect(lastAudit().get('cursor')).toBe('cur-2');
    expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull();
  });

  it('필터 ↔ URL: 기간(기업 시간대 경계)·대상 종류가 요청과 주소에 오간다, 주소로 열어도 같다', async () => {
    const { router } = renderAt('/admin/audit-log?from=2026-12-01&to=2026-12-03&type=account');
    await waitFor(() => expect(region().querySelectorAll('tr[data-row-id]')).toHaveLength(1));
    const q = lastAudit();
    expect(q.get('occurredAt[gte]')).toBe(zonedDayStartIso('2026-12-01', 'Asia/Seoul'));
    expect(q.get('occurredAt[gte]')).toBe('2026-11-30T15:00:00.000Z');
    expect(q.get('occurredAt[lt]')).toBe(zonedDayStartIso('2026-12-03', 'Asia/Seoul', 1));
    expect(q.get('entityType')).toBe('account');
    fireEvent.change(document.querySelector('[data-filter="from"]')!, { target: { value: '2026-12-02' } });
    await waitFor(() => expect(router.state.location.search).toContain('from=2026-12-02'));
  });

  it('대상 링크는 그 화면을 볼 권한이 있을 때만', async () => {
    const { unmount } = renderAt('/admin/audit-log');
    await waitFor(() => expect(region().querySelectorAll('tr[data-row-id]')).toHaveLength(1));
    expect(within(region()).getByRole('link', { name: '고객사' }).getAttribute('href')).toBe(`/accounts/${ID(60)}`);
    unmount();
    renderAt('/admin/audit-log', { ...ADMIN, permissions: ADMIN.permissions.filter((p) => p !== PERM.accountRead) });
    await waitFor(() => expect(region().querySelectorAll('tr[data-row-id]')).toHaveLength(1));
    expect(within(region()).queryByRole('link', { name: '고객사' })).toBeNull();
  });

  it('요청 참조는 복사 버튼과 함께(없으면 traceId)', async () => {
    const user = userEvent.setup();
    const copy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: copy }, configurable: true });
    renderAt('/admin/audit-log');
    await waitFor(() => expect(region().querySelectorAll('tr[data-row-id]')).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: '요청 참조 복사: req-0001' }));
    expect(copy).toHaveBeenCalledWith('req-0001');
  });

  it('조회 실패는 영역 안 오류 + 다시 시도', async () => {
    server.mode.auditFail = true;
    renderAt('/admin/audit-log');
    await waitFor(() => expect(region().dataset.state).toBe('error'));
  });

  it('권한이 없으면 화면 대신 권한 없음', async () => {
    renderAt('/admin/audit-log', { ...ADMIN, permissions: ADMIN.permissions.filter((p) => p !== PERM.auditRead) });
    expect(await screen.findByText(/권한이 없습니다/)).toBeTruthy();
  });
});

// ------------------------------------------------------------------ 메뉴

describe('권한별 관리 메뉴', () => {
  const labels = (u: CurrentUser) => flattenMenu(visibleMenu(u)).map((l) => l.label);
  it('운영 관리자: 사용자·기업 설정·공통 코드·Audit Log가 보인다', () => {
    const l = labels(ADMIN);
    for (const n of ['사용자', '기업 설정', '공통 코드', 'Audit Log']) expect(l).toContain(n);
  });
  it('영업 담당자: 관리 메뉴가 없다', () => {
    const l = labels(FAKE_USERS.SALES_REP);
    for (const n of ['사용자', '기업 설정', '공통 코드', 'Audit Log']) expect(l).not.toContain(n);
  });
  it('권한 하나만 있으면 그 메뉴만', () => {
    const only = { ...ADMIN, permissions: [PERM.auditRead] };
    expect(labels(only)).toEqual(['Audit Log']);
  });
});
