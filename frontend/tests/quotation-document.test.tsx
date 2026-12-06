// @vitest-environment jsdom
/**
 * V6-FE-a 견적 문서 화면 — 헤더·개정 선택(URL)·최신 아님 읽기 전용·availableActions 경우별(편집 가능 / 사유별 읽기 전용 / 좁은 폭)·조건 수정(PATCH, 개정 version)·개정 만들기(사유 필수, 계보 version)·개정 이력·권한별.
 * 응답은 계약(64158ac) 기준의 가짜 서버(tests/helpers/quotationEnv). 시각 고정.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { FAKE_USERS } from '../src/auth/fakeUsers';
import { ACCOUNT, QID, callsOf, cleanupAll, createQuotationServer, makeLine, region, renderQuotation, type RevSpec } from './helpers/quotationEnv';

afterEach(cleanupAll);

const TWO: RevSpec[] = [
  { revisionNo: 1, status: 'REJECTED', lines: [makeLine(1)] },
  { revisionNo: 2, status: 'DRAFT', lines: [makeLine(1), makeLine(2)] },
];

async function ready() {
  await waitFor(() => expect(document.querySelector('[data-slot="quotation-document"]')).toBeTruthy());
}

describe('견적 문서 화면 — 헤더·개정', () => {
  it('헤더: 견적 번호·개정·상태 칩(유효 상태)·고객사·영업기회 링크·유효 기한·합계, 본문은 조건 → 품목 표 → 합계', async () => {
    const s = createQuotationServer();
    renderQuotation(s, `/quotes/${QID}`);
    await ready();
    expect(screen.getByRole('heading', { name: 'Q-0098' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '개정 1' })).toBeTruthy();
    expect(document.querySelector('.c-rh-title [data-chip="status"]')?.textContent).toBe('작성중');
    const fields = document.querySelector('[data-slot="record-fields"]')!.textContent!;
    expect(fields).toContain(ACCOUNT.name);
    expect(fields).toContain('OP-0412 라인 증설');
    expect(fields).toContain('2026-12-31');
    expect(fields).toContain('원');
    expect(screen.getByRole('link', { name: /OP-0412/ }).getAttribute('href')).toBe('/opportunities/00000000-0000-4000-8000-000000000002');
    // 문서 순서: 조건 → 품목 → 합계
    const order = ['견적 조건', '품목'].map((t) => screen.getByRole('heading', { name: new RegExp(t) }));
    expect(order[0]!.compareDocumentPosition(order[1]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector('[data-slot="quotation-totals"]')).toBeTruthy();
    // 서버 합계 그대로: 라인 2건(10 × 5,200,000 / 10 × 2,400,000) → 공급가액 76,000,000
    expect(document.querySelector('[data-total="subtotal"] .amt')?.textContent).toContain('76,000,000');
    expect(document.querySelector('[data-total="grandTotal"] .amt')?.textContent).toContain('83,600,000');
    // 이 단위에는 상태 전이 버튼이 없다
    for (const name of [/승인/, /발송/, /수락/, /거절/, /철회/, /제출/]) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.getAllByRole('tab').map((t) => t.textContent!.trim())).toEqual(['견적서', '개정·상태 이력']);
  });

  it('개정 선택은 URL: 기본 최신 개정, 메뉴로 이전 개정을 고르면 ?rev=n, 이전 개정은 읽기 전용 + 최신 개정 열기', async () => {
    const user = userEvent.setup();
    const s = createQuotationServer(TWO);
    const { router } = renderQuotation(s, `/quotes/${QID}`);
    await ready();
    expect(screen.getByRole('button', { name: '개정 2' })).toBeTruthy();
    expect(document.querySelectorAll('[data-slot="lines-edit"] tbody tr')).toHaveLength(2); // 최신 DRAFT는 편집 표
    await user.click(screen.getByRole('button', { name: '개정 2' }));
    const items = screen.getAllByRole('menuitemradio').map((i) => i.textContent);
    expect(items[0]).toContain('개정 2');
    expect(items[0]).toContain('최신');
    expect(items[1]).toContain('개정 1');
    expect(items[1]).toContain('반려됨');
    await user.click(screen.getByRole('menuitemradio', { name: /개정 1/ }));
    await waitFor(() => expect(router.state.location.search).toBe('?rev=1'));
    await waitFor(() => expect(document.querySelector('[data-slot="lines-readonly"]')).toBeTruthy());
    // 읽기 전용 + 사유(NOT_LATEST_REVISION) + 최신 개정 열기, 편집 입력 0
    expect(document.querySelector('[data-slot="lines-edit"]')).toBeNull();
    expect(document.querySelectorAll('[data-slot="quotation-document"] input')).toHaveLength(0);
    expect(document.querySelector('[data-slot="readonly-reason"]')?.textContent).toContain('최신 개정이 아닙니다');
    expect(document.querySelector('[data-slot="older-revision"]')?.textContent).toBe('최신 개정은 개정 2입니다.');
    expect(callsOf(s, 'GET', /\/revisions\/1$/)).toHaveLength(1);
    expect(document.querySelector('[data-action="update"]')?.getAttribute('aria-disabled')).toBe('true'); // 이전 개정은 수정 불가(사유와 함께 비활성)
    // 헤더의 최신 개정 열기(링크) → ?rev 없음
    await user.click(screen.getAllByRole('link', { name: '최신 개정 열기' })[0]!);
    await waitFor(() => expect(router.state.location.search).toBe(''));
    await waitFor(() => expect(document.querySelector('[data-slot="lines-edit"]')).toBeTruthy());
  });

  it('?rev=가 최신 번호이거나 잘못된 값이면 최신 개정(개정 단건을 따로 부르지 않는다)', async () => {
    const s = createQuotationServer(TWO);
    renderQuotation(s, `/quotes/${QID}?rev=2`);
    await ready();
    expect(callsOf(s, 'GET', /\/revisions\//)).toHaveLength(0);
  });

  it('개정 이력 탭: 개정 목록(번호·상태·작성자·합계)과 펼치면 상태 이력, 개정이 하나면 안내', async () => {
    const user = userEvent.setup();
    const s = createQuotationServer(TWO);
    const { router } = renderQuotation(s, `/quotes/${QID}`);
    await ready();
    await user.click(screen.getByRole('tab', { name: '개정·상태 이력' }));
    expect(router.state.location.search).toBe('?tab=history');
    const rows = [...document.querySelectorAll('[data-slot="revision-history"] > li')];
    expect(rows.map((r) => (r as HTMLElement).dataset.revision)).toEqual(['2', '1']);
    expect(rows[1]!.textContent).toContain('반려됨');
    expect(rows[1]!.textContent).toContain('지은솔');
    // 이전 개정의 이력은 펼칠 때 개정 단건을 읽는다
    await user.click(within(rows[1] as HTMLElement).getByRole('button', { name: '상태 이력 보기' }));
    await waitFor(() => expect(document.querySelector('[data-slot="status-history"]')).toBeTruthy());
    expect(callsOf(s, 'GET', /\/revisions\/1$/)).toHaveLength(1);
    expect(document.querySelector('[data-slot="status-history"]')!.textContent).toContain('작성중(개정 작성)');
    expect(document.querySelector('.c-qhist-note')).toBeNull();
  });

  it('개정이 하나면 개정 이력 탭에 `이전 개정이 없습니다.`', async () => {
    const user = userEvent.setup();
    renderQuotation(createQuotationServer(), `/quotes/${QID}?tab=history`);
    await waitFor(() => expect(document.querySelector('[data-slot="revision-history"]')).toBeTruthy());
    expect(screen.getByText('이전 개정이 없습니다.')).toBeTruthy();
    void user;
  });
});

describe('견적 문서 화면 — availableActions 경우별', () => {
  it('최신 DRAFT + save-lines 가능 → 편집 표(넓은 화면). 수정 버튼, 개정 만들기는 없다', async () => {
    renderQuotation(createQuotationServer(), `/quotes/${QID}`);
    await ready();
    expect(document.querySelector('[data-slot="lines-edit"]')).toBeTruthy();
    expect(screen.getByRole('button', { name: '수정' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /개정 작성/ })).toBeNull(); // 서버가 revise를 enabled:false로 내려도(작성중) 그리지 않는다
    expect(document.querySelector('[data-slot="readonly-reason"]')).toBeNull();
  });

  it('QUOTATION_NOT_EDITABLE(반려됨, 개정 만들기 가능) → 읽기 전용 + 사유 + 개정 만들기', async () => {
    const s = createQuotationServer([{ revisionNo: 1, status: 'REJECTED', lines: [makeLine(1)] }]);
    renderQuotation(s, `/quotes/${QID}`);
    await ready();
    expect(document.querySelector('[data-slot="lines-edit"]')).toBeNull();
    expect(document.querySelector('[data-slot="readonly-reason"]')?.textContent).toContain('작성중 상태에서만 수정할 수 있습니다.');
    expect(screen.getAllByRole('button', { name: /개정 작성/ }).length).toBeGreaterThan(0);
  });

  it('update가 비활성이면 버튼은 비활성 + 사유', async () => {
    const s = createQuotationServer([{ revisionNo: 1, status: 'REJECTED', lines: [makeLine(1)] }]);
    renderQuotation(s, `/quotes/${QID}`);
    await ready();
    // 서버가 update를 enabled:false로 준다 → 그려지되 aria-disabled(위 테스트의 queryByRole은 숨은 이름 불일치가 아니라 목록 구성 차이를 보지 않는다)
    const btn = document.querySelector('[data-action="update"]');
    expect(btn?.getAttribute('aria-disabled')).toBe('true');
  });

  it('INVALID_STATE_TRANSITION + 영업기회 종료 → `종료된 영업기회의 견적은 수정할 수 없습니다.`', async () => {
    const s = createQuotationServer(undefined, { oppStatus: 'LOST' });
    renderQuotation(s, `/quotes/${QID}`);
    await ready();
    expect(document.querySelector('[data-slot="readonly-reason"]')?.textContent).toContain('종료된 영업기회의 견적은 수정할 수 없습니다.');
    expect(document.querySelector('[data-slot="lines-edit"]')).toBeNull();
  });

  it('권한 없음(availableActions 빈 목록) → 읽기 전용, 수정·개정 만들기 버튼 없음', async () => {
    const s = createQuotationServer(undefined, { noActions: true });
    renderQuotation(s, `/quotes/${QID}`);
    await ready();
    expect(document.querySelector('[data-slot="lines-readonly"]')).toBeTruthy();
    expect(document.querySelector('[data-slot="readonly-reason"]')?.textContent).toContain('권한이 없습니다');
    expect(document.querySelector('[data-action="update"]')).toBeNull();
    expect(document.querySelector('[data-action="revise"]')).toBeNull();
  });

  it('좁은 폭(< 1100): 편집 가능해도 읽기 전용 표 + 안내, 편집 입력 0', async () => {
    renderQuotation(createQuotationServer(), `/quotes/${QID}`, { wide: false });
    await ready();
    expect(document.querySelector('[data-slot="lines-edit"]')).toBeNull();
    expect(document.querySelector('[data-slot="lines-readonly"]')).toBeTruthy();
    expect(document.querySelector('[data-slot="narrow-note"]')?.textContent).toBe('품목 편집은 더 넓은 화면에서 할 수 있습니다.');
    expect(document.querySelectorAll('[data-slot="quotation-document"] input')).toHaveLength(0);
  });

  it('유효 기한이 지난 작성중은 칩 옆에 `유효기간 경과`(주입한 시각 기준, 상태는 작성중 그대로)', async () => {
    const s = createQuotationServer([{ revisionNo: 1, status: 'DRAFT', lines: [makeLine(1)], validUntil: '2026-12-01' }]);
    renderQuotation(s, `/quotes/${QID}`);
    await ready();
    expect(document.querySelector('[data-slot="validity-passed"]')?.textContent).toContain('유효기간 경과');
    expect(document.querySelector('.c-rh-title [data-chip="status"]')?.textContent).toBe('작성중');
  });
});

describe('견적 문서 화면 — 조건 수정(PATCH)', () => {
  it('바뀐 필드만 보내고 If-Match는 개정 version, 성공하면 토스트와 갱신', async () => {
    const user = userEvent.setup();
    const s = createQuotationServer([{ revisionNo: 1, status: 'DRAFT', lines: [makeLine(1)], version: 7 }]);
    renderQuotation(s, `/quotes/${QID}`);
    await ready();
    await user.click(screen.getByRole('button', { name: '수정' }));
    const dialog = await screen.findByRole('dialog');
    const submit = within(dialog).getByRole('button', { name: '저장' });
    expect(submit.hasAttribute('disabled')).toBe(true); // 변경 없음
    const date = within(dialog).getByLabelText(/유효 기한/);
    await user.clear(date);
    await user.type(date, '2027-01-15');
    await waitFor(() => expect(submit.hasAttribute('disabled')).toBe(false));
    await user.click(submit);
    await waitFor(() => expect(callsOf(s, 'PATCH', /revisions\/1$/)).toHaveLength(1));
    const call = callsOf(s, 'PATCH', /revisions\/1$/)[0]!;
    expect(call.body).toEqual({ validUntil: '2027-01-15' }); // 보낸 필드만
    expect(call.headers.get('If-Match')).toBe('"7"'); // 개정 version (계보 version 3이 아니다)
    expect(call.headers.get('Idempotency-Key')).toBeNull();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('견적 조건을 저장했습니다.')).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[data-slot="record-fields"]')!.textContent).toContain('2027-01-15'));
  });

  it('담당자를 비우면 contactId: null, 조건 문구를 지우면 terms: null', async () => {
    const user = userEvent.setup();
    const s = createQuotationServer();
    renderQuotation(s, `/quotes/${QID}`);
    await ready();
    await user.click(screen.getByRole('button', { name: '수정' }));
    const dialog = await screen.findByRole('dialog');
    await user.clear(within(dialog).getByLabelText('조건 문구'));
    const contact = await within(dialog).findByLabelText('고객 담당자');
    await waitFor(() => expect(contact.hasAttribute('disabled')).toBe(false));
    await user.selectOptions(contact, '');
    await user.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(callsOf(s, 'PATCH', /revisions\/1$/)).toHaveLength(1));
    expect(callsOf(s, 'PATCH', /revisions\/1$/)[0]!.body).toEqual({ contactId: null, terms: null });
  });

  it('유효 기한 오류(422)는 칸 아래, 412는 입력을 둔 채 최신 내용 불러오기', async () => {
    const user = userEvent.setup();
    const s = createQuotationServer();
    renderQuotation(s, `/quotes/${QID}`);
    await ready();
    await user.click(screen.getByRole('button', { name: '수정' }));
    const dialog = await screen.findByRole('dialog');
    const date = within(dialog).getByLabelText(/유효 기한/);
    await user.clear(date);
    await user.type(date, '2026-01-01');
    await user.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(within(dialog).getByText('유효일은 오늘(기업 시간대) 이후여야 합니다.')).toBeTruthy());
    expect(document.activeElement).toBe(date);
    // 412
    s.mode.patchFail = '412';
    await user.clear(date);
    await user.type(date, '2027-02-01');
    await user.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(within(dialog).getByText('다른 사용자가 먼저 수정했습니다.')).toBeTruthy());
    expect((date as HTMLInputElement).value).toBe('2027-02-01'); // 입력 유지
    await user.click(within(dialog).getByRole('button', { name: '최신 내용 불러오기' }));
    await user.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(callsOf(s, 'PATCH', /revisions\/1$/)).toHaveLength(3));
    expect(callsOf(s, 'PATCH', /revisions\/1$/)[2]!.headers.get('If-Match')).toBe('"3"'); // 서버의 새 개정 version
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('견적 문서 화면 — 개정 만들기', () => {
  it('사유 필수 → POST revise, If-Match는 계보 version, 새 개정으로 이동', async () => {
    const user = userEvent.setup();
    const s = createQuotationServer([{ revisionNo: 1, status: 'REJECTED', lines: [makeLine(1)], version: 9 }]);
    const { router } = renderQuotation(s, `/quotes/${QID}`);
    await ready();
    await user.click(screen.getAllByRole('button', { name: /개정 작성/ })[0]!);
    const dialog = await screen.findByRole('dialog');
    const submit = within(dialog).getByRole('button', { name: '개정 작성' });
    expect(submit.hasAttribute('disabled')).toBe(true); // 사유가 비면 주 버튼 비활성
    expect(within(dialog).getByText(/필수 항목\(개정 사유\)/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/개정 사유/), '  단가 재협의  ');
    await user.click(submit);
    await waitFor(() => expect(callsOf(s, 'POST', /actions\/revise$/)).toHaveLength(1));
    const call = callsOf(s, 'POST', /actions\/revise$/)[0]!;
    expect(call.body).toEqual({ fromRevisionNo: 1, reason: '단가 재협의' });
    expect(call.headers.get('If-Match')).toBe('"3"'); // 계보 version (개정 version 9가 아니다)
    expect(call.headers.get('Idempotency-Key')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('개정 2를 작성했습니다.')).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/quotes/${QID}`);
    await waitFor(() => expect(screen.getByRole('button', { name: '개정 2' })).toBeTruthy());
    expect(document.querySelector('.c-rh-title [data-chip="status"]')?.textContent).toBe('작성중');
    expect(document.querySelector('[data-slot="lines-edit"]')).toBeTruthy(); // 새 개정은 작성중 → 편집 가능
  });

  it('REASON_REQUIRED(422)는 사유 칸 아래에 표시하고 초점을 그 칸으로', async () => {
    const user = userEvent.setup();
    const s = createQuotationServer([{ revisionNo: 1, status: 'REJECTED', lines: [makeLine(1)] }], { reviseReasonRequired: true });
    renderQuotation(s, `/quotes/${QID}`);
    await ready();
    await user.click(screen.getAllByRole('button', { name: /개정 작성/ })[0]!);
    const dialog = await screen.findByRole('dialog');
    const reason = within(dialog).getByLabelText(/개정 사유/);
    await user.type(reason, '사유');
    await user.click(within(dialog).getByRole('button', { name: '개정 작성' }));
    await waitFor(() => expect(within(dialog).getByText('사유를 입력해주세요.')).toBeTruthy());
    expect(document.activeElement).toBe(reason);
    expect(screen.getByRole('dialog')).toBeTruthy(); // 창은 그대로
  });
});

describe('견적 문서 화면 — 불러오기·오류·권한', () => {
  it('없는 견적 → 같은 화면 `견적을 찾을 수 없습니다.`', async () => {
    renderQuotation(createQuotationServer(), `/quotes/00000000-0000-4000-8000-0000000000ff`);
    await waitFor(() => expect(region('quotation-detail')?.dataset.state).toBe('error'));
    expect(screen.getByText('견적을 찾을 수 없습니다.')).toBeTruthy();
  });

  it('불러오는 중에는 상태 영역 loading', async () => {
    renderQuotation({ fetch: (() => new Promise(() => {})) as unknown as typeof fetch }, `/quotes/${QID}`);
    await waitFor(() => expect(region('quotation-detail')?.dataset.state).toBe('loading'));
  });

  it('견적 읽기 권한이 없으면 화면 접근 불가', async () => {
    renderQuotation(createQuotationServer(), `/quotes/${QID}`, { user: FAKE_USERS.ADMIN });
    await waitFor(() => expect(screen.getByText('이 화면을 볼 권한이 없습니다.')).toBeTruthy());
  });
});
