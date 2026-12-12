// @vitest-environment jsdom
/**
 * V9-FE 사용자·역할 — 목록(조건 ↔ URL)·서랍·등록(필수·12자·409 중복 이메일·비밀번호 비움)·이름 수정·역할 변경(세션 폐기 안내)·
 * 비활성/재활성·availableActions 사유(자기 자신·마지막 관리자)·권한별 버튼. 데이터는 이 파일의 작은 가짜 서버(가상 값만).
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../src/api/query';
import { buildRoutes } from '../src/app/routes';
import { FAKE_USERS } from '../src/auth/fakeUsers';
import { PERM, type CurrentUser } from '../src/auth/user';
import { UserProvider } from '../src/auth/UserContext';
import { json, problem } from './helpers/fakeFetch';

const ADMIN: CurrentUser = FAKE_USERS.ADMIN;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const ROLES = [
  { code: 'ADMIN', name: '운영 관리자' },
  { code: 'SALES_MANAGER', name: '영업 관리자' },
  { code: 'SALES_REP', name: '영업 담당자' },
  { code: 'INTEGRATION_OPERATOR', name: '연동 운영자' },
];
// 테스트 전용 가상 값(실제 비밀번호처럼 보이지 않는 자리 표시 문자열)
const PW_OK = 'x'.repeat(12);
const PW_SHORT = 'y'.repeat(5);

interface U {
  id: string;
  email: string;
  displayName: string;
  status: 'ACTIVE' | 'INACTIVE';
  roles: string[];
  lastLoginAt: string | null;
  createdAt: string;
  deactivatedAt: string | null;
  version: number;
}
const mk = (n: number, over: Partial<U> = {}): U => ({
  id: ID(n),
  email: `user${n}@example.test`,
  displayName: `사용자 ${n}`,
  status: 'ACTIVE',
  roles: ['SALES_REP'],
  lastLoginAt: '2026-12-01T01:30:00Z',
  createdAt: '2026-11-01T00:00:00Z',
  deactivatedAt: null,
  version: 1,
  ...over,
});

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: unknown;
  raw: string | undefined;
}

function fakeServer() {
  // 1번 = 로그인한 관리자 본인, 2번 = 다른 관리자, 3번 = 영업 담당, 4번 = 비활성
  const rows: U[] = [mk(1, { displayName: '본인 관리자', roles: ['ADMIN'] }), mk(2, { displayName: '다른 관리자', roles: ['ADMIN'] }), mk(3), mk(4, { status: 'INACTIVE', deactivatedAt: '2026-12-02T00:00:00Z' })];
  const calls: Call[] = [];
  const mode = { onlyAdmin: false, createConflict: false, listFail: false };
  const actions = (u: U) => {
    const self = u.id === ID(1);
    const last = mode.onlyAdmin && u.roles.includes('ADMIN');
    const guard = (on: boolean) => (self ? 'SELF_CHANGE_FORBIDDEN' : last && on ? 'LAST_ADMIN_REQUIRED' : null);
    const mkA = (action: string, extra: string | null, state: boolean) => ({ action, enabled: !extra && state, reasonCode: extra ?? (state ? null : 'INVALID_STATE_TRANSITION') });
    return [
      mkA('update', null, true),
      mkA('assign-roles', guard(true), true),
      mkA('deactivate', guard(true), u.status === 'ACTIVE'),
      mkA('reactivate', null, u.status === 'INACTIVE'),
    ];
  };
  const out = (u: U) => ({ ...u, availableActions: actions(u) });
  const fetchFake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const raw = typeof init?.body === 'string' ? init.body : undefined;
    const body = raw ? JSON.parse(raw) : undefined;
    const path = url.pathname.replace('/api/v1', '');
    calls.push({ method, path, query: url.searchParams, headers, body, raw });
    if (path === '/admin/roles') return json({ items: ROLES });
    if (path === '/admin/users' && method === 'GET') {
      if (mode.listFail) return problem(500, 'INTERNAL_ERROR');
      const st = url.searchParams.get('status');
      const role = url.searchParams.get('role');
      const q = url.searchParams.get('q')?.toLowerCase();
      let list = rows.filter((u) => (!st || u.status === st) && (!role || u.roles.includes(role)) && (!q || u.displayName.toLowerCase().includes(q) || u.email.includes(q)));
      const sort = url.searchParams.get('sort') ?? 'displayName';
      const key = sort.replace('-', '') as 'displayName' | 'email' | 'createdAt';
      list = [...list].sort((a, b) => (sort.startsWith('-') ? -1 : 1) * a[key].localeCompare(b[key], 'ko'));
      return json({ items: list, page: 1, pageSize: 50, total: list.length });
    }
    if (path === '/admin/users' && method === 'POST') {
      if (mode.createConflict) return problem(409, 'EMAIL_ALREADY_REGISTERED', { detail: '서버 문구: 이미 등록된 이메일' });
      const b = body as { email: string; displayName: string; roles: string[] };
      const created = mk(9, { email: b.email, displayName: b.displayName, roles: b.roles });
      rows.push(created);
      return json(out(created), 201, { ETag: '"1"' });
    }
    const one = /^\/admin\/users\/([^/]+)(\/roles|\/actions\/(deactivate|reactivate))?$/.exec(path);
    if (one) {
      const u = rows.find((r) => r.id === one[1]);
      if (!u) return problem(404, 'NOT_FOUND');
      if (method === 'GET') return json(out(u), 200, { ETag: `"${u.version}"` });
      if (headers.get('If-Match') !== `"${u.version}"`) return problem(412, 'VERSION_CONFLICT', { currentVersion: u.version });
      if (one[3]) {
        if (u.id === ID(1)) return problem(409, 'SELF_CHANGE_FORBIDDEN');
        if (mode.onlyAdmin && u.roles.includes('ADMIN') && one[3] === 'deactivate') return problem(409, 'LAST_ADMIN_REQUIRED');
        u.status = one[3] === 'deactivate' ? 'INACTIVE' : 'ACTIVE';
      } else if (one[2] === '/roles') {
        u.roles = (body as { roles: string[] }).roles;
      } else {
        Object.assign(u, body);
      }
      u.version += 1;
      return json(out(u), 200, { ETag: `"${u.version}"` });
    }
    return problem(404, 'NOT_FOUND');
  }) as typeof fetch;
  return { rows, calls, mode, fetch: fetchFake };
}

let server: ReturnType<typeof fakeServer>;

function renderAt(path: string, user: CurrentUser = ADMIN) {
  vi.stubGlobal('fetch', server.fetch);
  const router = createMemoryRouter(buildRoutes([], [], { auth: false }), { initialEntries: [path] });
  const utils = render(
    <QueryClientProvider client={createQueryClient()}>
      <UserProvider initialUser={user}>
        <RouterProvider router={router} />
      </UserProvider>
    </QueryClientProvider>,
  );
  return { router, ...utils };
}

const region = (name: string) => document.querySelector<HTMLElement>(`[data-state-region="${name}"]`)!;
const rowIds = () => [...document.querySelectorAll<HTMLElement>('tr[data-row-id]')].map((tr) => tr.dataset.rowId!);
const lastList = () => server.calls.filter((c) => c.method === 'GET' && c.path === '/admin/users').at(-1)!.query;
const drawer = () => document.querySelector<HTMLElement>('.c-drawer')!;
const calls = (method: string, re: RegExp) => server.calls.filter((c) => c.method === method && re.test(c.path));

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  sessionStorage.clear();
  server = fakeServer();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('사용자 목록', () => {
  it('기본: 표시명순, 열·건수, 등록 버튼', async () => {
    renderAt('/admin/users');
    await waitFor(() => expect(rowIds()).toHaveLength(4));
    expect(lastList().get('sort')).toBe('displayName');
    expect(lastList().get('page')).toBe('1');
    const heads = [...document.querySelectorAll('.c-gridbody thead th')].map((th) => th.textContent!.replace(/[↑↓↕]/g, '').trim());
    expect(heads).toEqual(['표시명', '이메일', '역할', '상태', '마지막 로그인']);
    expect(region('user-list')).toBeTruthy();
    expect(screen.getByRole('button', { name: /사용자 등록/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /삭제/ })).toBeNull();
    // 역할 이름은 서버 선택지에서
    expect(within(document.querySelector('tr[data-row-id="' + ID(3) + '"]')!).getByText('영업 담당자')).toBeTruthy();
  });

  it('조건 ↔ URL: 상태·역할·검색어·정렬이 URL과 요청에 오간다', async () => {
    const user = userEvent.setup();
    const { router } = renderAt('/admin/users');
    await waitFor(() => expect(rowIds()).toHaveLength(4));
    await user.click(screen.getByRole('radio', { name: '비활성' }));
    await waitFor(() => expect(rowIds()).toEqual([ID(4)]));
    expect(router.state.location.search).toBe('?status=INACTIVE');
    expect(lastList().get('status')).toBe('INACTIVE');
    await user.click(screen.getByRole('radio', { name: '전체' }));
    await waitFor(() => expect(rowIds()).toHaveLength(4));
    await user.type(screen.getByRole('textbox', { name: '사용자 검색' }), 'user3{Enter}');
    await waitFor(() => expect(rowIds()).toEqual([ID(3)]));
    expect(lastList().get('q')).toBe('user3');
    expect(router.state.location.search).toBe('?q=user3');
  });

  it('URL이 원천: 주소의 조건으로 열면 그대로 조회한다', async () => {
    renderAt('/admin/users?status=ACTIVE&role=ADMIN&sort=-createdAt&page=1');
    await waitFor(() => expect(rowIds()).toHaveLength(2));
    const q = lastList();
    expect(q.get('status')).toBe('ACTIVE');
    expect(q.get('role')).toBe('ADMIN');
    expect(q.get('sort')).toBe('-createdAt');
  });

  it('주소에 허용되지 않은 정렬 키가 있으면 서버에 보내지 않고 기본 정렬로(서버는 400 INVALID_SORT)', async () => {
    renderAt('/admin/users?sort=passwordHash');
    await waitFor(() => expect(rowIds()).toHaveLength(4));
    expect(lastList().get('sort')).toBe('displayName');
  });

  it('조회 실패는 영역 안 오류 + 다시 시도', async () => {
    server.mode.listFail = true;
    renderAt('/admin/users');
    await waitFor(() => expect(region('user-list').dataset.state).toBe('error'));
    expect(within(region('user-list')).getByRole('button', { name: '다시 시도' })).toBeTruthy();
  });
});

describe('사용자 등록', () => {
  async function openCreate() {
    const user = userEvent.setup();
    const utils = renderAt('/admin/users');
    await waitFor(() => expect(rowIds()).toHaveLength(4));
    await user.click(screen.getByRole('button', { name: /사용자 등록/ }));
    const dlg = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dlg).getAllByRole('checkbox').length).toBe(4)); // 역할 선택지 도착
    return { user, dlg, ...utils };
  }

  it('필수가 비면 등록 버튼이 막히고 사유가 보인다. 비밀번호 칸은 가려지고 새 비밀번호용이다', async () => {
    const { dlg } = await openCreate();
    const submit = within(dlg).getByRole('button', { name: '등록' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    const pw = within(dlg).getByLabelText(/초기 비밀번호/) as HTMLInputElement;
    expect(pw.type).toBe('password');
    expect(pw.autocomplete).toBe('new-password');
  });

  it('비밀번호 12자 미만이면 칸 아래 안내만 나오고 요청하지 않는다', async () => {
    const { user, dlg } = await openCreate();
    await user.type(within(dlg).getByLabelText(/이메일/), 'new@example.test');
    await user.type(within(dlg).getByLabelText(/표시명/), '새 사용자');
    await user.type(within(dlg).getByLabelText(/초기 비밀번호/), PW_SHORT);
    await user.click(within(dlg).getByRole('checkbox', { name: '영업 담당자' }));
    await user.click(within(dlg).getByRole('button', { name: '등록' }));
    expect(await within(dlg).findByText('비밀번호는 12자 이상이어야 합니다.')).toBeTruthy();
    expect(calls('POST', /^\/admin\/users$/)).toHaveLength(0);
  });

  it('등록 성공: 본문·멱등 키, 서랍으로 이동, 비밀번호는 폼에 남지 않고 콘솔·URL에 찍히지 않는다', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const { user, dlg, router } = await openCreate();
    await user.type(within(dlg).getByLabelText(/이메일/), 'new@example.test');
    await user.type(within(dlg).getByLabelText(/표시명/), '새 사용자');
    await user.type(within(dlg).getByLabelText(/초기 비밀번호/), PW_OK);
    await user.click(within(dlg).getByRole('checkbox', { name: '영업 담당자' }));
    await user.click(within(dlg).getByRole('button', { name: '등록' }));
    await waitFor(() => expect(calls('POST', /^\/admin\/users$/)).toHaveLength(1));
    const c = calls('POST', /^\/admin\/users$/)[0]!;
    expect(c.body).toEqual({ email: 'new@example.test', displayName: '새 사용자', password: PW_OK, roles: ['SALES_REP'] });
    expect(c.headers.get('Idempotency-Key')).toBeTruthy();
    await waitFor(() => expect(router.state.location.search).toBe(`?user=${ID(9)}`));
    expect(screen.queryByRole('dialog', { name: /사용자를 등록합니다/ })).toBeNull();
    // 비밀번호는 URL·저장소·콘솔 어디에도 없다
    expect(router.state.location.search + router.state.location.hash).not.toContain(PW_OK);
    expect(JSON.stringify({ ...localStorage })).not.toContain(PW_OK);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(PW_OK);
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain(PW_OK);
  });

  it('중복 이메일(409 EMAIL_ALREADY_REGISTERED): 이메일 칸 아래 안내, 모달·입력 유지, 비밀번호는 비워진다', async () => {
    server.mode.createConflict = true;
    const { user, dlg } = await openCreate();
    await user.type(within(dlg).getByLabelText(/이메일/), 'dup@example.test');
    await user.type(within(dlg).getByLabelText(/표시명/), '중복 사용자');
    await user.type(within(dlg).getByLabelText(/초기 비밀번호/), PW_OK);
    await user.click(within(dlg).getByRole('checkbox', { name: '영업 담당자' }));
    await user.click(within(dlg).getByRole('button', { name: '등록' }));
    const err = await within(dlg).findByText('이미 등록된 이메일입니다. 다른 이메일을 입력해주세요.');
    expect(err.closest('[data-field="email"]')).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect((within(dlg).getByLabelText(/이메일/) as HTMLInputElement).value).toBe('dup@example.test');
    expect((within(dlg).getByLabelText(/표시명/) as HTMLInputElement).value).toBe('중복 사용자');
    expect((within(dlg).getByLabelText(/초기 비밀번호/) as HTMLInputElement).value).toBe('');
  });
});

describe('사용자 서랍 · 수정 · 역할 · 상태', () => {
  async function openDrawer(id: number, over?: () => void) {
    over?.();
    const user = userEvent.setup();
    const utils = renderAt(`/admin/users?user=${ID(id)}`);
    await waitFor(() => expect(drawer()).toBeTruthy());
    await waitFor(() => expect(within(drawer()).getByText(/@example\.test/)).toBeTruthy());
    return { user, ...utils };
  }

  it('다른 사용자: 이름 수정·역할 변경·비활성 버튼이 켜져 있고 재활성은 없다', async () => {
    await openDrawer(3);
    const d = within(drawer());
    for (const n of ['이름 수정', '역할 변경', '비활성']) expect(d.getByRole('button', { name: n }).getAttribute('aria-disabled')).toBeNull();
    expect(d.queryByRole('button', { name: '재활성' })).toBeNull();
    expect(d.queryByRole('button', { name: /삭제/ })).toBeNull();
  });

  it('자기 자신: 역할 변경·비활성은 비활성 + 사유(SELF_CHANGE_FORBIDDEN 문구), 누르면 아무 일도 없다', async () => {
    const { user } = await openDrawer(1);
    const d = within(drawer());
    const roles = d.getByRole('button', { name: '역할 변경' });
    expect(roles.getAttribute('aria-disabled')).toBe('true');
    expect(roles.getAttribute('title')).toBe('자기 자신의 역할과 상태는 바꿀 수 없습니다. 다른 운영 관리자에게 요청해주세요.');
    await user.click(roles);
    await user.click(d.getByRole('button', { name: '비활성' }));
    expect(screen.queryByRole('dialog', { name: /바꿉니다|변경합니다/ })).toBeNull();
    expect(calls('PUT', /roles/)).toHaveLength(0);
  });

  it('마지막 관리자: 비활성·역할 변경이 LAST_ADMIN_REQUIRED 사유로 막힌다', async () => {
    await openDrawer(2, () => {
      server.mode.onlyAdmin = true;
    });
    const d = within(drawer());
    expect(d.getByRole('button', { name: '비활성' }).getAttribute('title')).toMatch(/마지막 운영 관리자/);
    expect(d.getByRole('button', { name: '역할 변경' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('이름 수정: 바뀐 필드만 PATCH(If-Match), 바꾸지 않으면 저장이 막힌다', async () => {
    const { user } = await openDrawer(3);
    await user.click(within(drawer()).getByRole('button', { name: '이름 수정' }));
    const dlg = await screen.findByRole('dialog', { name: /이름을 수정/ });
    expect((within(dlg).getByRole('button', { name: '저장' }) as HTMLButtonElement).disabled).toBe(true);
    const box = within(dlg).getByLabelText(/표시명/);
    await user.clear(box);
    await user.type(box, '바뀐 이름');
    await user.click(within(dlg).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(calls('PATCH', /users/)).toHaveLength(1));
    const c = calls('PATCH', /users/)[0]!;
    expect(c.body).toEqual({ displayName: '바뀐 이름' });
    expect(c.headers.get('If-Match')).toBe('"1"');
    await waitFor(() => expect(within(drawer()).getByRole('heading', { name: '바뀐 이름' })).toBeTruthy());
  });

  it('역할 변경: 세션 폐기 안내가 창에 있고, PUT은 전체 교체(If-Match)', async () => {
    const { user } = await openDrawer(3);
    await user.click(within(drawer()).getByRole('button', { name: '역할 변경' }));
    const dlg = await screen.findByRole('dialog', { name: /역할을 변경/ });
    expect(within(dlg).getByText('역할을 바꾸면 이 사용자의 로그인 세션이 모두 종료되어 다시 로그인해야 합니다.')).toBeTruthy();
    await waitFor(() => expect(within(dlg).getAllByRole('checkbox').length).toBe(4));
    expect((within(dlg).getByRole('button', { name: '역할 변경' }) as HTMLButtonElement).disabled).toBe(true); // 같은 값
    await user.click(within(dlg).getByRole('checkbox', { name: '영업 관리자' }));
    await user.click(within(dlg).getByRole('button', { name: '역할 변경' }));
    await waitFor(() => expect(calls('PUT', /roles/)).toHaveLength(1));
    const c = calls('PUT', /roles/)[0]!;
    expect(c.body).toEqual({ roles: ['SALES_REP', 'SALES_MANAGER'] });
    expect(c.headers.get('If-Match')).toBe('"1"');
    await waitFor(() => expect(within(drawer()).getByText(/영업 담당자, 영업 관리자/)).toBeTruthy());
  });

  it('비활성: 확인 창(세션 종료 안내) → 행위 POST(If-Match·멱등 키) → 재활성 버튼으로 바뀐다. 이관 안내는 없다', async () => {
    const { user } = await openDrawer(3);
    await user.click(within(drawer()).getByRole('button', { name: '비활성' }));
    const dlg = await screen.findByRole('dialog', { name: /비활성으로 바꿉니다/ });
    expect(within(dlg).getByText(/즉시 로그아웃/)).toBeTruthy();
    expect(dlg.textContent).not.toMatch(/이관/);
    await user.click(within(dlg).getByRole('button', { name: '비활성으로 바꾸기' }));
    await waitFor(() => expect(calls('POST', /deactivate$/)).toHaveLength(1));
    const c = calls('POST', /deactivate$/)[0]!;
    expect(c.headers.get('If-Match')).toBe('"1"');
    expect(c.headers.get('Idempotency-Key')).toBeTruthy();
    await waitFor(() => expect(within(drawer()).getByRole('button', { name: '재활성' })).toBeTruthy());
    expect(within(drawer()).queryByRole('button', { name: '비활성' })).toBeNull();
  });

  it('비활성 사용자: 재활성 버튼만 보인다 → 재활성 요청', async () => {
    const { user } = await openDrawer(4);
    const d = within(drawer());
    expect(d.queryByRole('button', { name: '비활성' })).toBeNull();
    await user.click(d.getByRole('button', { name: '재활성' }));
    await user.click(await screen.findByRole('button', { name: '활성으로 바꾸기' }));
    await waitFor(() => expect(calls('POST', /reactivate$/)).toHaveLength(1));
  });

  it('서버 409(마지막 관리자)도 같은 문구로: 창을 닫고 서랍에 오류', async () => {
    // 버튼은 열려 있는데 서버가 그 사이 마지막 관리자가 됐다고 답하는 경합
    const { user } = await openDrawer(2);
    server.mode.onlyAdmin = true;
    await user.click(within(drawer()).getByRole('button', { name: '비활성' }));
    await user.click(await screen.findByRole('button', { name: '비활성으로 바꾸기' }));
    expect((await screen.findAllByText(/마지막 운영 관리자라 비활성화하거나/)).length).toBeGreaterThan(0);
  });

  it('권한 없는 사용자는 화면 대신 권한 없음', async () => {
    renderAt('/admin/users', { ...ADMIN, permissions: ADMIN.permissions.filter((p) => p !== PERM.adminUserManage) });
    expect(await screen.findByText(/권한이 없습니다/)).toBeTruthy();
    expect(document.querySelector('tr[data-row-id]')).toBeNull();
  });
});
