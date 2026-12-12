// @vitest-environment jsdom
/**
 * FE-03a 앱 셸·라우팅 — 라우트 등록, 권한에 따른 메뉴 숨김, 없는 경로·권한 없음·렌더링 오류 화면, 내비 aria-current.
 */
import { resetThemeState } from '../src/theme/theme';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, data, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MENU, activeMenuKey, flattenMenu, visibleMenu } from '../src/app/menu';
import { DEV_ROUTES, ScreenErrorBoundary, buildRoutes } from '../src/app/routes';
import { SCREENS } from '../src/app/screens';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '../src/api/client';
import { createQueryClient } from '../src/api/query';
import { ApiProvider } from '../src/customer/api';
import { UserProvider } from '../src/auth/UserContext';
import { FAKE_USERS } from '../src/auth/fakeUsers';
import { PERM, type CurrentUser } from '../src/auth/user';
import { MSG } from '../src/pages/states';
import { AppShell } from '../src/shell/AppShell';
import { RecordNav } from '../src/shell/Crumbs';

const ALL: CurrentUser = { ...FAKE_USERS.SALES_MANAGER, id: 'all', permissions: Object.values(PERM) };

const PENDING_API = createApiClient({ fetch: () => new Promise<Response>(() => {}) });

function renderAt(path: string, user: CurrentUser = ALL, routes: RouteObject[] = buildRoutes([], undefined, { auth: false })) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const utils = render(
    <QueryClientProvider client={createQueryClient()}>
      <ApiProvider value={PENDING_API}>
        <UserProvider initialUser={user}>
          <RouterProvider router={router} />
        </UserProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
  return { router, ...utils };
}

const nav = () => screen.getByRole('navigation', { name: '주 메뉴' });
const pageRegion = () => document.querySelector<HTMLElement>('[data-state-region="page"]')!;
const h1 = () => screen.getByRole('heading', { level: 1 });

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  document.documentElement.removeAttribute('data-theme');
  window.localStorage.clear();
  resetThemeState();
});
afterEach(() => cleanup());

// ui-sitemap §4 (로그인 제외, :id는 예시 값). 문서가 바뀌면 여기와 screens.ts를 함께 고친다.
const SITEMAP: [string, string][] = [
  ['/', '홈'],
  ['/dashboard', '대시보드'],
  ['/leads', 'Lead'],
  ['/leads/L-1', 'Lead'],
  ['/opportunities?view=kanban', '영업기회'],
  ['/opportunities/O-1', '영업기회'],
  ['/accounts', '고객사'],
  ['/accounts/A-1', '고객사'],
  ['/contacts', '담당자'],
  ['/contacts/C-1', '담당자'],
  ['/tasks', 'Task'],
  ['/activities', '활동 기록'],
  ['/quotes', '견적'],
  ['/quotes/Q-1?rev=2', '견적'],
  ['/quotes/approvals', '견적 승인함'],
  ['/products', '상품'],
  ['/products/00000000-0000-4000-8000-000000000001', '상품'],
  ['/admin/users', '사용자'],
  ['/admin/roles', '역할·권한'],
  ['/admin/company', '기업 설정'],
  ['/admin/codes', '공통 코드'],
  ['/admin/pipeline', '파이프라인 단계'],
  ['/admin/integrations', 'ERP 연동 요청'],
  ['/admin/erp-mapping', 'ERP 매핑 점검'],
  ['/admin/audit-log', 'Audit Log'],
  ['/settings', '개인 환경설정'],
];

describe('라우트 등록 (ui-sitemap §4)', () => {
  it('screens.ts가 사이트맵 경로 수와 같다', () => {
    const patterns = new Set(SCREENS.map((s) => s.path));
    expect(patterns.size).toBe(SCREENS.length);
    expect(SCREENS.length).toBe(SITEMAP.length);
  });

  // 고객사·담당자(V1-FE)·상품(V5-FE)은 실제 화면이다 — 자리 표시가 아니라 tests/customer-*.test.tsx·catalog.test.tsx가 다룬다
  // 영업기회(V3-FE)·Lead(V2-FE)도 실제 화면 — tests/opportunity-*.test.tsx·lead-*.test.tsx가 다룬다
  // Task(V4-FE-b)도 실제 화면 — tests/task-*.test.tsx가 다룬다
  // 견적(V6-FE-a)의 목록·문서 화면과 승인함(V6-FE-b)도 실제 화면 — tests/quotation-*.test.tsx · approval-inbox.test.tsx
  const REAL = new Set(['/quotes', '/quotes/Q-1?rev=2', '/quotes/approvals', '/tasks', '/accounts', '/accounts/A-1', '/contacts', '/contacts/C-1', '/opportunities?view=kanban', '/opportunities/O-1', '/leads', '/leads/L-1', '/activities', '/dashboard', '/admin/integrations', '/admin/users', '/admin/company', '/admin/codes', '/admin/audit-log']);
  it.each(SITEMAP.filter(([p]) => p !== '/settings' && !REAL.has(p) && !p.startsWith('/products')))('%s → 셸 안에 제목 "%s" + 준비 중 자리 표시', (path, title) => {
    renderAt(path);
    expect(h1().textContent).toBe(title);
    // 셸에는 토스트 라이브 영역(role=status, data-state-region="toast")도 늘 있다(FE-03c) — 화면 영역으로 찾는다
    const region = pageRegion();
    expect(region.getAttribute('role')).toBe('status');
    expect(region.getAttribute('data-state')).toBe('empty');
    expect(region.textContent).toContain(MSG.preparing);
    expect(nav()).toBeTruthy();
  });

  it('상세 경로는 경로 값을 받는다(/quotes/:lineageId?rev=n — 검색 파라미터는 유지)', () => {
    // 견적 문서 화면(V6-FE-a)은 실제 화면 — 경로 값은 브레드크럼 현재 항목으로 보이고, 검색 파라미터(개정 선택)는 유지된다
    const { router } = renderAt('/quotes/Q-7?rev=3');
    expect(screen.getByRole('navigation', { name: '위치' }).textContent).toContain('Q-7');
    expect(router.state.location.search).toBe('?rev=3');
  });

  it('/dev/check는 개발 전용 경로 목록(DEV_ROUTES)에만 있다 — 빼고 만들면 없는 경로', () => {
    expect(DEV_ROUTES.map((r) => r.path)).toEqual(['/dev/check']);
    renderAt('/dev/check', ALL, buildRoutes([], undefined, { auth: false }));
    expect(screen.getByRole('alert').textContent).toContain(MSG.notFound);
  });

  it('메뉴의 고객(고객사·담당자)과 상품은 자리 표시가 아니라 실제 화면에 연결된다(V1-FE·V5-FE 병합)', () => {
    const links = flattenMenu(visibleMenu(ALL)).filter((l) => ['/accounts', '/contacts', '/products'].includes(l.to));
    expect(links.map((l) => l.to)).toEqual(['/accounts', '/contacts', '/products']);
    for (const l of links) {
      renderAt(l.to);
      expect(document.querySelector('[data-state-region="page"]')?.textContent ?? '').not.toContain(MSG.preparing);
      expect(document.querySelector('.c-gridcard')).toBeTruthy(); // 목록 화면(FE-03c 목록 뷰)
      cleanup();
    }
  });

  it('상단바: 화면별 아웃라인 버튼 자리가 없다(FE-03d — 목록 머리 주 버튼과 겹쳤다), 통합 검색·알림은 그대로', () => {
    renderAt('/accounts');
    // 고객사 목록(V1-FE)은 실제 화면이라 목록 머리 주 버튼 `＋ 신규 고객사`가 있다 — 상단바에는 없어야 한다
    expect(screen.getByRole('button', { name: /신규 고객사/ }).closest('.p-top')).toBeNull();
    expect(document.querySelector('.p-top .p-btn')).toBeNull();
    expect(document.querySelector('[data-slot="page-action"]')).toBeNull();
    cleanup();
    renderAt('/settings');
    expect(document.querySelector('[data-slot="page-action"]')).toBeNull();
    expect(screen.getByRole('textbox', { name: '통합 검색' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '알림' })).toBeTruthy();
  });
});

describe('역할별 메뉴 (ui-sitemap §2.3, 가짜 사용자)', () => {
  const labels = (u: CurrentUser) => flattenMenu(visibleMenu(u)).map((l) => l.label);

  it('영업 담당자: 영업 메뉴 + 상품, 승인함·관리 없음', () => {
    expect(labels(FAKE_USERS.SALES_REP)).toEqual(['홈', '대시보드', 'Lead', '영업기회', '고객사', '담당자', 'Task', '활동 기록', '견적 목록', '상품']);
  });
  it('영업 관리자: 승인함이 더해진다', () => {
    expect(labels(FAKE_USERS.SALES_MANAGER)).toContain('승인함');
    expect(labels(FAKE_USERS.SALES_MANAGER)).not.toContain('사용자');
  });
  it('운영 관리자: 고객·상품·관리(연동 제외), 홈·Lead·기회·활동·견적 없음', () => {
    expect(labels(FAKE_USERS.ADMIN)).toEqual([
      '고객사',
      '담당자',
      '상품',
      '사용자',
      '역할·권한',
      '기업 설정',
      '공통 코드',
      '파이프라인 단계',
      'Audit Log',
    ]);
  });
  it('연동 운영자: 상품(읽기 전용, PM 결정) + ERP 연동 요청·매핑 점검만', () => {
    expect(labels(FAKE_USERS.INTEGRATION_OPERATOR)).toEqual(['상품', 'ERP 연동 요청', 'ERP 매핑 점검']);
  });
  it('보이는 하위 항목이 없는 묶음은 통째로 숨긴다', () => {
    const groups = visibleMenu(FAKE_USERS.INTEGRATION_OPERATOR).map((e) => e.label);
    expect(groups).toEqual(['상품', '관리']);
    // 고객 묶음(고객사·담당자)은 요약(SUMMARY) 권한뿐이라 목록 메뉴가 없다 → 묶음째 숨김
    expect(groups).not.toContain('고객');
  });

  it('렌더링된 내비에서도 권한 없는 메뉴가 없다', () => {
    renderAt('/accounts', FAKE_USERS.SALES_REP);
    const n = within(nav());
    expect(n.queryByRole('button', { name: '관리' })).toBeNull();
    expect(n.queryByRole('link', { name: '승인함' })).toBeNull();
    expect(n.getByRole('link', { name: '고객사' })).toBeTruthy();
  });

  it('권한 없는 화면에 직접 들어오면 "이 화면을 볼 권한이 없습니다."', () => {
    renderAt('/admin/users', FAKE_USERS.SALES_REP);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(MSG.forbidden);
    expect(alert.getAttribute('data-error')).toBe('forbidden');
    expect(nav()).toBeTruthy();
  });

  it('홈 권한이 없으면 볼 수 있는 첫 메뉴로 보낸다(운영 관리자 → 고객사)', async () => {
    const { router } = renderAt('/', FAKE_USERS.ADMIN);
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/accounts'));
  });

  it('개발용 가짜 사용자 전환(아바타 메뉴)으로 메뉴가 바뀐다', () => {
    renderAt('/settings', FAKE_USERS.SALES_REP);
    fireEvent.click(screen.getByRole('button', { name: /사용자 메뉴/ }));
    fireEvent.change(screen.getByLabelText('개발용 · 가짜 사용자'), { target: { value: 'INTEGRATION_OPERATOR' } });
    expect(within(nav()).queryByRole('link', { name: '홈' })).toBeNull();
    expect(within(nav()).getByRole('link', { name: '상품' })).toBeTruthy();
    expect(within(nav()).getByRole('button', { name: '관리' })).toBeTruthy();
  });
});

describe('없는 경로·없는 대상 (screen-spec §10)', () => {
  it('없는 경로 → 찾을 수 없습니다 + 목록으로(셸 유지)', () => {
    renderAt('/no-such-page');
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(MSG.notFound);
    expect(within(alert).getByRole('link', { name: '목록으로' }).getAttribute('href')).toBe('/');
    expect(nav()).toBeTruthy();
    expect(h1().textContent).toBe('찾을 수 없음');
  });

  it('목록 아래의 없는 경로 → 그 목록으로', () => {
    renderAt('/leads/L-1/extra');
    expect(within(screen.getByRole('alert')).getByRole('link', { name: '목록으로' }).getAttribute('href')).toBe('/leads');
  });

  it('서버 404(없는 대상·범위 밖)도 같은 화면 + 요청 참조', async () => {
    const routes: RouteObject[] = [
      {
        path: '/',
        Component: AppShell,
        children: [
          {
            ErrorBoundary: ScreenErrorBoundary,
            children: [
              {
                path: 'accounts/:id',
                handle: { title: '고객사', screen: SCREENS.find((s) => s.path === 'accounts/:id') },
                loader: () => {
                  throw data({ code: 'NOT_FOUND', traceId: 'trace-abc' }, { status: 404 });
                },
                Component: () => null,
              },
            ],
          },
        ],
      },
    ];
    renderAt('/accounts/A-404', ALL, routes);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(MSG.notFound);
    expect(alert.textContent).toContain('trace-abc');
    expect(within(alert).getByRole('link', { name: '목록으로' }).getAttribute('href')).toBe('/accounts');
  });

  it('화면 렌더링 오류 → 셸은 그대로, 본문만 안내', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const Boom = () => {
      throw new Error('boom');
    };
    const routes: RouteObject[] = [
      {
        path: '/',
        Component: AppShell,
        children: [{ ErrorBoundary: ScreenErrorBoundary, children: [{ path: 'boom', Component: Boom, handle: { title: '오류 시험' } }] }],
      },
    ];
    renderAt('/boom', ALL, routes);
    const alert = screen.getByRole('alert');
    expect(alert.getAttribute('data-error')).toBe('render');
    expect(alert.textContent).toContain(MSG.renderError);
    expect(nav()).toBeTruthy();
    expect(h1().textContent).toBe('오류 시험');
    spy.mockRestore();
  });
});

describe('내비 활성 표시·키보드', () => {
  it('현재 화면의 메뉴 하나만 aria-current="page", 그 묶음은 펼쳐진다', () => {
    renderAt('/accounts/A-1');
    const n = within(nav());
    const current = nav().querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(n.getByRole('link', { name: '고객사' }).getAttribute('aria-current')).toBe('page');
    expect(n.getByRole('link', { name: '담당자' }).getAttribute('aria-current')).toBeNull();
    expect(n.getByRole('button', { name: '고객' }).getAttribute('aria-expanded')).toBe('true');
    expect(n.getByRole('button', { name: '견적' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('가장 길게 맞는 메뉴가 활성: /quotes/approvals → 승인함, /quotes/Q-1 → 견적 목록, / 는 정확히 일치할 때만', () => {
    expect(activeMenuKey('/quotes/approvals', MENU)).toBe('/quotes/approvals');
    expect(activeMenuKey('/quotes/Q-1', MENU)).toBe('/quotes');
    expect(activeMenuKey('/', MENU)).toBe('/');
    expect(activeMenuKey('/nope', MENU)).toBeUndefined();
  });

  it('메뉴를 누르면 이동하고 aria-current가 옮겨 간다', () => {
    const { router } = renderAt('/');
    fireEvent.click(within(nav()).getByRole('link', { name: 'Lead' }));
    expect(router.state.location.pathname).toBe('/leads');
    expect(within(nav()).getByRole('link', { name: 'Lead' }).getAttribute('aria-current')).toBe('page');
    expect(within(nav()).getByRole('link', { name: '홈' }).getAttribute('aria-current')).toBeNull();
  });

  it('키보드: Tab으로 내비 항목을 차례로 지나고, Enter로 하위 메뉴를 펼친다', async () => {
    const user = userEvent.setup();
    renderAt('/');
    await user.tab();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('홈');
    await user.tab();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('대시보드');
    await user.tab();
    await user.tab();
    await user.tab();
    const group = document.activeElement as HTMLElement;
    expect(group.getAttribute('aria-label')).toBe('고객');
    expect(group.getAttribute('aria-expanded')).toBe('false');
    await user.keyboard('{Enter}');
    expect(group.getAttribute('aria-expanded')).toBe('true');
    await user.tab();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('고객사');
  });

  it('하위 항목에서 Esc → 묶음이 접히고 초점은 펼침 버튼으로', () => {
    renderAt('/accounts');
    const link = within(nav()).getByRole('link', { name: '고객사' });
    link.focus();
    fireEvent.keyDown(link, { key: 'Escape' });
    const toggle = within(nav()).getByRole('button', { name: '고객' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
  });

  it('메뉴 접기 버튼이 셸에 접힘 클래스를 준다', () => {
    renderAt('/');
    fireEvent.click(screen.getByRole('button', { name: '메뉴 접기' }));
    expect(screen.getByTestId('app-shell').className).toContain('c-nav-collapsed');
    expect(screen.getByRole('button', { name: '메뉴 펼치기' }).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('브레드크럼 + 이전·다음 자리 (FE-03a2, 2차 목업 c-crumb/c-recnav)', () => {
  const crumbNav = () => screen.queryByRole('navigation', { name: '위치' });

  it('상세 경로: 본문 맨 위에 목록 링크 › 현재 항목(aria-current=page)', () => {
    renderAt('/quotes/Q-0412'); // 견적 문서 화면의 불러오는 중 틀(DetailLoadFrame) — 레코드 헤더 첫 줄이 같은 구조다
    const n = crumbNav()!;
    expect(n.className).toBe('c-crumb');
    const link = within(n).getByRole('link', { name: '견적' });
    expect(link.getAttribute('href')).toBe('/quotes');
    const current = n.querySelector('[aria-current="page"]')!;
    expect(current.textContent).toBe('Q-0412');
    expect(n.textContent).toBe('견적›Q-0412');
    // FE-03c: 줄은 레코드 헤더 첫 줄(.c-rec > .c-rh.c-first)이다 — 본문의 첫 내용이고, 그 아래 화면 자리 표시가 온다.
    // 헤더가 첫 줄뿐이라 c-last도 붙는다. FE-03a2의 임시 흰 바탕(.p-body > .c-crumbrow)은 더 이상 맞지 않는다.
    const body = document.querySelector('main.p-body')!;
    const header = body.firstElementChild!.firstElementChild!;
    expect(header.className).toBe('c-rec');
    const row = header.firstElementChild!;
    expect(row.getAttribute('data-slot')).toBe('crumbs');
    expect(row.className).toBe('c-rh c-first c-last c-crumbrow');
    expect(row.parentElement?.parentElement?.parentElement).toBe(body);
    expect(body.querySelector(':scope > .c-crumbrow')).toBeNull();
    expect(body.querySelector('[data-state-region="quotation-detail"][role="status"]')).toBeTruthy();
  });

  it('이전·다음은 목록 맥락 연결 전(FE-03c)이라 비활성 버튼 두 개, 위치 숫자 없음', () => {
    renderAt('/leads/L-0412');
    const rn = document.querySelector('[data-slot="record-nav"]')!;
    expect(rn.className).toBe('c-recnav');
    const prev = within(rn as HTMLElement).getByRole('button', { name: '이전 Lead 없음' });
    const next = within(rn as HTMLElement).getByRole('button', { name: '다음 Lead 없음' });
    expect((prev as HTMLButtonElement).disabled).toBe(true);
    expect((next as HTMLButtonElement).disabled).toBe(true);
    expect(prev.className).toBe('p-btn icon');
    expect(rn.querySelector('b')).toBeNull();
  });

  it('브레드크럼 링크를 누르면 목록으로 간다', () => {
    const { router } = renderAt('/accounts/A-1');
    fireEvent.click(within(crumbNav()!).getByRole('link', { name: '고객사' }));
    expect(router.state.location.pathname).toBe('/accounts');
    expect(crumbNav()).toBeNull();
  });

  it.each(['/', '/opportunities', '/accounts', '/quotes/approvals', '/settings'])('%s(목록·브레드크럼 없는 경로)에서는 그리지 않는다', (path) => {
    renderAt(path);
    expect(crumbNav()).toBeNull();
    expect(document.querySelector('[data-slot="record-nav"]')).toBeNull();
  });

  it('견적 문서 화면도 레코드 상세 틀: 브레드크럼 + 이전·다음 자리(목록 맥락 전에는 비활성), 검색 파라미터 유지', () => {
    const { router } = renderAt('/quotes/Q-7?rev=3');
    expect(crumbNav()!.textContent).toBe('견적›Q-7');
    const rn = document.querySelector('[data-slot="record-nav"]')!;
    expect((within(rn as HTMLElement).getByRole('button', { name: '이전 견적 없음' }) as HTMLButtonElement).disabled).toBe(true);
    expect(router.state.location.search).toBe('?rev=3');
  });

  it('권한 없음·없는 경로·오류 화면에는 그리지 않는다', async () => {
    renderAt('/opportunities/OP-1', { ...ALL, permissions: [PERM.homeRead] });
    expect(screen.getByRole('alert').textContent).toContain(MSG.forbidden);
    expect(crumbNav()).toBeNull();
    cleanup();
    renderAt('/opportunities/OP-1/no-such');
    expect(crumbNav()).toBeNull();
    cleanup();
    const routes = buildRoutes([], undefined, { auth: false });
    // 상세 경로의 loader가 서버 404를 던지면 오류 경계가 화면 틀째 바꾼다
    const frame = routes[0]!.children![0]!;
    const opp = frame.children!.find((r) => r.path === 'opportunities/:id')!;
    opp.loader = () => {
      throw data({ traceId: 't-1' }, { status: 404 });
    };
    renderAt('/opportunities/OP-404', ALL, routes);
    await screen.findByRole('alert');
    expect(crumbNav()).toBeNull();
  });

  it('RecordNav: 목록 맥락이 있으면 링크(이름에 대상 레코드명)와 위치 n / 전체', () => {
    const routes: RouteObject[] = [
      {
        path: '/',
        element: (
          <RecordNav
            noun="영업기회"
            state={{ index: 2, total: 11, prev: { to: '/opportunities/OP-0411', label: '설비 교체' }, next: { to: '/opportunities/OP-0413', label: '라인 증설' } }}
          />
        ),
      },
    ];
    renderAt('/', ALL, routes);
    expect(screen.getByRole('link', { name: '이전 영업기회: 설비 교체' }).getAttribute('href')).toBe('/opportunities/OP-0411');
    expect(screen.getByRole('link', { name: '다음 영업기회: 라인 증설' }).className).toBe('p-btn icon');
    expect(document.querySelector('.c-recnav')!.textContent).toBe('‹3 / 11›');
  });
});

describe('아바타 메뉴 — 화면 테마 (FE-02 최소 전환 장치를 옮김)', () => {
  it('다크·라이트 선택 시 data-theme·color-scheme이 바뀌고, Esc로 닫으면 버튼으로 포커스가 돌아온다', async () => {
    renderAt('/');
    const btn = screen.getByRole('button', { name: /사용자 메뉴/ });
    fireEvent.click(btn);
    const dialog = screen.getByRole('dialog', { name: '사용자 메뉴' });
    const group = within(dialog).getByRole('radiogroup', { name: '화면 테마' });
    fireEvent.click(within(group).getByRole('radio', { name: '다크' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    expect(within(group).getByRole('radio', { name: '시스템 설정 따름' }).getAttribute('aria-checked')).toBe('true');
    expect(document.documentElement.dataset.theme).toBe('light'); // matchMedia 라이트
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(dialog.hidden).toBe(true);
    expect(document.activeElement).toBe(btn);
  });

  it('바깥(포커스 받지 않는 곳) 클릭으로 닫으면 초점이 아바타 버튼으로 돌아온다', async () => {
    renderAt('/');
    const btn = screen.getByRole('button', { name: /사용자 메뉴/ });
    fireEvent.click(btn);
    const dialog = screen.getByRole('dialog', { name: '사용자 메뉴' });
    fireEvent.mouseDown(screen.getByRole('main'));
    expect(dialog.hidden).toBe(true);
    await vi.waitFor(() => expect(document.activeElement).toBe(btn));
  });

  it('항목(개인 환경설정)을 고르면 이동하고 초점이 아바타 버튼으로 돌아온다', () => {
    const { router } = renderAt('/');
    const btn = screen.getByRole('button', { name: /사용자 메뉴/ });
    fireEvent.click(btn);
    fireEvent.click(within(screen.getByRole('dialog', { name: '사용자 메뉴' })).getByRole('link', { name: '개인 환경설정' }));
    expect(router.state.location.pathname).toBe('/settings');
    expect(document.activeElement).toBe(btn);
  });
});
