// @vitest-environment jsdom
/**
 * V6-FE-b 견적 승인함 (screen-spec §9.2) — 승인 대기 목록 뷰, 행 = 견적 화면으로, 빈 상태, 권한 없음.
 * 응답은 계약(fc3849c) 기준 가짜 응답 계층(고정 시계) — **실서버 대조 아님**.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeQuotationServer } from '../src/dev/quotation/fakeQuotationServer';
import { approvalList, approvalState, moneyCell } from '../src/quotation-flow/ApprovalInboxPage';
import { defaultListState } from '../src/list/listState';
import { MANAGER, REP, renderQuotes, setupDom } from './helpers/quotationFlowEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const rowIds = () => [...document.querySelectorAll<HTMLElement>('tr[data-row-id]')].map((tr) => tr.dataset.rowId!);
const headers = () => [...document.querySelectorAll('th')].map((th) => th.textContent?.replace(/[↑↓↕]/g, '').trim());
const rowsLoaded = () => waitFor(() => expect(document.querySelector('tr[data-row-id]')).toBeTruthy());

describe('목록 정의', () => {
  it('조건은 effectiveStatus=PENDING_APPROVAL로 고정, 기본 정렬은 오래 기다린 순(submittedAt 오름차순)', () => {
    const p = approvalList.toParams(defaultListState(approvalState));
    expect(p.filters).toEqual({ effectiveStatus: 'PENDING_APPROVAL' });
    expect(p.sort).toBe('submittedAt');
  });
  it('금액: 통화 자릿수만큼(KRW 숫자만, 그 밖은 통화 코드)', () => {
    expect(moneyCell('76000000', 'KRW')).toBe('76,000,000');
    expect(moneyCell('1200.5', 'USD')).toBe('1,200.50 USD');
  });
});

describe('승인함 화면', () => {
  it('영업 관리자: 유효한 승인대기 견적만(만료 건 제외) — 열 구성, 제출자·제출일, 건수, 요청 조건', async () => {
    const env = renderQuotes('/quotes/approvals');
    await rowsLoaded();
    expect(rowIds()).toEqual(['q-1', 'q-2']); // 유효 상태 승인대기만(작성중·승인됨·발송됨·만료 q-8은 없다), 오래 기다린 순
    expect(headers()).toEqual(['견적번호', '개정', '고객사', '제출자', '제출일', '공급가액', '합계']);
    expect(document.querySelector('[data-slot="count"]')?.textContent).toBe('2건');
    expect(screen.getByRole('heading', { name: '승인함' })).toBeTruthy();
    const req = env.server.log.filter((r) => r.method === 'GET' && r.path === '/quotations').at(-1)!;
    expect(req.query.getAll('effectiveStatus')).toEqual(['PENDING_APPROVAL']);
    expect(req.query.getAll('status')).toEqual([]);
    expect(req.query.get('sort')).toBe('submittedAt');
    const row = document.querySelector('tr[data-row-id="q-1"]')!;
    expect(row.textContent).toContain('Q-0098');
    expect(row.textContent).toContain('개정 2');
    expect(row.textContent).toContain('세림전자');
    expect(row.textContent).toContain('한민재');
    expect(row.textContent).toContain('2026-11-27');
    expect(row.textContent).toContain('76,000,000');
    expect(row.textContent).toContain('83,600,000');
    expect(document.querySelector('[data-state-region="approval-list"]')).toBeTruthy();
    expect(document.querySelector('[data-chip]')).toBeNull();
  });

  it('행(견적번호 링크)을 열면 견적 화면(/quotes/:id)으로 간다 — 승인·반려는 그 헤더에서', async () => {
    const u = user();
    const env = renderQuotes('/quotes/approvals');
    await rowsLoaded();
    await u.click(within(document.querySelector('tr[data-row-id="q-1"]') as HTMLElement).getByRole('link', { name: 'Q-0098' }));
    await waitFor(() => expect(env.router.state.location.pathname).toBe('/quotes/q-1'));
  });

  it('견적번호 정렬은 URL에 남는다', async () => {
    const u = user();
    const env = renderQuotes('/quotes/approvals');
    await rowsLoaded();
    await u.click(screen.getByRole('button', { name: /견적번호/ }));
    await waitFor(() => expect(env.router.state.location.search).toContain('sort=quoteNumber'));
  });

  it('승인·반려로 승인대기에서 빠진 견적은 다시 읽으면 목록에서 빠진다', async () => {
    const u = user();
    const env = renderQuotes('/quotes/approvals');
    await rowsLoaded();
    env.server.lineages.find((l) => l.id === 'q-1')!.revisions[1]!.status = 'APPROVED'; // 다른 화면에서 승인
    await u.click(screen.getByRole('button', { name: /새로고침/ }));
    await waitFor(() => expect(rowIds()).toEqual(['q-2']));
    expect(document.querySelector('[data-slot="count"]')?.textContent).toBe('1건');
  });

  it('비어 있으면 `승인 대기 중인 견적이 없습니다.`', async () => {
    const server = createFakeQuotationServer({ role: 'manager', lineages: [] });
    renderQuotes('/quotes/approvals', { server });
    await waitFor(() => expect(document.querySelector('[data-state="empty"]')).toBeTruthy());
    expect(screen.getAllByText('승인 대기 중인 견적이 없습니다.').length).toBeGreaterThan(0);
  });

  it('검색은 견적번호로(q) 조회하고 결과가 없으면 `조건에 맞는 견적이 없습니다.`', async () => {
    const u = user();
    const env = renderQuotes('/quotes/approvals?q=Q-9999');
    expect(await screen.findByText('조건에 맞는 견적이 없습니다.')).toBeTruthy();
    expect(env.server.log.find((r) => r.path === '/quotations')!.query.get('q')).toBe('Q-9999');
    void u;
  });

  it('제출일 정렬은 URL에 남고 서버에 그대로 간다', async () => {
    const u = user();
    const env = renderQuotes('/quotes/approvals');
    await rowsLoaded();
    await u.click(screen.getByRole('button', { name: /제출일/ }));
    await waitFor(() => expect(env.router.state.location.search).toContain('sort=-submittedAt'));
    await waitFor(() => expect(env.server.log.filter((r) => r.path === '/quotations').at(-1)!.query.get('sort')).toBe('-submittedAt'));
    await waitFor(() => expect(rowIds()).toEqual(['q-2', 'q-1']));
  });

  it('400 INVALID_FILTER는 오류 안내 + 다시 시도', async () => {
    const server = createFakeQuotationServer({ role: 'manager' });
    server.failNext({ match: /GET .quotations/, status: 400, code: 'INVALID_FILTER' });
    renderQuotes('/quotes/approvals', { server });
    expect(await screen.findByRole('button', { name: /다시 시도/ })).toBeTruthy();
  });

  it('권한 없음(영업 담당자): 목록을 부르지 않고 권한 없음 화면', async () => {
    const env = renderQuotes('/quotes/approvals', { user: REP });
    expect(await screen.findByText('이 화면을 볼 권한이 없습니다.')).toBeTruthy();
    expect(env.server.log.filter((r) => r.path === '/quotations')).toHaveLength(0);
    expect(MANAGER.permissions).toContain('quotation.approve');
  });

  it('조회 실패: 오류 안내 + 다시 시도', async () => {
    const server = createFakeQuotationServer({ role: 'manager' });
    server.failNext({ match: /GET \/quotations/, status: 500 });
    renderQuotes('/quotes/approvals', { server });
    expect(await screen.findByRole('button', { name: /다시 시도/ })).toBeTruthy();
  });
});
