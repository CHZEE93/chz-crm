// @vitest-environment jsdom
/**
 * FE-04 로그인·세션·권한 메뉴 — 부트스트랩(인증됨·미인증·실패), 역할별 메뉴(문서 권한표에서 만든 `/auth/me` 응답),
 * 로그인 성공·실패·잠금·429, 세션 만료 모달(입력 유지), 로그아웃(캐시 정리).
 * 네트워크는 fetch 대역(백엔드 없음). 실제 백엔드 대조는 tests/live-backend.test.ts(ci.sh live).
 */
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, createQueryClient, setCsrfToken } from '../src/api';
import type { MeOut } from '../src/api/generated';
import { flattenMenu, visibleMenu } from '../src/app/menu';
import { buildRoutes } from '../src/app/routes';
import { AuthProvider } from '../src/auth/AuthProvider';
import { safeReturnPath } from '../src/auth/LoginPage';
import { formatRemaining, loginNotice, LOGIN_TEXT } from '../src/auth/loginForm';
import { initialsOf, sessionFromMe } from '../src/auth/me';
import { accessLevelOf, type RoleKey } from '../src/auth/user';
import { fakeFetch, json, problem, type Recorded } from './helpers/fakeFetch';
import { ROLES, grantsFor } from './helpers/permissionTable';

// ---------------------------------------------------------------- 응답 만들기

const COMPANY = { id: '0192a8f0-0000-7000-8000-000000000001', name: '테스트 기업' };
const NAMES: Record<RoleKey, string> = { SALES_REP: '지은솔', SALES_MANAGER: '한도윤', ADMIN: '서하린', INTEGRATION_OPERATOR: '문재희' };

function meFor(role: RoleKey, csrf = 'csrf-1', userId = `user-${role}`): MeOut {
  return {
    user: { id: userId, email: `${role.toLowerCase()}@example.invalid`, displayName: NAMES[role] },
    company: COMPANY,
    roles: [role],
    permissions: grantsFor(role),
    companySettings: { baseCurrency: 'KRW', currencyMinorUnit: 0, timezone: 'Asia/Seoul', locale: 'ko-KR' },
    stages: [
      { stageKey: 'PROPOSAL', label: '제안', category: 'OPEN', allowsQuoteSend: true, sortOrder: 20 },
      { stageKey: 'PROSPECT', label: '발굴', category: 'OPEN', allowsQuoteSend: false, sortOrder: 10 },
    ],
    csrfToken: csrf,
  };
}

const LABELS: Record<RoleKey, string[]> = {
  SALES_REP: ['홈', '대시보드', 'Lead', '영업기회', '고객사', '담당자', 'Task', '활동 기록', '견적 목록', '상품'],
  SALES_MANAGER: ['홈', '대시보드', 'Lead', '영업기회', '고객사', '담당자', 'Task', '활동 기록', '견적 목록', '승인함', '상품'],
  ADMIN: ['고객사', '담당자', '상품', '사용자', '역할·권한', '기업 설정', '공통 코드', '파이프라인 단계', 'Audit Log'],
  INTEGRATION_OPERATOR: ['상품', 'ERP 연동 요청', 'ERP 매핑 점검'],
};

const LOCK_DETAIL = '로그인 시도가 많아 잠시 잠겼습니다.';
const unauth = (code = 'UNAUTHENTICATED') => problem(401, code, { detail: code === 'SESSION_EXPIRED' ? '세션이 만료되었습니다.' : '인증이 필요합니다.' });

// ---------------------------------------------------------------- 하네스

let qc: QueryClient;

/** 테스트용 화면: 입력칸 + 보호된 요청 버튼(`/probe`). 개발 셸 경로 자리에 끼워 넣는다 */
function ProbeScreen() {
  const [text, setText] = useState('');
  const [result, setResult] = useState('');
  return (
    <div>
      <label>
        메모
        <textarea value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <button
        type="button"
        onClick={() => {
          api.get('/probe').then(
            () => setResult('성공'),
            (e: { code?: string | null }) => setResult(`실패 ${e.code ?? ''}`),
          );
        }}
      >
        요청 보내기
      </button>
      <output>{result}</output>
    </div>
  );
}

const probeRoute: RouteObject = { path: 'probe-screen', Component: ProbeScreen, handle: { title: '프로브' } };

function setup(path: string, handler: (req: Recorded) => Response | Promise<Response>) {
  const f = fakeFetch(handler);
  vi.stubGlobal('fetch', f.fetch);
  qc = createQueryClient();
  const router = createMemoryRouter(buildRoutes([], [probeRoute]), { initialEntries: [path] });
  const utils = render(
    <QueryClientProvider client={qc}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>,
  );
  return { router, calls: f.calls, ...utils };
}

const path = (r: Recorded) => new URL(r.url, 'http://x').pathname;
const nav = () => screen.getByRole('navigation', { name: '주 메뉴' });
const navLabels = () => within(nav()).queryAllByRole('link', { hidden: true }).map((a) => a.getAttribute('aria-label'));
const probeOutput = () => document.querySelector('output')!.textContent;

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  setCsrfToken(null);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function typeLogin(user: ReturnType<typeof userEvent.setup>, email: string, password: string) {
  await user.type(screen.getByLabelText(/이메일/), email);
  await user.type(screen.getByLabelText(/비밀번호/), password);
}

// ---------------------------------------------------------------- 단위

describe('me.ts — /auth/me → 화면용 세션', () => {
  it('권한: FULL 행만 메뉴·화면 권한이 되고, 전체 행은 grants에 남는다(영업 담당자 O + S 두 행)', () => {
    const s = sessionFromMe(meFor('SALES_REP'));
    expect(s.user.permissions).toContain('account.read');
    expect(s.user.grants!.filter((g) => g.permission === 'account.read')).toEqual([
      { permission: 'account.read', scope: 'OWN', accessLevel: 'FULL' },
      { permission: 'account.read', scope: 'COMPANY', accessLevel: 'SUMMARY' },
    ]);
    expect(accessLevelOf(s.user, 'account.read')).toBe('FULL');
    const op = sessionFromMe(meFor('INTEGRATION_OPERATOR'));
    expect(op.user.permissions).not.toContain('account.read'); // 요약(SUMMARY)뿐
    expect(accessLevelOf(op.user, 'account.read')).toBe('SUMMARY');
    expect(accessLevelOf(op.user, 'lead.read')).toBeNull();
  });

  it('기업·설정·단계(sortOrder 순)·CSRF 토큰·이메일을 그대로 싣는다', () => {
    const s = sessionFromMe(meFor('ADMIN', 'tok-9'));
    expect(s.user).toMatchObject({ name: '서하린', initials: '하린', email: 'admin@example.invalid', companyName: '테스트 기업', roles: ['ADMIN'] });
    expect(s.settings).toEqual({ baseCurrency: 'KRW', currencyMinorUnit: 0, timezone: 'Asia/Seoul', locale: 'ko-KR' });
    expect(s.stages.map((x) => x.stageKey)).toEqual(['PROSPECT', 'PROPOSAL']);
    expect(s.csrfToken).toBe('tok-9');
  });

  it('아바타 글자: 한글은 성을 뺀 두 글자, 그 밖은 앞 두 글자', () => {
    expect(initialsOf('지은솔')).toBe('은솔');
    expect(initialsOf('김수')).toBe('김수');
    expect(initialsOf('Kim Lee')).toBe('KI');
    expect(initialsOf('  ')).toBe('?');
  });
});

describe('역할별 메뉴 — 문서 권한표(§3.2)에서 만든 /auth/me 응답', () => {
  for (const role of ROLES) {
    it(`${role}: 메뉴 ${LABELS[role].length}개`, () => {
      const labels = flattenMenu(visibleMenu(sessionFromMe(meFor(role)).user)).map((l) => l.label);
      expect(labels).toEqual(LABELS[role]);
    });
  }
  it('상품 메뉴는 연동 운영자에게도 보인다(읽기 전용, PM 결정)', () => {
    expect(flattenMenu(visibleMenu(sessionFromMe(meFor('INTEGRATION_OPERATOR')).user)).map((l) => l.label)).toContain('상품');
  });
});

describe('로그인 안내 문구', () => {
  const err = (res: Response) => import('../src/api').then(async ({ errorFromResponse }) => errorFromResponse(res, { method: 'POST', url: '/api/v1/auth/login' }));

  it('401은 이유를 구분하지 않는 한 문장', async () => {
    expect(loginNotice(await err(unauth())).message).toBe(LOGIN_TEXT.badCredentials);
  });
  it('429 잠금: 잠금 문구 + 서버가 준 남은 초(수치 20회·1분은 문구에 없다)', async () => {
    const n = loginNotice(await err(problem(429, 'ACCOUNT_LOCKED', { detail: LOCK_DETAIL }, { 'Retry-After': '45' })));
    expect(n).toMatchObject({ kind: 'locked', retryAfterSeconds: 45 });
    expect(n.message).toBe(LOGIN_TEXT.locked);
    expect(LOGIN_TEXT.locked + LOGIN_TEXT.tooManyRequests).not.toMatch(/20회|1분/);
  });
  it('429 IP 제한: 요청이 많습니다', async () => {
    const n = loginNotice(await err(problem(429, 'RATE_LIMITED', { detail: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.' }, { 'Retry-After': '7' })));
    expect(n).toMatchObject({ kind: 'tooManyRequests', retryAfterSeconds: 7, message: '요청이 많습니다. 잠시 후 다시 시도하세요.' });
  });
  it('알 수 없는 429 코드: 깨지지 않고 IP 제한 문구', async () => {
    expect(loginNotice(await err(problem(429, 'SOMETHING_NEW', { detail: 'x' }, { 'Retry-After': '5' })))).toMatchObject({ kind: 'tooManyRequests', retryAfterSeconds: 5 });
  });
  it('Retry-After가 없거나 숫자가 아니면 남은 시간 없음', async () => {
    expect(loginNotice(await err(problem(429, 'ACCOUNT_LOCKED', { detail: LOCK_DETAIL }))).retryAfterSeconds).toBeNull();
    expect(loginNotice(await err(problem(429, 'ACCOUNT_LOCKED', { detail: LOCK_DETAIL }, { 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' }))).retryAfterSeconds).toBeNull();
  });
  it('남은 시간 표기', () => {
    expect(formatRemaining(45)).toBe('45초');
    expect(formatRemaining(60)).toBe('1분');
    expect(formatRemaining(95)).toBe('1분 35초');
    expect(formatRemaining(0)).toBe('0초');
  });
});

describe('로그인 뒤 돌아갈 경로', () => {
  it('앱 안 경로만 받는다', () => {
    expect(safeReturnPath('/accounts?x=1#r=2')).toBe('/accounts?x=1#r=2');
    expect(safeReturnPath('//evil.example')).toBe('/');
    expect(safeReturnPath('/\\evil.example')).toBe('/');
    expect(safeReturnPath('https://evil.example')).toBe('/');
    expect(safeReturnPath('/login')).toBe('/');
    expect(safeReturnPath('/login?x')).toBe('/');
    expect(safeReturnPath(undefined)).toBe('/');
    expect(safeReturnPath(42)).toBe('/');
  });
});

// ---------------------------------------------------------------- 부트스트랩

describe('세션 부트스트랩', () => {
  it('인증됨: /auth/me로 사용자·권한을 받아 셸을 그린다(역할 메뉴·기업명·CSRF)', async () => {
    const { calls } = setup('/accounts', (r) => (path(r) === '/api/v1/auth/me' ? json(meFor('SALES_MANAGER')) : json({})));
    await screen.findByRole('navigation', { name: '주 메뉴' });
    expect(calls[0]).toMatchObject({ method: 'GET', credentials: 'same-origin' });
    expect(path(calls[0]!)).toBe('/api/v1/auth/me');
    expect(navLabels()).toContain('승인함');
    expect(within(nav()).getByText('테스트 기업')).toBeTruthy();
    expect(screen.getByRole('button', { name: /사용자 메뉴: 한도윤/ })).toBeTruthy();
  });

  it('확인하는 동안 로딩 문구, 셸은 아직 없다', async () => {
    let release!: (r: Response) => void;
    setup('/accounts', () => new Promise<Response>((res) => (release = res)));
    expect(screen.getByText('세션을 확인하는 중입니다.')).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
    await act(async () => release(json(meFor('SALES_REP'))));
    await screen.findByRole('navigation', { name: '주 메뉴' });
  });

  it('미인증(401): /login으로 보내고 원래 경로를 넘긴다 — 모달은 뜨지 않는다', async () => {
    const { router } = setup('/opportunities?view=kanban', () => unauth());
    await screen.findByRole('heading', { name: '로그인' });
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.state).toEqual({ from: '/opportunities?view=kanban' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('실패(500): 오류와 다시 시도 — 누르면 다시 받는다', async () => {
    let n = 0;
    // /accounts는 실제 화면(V1-FE)이라 `/auth/me` 밖의 요청(목록 조회)도 온다 — 세션 확인 횟수만 센다
    setup('/accounts', (req) => {
      if (path(req) !== '/api/v1/auth/me') return json({ items: [], page: 1, pageSize: 50, total: 0 });
      return ++n === 1 ? problem(500, 'INTERNAL_ERROR') : json(meFor('SALES_REP'));
    });
    await screen.findByText('서버에 연결하지 못했습니다.');
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    await screen.findByRole('navigation', { name: '주 메뉴' });
    expect(n).toBe(2);
  });

  it('네트워크 오류도 같은 오류 화면', async () => {
    const f = fakeFetch(new Error('offline'));
    vi.stubGlobal('fetch', f.fetch);
    qc = createQueryClient();
    const router = createMemoryRouter(buildRoutes([], []), { initialEntries: ['/'] });
    render(
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </QueryClientProvider>,
    );
    await screen.findByText('서버에 연결하지 못했습니다.');
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeTruthy();
  });

  it('권한이 없는 화면은 서버 판단 전에도 막는다(영업 담당자 → /admin/users)', async () => {
    setup('/admin/users', () => json(meFor('SALES_REP')));
    await screen.findByText('이 화면을 볼 권한이 없습니다.');
  });

  it('홈 권한이 없는 역할(운영 관리자)은 첫 허용 메뉴(고객사)로 간다', async () => {
    const { router } = setup('/', () => json(meFor('ADMIN')));
    await waitFor(() => expect(router.state.location.pathname).toBe('/accounts'));
  });

  it('연동 운영자: 상품 화면이 열린다(읽기 전용 메뉴), 고객사는 막힌다(요약 권한뿐)', async () => {
    setup('/products', () => json(meFor('INTEGRATION_OPERATOR')));
    await screen.findByRole('navigation', { name: '주 메뉴' });
    expect(screen.queryByText('이 화면을 볼 권한이 없습니다.')).toBeNull();
    expect(navLabels()).toContain('상품');
    cleanup();
    setup('/accounts', () => json(meFor('INTEGRATION_OPERATOR')));
    await screen.findByText('이 화면을 볼 권한이 없습니다.');
  });
});

// ---------------------------------------------------------------- 로그인

describe('로그인 화면', () => {
  function loginServer(onLogin: (body: { email: string; password: string }, req: Recorded) => Response) {
    let authed = false;
    return (r: Recorded) => {
      const p = path(r);
      if (p === '/api/v1/auth/me') return authed ? json(meFor('SALES_REP')) : unauth();
      if (p === '/api/v1/auth/login') {
        const res = onLogin(JSON.parse(r.body ?? '{}'), r);
        if (res.ok) authed = true;
        return res;
      }
      return json({});
    };
  }

  it('성공: 이메일·비밀번호를 보내고(멱등 키·If-Match 없음) 원래 가려던 경로로 돌아간다', async () => {
    const user = userEvent.setup();
    const { router, calls } = setup('/accounts', loginServer(() => json(meFor('SALES_REP'))));
    await screen.findByRole('heading', { name: '로그인' });
    await typeLogin(user, 'rep@example.invalid', 'S3cret-pw-for-test');
    await user.click(screen.getByRole('button', { name: '로그인' }));
    await screen.findByRole('navigation', { name: '주 메뉴' });
    expect(router.state.location.pathname).toBe('/accounts');
    const login = calls.find((c) => path(c) === '/api/v1/auth/login')!;
    expect(login.method).toBe('POST');
    expect(JSON.parse(login.body!)).toEqual({ email: 'rep@example.invalid', password: 'S3cret-pw-for-test' });
    expect(login.headers.has('Idempotency-Key')).toBe(false);
    expect(login.headers.has('If-Match')).toBe(false);
    expect(login.credentials).toBe('same-origin');
  });

  it('성공 뒤 상태 변경 요청에 로그인 응답의 CSRF 토큰이 실린다', async () => {
    const user = userEvent.setup();
    const { calls } = setup('/login', loginServer(() => json(meFor('SALES_REP', 'csrf-from-login'))));
    await screen.findByRole('heading', { name: '로그인' });
    await typeLogin(user, 'rep@example.invalid', 'pw-for-test-1');
    await user.click(screen.getByRole('button', { name: '로그인' }));
    await screen.findByRole('navigation', { name: '주 메뉴' });
    await api.post('/calculate', {});
    const post = calls.filter((c) => c.method === 'POST' && path(c) === '/api/v1/calculate').at(-1)!;
    expect(post.headers.get('X-CSRF-Token')).toBe('csrf-from-login');
  });

  it('필수가 비면 로그인 버튼이 비활성이고 이유를 보여 준다', async () => {
    setup('/login', () => unauth());
    await screen.findByRole('heading', { name: '로그인' });
    const btn = screen.getByRole('button', { name: '로그인' }) as HTMLButtonElement;
    // 칸이 등록된 뒤(효과) 필수 검사가 돈다 — 느린 환경에서도 기다린다
    await waitFor(() => expect(btn.disabled).toBe(true));
    expect(document.querySelector('[data-slot="submit-reason"]')!.textContent).toContain('필수 항목(이메일, 비밀번호)');
  });

  it('실패(401): 이유를 밝히지 않는 문구, 이메일은 남고 비밀번호는 비워진다', async () => {
    const user = userEvent.setup();
    setup('/login', loginServer(() => unauth()));
    await screen.findByRole('heading', { name: '로그인' });
    await typeLogin(user, 'rep@example.invalid', 'wrong-password-1');
    await user.click(screen.getByRole('button', { name: '로그인' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('이메일 또는 비밀번호가 올바르지 않습니다.');
    expect((screen.getByLabelText(/이메일/) as HTMLInputElement).value).toBe('rep@example.invalid');
    expect((screen.getByLabelText(/비밀번호/) as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('dialog')).toBeNull(); // 로그인 화면의 401은 세션 만료 모달이 아니다
    expect(document.body.textContent).not.toContain('wrong-password-1');
  });

  it('계정 잠금(429): 잠금 문구 + 서버가 준 남은 시간(문구에 수치 고정 없음)', async () => {
    const user = userEvent.setup();
    setup('/login', loginServer(() => problem(429, 'ACCOUNT_LOCKED', { detail: LOCK_DETAIL }, { 'Retry-After': '45' })));
    await screen.findByRole('heading', { name: '로그인' });
    await typeLogin(user, 'rep@example.invalid', 'pw-for-test-1');
    await user.click(screen.getByRole('button', { name: '로그인' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(LOGIN_TEXT.locked);
    expect(document.querySelector('[data-slot="login-retry"]')!.textContent).toBe('45초 후 다시 시도할 수 있습니다.');
    expect(document.body.textContent).not.toMatch(/20회/);
  });

  it('IP 제한(429): 요청이 많습니다 + 남은 시간', async () => {
    const user = userEvent.setup();
    setup('/login', loginServer(() => problem(429, 'RATE_LIMITED', { detail: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.' }, { 'Retry-After': '30' })));
    await screen.findByRole('heading', { name: '로그인' });
    await typeLogin(user, 'rep@example.invalid', 'pw-for-test-1');
    await user.click(screen.getByRole('button', { name: '로그인' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('요청이 많습니다. 잠시 후 다시 시도하세요.');
    expect(alert.textContent).not.toContain('잠겼습니다');
    expect(document.querySelector('[data-slot="login-retry"]')!.textContent).toBe('30초 후 다시 시도할 수 있습니다.');
  });

  it('남은 시간이 1초마다 줄고 0이 되면 다시 시도할 수 있다는 문구', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setup('/login', loginServer(() => problem(429, 'ACCOUNT_LOCKED', { detail: LOCK_DETAIL }, { 'Retry-After': '3' })));
    await screen.findByRole('heading', { name: '로그인' });
    await typeLogin(user, 'rep@example.invalid', 'pw-for-test-1');
    await user.click(screen.getByRole('button', { name: '로그인' }));
    const retry = () => document.querySelector('[data-slot="login-retry"]')!.textContent;
    await waitFor(() => expect(retry()).toBe('3초 후 다시 시도할 수 있습니다.'));
    await act(async () => void vi.advanceTimersByTime(2000));
    expect(retry()).toBe('1초 후 다시 시도할 수 있습니다.');
    await act(async () => void vi.advanceTimersByTime(1500));
    expect(retry()).toBe(LOGIN_TEXT.retryReady);
  });

  it('네트워크 오류: 입력을 유지하고 다시 시도할 수 있다', async () => {
    const user = userEvent.setup();
    let fail = true;
    setup('/login', (r) => {
      const p = path(r);
      if (p === '/api/v1/auth/me') return unauth();
      if (fail) {
        fail = false;
        throw new TypeError('network down');
      }
      return json(meFor('SALES_REP'));
    });
    await screen.findByRole('heading', { name: '로그인' });
    await typeLogin(user, 'rep@example.invalid', 'pw-for-test-1');
    await user.click(screen.getByRole('button', { name: '로그인' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('서버에 연결하지 못했습니다');
    await user.click(within(alert).getByRole('button', { name: '다시 시도' }));
    await screen.findByRole('navigation', { name: '주 메뉴' });
  });

  it('이미 로그인한 채 /login을 열면 홈으로 보낸다', async () => {
    const { router } = setup('/login', () => json(meFor('SALES_REP')));
    await screen.findByRole('navigation', { name: '주 메뉴' });
    expect(router.state.location.pathname).toBe('/');
  });
});

// ---------------------------------------------------------------- 세션 만료

describe('세션 만료 → 로그인 모달 → 입력 유지', () => {
  function expiringServer() {
    let valid = true;
    let csrf = 'csrf-1';
    const probeCalls: Recorded[] = [];
    const handler = (r: Recorded) => {
      const p = path(r);
      if (p === '/api/v1/auth/me') return json(meFor('SALES_REP', csrf));
      if (p === '/api/v1/auth/login') {
        valid = true;
        csrf = 'csrf-2';
        const body = JSON.parse(r.body ?? '{}') as { email: string };
        return json({ ...meFor('SALES_REP', csrf), user: { ...meFor('SALES_REP').user, id: body.email.startsWith('other') ? 'user-other' : 'user-SALES_REP', email: body.email } });
      }
      if (p === '/api/v1/probe') {
        probeCalls.push(r);
        return valid ? json({}) : unauth('SESSION_EXPIRED');
      }
      return json({});
    };
    return { handler, expire: () => (valid = false), probeCalls, csrf: () => csrf };
  }

  async function openProbe(srv = expiringServer()) {
    const ctx = setup('/probe-screen', srv.handler);
    const memo = (await screen.findByLabelText('메모')) as HTMLTextAreaElement;
    return { ...ctx, srv, memo };
  }

  it('401을 받으면 현재 화면 위에 로그인 모달, 화면·입력·경로는 그대로', async () => {
    const user = userEvent.setup();
    const { srv, memo, router } = await openProbe();
    await user.type(memo, '고객과 통화한 내용 초안');
    srv.expire();
    await user.click(screen.getByRole('button', { name: '요청 보내기' }));
    const dialog = await screen.findByRole('dialog', { name: '로그인이 필요합니다. 다시 로그인해주세요.' });
    expect(router.state.location.pathname).toBe('/probe-screen');
    expect(memo.value).toBe('고객과 통화한 내용 초안');
    expect(screen.getByRole('navigation', { name: '주 메뉴' })).toBeTruthy(); // 셸도 그대로
    expect(within(dialog).getByLabelText(/이메일/)).toHaveProperty('value', 'sales_rep@example.invalid');
    // 초점은 비밀번호 칸(이메일은 채워져 있다)
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByLabelText(/비밀번호/)));
    expect(probeOutput()).toBe('실패 SESSION_EXPIRED');
  });

  it('다시 로그인하면 모달이 내려가고 입력이 남으며, 원 요청은 자동 재전송되지 않고 CSRF 토큰이 갱신된다', async () => {
    const user = userEvent.setup();
    const { srv, memo, router, calls } = await openProbe();
    await user.type(memo, '입력 중이던 내용');
    srv.expire();
    await user.click(screen.getByRole('button', { name: '요청 보내기' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/비밀번호/), 'pw-for-test-1');
    await user.click(within(dialog).getByRole('button', { name: '로그인' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(memo.value).toBe('입력 중이던 내용');
    expect(router.state.location.pathname).toBe('/probe-screen');
    expect(srv.probeCalls).toHaveLength(1); // 자동 재전송 없음
    // 새 CSRF 토큰으로 다음 변경 요청
    await api.post('/calculate', {});
    const post = calls.filter((c) => c.method === 'POST' && path(c) === '/api/v1/calculate').at(-1)!;
    expect(post.headers.get('X-CSRF-Token')).toBe('csrf-2');
    // 사용자가 다시 실행하면 성공
    await user.click(screen.getByRole('button', { name: '요청 보내기' }));
    await waitFor(() => expect(probeOutput()).toBe('성공'));
    expect(srv.probeCalls).toHaveLength(2);
  });

  it('모달에서 비밀번호가 틀리면 모달이 남고 안내가 보인다', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    const srv = expiringServer();
    const handler = (r: Recorded) => (path(r) === '/api/v1/auth/login' && ++attempts === 1 ? unauth() : srv.handler(r));
    const { memo } = await openProbe({ ...srv, handler });
    srv.expire();
    await user.type(memo, 'x');
    await user.click(screen.getByRole('button', { name: '요청 보내기' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/비밀번호/), 'wrong-pw-123');
    await user.click(within(dialog).getByRole('button', { name: '로그인' }));
    await within(dialog).findByText('이메일 또는 비밀번호가 올바르지 않습니다.');
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(memo.value).toBe('x');
  });

  it('Esc로 닫히지 않는다 — 나가려면 `로그인 화면으로`(원래 경로를 넘긴다)', async () => {
    const user = userEvent.setup();
    const { srv, router } = await openProbe();
    srv.expire();
    await user.click(screen.getByRole('button', { name: '요청 보내기' }));
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '로그인 화면으로' }));
    await screen.findByRole('heading', { name: '로그인' });
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.state).toEqual({ from: '/probe-screen' });
  });

  it('다른 사용자로 다시 로그인하면 이전 사용자의 캐시를 비우고 홈으로 보낸다', async () => {
    const user = userEvent.setup();
    const { srv, memo, router } = await openProbe();
    qc.setQueryData(['accounts', 'list', []], { data: 'A의 데이터' });
    srv.expire();
    await user.type(memo, '내용');
    await user.click(screen.getByRole('button', { name: '요청 보내기' }));
    const dialog = await screen.findByRole('dialog');
    const email = within(dialog).getByLabelText(/이메일/);
    await user.clear(email);
    await user.type(email, 'other@example.invalid');
    await user.type(within(dialog).getByLabelText(/비밀번호/), 'pw-for-test-1');
    await user.click(within(dialog).getByRole('button', { name: '로그인' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(qc.getQueryCache().getAll()).toHaveLength(0);
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('인증 전(부트스트랩) 401은 모달을 띄우지 않는다', async () => {
    setup('/probe-screen', () => unauth());
    await screen.findByRole('heading', { name: '로그인' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

// ---------------------------------------------------------------- 로그아웃

describe('로그아웃', () => {
  function server(logout: () => Response = () => new Response(null, { status: 204 })) {
    return (r: Recorded) => {
      const p = path(r);
      if (p === '/api/v1/auth/me') return json(meFor('SALES_MANAGER', 'csrf-1'));
      if (p === '/api/v1/auth/logout') return logout();
      return json({});
    };
  }

  it('내비의 로그아웃: 서버 세션 종료(CSRF 토큰 포함) → TanStack Query 캐시 정리 → /login(되돌아갈 경로 없음)', async () => {
    const user = userEvent.setup();
    const { router, calls } = setup('/accounts', server());
    await screen.findByRole('navigation', { name: '주 메뉴' });
    qc.setQueryData(['accounts', 'list', []], { data: '이전 사용자 데이터' });
    expect(qc.getQueryCache().getAll().length).toBeGreaterThan(0);
    await user.click(within(nav()).getByRole('button', { name: '로그아웃' }));
    await screen.findByRole('heading', { name: '로그인' });
    const out = calls.find((c) => path(c) === '/api/v1/auth/logout')!;
    expect(out.method).toBe('POST');
    expect(out.headers.get('X-CSRF-Token')).toBe('csrf-1');
    expect(qc.getQueryCache().getAll()).toHaveLength(0);
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.state).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
    // 이후 요청에 이전 토큰이 남지 않는다
    await api.post('/calculate', {}).catch(() => {});
    expect(calls.filter((c) => path(c) === '/api/v1/calculate').at(-1)!.headers.has('X-CSRF-Token')).toBe(false);
  });

  it('아바타 메뉴의 로그아웃도 같다', async () => {
    const user = userEvent.setup();
    const { router, calls } = setup('/accounts', server());
    await screen.findByRole('navigation', { name: '주 메뉴' });
    await user.click(screen.getByRole('button', { name: /사용자 메뉴/ }));
    await user.click(within(screen.getByRole('dialog', { name: '사용자 메뉴' })).getByRole('button', { name: '로그아웃' }));
    await screen.findByRole('heading', { name: '로그인' });
    expect(calls.some((c) => path(c) === '/api/v1/auth/logout')).toBe(true);
    expect(router.state.location.pathname).toBe('/login');
  });

  it('서버 요청이 실패해도(만료·네트워크) 이 브라우저의 상태는 정리된다 — 만료 모달은 뜨지 않는다', async () => {
    const user = userEvent.setup();
    setup('/accounts', server(() => unauth('SESSION_EXPIRED')));
    await screen.findByRole('navigation', { name: '주 메뉴' });
    qc.setQueryData(['accounts', 'list', []], { data: 'x' });
    await user.click(within(nav()).getByRole('button', { name: '로그아웃' }));
    await screen.findByRole('heading', { name: '로그인' });
    expect(qc.getQueryCache().getAll()).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('로그아웃 뒤 다시 로그인하면 이전 사용자의 마지막 화면이 아니라 홈으로 간다', async () => {
    const user = userEvent.setup();
    let authed = true;
    const { router } = setup('/admin/users', (r) => {
      const p = path(r);
      if (p === '/api/v1/auth/me') return authed ? json(meFor('ADMIN')) : unauth();
      if (p === '/api/v1/auth/logout') {
        authed = false;
        return new Response(null, { status: 204 });
      }
      if (p === '/api/v1/auth/login') {
        authed = true;
        return json(meFor('SALES_REP'));
      }
      return json({});
    });
    await screen.findByRole('navigation', { name: '주 메뉴' });
    await user.click(within(nav()).getByRole('button', { name: '로그아웃' }));
    await screen.findByRole('heading', { name: '로그인' });
    await typeLogin(user, 'rep@example.invalid', 'pw-for-test-1');
    await user.click(screen.getByRole('button', { name: '로그인' }));
    await screen.findByRole('navigation', { name: '주 메뉴' });
    expect(router.state.location.pathname).toBe('/');
  });
});

// ---------------------------------------------------------------- 개발 전용 전환 장치

describe('가짜 사용자 전환은 실제 세션 아래에 없다', () => {
  it('실제 세션(AuthProvider·/auth/me)에서는 전환 컨트롤이 없고 사용자·메뉴는 /auth/me 값 그대로다', async () => {
    const user = userEvent.setup();
    setup('/accounts', () => json(meFor('SALES_REP')));
    await screen.findByRole('navigation', { name: '주 메뉴' });
    const before = navLabels();
    await user.click(screen.getByRole('button', { name: /사용자 메뉴/ }));
    expect(screen.queryByLabelText('개발용 · 가짜 사용자')).toBeNull();
    expect(screen.getByText('다른 역할로 보려면 로그아웃 후 해당 계정으로 로그인하세요.')).toBeTruthy();
    expect(navLabels()).toEqual(before);
    expect(within(nav()).queryByRole('button', { name: '관리' })).toBeNull();
  });
});
