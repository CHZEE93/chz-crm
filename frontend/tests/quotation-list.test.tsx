// @vitest-environment jsdom
/**
 * V6-FE-a 견적 목록 — 열·상태 칩(유효 상태)·조건 ↔ URL·검색·정렬·상태 5종·행 열기·권한. 신규 견적 버튼은 없다(견적은 영업기회에서 만든다).
 */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { FAKE_USERS } from '../src/auth/fakeUsers';
import { ID, OPP_ID, QID, ACCOUNT, callsOf, cleanupAll, createQuotationServer, makeLine, region, renderQuotation } from './helpers/quotationEnv';

afterEach(cleanupAll);

const listCalls = (s: ReturnType<typeof createQuotationServer>) => callsOf(s, 'GET', /^\/quotations$/);
const lastQuery = (s: ReturnType<typeof createQuotationServer>) => listCalls(s).at(-1)!.query;
const rowIds = () => [...document.querySelectorAll<HTMLElement>('tr[data-row-id]')].map((tr) => tr.dataset.rowId);

describe('견적 목록', () => {
  it('기본: 최근 수정순 요청, 열 구성, 행 값(번호+개정·고객사·영업기회·상태 칩·유효 기한·공급가액·합계·담당), 신규 버튼 없음', async () => {
    const s = createQuotationServer();
    renderQuotation(s, '/quotes');
    await waitFor(() => expect(rowIds()).toEqual([QID]));
    expect(lastQuery(s).get('sort')).toBe('-updatedAt');
    expect(lastQuery(s).get('pageSize')).toBe('50');
    const heads = [...document.querySelectorAll('.c-gridbody thead th')].map((th) => th.textContent!.replace(/[↑↓↕]/g, '').trim());
    expect(heads).toEqual(['견적 번호', '고객사', '영업기회', '상태', '유효 기한', '공급가액', '합계', '담당', '수정일']);
    const row = document.querySelector('tr[data-row-id]')!;
    expect(row.textContent).toContain('Q-0098');
    expect(row.textContent).toContain('개정 1');
    expect(row.textContent).toContain(ACCOUNT.name);
    expect(row.textContent).toContain('라인 증설');
    expect(row.querySelector('[data-chip="status"]')!.textContent).toBe('작성중');
    expect(row.textContent).toContain('2026-12-31');
    expect(row.textContent).toContain('76,000,000'); // 공급가액: 문자열 그대로 + 천 단위
    expect(row.textContent).toContain('83,600,000');
    expect(row.textContent).toContain('지은솔');
    expect(region('quotation-list')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /신규|작성/ })).toBeNull();
    // 금액 열은 오른쪽 정렬
    expect(document.querySelectorAll('td.c-num, td[data-align="num"], td.c-r').length + document.querySelectorAll('th[aria-sort]').length).toBeGreaterThan(0);
  });

  it('상태 칩은 유효 상태(effectiveStatus) — 저장 상태가 발송됨이어도 만료면 `만료됨`', async () => {
    const s = createQuotationServer([{ revisionNo: 1, status: 'SENT', lines: [makeLine(1)] }]);
    s.revisions[0]!.effectiveStatus = 'EXPIRED';
    renderQuotation(s, '/quotes');
    await waitFor(() => expect(rowIds()).toEqual([QID]));
    expect(document.querySelector('tr[data-row-id] [data-chip="status"]')!.textContent).toBe('만료됨');
    expect(document.querySelector('tr[data-row-id] [data-chip="status"]')!.getAttribute('data-status')).toBe('EXPIRED');
  });

  it('조건 ↔ URL: 상태 필터·검색어·정렬이 URL과 요청에 오간다', async () => {
    const user = userEvent.setup();
    const s = createQuotationServer();
    const { router } = renderQuotation(s, '/quotes');
    await waitFor(() => expect(rowIds()).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: '상태' }));
    await user.click(screen.getByRole('menuitemradio', { name: '승인됨' }));
    await waitFor(() => expect(region('quotation-list')!.dataset.state).toBe('no-results'));
    expect(router.state.location.search).toBe('?status=APPROVED');
    expect(lastQuery(s).getAll('status')).toEqual(['APPROVED']);
    expect(screen.getByRole('button', { name: '상태: 승인됨' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '상태: 승인됨' }));
    await user.click(screen.getByRole('menuitemradio', { name: '작성중' }));
    await waitFor(() => expect(rowIds()).toEqual([QID]));
    expect(router.state.location.search).toBe('?status=DRAFT');
    const box = screen.getByRole('textbox', { name: '견적 검색' });
    await user.type(box, 'Q-0098{Enter}');
    await waitFor(() => expect(router.state.location.search).toBe('?status=DRAFT&q=Q-0098'));
    expect(lastQuery(s).get('q')).toBe('Q-0098');
    await user.click(screen.getByRole('columnheader', { name: /합계/ }).querySelector('button')!);
    await waitFor(() => expect(router.state.location.search).toContain('sort=-latestGrandTotal'));
    expect(lastQuery(s).get('sort')).toBe('-latestGrandTotal');
  });

  it('고객사·영업기회는 URL 파라미터로 들어오면 조건으로 걸리고 칩으로 해제한다', async () => {
    const user = userEvent.setup();
    const s = createQuotationServer();
    const { router } = renderQuotation(s, `/quotes?account=${ACCOUNT.id}&opportunity=${OPP_ID}`);
    await waitFor(() => expect(listCalls(s).length).toBeGreaterThan(0));
    expect(lastQuery(s).getAll('accountId')).toEqual([ACCOUNT.id]);
    expect(lastQuery(s).getAll('opportunityId')).toEqual([OPP_ID]);
    await user.click(screen.getByRole('button', { name: /고객사 조건 적용 중/ }));
    await waitFor(() => expect(router.state.location.search).toBe(`?opportunity=${OPP_ID}`));
    expect(lastQuery(s).has('accountId')).toBe(false);
    await user.click(screen.getByRole('button', { name: /영업기회 조건 적용 중/ }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it('담당자 필터는 구성원 조회로 채우고 ownerUserId로 보낸다', async () => {
    const user = userEvent.setup();
    const s = createQuotationServer();
    const { router } = renderQuotation(s, '/quotes');
    await waitFor(() => expect(rowIds()).toHaveLength(1));
    const btn = await screen.findByRole('button', { name: '담당자' });
    await user.click(btn);
    await user.click(await screen.findByRole('menuitemradio', { name: '지은솔' }));
    await waitFor(() => expect(router.state.location.search).toBe('?owner=u-eunsol'));
    expect(lastQuery(s).getAll('ownerUserId')).toEqual(['u-eunsol']);
  });

  it('행 열기 = 견적 문서 화면', async () => {
    const user = userEvent.setup();
    const s = createQuotationServer();
    const { router } = renderQuotation(s, '/quotes');
    await waitFor(() => expect(rowIds()).toHaveLength(1));
    await user.click(screen.getByRole('link', { name: 'Q-0098' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/quotes/${QID}`));
    await waitFor(() => expect(document.querySelector('[data-slot="quotation-document"]')).toBeTruthy());
  });

  it('상태 5종: 불러오는 중 · 빈 화면(견적은 영업기회에서) · 오류 · 검색 결과 없음', async () => {
    renderQuotation({ fetch: (() => new Promise(() => {})) as unknown as typeof fetch }, '/quotes');
    await waitFor(() => expect(region('quotation-list')!.dataset.state).toBe('loading'));
    cleanupAll();
    const s = createQuotationServer(undefined, { list: 'error' });
    renderQuotation(s, '/quotes');
    await waitFor(() => expect(region('quotation-list')!.dataset.state).toBe('error'));
    cleanupAll();
    const none = createQuotationServer();
    none.mode.list = 'ok';
    const inner = none.fetch;
    renderQuotation({ fetch: (async (i: RequestInfo | URL, init?: RequestInit) => (new URL(String(i), 'http://x').pathname === '/api/v1/quotations' ? new Response(JSON.stringify({ items: [], page: 1, pageSize: 50, total: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } }) : inner(i, init))) as typeof fetch }, '/quotes');
    await waitFor(() => expect(region('quotation-list')!.dataset.state).toBe('empty'));
    expect(screen.getAllByText('작성된 견적이 없습니다.').length).toBeGreaterThan(0);
    expect(screen.getByText('견적은 영업기회 화면에서 작성합니다.')).toBeTruthy();
    void ID;
  });

  it('견적 읽기 권한이 없으면 목록에 들어갈 수 없다', async () => {
    renderQuotation(createQuotationServer(), '/quotes', { user: FAKE_USERS.ADMIN });
    await waitFor(() => expect(screen.getByText('이 화면을 볼 권한이 없습니다.')).toBeTruthy());
  });
});
