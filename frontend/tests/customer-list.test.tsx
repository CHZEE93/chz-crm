// @vitest-environment jsdom
/**
 * V1-FE 고객사·담당자 목록 — 실제 경로(/accounts, /contacts)를 셸 안에서 그려 시험한다. 응답은 계약 기준 가짜 응답 계층.
 * 다루는 것: 조건 ↔ URL ↔ 요청 파라미터, SUMMARY 행 구분, 주 버튼의 권한 노출, 상태 5종(빈·결과 없음·오류→다시 시도), 행 클릭 = 상세.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { READER, ADMIN, renderCustomer, region, rowIds, rowsLoaded, setupDom } from './helpers/customerEnv';
import { createFakeCustomerServer } from '../src/dev/customer/fakeCustomerServer';

beforeEach(setupDom);
afterEach(() => cleanup());

const lastList = (server: ReturnType<typeof createFakeCustomerServer>, path: string) => server.log.filter((r) => r.method === 'GET' && r.path === path).at(-1)!;

describe('고객사 목록 — 조건 ↔ URL', () => {
  it('처음 조회: status=ACTIVE·sort=name·page 1·pageSize 50(200 이하), 기본값은 URL에 쓰지 않는다', async () => {
    const { server, router } = renderCustomer('/accounts');
    await rowsLoaded();
    const q = lastList(server, '/accounts').query;
    expect(q.get('status')).toBe('ACTIVE');
    expect(q.get('sort')).toBe('name');
    expect(q.get('page')).toBe('1');
    expect(Number(q.get('pageSize'))).toBeLessThanOrEqual(200);
    expect(router.state.location.search).toBe('');
    expect(screen.getByRole('heading', { level: 2, name: '고객사' })).toBeTruthy();
    expect(document.querySelector('[data-slot="count"]')!.textContent).toMatch(/건$/);
  });

  it('`보관`을 고르면 URL ?status=archived, 요청 status=ARCHIVED, 뒤로가기로 활성 복귀', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, router } = renderCustomer('/accounts');
    await rowsLoaded();
    await user.click(screen.getByRole('radio', { name: '보관' }));
    await waitFor(() => expect(router.state.location.search).toBe('?status=archived'));
    await waitFor(() => expect(lastList(server, '/accounts').query.get('status')).toBe('ARCHIVED'));
    await waitFor(() => expect(rowIds()).toEqual(['a-0200'])); // 영업 담당자: 자기 소유의 보관 고객만(남의 보관 고객은 안 보임)
    await act(async () => {
      await router.navigate(-1);
    });
    await waitFor(() => expect(router.state.location.search).toBe(''));
    await waitFor(() => expect(lastList(server, '/accounts').query.get('status')).toBe('ACTIVE'));
  });

  it('검색 Enter → q, 정렬 헤더 → sort(표시명 다시 누르면 내림차순)·페이지는 1로', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, router } = renderCustomer('/accounts?page=2');
    await rowsLoaded();
    await user.type(screen.getByRole('textbox', { name: '고객사 검색' }), '세림{Enter}');
    await waitFor(() => expect(lastList(server, '/accounts').query.get('q')).toBe('세림'));
    expect(router.state.location.search).toBe('?q=%EC%84%B8%EB%A6%BC');
    await waitFor(() => expect(rowIds()).toEqual(['a-0031']));
    await user.click(screen.getByRole('button', { name: /^표시명/ }));
    await waitFor(() => expect(lastList(server, '/accounts').query.get('sort')).toBe('-name'));
    await user.click(screen.getByRole('button', { name: /^고객 코드/ }));
    await waitFor(() => expect(lastList(server, '/accounts').query.get('sort')).toBe('accountNumber'));
  });

  it('열: 고객 코드·표시명·분류·소유자·활성·수정일(계약 정렬 키만 정렬 가능), `분류 ⌄` 필터가 있다', async () => {
    renderCustomer('/accounts');
    await rowsLoaded();
    const heads = [...document.querySelectorAll('.c-gridbody thead th')].map((th) => th.textContent!.replace(/[↑↓↕]/g, '').trim());
    expect(heads).toEqual(['고객 코드', '표시명', '분류', '소유자', '활성', '수정일']);
    expect(await screen.findByRole('button', { name: '분류' })).toBeTruthy();
  });
});

describe('고객사 목록 — SUMMARY 행·권한', () => {
  it('다른 담당자 소유 활성 고객은 `요약 보기` 칩, 분류·소유자는 — 로 표시, 내 고객에는 칩이 없다', async () => {
    renderCustomer('/accounts?q=A-0');
    await waitFor(() => expect(rowIds()).toContain('a-0102'));
    const other = document.querySelector<HTMLElement>('tr[data-row-id="a-0102"]')!;
    expect(within(other).getByText('요약 보기').className).toContain('gray');
    expect(other.textContent).toContain('—');
    const mine = document.querySelector<HTMLElement>('tr[data-row-id="a-0031"]')!;
    expect(within(mine).queryByText('요약 보기')).toBeNull();
    expect(mine.textContent).toContain('제조');
    expect(mine.textContent).toContain('지은솔');
  });

  it('영업 관리자는 같은 목록이 전부 전체 보기(칩 없음)', async () => {
    renderCustomer('/accounts?q=A-0', { role: 'manager' });
    await waitFor(() => expect(rowIds()).toContain('a-0102'));
    expect(document.querySelectorAll('[data-chip="summary"]').length).toBe(0);
  });

  it('주 버튼 `＋ 신규 고객사`는 account.create 권한이 있을 때만', async () => {
    const a = renderCustomer('/accounts');
    await rowsLoaded();
    expect(screen.getByRole('button', { name: '＋ 신규 고객사' })).toBeTruthy();
    a.unmount();
    renderCustomer('/accounts', { user: READER });
    await rowsLoaded();
    expect(screen.queryByRole('button', { name: '＋ 신규 고객사' })).toBeNull();
  });

  it('행 클릭 = 상세 페이지', async () => {
    const user = userEvent.setup({ delay: null });
    const { router } = renderCustomer('/accounts?q=세림');
    await rowsLoaded();
    await user.click(document.querySelector('tr[data-row-id="a-0031"] td:nth-child(3)')!);
    await waitFor(() => expect(router.state.location.pathname).toBe('/accounts/a-0031'));
  });
});

describe('고객사 목록 — 상태 5종', () => {
  it('검색 결과 없음: 문구 + 필터 초기화 + 신규 고객사 등록(CTA), 초기화하면 행 복구', async () => {
    const user = userEvent.setup({ delay: null });
    renderCustomer('/accounts');
    await rowsLoaded();
    await user.type(screen.getByRole('textbox', { name: '고객사 검색' }), 'zzz{Enter}');
    await waitFor(() => expect(region('account-list')!.getAttribute('data-state')).toBe('no-results'));
    expect(region('account-list')!.textContent).toContain('조건에 맞는 고객사가 없습니다.');
    expect(screen.getByRole('button', { name: '＋ 신규 고객사 등록' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '필터 초기화' }));
    await rowsLoaded();
    expect(region('account-list')!.getAttribute('data-state')).toBeNull();
  });

  it('오류 500: 영역 role=alert, 원인·요청 참조 + 다시 시도 → 행 복구', async () => {
    const user = userEvent.setup({ delay: null });
    const server = createFakeCustomerServer();
    server.failNext({ match: /GET \/accounts\?/, status: 500, times: 1 });
    renderCustomer('/accounts', { server });
    await waitFor(() => expect(region('account-list')!.getAttribute('data-state')).toBe('error'));
    const r = region('account-list')!;
    expect(r.getAttribute('role')).toBe('alert');
    expect(r.textContent).toContain('목록을 불러오지 못했습니다.');
    expect(r.textContent).toContain('요청 참조');
    await user.click(within(r).getByRole('button', { name: '다시 시도' }));
    await rowsLoaded();
  });

  it('로딩 → 행: 첫 조회 동안 data-state=loading·aria-busy', async () => {
    const server = createFakeCustomerServer({ latencyMs: 60 });
    renderCustomer('/accounts', { server });
    expect(region('account-list')!.getAttribute('data-state')).toBe('loading');
    expect(region('account-list')!.getAttribute('aria-busy')).toBe('true');
    expect(region('account-list')!.textContent).toContain('고객사를 불러오는 중입니다.');
    await rowsLoaded();
  });

  it('빈 화면(목록이 비어 있고 조건도 기본): 등록 안내 문구', async () => {
    const server = createFakeCustomerServer();
    server.accounts.length = 0;
    renderCustomer('/accounts', { server });
    await waitFor(() => expect(region('account-list')!.getAttribute('data-state')).toBe('empty'));
    expect(region('account-list')!.textContent).toContain('등록된 고객사가 없습니다.');
    expect(region('account-list')!.textContent).toContain('상단의 신규 고객사 버튼으로 등록해보세요.');
  });
});

describe('담당자 목록', () => {
  it('열 구성·요약 행·주 버튼 권한(contact.create), 조건 ↔ 요청', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderCustomer('/contacts');
    await rowsLoaded();
    const heads = [...document.querySelectorAll('.c-gridbody thead th')].map((th) => th.textContent!.replace(/[↑↓↕]/g, '').trim());
    expect(heads).toEqual(['이름', '고객사', '직책', '연락처', '업무 이메일']);
    expect(lastList(server, '/contacts').query.get('status')).toBe('ACTIVE');
    const summary = document.querySelector<HTMLElement>('tr[data-row-id="c-0003"]')!; // 다른 담당자 소유
    expect(within(summary).getByText('요약 보기')).toBeTruthy();
    expect(summary.textContent).toContain('jw.lee@daesung.example.com');
    expect(screen.getByRole('button', { name: '＋ 신규 담당자' })).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: '비활성' }));
    await waitFor(() => expect(lastList(server, '/contacts').query.get('status')).toBe('INACTIVE'));
    await waitFor(() => expect(rowIds()).toEqual(['c-0005']));
  });

  it('고객 조회만 있는 사용자에게는 신규 담당자 버튼이 없다', async () => {
    renderCustomer('/contacts', { user: READER });
    await rowsLoaded();
    expect(screen.queryByRole('button', { name: '＋ 신규 담당자' })).toBeNull();
  });

  it('운영 관리자: 고객·담당자 목록을 연다(전체 보기)', async () => {
    renderCustomer('/contacts', { user: ADMIN, role: 'admin' });
    await rowsLoaded();
    expect(document.querySelectorAll('[data-chip="summary"]').length).toBe(0);
  });
});
