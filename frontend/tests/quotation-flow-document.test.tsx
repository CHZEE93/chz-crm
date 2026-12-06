// @vitest-environment jsdom
/**
 * V6-FE-b 연결 — 견적 문서 화면(/quotes/:id)의 헤더 전이 버튼·수락 모달·개정·상태 이력·이전 개정, 승인함 왕복.
 * 응답은 전이 가짜 응답 계층(계약 641f104 기준, 고정 시계) — **실서버 대조는 live-quotation-flow**. 현재 날짜에 의존하지 않는다.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blockSubmitWhileUnsaved, buildQuotationActions, UNSAVED_SUBMIT_REASON } from '../src/quotation-flow/actions';
import { MANAGER, REP, posts, renderQuotes, setupDom } from './helpers/quotationFlowEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const bar = () => document.querySelector<HTMLElement>('[data-slot="record-actions"]')!;
const btn = (name: string) => within(bar()).getByRole('button', { name });
const chip = () => document.querySelector('[data-chip="status"]')?.textContent;
async function open(id: string, as: typeof REP | typeof MANAGER, search = '') {
  const env = renderQuotes(`/quotes/${id}${search}`, { user: as });
  await waitFor(() => expect(document.querySelector('[data-slot="record-actions"]')).toBeTruthy());
  return env;
}

describe('헤더 — 명세 §7.2 표 그대로(서버 availableActions)', () => {
  it('승인대기(영업 관리자): 주 `승인` — 승인하면 상태 칩·버튼이 서버 응답으로 바뀌고 초점이 다음 행위로', async () => {
    const u = user();
    const env = await open('q-1', MANAGER);
    await waitFor(() => expect(chip()).toBe('승인대기'));
    await u.click(btn('승인'));
    const d = await screen.findByRole('dialog', { name: "'Q-0098 개정 2' 견적을 승인합니다." });
    await u.click(within(d).getByRole('button', { name: '승인' }));
    await waitFor(() => expect(chip()).toBe('승인됨'));
    expect(posts(env.server, /actions\/approve$/)[0]!.headers.get('If-Match')).toBe('"2"');
    await waitFor(() => expect(document.activeElement).toBe(btn('▶ 발송 기록')));
    expect(within(bar()).queryByRole('button', { name: '반려' })).toBeNull();
  });

  it('발송됨(영업 담당자): 주 `▶ 고객 수락 기록` → 수락 모달, 보조 `거절 기록`·`개정 작성`', async () => {
    const u = user();
    await open('q-7', REP);
    expect(btn('▶ 고객 수락 기록')).toBeTruthy();
    expect(btn('거절 기록')).toBeTruthy();
    expect(btn('개정 작성')).toBeTruthy();
    await u.click(btn('▶ 고객 수락 기록'));
    expect(await screen.findByRole('dialog', { name: '고객 수락을 기록합니다.' })).toBeTruthy();
  });

  it('발송됨에서 개정 작성: 철회 + 새 초안 → 새 개정(최신)으로 이동, 이전 개정은 철회됨', async () => {
    const u = user();
    const env = await open('q-7', REP);
    await u.click(btn('개정 작성'));
    const d = await screen.findByRole('dialog', { name: '개정 2를 작성합니다.' });
    await u.type(within(d).getByLabelText('철회 사유'), '조건 변경 요청');
    await u.click(within(d).getByRole('button', { name: '개정 작성' }));
    await waitFor(() => expect(posts(env.server, /actions\/revise$/)).toHaveLength(1));
    await waitFor(() => expect(chip()).toBe('작성중'));
    expect(env.server.lineages.find((l) => l.id === 'q-7')!.revisions.map((r) => r.status)).toEqual(['WITHDRAWN', 'DRAFT']);
  });

  it('만료된 승인대기(서버 effectiveStatus): 칩 `만료됨`, 주 `개정 작성`, 승인은 비활성 + 사유', async () => {
    await open('q-8', MANAGER);
    await waitFor(() => expect(chip()).toBe('만료됨'));
    expect(btn('개정 작성').getAttribute('aria-disabled')).toBeNull();
    expect(btn('승인').getAttribute('aria-disabled')).toBe('true');
    expect(btn('승인').getAttribute('title')).toBe('유효기한이 지난 견적입니다. 개정을 작성해주세요.');
  });

  it('승인됨 + 발송 불가 단계: `▶ 발송 기록` 비활성, 헤더 아래 사유 + `기회 열기`', async () => {
    await open('q-6', REP);
    await waitFor(() => expect(btn('▶ 발송 기록').getAttribute('aria-disabled')).toBe('true'));
    await waitFor(() => expect(document.querySelector('[data-slot="action-notice"]')?.textContent).toContain('영업기회를 제안 또는 협상 단계로 옮겨주세요.'));
    expect(within(document.querySelector('[data-slot="action-notice"]') as HTMLElement).getByRole('link', { name: '기회 열기' })).toBeTruthy();
  });

  it('이전 개정: 전이 버튼 없음, 정보 띠 + `최신 개정 열기`', async () => {
    await open('q-11', REP, '?rev=1');
    await waitFor(() => expect(document.querySelector('[data-slot="older-revision"]')?.textContent).toBe('최신 개정은 개정 2입니다.'));
    expect(within(bar()).queryByRole('button', { name: /개정 작성|철회|승인/ })).toBeNull();
    expect(within(bar()).getByRole('link', { name: '최신 개정 열기' })).toBeTruthy();
  });

  it('저장되지 않은 변경이 있으면 승인 요청은 먼저 저장을 요구한다(순수 함수)', () => {
    const rev = { status: 'DRAFT' as const, effectiveStatus: 'DRAFT' as const, isLatest: true, availableActions: [{ action: 'submit', enabled: true, reasonCode: null }, { action: 'withdraw', enabled: true, reasonCode: null }] };
    const a = buildQuotationActions({ revision: rev });
    expect(blockSubmitWhileUnsaved(a, 0).primary?.enabled).toBe(true);
    const blocked = blockSubmitWhileUnsaved(a, 2);
    expect(blocked.primary).toMatchObject({ enabled: false, reason: UNSAVED_SUBMIT_REASON });
    expect(blocked.notice?.text).toBe(UNSAVED_SUBMIT_REASON);
    expect(blocked.secondary.map((x) => x.action)).toEqual(['withdraw']); // 철회는 그대로
  });
});

describe('개정·상태 이력 탭', () => {
  it('상태 이력 펼치기: 반려 사유 · 상태 변경 · 행위자', async () => {
    const u = user();
    await open('q-1', MANAGER, '?tab=history');
    await waitFor(() => expect(document.querySelector('[data-revision="1"]')).toBeTruthy());
    const item = document.querySelector<HTMLElement>('[data-revision="1"]')!;
    await u.click(within(item).getByRole('button', { name: '상태 이력 보기' }));
    await waitFor(() => expect(item.textContent).toContain('단가 근거가 부족합니다.'));
    expect(item.querySelector('[data-slot="status-history"]')!.textContent).toContain('승인대기 → 반려됨');
  });

  it('발송 기록(방법·기록자)이 보인다', async () => {
    const u = user();
    await open('q-7', REP, '?tab=history');
    await waitFor(() => expect(document.querySelector('[data-revision="1"]')).toBeTruthy());
    const item = document.querySelector<HTMLElement>('[data-revision="1"]')!;
    await u.click(within(item).getByRole('button', { name: '상태 이력 보기' }));
    await waitFor(() => expect(item.querySelector('[data-slot="sent-record"]')?.textContent).toContain('방법 이메일'));
  });

  it('만료 기록(효력 시각)이 보인다', async () => {
    const u = user();
    await open('q-8', REP, '?tab=history');
    await waitFor(() => expect(document.querySelector('[data-revision="1"]')).toBeTruthy());
    const item = document.querySelector<HTMLElement>('[data-revision="1"]')!;
    await u.click(within(item).getByRole('button', { name: '상태 이력 보기' }));
    await waitFor(() => expect(item.querySelector('[data-slot="expired-record"]')?.textContent).toContain('유효기간 만료 2026-11-25'));
  });
});

describe('승인함 왕복', () => {
  it('승인함 행 → 견적 화면 → 승인 → 승인함에서 빠진다', async () => {
    const u = user();
    const env = renderQuotes('/quotes/approvals', { user: MANAGER });
    await waitFor(() => expect(document.querySelector('tr[data-row-id="q-1"]')).toBeTruthy());
    await u.click(within(document.querySelector('tr[data-row-id="q-1"]') as HTMLElement).getByRole('link', { name: 'Q-0098' }));
    await waitFor(() => expect(env.router.state.location.pathname).toBe('/quotes/q-1'));
    await waitFor(() => expect(document.querySelector('[data-slot="record-actions"]')).toBeTruthy());
    await u.click(btn('승인'));
    const d = await screen.findByRole('dialog');
    await u.click(within(d).getByRole('button', { name: '승인' }));
    await waitFor(() => expect(chip()).toBe('승인됨'));
    await env.router.navigate('/quotes/approvals');
    await waitFor(() => expect(document.querySelector('tr[data-row-id="q-2"]')).toBeTruthy());
    await waitFor(() => expect(document.querySelector('tr[data-row-id="q-1"]')).toBeNull()); // 다시 읽은 뒤 빠진다
  });
});
