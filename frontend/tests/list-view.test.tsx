// @vitest-environment jsdom
/**
 * FE-03c 목록 뷰 — 개발 전용 예시 화면(/dev/list)을 셸 안에서 그려 실제 조립 그대로 시험한다.
 * 데이터는 가짜 응답 계층(src/dev/list/fakeServer.ts, fetch 대역, 지연 0).
 *
 * 다루는 것: URL ↔ 필터·정렬·페이지 왕복(새로고침·뒤로가기), 정렬 헤더 aria-sort, 페이지네이션 경계(QA D05),
 * 상태 5종 식별자·역할, 재조회 중 이전 결과 유지와 전환 알림(QA D04), 행 열기 → 상세 → 목록 복귀(상태·초점, D05·N01),
 * 이전·다음(페이지 경계 포함), 목록 맥락 없는 상세, 목록에 없는 레코드, `⋯` 메뉴 초점 복귀·version(If-Match)·성공 토스트.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildRoutes } from '../src/app/routes';
import { UserProvider } from '../src/auth/UserContext';
import { FAKE_USERS } from '../src/auth/fakeUsers';
import { PERM, type CurrentUser } from '../src/auth/user';
import { DevListApp } from '../src/dev/list/DevListApp';
import { createFakeListServer, type FakeListServer, type RecordedRequest } from '../src/dev/list/fakeServer';

const ALL: CurrentUser = { ...FAKE_USERS.SALES_MANAGER, id: 'all', permissions: Object.values(PERM) };

type Entry = string | { pathname: string; search?: string; hash?: string; state?: unknown };

function renderDev(entry: Entry, server: FakeListServer = createFakeListServer({ baseDelay: 0 })) {
  const dev: RouteObject[] = [{ path: 'dev/list/*', element: <DevListApp server={server} />, handle: { title: '목록 뷰 예시 (개발 전용)' } }];
  const router = createMemoryRouter(buildRoutes([], dev, { auth: false }), { initialEntries: [entry] });
  const utils = render(
    <UserProvider initialUser={ALL}>
      <RouterProvider router={router} />
    </UserProvider>,
  );
  return { router, server, ...utils };
}

const region = (name: string) => document.querySelector<HTMLElement>(`[data-state-region="${name}"]`)!;
const rowIds = () => [...document.querySelectorAll<HTMLElement>('tr[data-row-id]')].map((tr) => tr.dataset.rowId!);
const range = () => document.querySelector('[data-slot="range"]')!.textContent;
const listGets = (server: FakeListServer, resource: string): RecordedRequest[] =>
  server.requests.filter((r) => r.method === 'GET' && r.path === `/api/v1/${resource}`);
const lastQuery = (server: FakeListServer, resource: string) => listGets(server, resource).at(-1)!.query;
const announcer = () => document.querySelector('[data-slot="announcer"]')!;

async function rowsLoaded() {
  await waitFor(() => expect(document.querySelector('tr[data-row-id]')).toBeTruthy());
}

/** 서버 정렬 결과를 직접 계산(가짜 서버와 같은 규칙: 표시명 오름차순, 동률 id) — 행 ID·순서 대조용 */
function expectedAccounts(server: FakeListServer, filter: (a: FakeListServer['accounts'][number]) => boolean = (a) => a.status === 'ACTIVE') {
  const collator = new Intl.Collator('ko');
  return server.accounts
    .filter(filter)
    .sort((a, b) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : 1))
    .map((a) => a.id);
}

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  sessionStorage.clear();
});
afterEach(() => cleanup());

/** 첫 렌더·역할 조회의 일회성 비용을 첫 테스트가 떠안지 않게 훅에서 한 번 치른다(훅 제한은 테스트 제한과 따로). 검사는 그대로 */
beforeAll(async () => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  renderDev('/dev/list/opportunities');
  await rowsLoaded();
  screen.getByRole('group', { name: '목록 조건' });
  cleanup();
}, 30_000);


describe('목록 머리·필터 줄·표 (2차 목업 마크업)', () => {
  it('영업기회: 제목·건수·보기 전환 자리·주 버튼', async () => {
    renderDev('/dev/list/opportunities');
    await rowsLoaded();
    const head = document.querySelector('.c-listhead')!;
    expect(within(head as HTMLElement).getByRole('heading', { level: 2 }).textContent).toBe('영업기회');
    expect(head.querySelector('[data-slot="count"]')!.textContent).toMatch(/^\d+건$/);
    const views = within(head as HTMLElement).getByRole('navigation', { name: '보기 전환' });
    expect(views.querySelector('[aria-current="page"]')!.textContent).toBe('테이블');
    expect(within(head as HTMLElement).getByRole('button', { name: '＋ 신규 영업기회' }).className).toBe('p-btn primary');
  });

  it('영업기회: 필터 줄(상태·범위·검색·새로고침)', async () => {
    renderDev('/dev/list/opportunities');
    await rowsLoaded();
    const filters = screen.getByRole('group', { name: '목록 조건' });
    expect(within(filters).getByRole('radiogroup', { name: '상태' })).toBeTruthy();
    expect(within(filters).getByRole('radiogroup', { name: '범위' })).toBeTruthy();
    expect(within(filters).getByRole('textbox', { name: '영업기회 검색' })).toBeTruthy();
    expect(within(filters).getByRole('button', { name: '새로고침' })).toBeTruthy();
  });

  // 원래 한 테스트(무부하 3.2초 = 첫 렌더 1.4 + 머리·필터 역할 조회 0.7 + 행 50개 역할 조회 1.3)였다. 부하 때 5초 제한을 넘겨 셋으로 나눴다
  it('영업기회: 목업 열 구성, 숫자 열 정렬, 금액 서식, 행 끝 ⋯', async () => {
    renderDev('/dev/list/opportunities');
    await rowsLoaded();
    const headers = [...document.querySelectorAll('.c-gridbody thead th')].map((th) => th.textContent!.replace(/[↑↓↕]/g, '').trim());
    expect(headers).toEqual(['기회명', '고객사', '단계', '예상 공급가액', '예상 수주일', '담당자', '최근 활동일', '빠른 행위']);
    // 숫자·금액 열 오른쪽 정렬(.num), 720 미만 숨김 열(c-hide-sm)
    expect(document.querySelector('thead th:nth-child(4)')!.className).toContain('num');
    expect(document.querySelector('thead th:nth-child(5)')!.className).toContain('c-hide-sm');
    // 금액은 Decimal 문자열 그대로 천 단위 콤마(FE-03b formatMoney, KRW 0자리)
    const op = document.querySelector('tr[data-row-id] td:nth-child(4)')!.textContent!;
    expect(op).toMatch(/^\d{1,3}(,\d{3})*$/);
    // ⋯ 항상 보임(버튼), 이름은 행 대상 이름 포함
    // 행 50개 전체에 역할 조회(getAllByRole)를 쓰면 접근 이름 계산만 1.3초 — 행마다 버튼 하나, 이름(aria-label)이 '… 빠른 행위'로 끝나는지 직접 본다
    const rows = [...document.querySelectorAll('tr[data-row-id]')];
    expect(rows.length).toBeGreaterThan(0);
    for (const tr of rows) expect(tr.querySelectorAll('button[aria-label$="빠른 행위"]').length).toBe(1);
  });

  it('행은 링크 하나만 탭 순서에 있다(행 자체에 역할·tabindex 없음) — 보조 기술에 한 번만 읽힌다', async () => {
    renderDev('/dev/list/accounts');
    await rowsLoaded();
    const tr = document.querySelector<HTMLElement>('tr[data-row-id]')!;
    expect(tr.getAttribute('role')).toBeNull();
    expect(tr.getAttribute('tabindex')).toBeNull();
    const links = tr.querySelectorAll('a[href]');
    expect(links.length).toBe(1);
    expect(links[0]!.className).toBe('c-rowlink');
  });
});

describe('URL ↔ 목록 조건 (단일 원천)', () => {
  it('URL의 필터·정렬·페이지·검색어로 조회하고 컨트롤에 반영한다(새로고침·링크 공유 복원)', async () => {
    const { server } = renderDev('/dev/list/accounts?status=archived&category=제조&sort=-lastActivityAt&q=가람');
    await waitFor(() => expect(listGets(server, 'accounts').length).toBeGreaterThan(0));
    const q = lastQuery(server, 'accounts');
    expect(q.get('status')).toBe('ARCHIVED');
    expect(q.get('category')).toBe('제조');
    expect(q.get('sort')).toBe('-lastActivityAt');
    expect(q.get('q')).toBe('가람');
    expect(q.get('page')).toBe('1');
    expect(q.get('pageSize')).toBe('50');
    expect(screen.getByRole('radio', { name: '보관' }).getAttribute('aria-checked')).toBe('true');
    expect((screen.getByRole('textbox', { name: '고객사 검색' }) as HTMLInputElement).value).toBe('가람');
    expect(screen.getByRole('button', { name: '분류: 제조' })).toBeTruthy();
    expect(document.querySelector('th[aria-sort="descending"]')!.textContent).toContain('최근 활동일');
  });

  it('필터를 바꾸면 URL이 바뀌고(기본값은 생략, page는 1로) 뒤로가기로 이전 조건이 돌아온다', async () => {
    const user = userEvent.setup();
    const { router, server } = renderDev('/dev/list/accounts?page=3');
    await rowsLoaded();
    expect(range()).toBe('1,248건 중 101–150');
    await user.click(screen.getByRole('radio', { name: '보관' }));
    await waitFor(() => expect(router.state.location.search).toBe('?status=archived'));
    await waitFor(() => expect(lastQuery(server, 'accounts').get('status')).toBe('ARCHIVED'));
    await waitFor(() => expect(range()).toBe('37건 중 1–37'));
    await act(() => router.navigate(-1));
    expect(router.state.location.search).toBe('?page=3');
    await waitFor(() => expect(range()).toBe('1,248건 중 101–150'));
    expect(screen.getByRole('radio', { name: '활성' }).getAttribute('aria-checked')).toBe('true');
  });

  it('세그먼트는 ←→로 바로 바꾼다(라디오 그룹, 선택만 탭 순서)', async () => {
    const { router } = renderDev('/dev/list/opportunities');
    await rowsLoaded();
    const open = screen.getByRole('radio', { name: '진행중' });
    expect(open.tabIndex).toBe(0);
    expect(screen.getByRole('radio', { name: '성공' }).tabIndex).toBe(-1);
    open.focus();
    fireEvent.keyDown(open, { key: 'ArrowRight' });
    // 상태를 바꾸면 그 상태의 기본 정렬(종료일 내림차순)로 — 목업과 같음
    await waitFor(() => expect(router.state.location.search).toBe('?status=won&sort=-closedAt'));
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: '성공' }));
  });

  it('정렬 헤더: 누르면 서버 정렬 파라미터가 바뀌고 aria-sort가 따라간다(처음 방향은 열마다, 다시 누르면 반대)', async () => {
    const user = userEvent.setup();
    const { router, server } = renderDev('/dev/list/accounts');
    await rowsLoaded();
    const nameTh = () => screen.getByRole('columnheader', { name: /표시명/ });
    const lastTh = () => screen.getByRole('columnheader', { name: /최근 활동일/ });
    expect(nameTh().getAttribute('aria-sort')).toBe('ascending');
    expect(lastTh().getAttribute('aria-sort')).toBe('none');
    // 정렬할 수 없는 열에는 aria-sort가 없다
    expect(screen.getByRole('columnheader', { name: '분류' }).getAttribute('aria-sort')).toBeNull();
    await user.click(within(lastTh()).getByRole('button'));
    await waitFor(() => expect(router.state.location.search).toBe('?sort=-lastActivityAt'));
    await waitFor(() => expect(lastTh().getAttribute('aria-sort')).toBe('descending'));
    expect(nameTh().getAttribute('aria-sort')).toBe('none');
    expect(lastQuery(server, 'accounts').get('sort')).toBe('-lastActivityAt');
    await user.click(within(lastTh()).getByRole('button'));
    await waitFor(() => expect(router.state.location.search).toBe('?sort=lastActivityAt'));
    await waitFor(() => expect(lastTh().getAttribute('aria-sort')).toBe('ascending'));
    // 응답 순서가 서버 정렬 그대로(화면이 다시 정렬하지 않음)
    const dates = [...document.querySelectorAll('tr[data-row-id] td:nth-child(6)')].map((td) => td.textContent!);
    expect([...dates].sort()).toEqual(dates);
  });

  it('잘못된 URL 값(없는 프리셋·정렬 키·페이지)은 기본값으로 읽는다', async () => {
    const { server } = renderDev('/dev/list/accounts?status=nope&sort=-password&page=0');
    await rowsLoaded();
    const q = lastQuery(server, 'accounts');
    expect(q.get('status')).toBe('ACTIVE');
    expect(q.get('sort')).toBe('name');
    expect(q.get('page')).toBe('1');
  });
});

describe('검색(입력 지연 후 조회)', () => {
  it('입력을 멈추고 300ms 뒤에 한 번 조회 — 그 전에는 요청하지 않는다', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const { server, router } = renderDev('/dev/list/accounts');
      await rowsLoaded();
      const before = listGets(server, 'accounts').length;
      await user.type(screen.getByRole('textbox', { name: '고객사 검색' }), '세림');
      act(() => vi.advanceTimersByTime(200));
      expect(router.state.location.search).toBe('');
      expect(listGets(server, 'accounts').length).toBe(before);
      act(() => vi.advanceTimersByTime(150));
      await waitFor(() => expect(router.state.location.search).toBe('?q=%EC%84%B8%EB%A6%BC'));
      await waitFor(() => expect(lastQuery(server, 'accounts').get('q')).toBe('세림'));
      expect(listGets(server, 'accounts').filter((r) => r.query.get('q')).length).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Enter는 바로 조회하고, 뒤로가기로 URL이 바뀌면 입력 칸도 따라간다', async () => {
    const user = userEvent.setup();
    const { router } = renderDev('/dev/list/accounts');
    await rowsLoaded();
    const box = screen.getByRole('textbox', { name: '고객사 검색' }) as HTMLInputElement;
    await user.type(box, '대성{Enter}');
    await waitFor(() => expect(router.state.location.search).toBe('?q=%EB%8C%80%EC%84%B1'));
    await act(() => router.navigate(-1));
    await waitFor(() => expect(box.value).toBe(''));
  });
});

// 사용자 이벤트를 여러 단계 거치는 흐름이라 무부하 실측이 2~4초(페이지네이션 2.2·2.2, 맥락 2.4~3.7, ⋯ 메뉴 2.6~4.1)다. 원인(역할 조회·큰 목록)은 줄였고 남은 시간은 이벤트 수 자체라 이 묶음만 10초(전역 제한은 그대로)
describe('페이지네이션 (QA D05 — 1,248건, 50건씩)', { timeout: 10_000 }, () => {
  it('첫 → 다음 → 마지막 → 이전: 범위·행 ID·순서·버튼 비활성, 요청 page/pageSize', async () => {
    const user = userEvent.setup();
    const { router, server } = renderDev('/dev/list/accounts');
    await rowsLoaded();
    const all = expectedAccounts(server);
    expect(all.length).toBe(1248);
    const prev = () => screen.getByRole('button', { name: '이전 페이지' }) as HTMLButtonElement;
    const next = () => screen.getByRole('button', { name: '다음 페이지' }) as HTMLButtonElement;
    const pageText = () => document.querySelector('[data-slot="page"]')!.textContent;

    expect(range()).toBe('1,248건 중 1–50');
    expect(pageText()).toBe('1 / 25');
    expect(prev().disabled).toBe(true);
    expect(rowIds()).toEqual(all.slice(0, 50));

    await user.click(next());
    await waitFor(() => expect(range()).toBe('1,248건 중 51–100'));
    expect(rowIds()).toEqual(all.slice(50, 100));
    expect(lastQuery(server, 'accounts').get('page')).toBe('2');
    expect(lastQuery(server, 'accounts').get('pageSize')).toBe('50');

    await act(() => router.navigate('/dev/list/accounts?page=25'));
    await waitFor(() => expect(range()).toBe('1,248건 중 1,201–1,248'));
    expect(rowIds()).toEqual(all.slice(1200));
    expect(next().disabled).toBe(true);

    await user.click(prev());
    await waitFor(() => expect(range()).toBe('1,248건 중 1,151–1,200'));
    expect(rowIds()).toEqual(all.slice(1150, 1200));
    expect(router.state.location.search).toBe('?page=24');
    // 200 초과 크기는 한 번도 요청하지 않았다
    expect(listGets(server, 'accounts').every((r) => Number(r.query.get('pageSize')) <= 200)).toBe(true);
  });

  it('필터·정렬을 둔 채 페이지를 넘기고 돌아와도 조건이 유지된다', async () => {
    const user = userEvent.setup();
    const { router, server } = renderDev('/dev/list/accounts?category=제조&sort=-lastActivityAt');
    await rowsLoaded();
    await user.click(screen.getByRole('button', { name: '다음 페이지' }));
    await waitFor(() => expect(router.state.location.search).toBe('?category=%EC%A0%9C%EC%A1%B0&sort=-lastActivityAt&page=2'));
    await user.click(screen.getByRole('button', { name: '이전 페이지' }));
    await waitFor(() => expect(router.state.location.search).toBe('?category=%EC%A0%9C%EC%A1%B0&sort=-lastActivityAt'));
    // 1페이지는 캐시(같은 조건 = 같은 캐시 키)에서 바로 나온다. 모든 요청이 같은 필터·정렬을 실었다
    await waitFor(() => expect(range()).toMatch(/건 중 1–50$/));
    const qs = listGets(server, 'accounts').map((r) => [r.query.get('category'), r.query.get('sort'), r.query.get('page')]);
    expect(qs).toEqual([
      ['제조', '-lastActivityAt', '1'],
      ['제조', '-lastActivityAt', '2'],
    ]);
    expect(screen.getByRole('button', { name: '분류: 제조' })).toBeTruthy();
  });

  it('마지막 페이지를 넘는 URL은 마지막 페이지로 바꾼다', async () => {
    const { router } = renderDev('/dev/list/accounts?status=archived&page=9');
    await waitFor(() => expect(router.state.location.search).toBe('?status=archived'));
    await waitFor(() => expect(range()).toBe('37건 중 1–37'));
  });
});

describe('화면 상태 5종 — 식별자·역할 (screen-spec §1, QA Q05·D04)', () => {
  it('로딩: 영역 data-state=loading·aria-busy=true·role=status, 머리줄 + `··· 불러오는 중` 한 줄 → 완료 후 해제', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const server = createFakeListServer({ baseDelay: 0, gate: () => gate });
    renderDev('/dev/list/accounts', server);
    const r = region('account-list');
    await waitFor(() => expect(r.getAttribute('data-state')).toBe('loading'));
    expect(r.getAttribute('aria-busy')).toBe('true');
    expect(r.getAttribute('role')).toBe('status');
    expect(r.querySelector('.c-loading-row')!.textContent).toBe('··· 고객사를 불러오는 중입니다.');
    expect(r.querySelector('thead')).toBeTruthy();
    release();
    await rowsLoaded();
    expect(region('account-list')).toBe(r); // 같은 요소(영역 이름으로 다시 찾을 수 있다)
    expect(r.getAttribute('data-state')).toBeNull();
    expect(r.getAttribute('aria-busy')).toBeNull();
    expect(r.getAttribute('role')).toBeNull();
  });

  it('빈 화면: 최초 조회 성공 + 0건(기본 조건) → empty, 아이콘 + 진한 한 줄 + 보조 한 줄', async () => {
    const server = createFakeListServer({ baseDelay: 0, initialScenario: 'empty' });
    renderDev('/dev/list/opportunities', server);
    await waitFor(() => expect(region('opportunity-list').getAttribute('data-state')).toBe('empty'));
    const r = region('opportunity-list');
    expect(r.getAttribute('role')).toBe('status');
    expect(r.querySelector('.p-empty b')!.textContent).toBe('등록된 영업기회가 없습니다.');
    expect(r.querySelector('.p-empty span')!.textContent).toBe('Lead를 전환하거나 신규 영업기회를 등록해보세요.');
    expect(r.querySelector('svg.c-empty-ic')).toBeTruthy();
    expect(announcer().textContent).toBe('등록된 영업기회가 없습니다.');
  });

  it('검색 결과 없음: 조건이 있고 0건 → no-results + 필터 초기화 + CTA, 검색 해제하면 행 복구(QA D04)', async () => {
    const user = userEvent.setup();
    const { router } = renderDev('/dev/list/accounts?q=없는회사이름');
    const r = region('account-list');
    await waitFor(() => expect(r.getAttribute('data-state')).toBe('no-results'));
    expect(r.getAttribute('role')).toBe('status');
    expect(r.querySelector('.p-empty b')!.textContent).toBe('ⓘ 조건에 맞는 고객사가 없습니다.');
    expect(r.querySelector('.p-empty span')!.textContent).toBe('검색어나 필터를 바꿔보세요.');
    expect(screen.getByRole('button', { name: '＋ 신규 고객사 등록' }).className).toBe('p-btn outline');
    expect(announcer().textContent).toBe('조건에 맞는 고객사가 없습니다.');
    await user.click(screen.getByRole('button', { name: '필터 초기화' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
    await rowsLoaded();
    expect(region('account-list')).toBe(r);
    expect(r.getAttribute('data-state')).toBeNull();
    expect(announcer().textContent).toBe('고객사 1,248건 중 1–50');
  });

  it('오류(500) → role=alert 배너(원인·요청 참조·복사·다시 시도), 다시 시도 → 로딩(aria-busy) → 성공 행 복구(QA D04)', async () => {
    const user = userEvent.setup();
    let release: (() => void) | null = null;
    const server = createFakeListServer({
      baseDelay: 0,
      initialScenario: 'error500',
      gate: () => (release ? new Promise<void>((r) => (release = r)) : undefined),
    });
    renderDev('/dev/list/accounts', server);
    const r = region('account-list');
    await waitFor(() => expect(r.getAttribute('data-state')).toBe('error'));
    expect(r.getAttribute('role')).toBe('alert');
    expect(r.getAttribute('aria-busy')).toBeNull();
    const banner = r.querySelector('.p-banner-err')!;
    expect(banner.textContent).toContain('목록을 불러오지 못했습니다.');
    expect(banner.textContent).toContain('요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.');
    expect(banner.textContent).toMatch(/요청 참조 [0-9a-f]{32}/);
    expect(within(banner as HTMLElement).getByRole('button', { name: '복사' })).toBeTruthy();
    // 필터 줄은 그대로
    expect(screen.getByRole('textbox', { name: '고객사 검색' })).toBeTruthy();
    // 오류에서는 건수·범위를 보이지 않는다
    expect(document.querySelector('[data-slot="count"]')!.textContent).toBe('');
    expect(range()).toBe('');

    server.setScenario('normal');
    release = () => {}; // 다음 응답을 붙잡는다
    await user.click(within(banner as HTMLElement).getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(r.getAttribute('data-state')).toBe('loading'));
    expect(r.getAttribute('aria-busy')).toBe('true');
    expect(r.getAttribute('role')).toBe('status');
    expect(r.querySelector('.c-loading-row')).toBeTruthy();
    act(() => release!());
    await rowsLoaded();
    expect(r.getAttribute('data-state')).toBeNull();
    expect(r.getAttribute('aria-busy')).toBeNull();
    expect(r.getAttribute('role')).toBeNull();
  });

  it('네트워크 오류 → 같은 배너에 FE 기본 문구, 요청 참조 없음', async () => {
    const server = createFakeListServer({ baseDelay: 0, initialScenario: 'network' });
    renderDev('/dev/list/accounts', server);
    const r = region('account-list');
    // 조회는 일시 오류를 2번 재시도한 뒤 실패한다(FE-03b shouldRetryQuery)
    await waitFor(() => expect(r.getAttribute('data-state')).toBe('error'), { timeout: 6000 });
    expect(r.textContent).toContain('서버에 연결하지 못했습니다. 연결을 확인하고 다시 시도해주세요.');
    expect(r.textContent).not.toContain('요청 참조');
    expect(listGets(server, 'accounts').length).toBe(3);
  });

  it('성공 토스트: 셸의 라이브 영역(role=status, data-state-region=toast)에 data-state=success로 한 문장', async () => {
    const user = userEvent.setup();
    renderDev('/dev/list/accounts');
    await rowsLoaded();
    const t = region('toast');
    expect(t.getAttribute('role')).toBe('status');
    expect(t.getAttribute('data-state')).toBeNull();
    await user.click(screen.getByRole('button', { name: '성공 토스트 보기' }));
    expect(t.getAttribute('data-state')).toBe('success');
    expect(t.querySelector('.p-toast')!.textContent).toBe('세림전자를 등록했습니다.');
  });
});

describe('재조회 중 이전 결과 유지 → 전환 알림 (QA D04)', () => {
  it('조건을 바꾸면 새 결과가 올 때까지 이전 행 유지 + data-state=loading·aria-busy, 끝나면 새 행·해제·건수 알림', async () => {
    const user = userEvent.setup();
    let hold = false;
    let release!: () => void;
    const server = createFakeListServer({ baseDelay: 0, gate: () => (hold ? new Promise<void>((r) => (release = r)) : undefined) });
    renderDev('/dev/list/accounts', server);
    await rowsLoaded();
    const r = region('account-list');
    const firstPage = rowIds();
    expect(announcer().textContent).toBe('고객사 1,248건 중 1–50');
    hold = true;
    await user.click(screen.getByRole('button', { name: '다음 페이지' }));
    await waitFor(() => expect(r.getAttribute('aria-busy')).toBe('true'));
    expect(r.getAttribute('data-state')).toBe('loading');
    expect(r.getAttribute('role')).toBeNull(); // 표 전체를 라이브 영역으로 만들지 않는다
    expect(rowIds()).toEqual(firstPage); // 이전 결과 유지
    expect(announcer().textContent).toBe('고객사를 불러오는 중입니다.');
    expect(document.querySelector('[data-slot="busy"]')).toBeTruthy();
    hold = false;
    act(() => release());
    await waitFor(() => expect(r.getAttribute('aria-busy')).toBeNull());
    expect(r.getAttribute('data-state')).toBeNull();
    expect(rowIds()).not.toEqual(firstPage);
    expect(announcer().textContent).toBe('고객사 1,248건 중 51–100');
    expect(announcer().getAttribute('role')).toBe('status');
    expect(announcer().getAttribute('aria-live')).toBe('polite');
  });

  it('재조회 결과가 0건이면 결과 없음으로 바뀌고 알린다', async () => {
    const user = userEvent.setup();
    renderDev('/dev/list/accounts');
    await rowsLoaded();
    await user.type(screen.getByRole('textbox', { name: '고객사 검색' }), 'zzzz{Enter}');
    await waitFor(() => expect(region('account-list').getAttribute('data-state')).toBe('no-results'));
    expect(announcer().textContent).toBe('조건에 맞는 고객사가 없습니다.');
  });
});

// 사용자 이벤트를 여러 단계 거치는 흐름이라 무부하 실측이 2~4초(페이지네이션 2.2·2.2, 맥락 2.4~3.7, ⋯ 메뉴 2.6~4.1)다. 원인(역할 조회·큰 목록)은 줄였고 남은 시간은 이벤트 수 자체라 이 묶음만 10초(전역 제한은 그대로)
describe('목록 ↔ 상세 맥락 (QA D05·N01 목록 부분)', { timeout: 10_000 }, () => {
  it('행 열기 → 상세(브레드크럼 `<번호> <이름>`, n / 전체) → 브레드크럼으로 복귀: 조건·페이지·행 초점·선택 복원', async () => {
    const user = userEvent.setup();
    const { router, server } = renderDev('/dev/list/accounts?category=제조&sort=-lastActivityAt&page=2');
    await rowsLoaded();
    const ids = rowIds();
    const target = ids[3]!;
    const acct = server.accounts.find((a) => a.id === target)!;
    // 행의 빈 칸(링크가 아닌 곳)을 눌러도 연다
    fireEvent.click(document.querySelector(`tr[data-row-id="${target}"] td:nth-child(3)`)!);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/dev/list/accounts/${target}`));
    // 상세 URL에는 목록 조건을 섞지 않는다(기록 상태로 전달)
    expect(router.state.location.search).toBe('');
    const crumb = await screen.findByRole('navigation', { name: '위치' });
    expect(crumb.querySelector('[aria-current="page"]')!.textContent).toBe(`${acct.accountNumber} ${acct.name}`);
    await waitFor(() => expect(document.querySelector('.c-recnav')!.textContent).toMatch(/54 \/ \d/));
    const back = within(crumb).getByRole('link', { name: '고객사' });
    expect(back.getAttribute('href')).toBe(`/dev/list/accounts?category=%EC%A0%9C%EC%A1%B0&sort=-lastActivityAt&page=2#r=${target}`);
    // 레코드 헤더 첫 줄 안에 있다
    expect(crumb.closest('.c-rh.c-first.c-crumbrow')!.parentElement!.className).toBe('c-rec');

    await user.click(back);
    await waitFor(() => expect(router.state.location.pathname).toBe('/dev/list/accounts'));
    expect(router.state.location.search).toBe('?category=%EC%A0%9C%EC%A1%B0&sort=-lastActivityAt&page=2');
    await waitFor(() => expect((document.activeElement as HTMLElement).closest('tr')?.dataset.rowId).toBe(target));
    expect(document.activeElement!.className).toBe('c-rowlink');
    expect(document.querySelector(`tr[data-row-id="${target}"]`)!.getAttribute('aria-selected')).toBe('true');
    expect(rowIds()).toEqual(ids);
    expect(screen.getByRole('button', { name: '분류: 제조' })).toBeTruthy();
    expect(document.querySelector('th[aria-sort="descending"]')!.textContent).toContain('최근 활동일');
  });

  it('선택 맥락은 페이지를 넘겨도(같은 조건) 유지된다', async () => {
    const user = userEvent.setup();
    const { router } = renderDev('/dev/list/accounts');
    await rowsLoaded();
    const id = rowIds()[0]!;
    await user.click(document.querySelector<HTMLElement>(`tr[data-row-id="${id}"] a.c-rowlink`)!);
    await screen.findByRole('navigation', { name: '위치' });
    await user.click(within(screen.getByRole('navigation', { name: '위치' })).getByRole('link', { name: '고객사' }));
    await rowsLoaded();
    await user.click(screen.getByRole('button', { name: '다음 페이지' }));
    await waitFor(() => expect(router.state.location.search).toBe('?page=2'));
    await user.click(screen.getByRole('button', { name: '이전 페이지' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
    await waitFor(() => expect(document.querySelector(`tr[data-row-id="${id}"]`)!.getAttribute('aria-selected')).toBe('true'));
  });

  it('이전·다음은 목록 조건의 순서로, 페이지 경계를 넘는다(50번째 → 51번째) — 복귀 링크도 그 페이지', async () => {
    const user = userEvent.setup();
    const { router, server } = renderDev('/dev/list/accounts');
    await rowsLoaded();
    const all = expectedAccounts(server);
    await user.click(document.querySelector<HTMLElement>(`tr[data-row-id="${all[49]}"] a.c-rowlink`)!);
    const nextName = server.accounts.find((a) => a.id === all[50])!.name;
    const next = await screen.findByRole('link', { name: `다음 고객사: ${nextName}` });
    expect(document.querySelector('.c-recnav')!.textContent).toBe('‹50 / 1,248›');
    await user.click(next);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/dev/list/accounts/${all[50]}`));
    await waitFor(() => expect(document.querySelector('.c-recnav')!.textContent).toBe('‹51 / 1,248›'));
    // 2페이지를 불러왔다(페이지 경계)
    expect(listGets(server, 'accounts').some((r) => r.query.get('page') === '2')).toBe(true);
    const back = within(screen.getByRole('navigation', { name: '위치' })).getByRole('link', { name: '고객사' });
    expect(back.getAttribute('href')).toBe(`/dev/list/accounts?page=2#r=${all[50]}`);
    const prevName = server.accounts.find((a) => a.id === all[49])!.name;
    await user.click(screen.getByRole('link', { name: `이전 고객사: ${prevName}` }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/dev/list/accounts/${all[49]}`));
    await waitFor(() => expect(document.querySelector('.c-recnav')!.textContent).toBe('‹50 / 1,248›'));
    // 첫 레코드의 이전·마지막 레코드의 다음은 비활성
    await act(() => router.navigate(`/dev/list/accounts/${all[1247]}`, { state: { chzList: { path: '/dev/list/accounts', search: '', index: 1247 } } }));
    await waitFor(() => expect(document.querySelector('.c-recnav')!.textContent).toBe('‹1,248 / 1,248›'));
    expect((screen.getByRole('button', { name: '다음 고객사 없음' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('목록 맥락 없이 직접 연 상세: 이전·다음은 비활성 버튼(숫자 없음), 목록 링크는 기본 목록', async () => {
    renderDev('/dev/list/opportunities/OP-0412');
    // 현재 항목은 상세 응답이 오면 `<번호> <이름>`(FE-03d — 그 전에는 경로의 번호). 응답 전후로 헤더가 다시 그려지므로 매번 다시 찾는다
    await waitFor(() => expect(screen.getByRole('navigation', { name: '위치' }).querySelector('[aria-current="page"]')!.textContent).toBe('OP-0412 라인 증설'));
    const crumb = screen.getByRole('navigation', { name: '위치' });
    expect(within(crumb).getByRole('link', { name: '영업기회' }).getAttribute('href')).toBe('/dev/list/opportunities');
    expect((screen.getByRole('button', { name: '이전 영업기회 없음' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '다음 영업기회 없음' }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector('.c-recnav b')).toBeNull();
  });

  it('목록 맥락은 있으나 그 목록에 없는 레코드: `목록(보관)에 없는 고객사입니다`', async () => {
    renderDev({ pathname: '/dev/list/accounts/A-0031', state: { chzList: { path: '/dev/list/accounts', search: '?status=archived', index: 0 } } });
    await waitFor(() => expect(document.querySelector('[data-slot="record-nav-notice"]')!.textContent).toBe('목록(보관)에 없는 고객사입니다'));
    expect(within(screen.getByRole('navigation', { name: '위치' })).getByRole('link', { name: '고객사' }).getAttribute('href')).toBe('/dev/list/accounts?status=archived#r=A-0031');
  });

  it('영업기회 목록에서 연 상세 → 다른 목록(고객사)의 맥락은 쓰지 않는다', async () => {
    renderDev({ pathname: '/dev/list/opportunities/OP-0412', state: { chzList: { path: '/dev/list/accounts', search: '', index: 0 } } });
    await screen.findByRole('navigation', { name: '위치' });
    expect(screen.getByRole('button', { name: '이전 영업기회 없음' })).toBeTruthy();
  });
});

// 사용자 이벤트를 여러 단계 거치는 흐름이라 무부하 실측이 2~4초(페이지네이션 2.2·2.2, 맥락 2.4~3.7, ⋯ 메뉴 2.6~4.1)다. 원인(역할 조회·큰 목록)은 줄였고 남은 시간은 이벤트 수 자체라 이 묶음만 10초(전역 제한은 그대로)
describe('행 끝 ⋯ 메뉴 — 초점 복귀, 목록 version(If-Match), 성공 토스트', { timeout: 10_000 }, () => {
  it('Esc로 닫으면 ⋯ 버튼으로, 항목을 고르면 ⋯ 버튼으로 초점이 돌아온다', async () => {
    const user = userEvent.setup();
    renderDev('/dev/list/opportunities');
    await rowsLoaded();
    const btn = screen.getAllByRole('button', { name: /빠른 행위$/ })[0]!;
    await user.click(btn);
    const menu = await screen.findByRole('menu');
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('menuitem'));
    // 위험 항목(실패 처리)은 danger 클래스(본문 색 + 빨강 ⚠)
    expect(within(menu).getByRole('menuitem', { name: '실패 처리' }).className).toBe('p-menu-item danger');
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });

  it('단계 이동: 목록 항목의 version으로 If-Match + 새 Idempotency-Key, 성공하면 목록 재조회 + 토스트, 행 클릭으로 상세가 열리지 않음', async () => {
    const user = userEvent.setup();
    const { router, server } = renderDev('/dev/list/opportunities');
    await rowsLoaded();
    const id = rowIds()[0]!;
    const opp = server.opportunities.find((o) => o.id === id)!;
    const version = opp.version;
    const getsBefore = listGets(server, 'opportunities').length;
    await user.click(screen.getByRole('button', { name: `${opp.name} 빠른 행위` }));
    const item = within(await screen.findByRole('menu')).getAllByRole('menuitem')[0]!;
    const stageName = item.textContent!.replace('(으)로 이동', '');
    await user.click(item);
    await waitFor(() => expect(region('toast').getAttribute('data-state')).toBe('success'));
    expect(region('toast').textContent).toBe(`'${opp.name}' 기회를 '${stageName}' 단계로 이동했습니다.`);
    const post = server.requests.find((r) => r.method === 'POST')!;
    expect(post.path).toBe(`/api/v1/opportunities/${id}/actions/move-stage`);
    expect(post.headers.get('If-Match')).toBe(`"${version}"`);
    expect(post.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(opp.version).toBe(version + 1);
    await waitFor(() => expect(listGets(server, 'opportunities').length).toBeGreaterThan(getsBefore));
    expect(router.state.location.pathname).toBe('/dev/list/opportunities');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: `${opp.name} 빠른 행위` }));
  });
});
