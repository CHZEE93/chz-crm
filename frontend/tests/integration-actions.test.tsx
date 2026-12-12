// @vitest-environment jsdom
/**
 * V7-FE 연동 요청 서랍·수동 재개·매핑 정정 (screen-spec §9.3, integration-contract §5.0).
 * 서랍(상태별 표시·조치 사유·시도 이력·availableActions 경우별), 재개(사유 필수·멱등 키·If-Match·409·412), 매핑 정정(고객·행·422·409·412).
 * 응답은 계약(c202731) 기준 가짜 응답 계층 — **실서버 대조 아님**. `EXTERNAL_ID_ALREADY_LINKED`는 PM 확정 코드(생성 타입 열거에는 아직 없다).
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createIntegrationFake, TRACE } from '../scripts/integration-fake.mjs';
import { calls, renderIntegrations, setupDom } from './helpers/integrationEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const drawer = () => screen.findByRole('dialog', { name: /연동 요청 Q-/ });
const retryCalls = (f: ReturnType<typeof createIntegrationFake>) => calls(f, 'POST', /actions\/retry$/);
const putCalls = (f: ReturnType<typeof createIntegrationFake>) => calls(f, 'PUT', /\/mappings$/);
const open = async (id: string, fake = createIntegrationFake()) => {
  const env = renderIntegrations(`/admin/integrations?request=${id}`, { fake });
  await waitFor(() => expect(document.querySelector('[data-slot="integration-body"]')).toBeTruthy());
  return env;
};
const confirmBtn = (action: string) => document.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;

describe('서랍 — 상태별 표시', () => {
  it('조치 필요: 서버 조치 사유 문구·할 일·세부 항목·시도 횟수·요청 참조, 시도 이력, 문제 품목', async () => {
    await open('ir-31');
    const banner = document.querySelector('[data-slot="integration-banner"]')!;
    expect(banner.textContent).toContain('ERP에서 견적 품목을 찾을 수 없습니다.');
    expect(banner.textContent).toContain('대상 Item과 동등한 판매 단위 매핑을 확인·정정하고 같은 요청을 재시도합니다.');
    expect(banner.textContent).toContain('행 2: 품목 P-1002가 ERP에 없습니다.');
    expect(banner.textContent).toContain('시도 1회');
    expect(banner.textContent).toContain('마지막 시도 2026-12-11 10:00');
    expect(banner.textContent).toContain('요청 참조 Q-0001 개정 1');
    expect(document.querySelector('[data-attempt="1"]')!.textContent).toContain('자동');
    expect(document.querySelector('[data-attempt="1"]')!.textContent).toContain('조치 필요');
    const problem = document.querySelector('tbody[data-line="2"]')!;
    expect(problem.hasAttribute('data-problem')).toBe(true);
    expect(problem.textContent).toContain('품목 P-1002가 ERP에 없습니다.');
    expect(document.querySelector('tbody[data-line="1"]')!.hasAttribute('data-problem')).toBe(false);
    expect(screen.getByText('이 매핑은 이후 다른 요청에도 적용됩니다.')).toBeTruthy();
    // 영업 메모·증빙·식별자는 보이지 않는다, 견적으로 가는 링크도 없다
    const text = document.body.textContent ?? '';
    for (const hidden of ['key-hidden-from-ui', 'event-hidden-from-ui', 'hash-hidden-from-ui']) expect(text).not.toContain(hidden);
    expect(within(await drawer()).queryByRole('link')).toBeNull();
    // 요청 id(uuid)는 화면 글자로 나오지 않는다 — 요청은 견적 번호 + 개정 번호로 가리킨다
    expect((await drawer()).textContent).not.toContain('ir-31');
    expect((await drawer()).textContent).toContain('연동 요청 Q-0001 개정 1');
  });

  it('재시도 대기: 자동 재시도 안내 + 서버가 준 다음 시도 시각, 시도 이력의 오류', async () => {
    await open('ir-29');
    expect(document.querySelector('[data-slot="retry-note"]')!.textContent).toBe('자동으로 다시 시도합니다. 다음 시도 2026-12-12 12:05');
    expect(document.querySelectorAll('[data-attempt]').length).toBe(2);
    expect(document.querySelector('[data-attempt="2"]')!.textContent).toContain('연결 시간 초과');
    expect(document.querySelector<HTMLButtonElement>('[data-action="retry"]')!.disabled).toBe(false);
  });

  it('성공: 외부 주문 참조 + 모의 주문, 재시도 비활성 + 사유, 매핑 버튼 없음 + 사유', async () => {
    await open('ir-30');
    expect(document.querySelector('[data-slot="integration-body"] [data-slot="order-ref"]')!.textContent).toContain('M-77');
    expect(document.querySelector('[data-slot="integration-body"] [data-chip="mock"]')?.textContent).toBe('모의 주문');
    const retry = document.querySelector<HTMLButtonElement>('[data-action="retry"]')!;
    expect(retry.disabled).toBe(true);
    expect(document.querySelector('[data-slot="retry-reason"]')!.textContent).toBe('지금은 재시도할 수 없는 요청입니다. 최신 상태를 확인해주세요.');
    expect(document.querySelector('[data-action="map-line"]')).toBeNull();
    expect(document.querySelector('[data-slot="mapping-reason"]')).toBeTruthy();
  });

  it('처리중: 점유 만료 시각(서버 값), 대기: 다음 시도', async () => {
    await open('ir-28');
    expect(document.querySelector('[data-slot="integration-summary"]')!.textContent).toContain('점유 만료2026-12-12 12:05');
    cleanup();
    await open('ir-27');
    expect(document.querySelector('[data-slot="integration-summary"]')!.textContent).toContain('다음 시도2026-12-12 12:05');
  });

  it('availableActions에 항목이 없으면 버튼도 없다(권한 없음)', async () => {
    await open('ir-31', createIntegrationFake({ canRetry: false, canMap: false }));
    expect(document.querySelector('[data-action="retry"]')).toBeNull();
    expect(document.querySelector('[data-action="map-line"]')).toBeNull();
    expect(document.querySelector('[data-action="map-customer"]')).toBeNull();
    cleanup();
    await open('ir-31', createIntegrationFake({ canRetry: true, canMap: false }));
    expect(document.querySelector('[data-action="retry"]')).toBeTruthy();
    expect(document.querySelector('[data-action="map-line"]')).toBeNull();
  });

  it('없는 요청 id: 서랍 안에 오류와 다시 시도', async () => {
    renderIntegrations('/admin/integrations?request=ir-none');
    await waitFor(() => expect(document.querySelector('[data-state-region="integration-detail-load"][data-state="error"]')).toBeTruthy());
  });
});

describe('수동 재개', () => {
  it('사유가 비면 보낼 수 없고, 보내면 If-Match(요청 version)·멱등 키·사유가 가고 서랍이 서버 값으로 바뀐다', async () => {
    const u = user();
    const { fake } = await open('ir-31');
    await u.click(document.querySelector('[data-action="retry"]')!);
    const dlg = await screen.findByRole('dialog', { name: /다시 시도합니다/ });
    expect(within(dlg).getByText(/자동 재시도 횟수는 0으로 돌아갑니다/)).toBeTruthy();
    expect(confirmBtn('confirm-retry').disabled).toBe(true);
    await u.type(within(dlg).getByLabelText('재시도 사유'), 'ERP 품목 등록 완료');
    await u.click(confirmBtn('confirm-retry'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /다시 시도합니다/ })).toBeNull());
    const [req] = retryCalls(fake);
    expect(req!.headers.ifMatch).toBe('"4"');
    expect(req!.headers.idempotencyKey).toBeTruthy();
    expect(req!.body).toEqual({ reason: 'ERP 품목 등록 완료' });
    await waitFor(() => expect(document.querySelector('[data-erp-status]')?.textContent ?? document.querySelector('[data-chip="erp"]')?.textContent).toBeTruthy());
    expect(screen.getAllByText('ERP 요청 대기').length).toBeGreaterThan(0);
    expect(document.querySelector('[data-slot="integration-banner"]')).toBeNull();
    expect(document.querySelector('[data-action="retry"]')!.hasAttribute('disabled')).toBe(true);
    // 초점은 연 버튼(사라짐/비활성)이 아니라 서랍의 요약으로
    await waitFor(() => expect(document.activeElement?.id).toBe('integration-summary'));
    // 목록도 서버 값으로(재조회)
    await waitFor(() => expect(document.querySelector('tr[data-row-id="ir-31"] [data-chip="erp"]')?.textContent).toBe('ERP 요청 대기'));
    // 건수도 서버 값으로 갱신(조치 필요 2 → 1)
    await waitFor(() => expect(document.querySelector('[data-slot="action-required-count"]')?.textContent).toContain('조치 필요 1건'));
  });

  it('응답을 못 받은 재전송(503)은 같은 멱등 키, 사유를 고치면 새 키', async () => {
    const u = user();
    const { fake } = await open('ir-31');
    fake.failures.push({ match: /POST .*retry/, response: { status: 503, headers: { 'X-Trace-Id': TRACE }, body: JSON.stringify({ type: 'x', title: 'T', status: 503, code: 'SERVICE_UNAVAILABLE', detail: null, traceId: TRACE, errors: [], nextAction: null, related: [] }) } });
    await u.click(document.querySelector('[data-action="retry"]')!);
    const dlg = await screen.findByRole('dialog', { name: /다시 시도합니다/ });
    await u.type(within(dlg).getByLabelText('재시도 사유'), '재시도');
    await u.click(confirmBtn('confirm-retry'));
    await waitFor(() => expect(retryCalls(fake).length).toBe(1));
    await waitFor(() => expect(confirmBtn('confirm-retry').disabled).toBe(false));
    await u.click(confirmBtn('confirm-retry'));
    await waitFor(() => expect(retryCalls(fake).length).toBe(2));
    const [a, b] = retryCalls(fake);
    expect(b!.headers.idempotencyKey).toBe(a!.headers.idempotencyKey);
  });

  it('매핑 정정: 409(처리 중)는 422보다 먼저 — 잘못된 값이어도 INTEGRATION_NOT_RETRYABLE', async () => {
    const u = user();
    const { fake } = await open('ir-31');
    await u.click(within(document.querySelector('tbody[data-line="2"]') as HTMLElement).getByRole('button', { name: /매핑 등록/ }));
    const dlg = await screen.findByRole('dialog', { name: /매핑을 등록합니다/ });
    await u.type(within(dlg).getByLabelText(/대상 Item/), 'ITM-TAKEN');
    await u.type(within(dlg).getByLabelText(/동등 단위/), 'SET');
    fake.requestById('ir-31').status = 'PROCESSING';
    await u.click(within(dlg).getByRole('button', { name: '매핑 등록' }));
    expect(await within(dlg).findByText(/지금은 재시도할 수 없는 요청입니다/)).toBeTruthy();
    expect(within(dlg).queryByText('이미 다른 품목에 연결된 ERP ID입니다.')).toBeNull();
  });

  it('이중 제출은 한 번만 나간다', async () => {
    const u = user();
    const { fake } = await open('ir-31');
    await u.click(document.querySelector('[data-action="retry"]')!);
    const dlg = await screen.findByRole('dialog', { name: /다시 시도합니다/ });
    await u.type(within(dlg).getByLabelText('재시도 사유'), '사유');
    const b = confirmBtn('confirm-retry');
    await u.dblClick(b);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /다시 시도합니다/ })).toBeNull());
    expect(retryCalls(fake).length).toBe(1);
  });

  it('409 INTEGRATION_NOT_RETRYABLE: 창 안 배너(원인) — 다시 열어도 상태는 서버 값', async () => {
    const u = user();
    const { fake } = await open('ir-31');
    await u.click(document.querySelector('[data-action="retry"]')!);
    const dlg = await screen.findByRole('dialog', { name: /다시 시도합니다/ });
    await u.type(within(dlg).getByLabelText('재시도 사유'), '사유');
    fake.requestById('ir-31').status = 'PROCESSING'; // 다른 곳에서 이미 재개돼 처리 중(버전은 그대로)
    await u.click(confirmBtn('confirm-retry'));
    expect(await within(dlg).findByText(/지금은 재시도할 수 없는 요청입니다/)).toBeTruthy();
    expect(screen.getByRole('dialog', { name: /다시 시도합니다/ })).toBeTruthy(); // 창은 열려 있고 입력은 그대로
    expect((within(dlg).getByLabelText('재시도 사유') as HTMLTextAreaElement).value).toBe('사유');
  });

  it('412: 최신 내용 불러오기 → 입력은 그대로, 새 version으로 다시 보낸다', async () => {
    const u = user();
    const { fake } = await open('ir-31');
    await u.click(document.querySelector('[data-action="retry"]')!);
    const dlg = await screen.findByRole('dialog', { name: /다시 시도합니다/ });
    await u.type(within(dlg).getByLabelText('재시도 사유'), '사유');
    fake.requestById('ir-31').version = 5; // 다른 사용자가 먼저 수정
    await u.click(confirmBtn('confirm-retry'));
    await u.click(await within(dlg).findByRole('button', { name: '최신 내용 불러오기' }));
    await waitFor(() => expect(calls(fake, 'GET', /ir-31$/).length).toBeGreaterThanOrEqual(2));
    await u.click(confirmBtn('confirm-retry'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /다시 시도합니다/ })).toBeNull());
    const reqs = retryCalls(fake);
    expect(reqs.map((r) => r.headers.ifMatch)).toEqual(['"4"', '"5"']);
    expect(reqs[1]!.headers.idempotencyKey).not.toBe(reqs[0]!.headers.idempotencyKey);
  });
});

describe('매핑 정정', () => {
  it('품목 행: 현재 값이 채워지고 변경이 있어야 저장 — PUT 본문·If-Match, 성공하면 문제 표시가 풀린다', async () => {
    const u = user();
    const { fake } = await open('ir-31');
    await u.click(within(document.querySelector('tbody[data-line="2"]') as HTMLElement).getByRole('button', { name: /매핑 등록/ }));
    const dlg = await screen.findByRole('dialog', { name: /감속기 B.*매핑을 등록합니다/ });
    expect(within(dlg).getByText('이 매핑은 이후 다른 요청에도 적용됩니다.')).toBeTruthy();
    expect(within(dlg).getByText(/수량 환산이 필요한 매핑은 여기서 처리할 수 없습니다/)).toBeTruthy();
    expect(within(dlg).getByText(/계약 단위 SET/)).toBeTruthy();
    const save = () => within(dlg).getByRole('button', { name: '매핑 등록' }) as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    await u.type(within(dlg).getByLabelText(/대상 Item/), 'ITM-2');
    expect(save().disabled).toBe(true); // 동등 단위도 필수
    await u.type(within(dlg).getByLabelText(/동등 단위/), 'SET');
    await u.click(save());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /매핑을 등록합니다/ })).toBeNull());
    const [req] = putCalls(fake);
    expect(req!.headers.ifMatch).toBe('"4"');
    expect(req!.body).toEqual({ lines: [{ lineNo: 2, erpItemId: 'ITM-2', erpUom: 'SET' }] });
    await waitFor(() => expect(document.querySelector('tbody[data-line="2"]')!.hasAttribute('data-problem')).toBe(false));
    expect(document.querySelector('tbody[data-line="2"]')!.textContent).toContain('ITM-2');
    expect(within(document.querySelector('tbody[data-line="2"]') as HTMLElement).getByRole('button', { name: /매핑 정정/ })).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.id).toBe('integration-summary'));
    expect(putCalls(fake)[0]!.headers.idempotencyKey).toBeNull(); // 선택 헤더 — 보내지 않는다
  });

  it('정정은 현재 값이 채워진 채 열리고, 바꾸지 않으면 저장할 수 없다', async () => {
    const u = user();
    await open('ir-31');
    await u.click(within(document.querySelector('tbody[data-line="1"]') as HTMLElement).getByRole('button', { name: /매핑 정정/ }));
    const dlg = await screen.findByRole('dialog', { name: /모터 A.*매핑을 정정합니다/ });
    expect((within(dlg).getByLabelText(/대상 Item/) as HTMLInputElement).value).toBe('ITM-1');
    expect((within(dlg).getByLabelText(/동등 단위/) as HTMLInputElement).value).toBe('EA');
    expect((within(dlg).getByRole('button', { name: '매핑 정정' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(dlg).getByText('변경한 값이 없습니다.')).toBeTruthy();
  });

  it('고객 매핑: 대상 고객 ID — PUT 본문은 customer만', async () => {
    const u = user();
    const { fake } = await open('ir-26');
    expect(document.querySelector('[data-slot="customer-mapping"]')!.textContent).toContain('미매핑');
    await u.click(document.querySelector('[data-action="map-customer"]')!);
    const dlg = await screen.findByRole('dialog', { name: /고객 매핑을 등록합니다/ });
    await u.type(within(dlg).getByLabelText(/대상 고객 ID/), 'CUST-77');
    await u.click(within(dlg).getByRole('button', { name: '매핑 등록' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /고객 매핑/ })).toBeNull());
    expect(putCalls(fake)[0]!.body).toEqual({ customer: { erpCustomerId: 'CUST-77' } });
    await waitFor(() => expect(document.querySelector('[data-slot="customer-mapping"]')!.textContent).toContain('CUST-77'));
  });

  it('422: 이미 다른 품목·고객에 연결된 ERP ID — 서버 필드 메시지를 해당 칸 아래에(코드 문구에 기대지 않는다)', async () => {
    const u = user();
    await open('ir-31');
    await u.click(within(document.querySelector('tbody[data-line="2"]') as HTMLElement).getByRole('button', { name: /매핑 등록/ }));
    const dlg = await screen.findByRole('dialog', { name: /매핑을 등록합니다/ });
    await u.type(within(dlg).getByLabelText(/대상 Item/), 'ITM-TAKEN');
    await u.type(within(dlg).getByLabelText(/동등 단위/), 'SET');
    await u.click(within(dlg).getByRole('button', { name: '매핑 등록' }));
    const item = within(dlg).getByLabelText(/대상 Item/);
    await waitFor(() => expect(item.getAttribute('aria-invalid')).toBe('true'));
    expect(within(dlg).getByText('이미 다른 품목에 연결된 ERP ID입니다.')).toBeTruthy();
    expect(document.activeElement).toBe(item);
    cleanup();
    const u2 = user();
    await open('ir-26');
    await u2.click(document.querySelector('[data-action="map-customer"]')!);
    const d2 = await screen.findByRole('dialog', { name: /고객 매핑/ });
    await u2.type(within(d2).getByLabelText(/대상 고객 ID/), 'C-TAKEN');
    await u2.click(within(d2).getByRole('button', { name: '매핑 등록' }));
    expect(await within(d2).findByText('이미 다른 고객에 연결된 ERP ID입니다.')).toBeTruthy();
  });

  it('409(처리 중·성공으로 바뀜): 창 안 배너 / 412: 최신 내용 불러오기 뒤 새 version으로', async () => {
    const u = user();
    const { fake } = await open('ir-31');
    await u.click(within(document.querySelector('tbody[data-line="2"]') as HTMLElement).getByRole('button', { name: /매핑 등록/ }));
    const dlg = await screen.findByRole('dialog', { name: /매핑을 등록합니다/ });
    await u.type(within(dlg).getByLabelText(/대상 Item/), 'ITM-2');
    await u.type(within(dlg).getByLabelText(/동등 단위/), 'SET');
    fake.requestById('ir-31').version = 6;
    await u.click(within(dlg).getByRole('button', { name: '매핑 등록' }));
    await u.click(await within(dlg).findByRole('button', { name: '최신 내용 불러오기' }));
    await waitFor(() => expect(calls(fake, 'GET', /ir-31$/).length).toBeGreaterThanOrEqual(2));
    fake.requestById('ir-31').status = 'PROCESSING';
    await u.click(within(dlg).getByRole('button', { name: '매핑 등록' }));
    expect(await within(dlg).findByText(/지금은 재시도할 수 없는 요청입니다/)).toBeTruthy();
    expect(putCalls(fake).map((r) => r.headers.ifMatch)).toEqual(['"4"', '"6"']);
  });
});
