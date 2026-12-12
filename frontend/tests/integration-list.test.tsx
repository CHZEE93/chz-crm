// @vitest-environment jsdom
/**
 * V7-FE ERP 연동 요청 목록 (screen-spec §9.3) — 열·상태 표시·모의 주문, 상태 탭·검색·조치 사유 ↔ URL·요청, cursor 더 보기, 서랍 열기, 권한.
 * 응답은 계약(c202731) 기준 가짜 응답 계층 — **실서버 대조 아님**.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createIntegrationFake, seedRequests } from '../scripts/integration-fake.mjs';
import { integrationParams, integrationRequestPath, integrationRevisionPath } from '../src/integration/api';
import { REP, calls, renderIntegrations, setupDom } from './helpers/integrationEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const rowIds = () => [...document.querySelectorAll<HTMLElement>('tr[data-row-id]')].map((tr) => tr.dataset.rowId!);
const rowsLoaded = () => waitFor(() => expect(document.querySelector('tr[data-row-id]')).toBeTruthy());
const lastList = (fake: ReturnType<typeof createIntegrationFake>) => calls(fake, 'GET', /^\/integration\/requests$/).at(-1)!;

describe('조회 조건·딥링크', () => {
  it('기본은 최신순·30건, 조건은 서버 필터 이름으로', () => {
    expect(integrationParams({})).toMatchObject({ limit: 30, sort: '-createdAt', filters: {} });
    expect(integrationParams({ status: 'ACTION_REQUIRED', actionCode: 'UNMAPPED_ITEM', revisionId: 'rev-1', q: 'Q-1' })).toMatchObject({ q: 'Q-1', filters: { status: 'ACTION_REQUIRED', actionCode: 'UNMAPPED_ITEM', sourceRevisionId: 'rev-1' } });
  });
  it('견적 화면에서 오는 링크 경로: 요청 id 딥링크 · 개정 필터', () => {
    expect(integrationRequestPath('ir-31')).toBe('/admin/integrations?request=ir-31');
    expect(integrationRevisionPath('rev 1')).toBe('/admin/integrations?revision=rev%201');
  });
});

describe('목록 화면', () => {
  it('열·상태 칩(견적 화면과 같은 이름)·외부 참조·모의 주문, 최신순 요청', async () => {
    const { fake } = renderIntegrations();
    await rowsLoaded();
    expect([...document.querySelectorAll('th')].map((th) => th.textContent?.replace(/[↑↓↕]/g, '').trim())).toEqual(['견적', '상태', '고객사', '시도', '외부 참조', '요청 시각']);
    expect(rowIds()).toEqual(['ir-31', 'ir-30', 'ir-29', 'ir-28', 'ir-27', 'ir-26']);
    const chip = (id: string) => document.querySelector(`tr[data-row-id="${id}"] [data-chip="erp"]`)?.textContent?.trim();
    expect(chip('ir-31')).toBe('⚠ ERP 조치 필요');
    expect(chip('ir-30')).toBe('ERP 성공');
    expect(chip('ir-29')).toBe('ERP 재시도 대기');
    expect(chip('ir-28')).toBe('ERP 처리중');
    expect(chip('ir-27')).toBe('ERP 요청 대기');
    const success = document.querySelector('tr[data-row-id="ir-30"]')!;
    expect(within(success as HTMLElement).getAllByText('M-77')).toHaveLength(1); // 외부 참조는 한 번만
    expect(success.querySelector('[data-chip="mock"]')?.textContent).toBe('모의 주문');
    expect(document.querySelector('tr[data-row-id="ir-31"] [data-chip="mock"]')).toBeNull();
    expect(document.querySelector('tr[data-row-id="ir-31"]')!.textContent).toContain('2026-12-11 14:00'); // 기업 시간대(서버 값 표기)
    const req = lastList(fake);
    expect(req.query.get('sort')).toBe('-createdAt');
    expect(req.query.get('limit')).toBe('30');
    await waitFor(() => expect(document.querySelector('[data-slot="count"]')?.textContent).toBe('6건')); // summary 총 건수
  });

  it('상태 탭·검색·조치 사유가 URL과 요청에 반영된다', async () => {
    const u = user();
    const { fake, router } = renderIntegrations();
    await rowsLoaded();
    await u.click(await screen.findByRole('radio', { name: '조치 필요 2' }));
    await waitFor(() => expect(rowIds()).toEqual(['ir-31', 'ir-26']));
    expect(router.state.location.search).toContain('status=ACTION_REQUIRED');
    expect(lastList(fake).query.getAll('status')).toEqual(['ACTION_REQUIRED']);
    await u.type(screen.getByRole('textbox', { name: '연동 요청 검색' }), 'Q-0006{Enter}');
    await waitFor(() => expect(rowIds()).toEqual(['ir-26']));
    expect(lastList(fake).query.get('q')).toBe('Q-0006');
    expect(router.state.location.search).toContain('q=Q-0006');
  });

  it('머리의 총 건수·조치 필요 n건·탭의 건수는 summary(상태 조건 없이, 같은 q)에서 — 검색어가 바뀌면 다시 조회', async () => {
    const u = user();
    const { fake } = renderIntegrations();
    await rowsLoaded();
    await waitFor(() => expect(document.querySelector('[data-slot="count"]')?.textContent).toBe('6건'));
    expect(document.querySelector('[data-slot="action-required-count"]')?.textContent).toContain('조치 필요 2건');
    expect([...document.querySelectorAll('[data-filter="status"] [role="radio"]')].map((b) => b.textContent)).toEqual(['전체 6', '대기 1', '처리중 1', '성공 1', '재시도 대기 1', '조치 필요 2']);
    // 상태 탭을 눌러도 summary에는 status가 가지 않는다(보내면 400) — 건수는 그대로
    await u.click(screen.getByRole('radio', { name: '성공 1' }));
    await waitFor(() => expect(rowIds()).toEqual(['ir-30']));
    const sums = calls(fake, 'GET', /summary$/);
    expect(sums.every((r) => !r.query.has('status'))).toBe(true);
    expect(document.querySelector('[data-slot="count"]')?.textContent).toBe('6건');
    await u.type(screen.getByRole('textbox', { name: '연동 요청 검색' }), 'Q-0006{Enter}');
    await waitFor(() => expect(document.querySelector('[data-slot="count"]')?.textContent).toBe('1건'));
    expect(calls(fake, 'GET', /summary$/).at(-1)!.query.get('q')).toBe('Q-0006');
  });

  it('summary 조회가 실패해도 목록은 보이고 건수 자리만 빈다', async () => {
    const fake = createIntegrationFake();
    fake.failures.push({ match: /GET .*summary/, response: { status: 500, headers: {}, body: JSON.stringify({ type: 'x', title: 'T', status: 500, code: 'INTERNAL_ERROR', detail: null, traceId: 't', errors: [], nextAction: null, related: [] }) } });
    renderIntegrations('/admin/integrations', { fake });
    await rowsLoaded();
    expect(document.querySelector('[data-slot="count"]')?.textContent).toBe('');
    expect(document.querySelector('[data-slot="action-required-count"]')).toBeNull();
    expect(screen.getByRole('radio', { name: '조치 필요' })).toBeTruthy();
  });

  it('조치 사유 필터와 개정 필터(견적 화면 링크)', async () => {
    const u = user();
    const { fake } = renderIntegrations('/admin/integrations?revision=rev-3');
    await rowsLoaded();
    expect(rowIds()).toEqual(['ir-29']);
    expect(lastList(fake).query.getAll('sourceRevisionId')).toEqual(['rev-3']);
    await u.click(screen.getByRole('button', { name: '필터 해제' }));
    await waitFor(() => expect(rowIds().length).toBe(6));
    await u.click(screen.getByRole('button', { name: /조치 사유/ }));
    await u.click(screen.getByRole('menuitemradio', { name: '고객 미매핑' }));
    await waitFor(() => expect(rowIds()).toEqual(['ir-26']));
    expect(lastList(fake).query.getAll('actionCode')).toEqual(['UNMAPPED_CUSTOMER']);
  });

  it('cursor 더 보기: 다음 쪽을 이어 붙이고 마지막 쪽이면 버튼이 사라진다', async () => {
    const u = user();
    const fake = createIntegrationFake({ requests: seedRequests({ more: 30 }) }); // 36건
    renderIntegrations('/admin/integrations', { fake });
    await rowsLoaded();
    expect(rowIds().length).toBe(30);
    await u.click(screen.getByRole('button', { name: '더 보기' }));
    await waitFor(() => expect(rowIds().length).toBe(36));
    expect(calls(fake, 'GET', /^\/integration\/requests$/).at(-1)!.query.get('cursor')).toBe('30');
    expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull();
  });

  it('비어 있으면 안내, 조건에 맞는 것이 없으면 결과 없음', async () => {
    const u = user();
    renderIntegrations('/admin/integrations', { fake: createIntegrationFake({ requests: [] }) });
    await waitFor(() => expect(document.querySelector('[data-state="empty"]')).toBeTruthy());
    expect(screen.getAllByText('연동 요청이 없습니다.').length).toBeGreaterThan(0);
    cleanup();
    renderIntegrations('/admin/integrations?q=없는값');
    await waitFor(() => expect(document.querySelector('[data-state="no-results"]')).toBeTruthy());
    await u.click(screen.getAllByRole('button', { name: /필터 초기화/ })[0]!);
    await rowsLoaded();
  });

  it('행을 열면 서랍이 열리고 URL에 요청 id가 남는다(딥링크)', async () => {
    const u = user();
    const { router } = renderIntegrations();
    await rowsLoaded();
    await u.click(within(document.querySelector('tr[data-row-id="ir-31"]') as HTMLElement).getByRole('link', { name: 'Q-0001 개정 1' }));
    await waitFor(() => expect(router.state.location.search).toContain('request=ir-31'));
    expect(await screen.findByRole('dialog', { name: /연동 요청 Q-0001 개정 1/ })).toBeTruthy();
    await u.keyboard('{Escape}');
    await waitFor(() => expect(router.state.location.search).not.toContain('request='));
  });
});

describe('권한', () => {
  it('integration.read가 없으면 화면은 권한 없음이고 요청도 나가지 않는다', async () => {
    const { fake } = renderIntegrations('/admin/integrations', { user: REP });
    expect(await screen.findByText('이 화면을 볼 권한이 없습니다.')).toBeTruthy();
    expect(fake.log.length).toBe(0);
  });
});
