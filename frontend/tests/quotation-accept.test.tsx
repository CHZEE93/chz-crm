// @vitest-environment jsdom
/**
 * V6-FE-c 고객 수락 기록 모달 — 필드 규칙, 담당자 선택지, 422 필드 매핑, 멱등 키·If-Match, 이중 제출, 실패 시 입력 유지, 409 4종, 성공 콜백.
 * 응답은 가짜 응답 계층(계약 ad6bcaa 기준, 고정 시각) — **실서버 대조 아님**(수락 핸들러는 그 시점에 미구현). 현재 날짜에 의존하지 않는다(`now` 주입).
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { problemBody } from '../src/dev/quotation-accept/fakeAcceptServer';
import { ACCEPT_TEXT, buildAcceptBody, checkAcceptedAt, checkEvidenceRef } from '../src/quotation-accept';
import { renderAccept, setupDom } from './helpers/acceptEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const dlg = () => screen.findByRole('dialog', { name: ACCEPT_TEXT.title });
const submit = (d: HTMLElement) => within(d).getByRole('button', { name: ACCEPT_TEXT.submit }) as HTMLButtonElement;

/** 담당자 선택 → 채널 → 시각(기업 시간대 14:20 = 05:20Z) → 증빙 */
async function fill(d: HTMLElement, o: { contact?: string; channel?: string; at?: string; evidence?: string } = {}) {
  const u = user();
  const sel = (await within(d).findByLabelText('고객 담당자')) as HTMLSelectElement;
  await waitFor(() => expect(sel.disabled).toBe(false));
  await u.selectOptions(sel, o.contact ?? 'ct-1');
  await u.click(within(d).getByRole('radio', { name: o.channel ?? '이메일' }));
  fireEvent.change(within(d).getByLabelText('실제 수락 시각'), { target: { value: o.at ?? '2026-11-29T14:20' } });
  const ev = within(d).getByLabelText('증빙 참조');
  await u.clear(ev);
  await u.type(ev, o.evidence ?? 'CNT-2026-114');
}

describe('필드 규칙', () => {
  it('비면 수락 기록 불가 + 사유 한 줄, 담당자는 그 고객의 활성 담당자 선택지, 기록자·안내 문구가 있다', async () => {
    const { server } = renderAccept();
    const d = await dlg();
    expect(submit(d).disabled).toBe(true);
    const sel = (await within(d).findByLabelText('고객 담당자')) as HTMLSelectElement;
    await waitFor(() => expect(d.textContent).toContain('필수 항목(채널, 실제 수락 시각, 증빙 참조 외 1개)')); // 선택지를 불러온 뒤에야 담당자도 필수로 센다(네 칸 중 셋만 나열)
    expect([...sel.options].map((o) => o.textContent)).toEqual(['담당자 선택', '김도윤 부장', '박서연 과장']);
    expect(d.textContent).toContain('세림전자의 활성 담당자');
    expect(d.textContent).toContain(ACCEPT_TEXT.warning);
    expect(d.querySelector('[data-slot="accept-summary"]')?.textContent).toContain('Q-0098 개정 2 · 공급가액 76,000,000원 · 합계 83,600,000원');
    expect(d.querySelector('[data-slot="accept-summary"]')?.textContent).toContain('유효기한 2026-12-15 (Asia/Seoul)');
    expect(d.querySelector('[data-slot="accept-recorder"]')?.textContent).toContain('지은솔 (자동)');
    expect(d.querySelector('input[type="file"]')).toBeNull(); // 증빙은 문자열만
    expect(within(d).getByLabelText('실제 수락 시각').closest('[data-field]')?.textContent).toContain('발송(11-27 10:00) 이후, 현재 이전');
    expect(server.posts()).toHaveLength(0);
  });

  it('채널 기타면 사유 칸이 나타나 필수가 되고, 다른 채널이면 사라지며 본문에도 없다', async () => {
    const u = user();
    const { server, done } = renderAccept();
    const d = await dlg();
    await fill(d, { channel: '기타' });
    const note = within(d).getByLabelText('채널 사유');
    expect(submit(d).disabled).toBe(true);
    expect(d.textContent).toMatch(/필수 항목\(채널 사유\)/);
    await u.type(note, '  전화 승인  ');
    await u.click(within(d).getByRole('radio', { name: '이메일' }));
    expect(within(d).queryByLabelText('채널 사유')).toBeNull();
    await u.click(within(d).getByRole('radio', { name: '기타' }));
    expect(within(d).getByLabelText('채널 사유')).toHaveProperty('value', '  전화 승인  '); // 채널을 되돌려도 입력은 남는다
    await u.click(submit(d));
    await waitFor(() => expect(done).toHaveLength(1));
    expect(server.posts()[0]!.body).toMatchObject({ channel: 'OTHER', channelNote: '전화 승인' });
    cleanup();
    const second = renderAccept();
    const d2 = await dlg();
    await fill(d2);
    await user().click(submit(d2));
    await waitFor(() => expect(second.done).toHaveLength(1));
    expect(second.server.posts()[0]!.body).not.toHaveProperty('channelNote');
  });

  it('활성 담당자가 없으면 안내하고 수락 기록을 막는다', async () => {
    const { server } = renderAccept();
    const d = await dlg();
    await within(d).findByLabelText('고객 담당자');
    cleanup();
    // 담당자 0명인 고객: 가짜 서버의 조회를 빈 목록으로 바꾼다
    const empty = { ...server, fetch: (async (i: RequestInfo | URL, init?: RequestInit) => (String(i).includes('/contacts') ? new Response(JSON.stringify({ items: [], page: 1, pageSize: 100, total: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } }) : server.fetch(i, init))) as typeof fetch };
    renderAccept({ server: empty });
    const d2 = await dlg();
    await waitFor(() => expect(d2.textContent).toContain(ACCEPT_TEXT.contactNone));
    expect(submit(d2).disabled).toBe(true);
  });

  it('시각 사전 안내: 현재 이후·발송 이전이면 칸 아래에 문구가 나오고 보내지 않는다(주입한 now 기준)', async () => {
    const { server } = renderAccept();
    const d = await dlg();
    await fill(d, { at: '2026-11-29T16:00' }); // now = 15:00 KST
    await user().click(submit(d));
    await waitFor(() => expect(d.textContent).toContain('발송 시각(11-27 10:00) 이후, 현재 이전이어야 합니다.'));
    expect(within(d).getByLabelText('실제 수락 시각').getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(within(d).getByLabelText('실제 수락 시각'), { target: { value: '2026-11-27T09:59' } });
    await user().click(submit(d));
    expect(d.querySelectorAll('[data-field-error]')).toHaveLength(1);
    expect(server.posts()).toHaveLength(0);
  });

  it('증빙 참조 사전 검사: 공백뿐이면 필수(버튼 비활성), 형식 오류는 칸 아래 문구', async () => {
    expect(checkEvidenceRef('   ')).toBeNull();
    expect(checkEvidenceRef('PO-1')).toBeNull();
    expect(checkEvidenceRef('https://example.invalid/doc/1')).toBeNull();
    expect(checkEvidenceRef('https://bad url')).toBe(ACCEPT_TEXT.evidenceInvalid);
    expect(checkEvidenceRef('http://')).toBe(ACCEPT_TEXT.evidenceInvalid);
    expect(checkEvidenceRef('a\u0007b')).toBe(ACCEPT_TEXT.evidenceInvalid);
    const { server } = renderAccept();
    const d = await dlg();
    await fill(d, { evidence: '   ' });
    expect(submit(d).disabled).toBe(true);
    await user().clear(within(d).getByLabelText('증빙 참조'));
    await user().type(within(d).getByLabelText('증빙 참조'), 'https://bad url');
    await user().click(submit(d));
    await waitFor(() => expect(d.textContent).toContain(ACCEPT_TEXT.evidenceInvalid));
    expect(server.posts()).toHaveLength(0);
  });

  it('checkAcceptedAt·buildAcceptBody 순수 함수 — 경계는 이상·이하, 시각은 기업 시간대 → UTC', () => {
    const o = { sentAt: '2026-11-27T01:00:00.000Z', now: new Date('2026-11-29T06:00:00.000Z'), timezone: 'Asia/Seoul' };
    expect(checkAcceptedAt('2026-11-27T10:00', o)).toBeNull(); // 발송 시각 이상
    expect(checkAcceptedAt('2026-11-29T15:00', o)).toBeNull(); // 현재 이하
    expect(checkAcceptedAt('2026-11-29T15:01', o)).toMatch(/현재 이전/);
    expect(checkAcceptedAt('2026-11-27T09:59', o)).toMatch(/발송 시각\(11-27 10:00\)/);
    expect(checkAcceptedAt('', o)).toBeNull();
    expect(buildAcceptBody({ contactId: 'c', channel: 'EMAIL', channelNote: 'x', customerAcceptedAt: '2026-11-29T14:20', evidenceRef: ' R ' }, 'Asia/Seoul')).toEqual({ contactId: 'c', channel: 'EMAIL', customerAcceptedAt: '2026-11-29T05:20:00.000Z', evidenceRef: 'R' });
  });
});

describe('전송·성공', () => {
  it('POST — If-Match = 개정 version, 멱등 키 필수, 본문 5필드. 성공 뒤 토스트 + onDone(수락된 개정)', async () => {
    const { server, done } = renderAccept();
    const d = await dlg();
    await fill(d, { evidence: '  CNT-2026-114  ' });
    expect(submit(d).disabled).toBe(false);
    await user().click(submit(d));
    await waitFor(() => expect(done).toHaveLength(1));
    const req = server.posts()[0]!;
    expect(req.path).toBe('/quotations/q-0098/revisions/2/actions/accept');
    expect(req.ifMatch).toBe('"5"');
    expect(req.key).toBeTruthy();
    expect(req.body).toEqual({ contactId: 'ct-1', channel: 'EMAIL', customerAcceptedAt: '2026-11-29T05:20:00.000Z', evidenceRef: 'CNT-2026-114' });
    expect(screen.getByText(ACCEPT_TEXT.done)).toBeTruthy();
    expect((done[0] as { status: string; version: number }).status).toBe('ACCEPTED');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('누르는 즉시 비활성 + 진행 표시, 더블 클릭·Enter 연타에도 요청은 1건', async () => {
    const { server, done } = renderAccept({ latencyMs: 40 });
    const d = await dlg();
    await fill(d);
    const btn = submit(d);
    fireEvent.click(btn);
    fireEvent.click(btn);
    fireEvent.submit(d.querySelector('form')!);
    const main = d.querySelector<HTMLButtonElement>('[data-action="submit"]')!;
    await waitFor(() => expect(main.disabled).toBe(true));
    expect(d.querySelector('.c-spin')).toBeTruthy();
    expect(d.textContent).toContain(ACCEPT_TEXT.pending);
    await waitFor(() => expect(done).toHaveLength(1));
    expect(server.posts()).toHaveLength(1);
  });

  it('응답 유실 → 같은 입력의 재시도는 같은 멱등 키·같은 If-Match, 서버는 첫 결과를 준다(요청 1건 처리)', async () => {
    const { server, done } = renderAccept({ scenario: 'lostResponse' });
    const d = await dlg();
    await fill(d);
    await user().click(submit(d));
    await waitFor(() => expect(within(d).getByRole('alert')).toBeTruthy());
    expect(done).toHaveLength(0);
    expect(within(d).getByLabelText('증빙 참조')).toHaveProperty('value', 'CNT-2026-114'); // 입력 유지
    await user().click(within(d).getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(done).toHaveLength(1));
    const [first, second] = server.posts();
    expect(second!.key).toBe(first!.key);
    expect(second!.ifMatch).toBe(first!.ifMatch);
    expect(second!.body).toEqual(first!.body);
  });

  it('서버가 응답한 실패 뒤 입력을 고쳐 다시 제출하면 새 멱등 키', async () => {
    const { server, done } = renderAccept();
    server.forceNext(422, problemBody(422, 'VALIDATION_ERROR', { errors: [{ field: 'evidenceRef', code: 'INVALID_FORMAT', message: 'bad' }], nextAction: 'FIX_FIELDS' }));
    const d = await dlg();
    await fill(d, { evidence: 'DOC-1' });
    await user().click(submit(d));
    await waitFor(() => expect(d.textContent).toContain(ACCEPT_TEXT.evidenceInvalid));
    await user().clear(within(d).getByLabelText('증빙 참조'));
    await user().type(within(d).getByLabelText('증빙 참조'), 'DOC-2');
    await user().click(submit(d));
    await waitFor(() => expect(done).toHaveLength(1));
    const [a, b] = server.posts();
    expect(a!.key).toBeTruthy();
    expect(b!.key).not.toBe(a!.key);
    expect(b!.body).toMatchObject({ evidenceRef: 'DOC-2' });
  });
});

describe('실패 — 모달과 입력 유지', () => {
  it('422 errors[] 네 필드가 한 번에 각 칸 아래(문서 문구)에, 첫 오류 칸(문서 순서)으로 초점', async () => {
    const { server, done } = renderAccept();
    server.forceNext(
      422,
      problemBody(422, 'VALIDATION_ERROR', {
        errors: [
          { field: 'contactId', code: 'INVALID_CHOICE', message: 'x' },
          { field: 'channelNote', code: 'REQUIRED', message: 'x' },
          { field: 'customerAcceptedAt', code: 'ACCEPTED_AT_OUT_OF_RANGE', message: 'x' },
          { field: 'evidenceRef', code: 'EVIDENCE_REF_REQUIRED', message: 'x' },
        ],
        nextAction: 'FIX_FIELDS',
      }),
    );
    const d = await dlg();
    await fill(d, { channel: '기타' });
    await user().type(within(d).getByLabelText('채널 사유'), '전화');
    await user().click(submit(d));
    await waitFor(() => expect(d.querySelectorAll('[data-field-error]').length).toBe(4));
    await waitFor(() => expect(d.querySelector('[data-field="contactId"] [data-field-error]')?.textContent).toBe(ACCEPT_TEXT.contactInvalid));
    const err = (f: string) => d.querySelector(`[data-field="${f}"] [data-field-error]`)?.textContent;
    expect(err('contactId')).toBe(ACCEPT_TEXT.contactInvalid);
    expect(err('channelNote')).toBe(ACCEPT_TEXT.noteRequired);
    expect(err('customerAcceptedAt')).toBe('발송 시각(11-27 10:00) 이후, 현재 이전이어야 합니다.');
    expect(err('evidenceRef')).toBe(ACCEPT_TEXT.evidenceInvalid);
    expect(within(d).getByRole('alert').textContent).toContain('4개 항목을 확인해주세요.');
    expect(document.activeElement).toBe(within(d).getByLabelText('고객 담당자'));
    // 입력은 그대로
    expect(within(d).getByLabelText('증빙 참조')).toHaveProperty('value', 'CNT-2026-114');
    expect(within(d).getByLabelText('채널 사유')).toHaveProperty('value', '전화');
    expect(done).toHaveLength(0);
    expect(server.revision().status).toBe('SENT');
  });

  it.each([
    ['expired', 'QUOTATION_EXPIRED', '개정 작성'],
    ['notLatest', 'NOT_LATEST_REVISION', '최신 개정 열기'],
    ['invalidState', 'INVALID_STATE_TRANSITION', '최신 내용 불러오기'],
    ['alreadyAccepted', 'ALREADY_ACCEPTED', '최신 내용 불러오기'],
  ] as const)('409 %s → 모달 안 배너(%s) + 다음 조치 `%s`, 모달·입력 유지, 요청 참조', async (scenario, code, action) => {
    const { done } = renderAccept({ scenario });
    const d = await dlg();
    await fill(d);
    await user().click(submit(d));
    const banner = await within(d).findByRole('alert');
    expect(banner.getAttribute('data-error-code')).toBe(code);
    expect(within(banner).getByRole('button', { name: action })).toBeTruthy();
    expect(banner.textContent).toContain('요청 참조');
    expect(screen.getByRole('dialog', { name: ACCEPT_TEXT.title })).toBeTruthy();
    expect(within(d).getByLabelText('증빙 참조')).toHaveProperty('value', 'CNT-2026-114');
    expect(submit(d).disabled).toBe(false);
    expect(done).toHaveLength(0);
  });

  it('409 화면 이동 조치(개정 작성·최신 개정 열기)는 호출부로 넘기고, 최신 내용 불러오기는 개정을 다시 읽어 호출부에 알린다', async () => {
    const onNextAction = vi.fn();
    const onReloaded = vi.fn();
    const { server } = renderAccept({ scenario: 'expired', props: { onNextAction, onReloaded } });
    const d = await dlg();
    await fill(d);
    await user().click(submit(d));
    await user().click(await within(d).findByRole('button', { name: '개정 작성' }));
    expect(onNextAction).toHaveBeenCalledTimes(1);
    expect(onNextAction.mock.calls[0]![0]).toMatchObject({ nextAction: 'REVISE' });
    server.setScenario('invalidState');
    await user().click(submit(d));
    await user().click(await within(d).findByRole('button', { name: '최신 내용 불러오기' }));
    await waitFor(() => expect(onReloaded).toHaveBeenCalledTimes(1));
    expect(onReloaded.mock.calls[0]![0]).toMatchObject({ revisionNo: 2, version: 5 });
  });

  it('412: 최신 내용 불러오기 → 입력은 그대로, 다음 제출은 새 If-Match', async () => {
    const stale = { ...renderAccept().server.revision(), version: 4 };
    cleanup();
    const { server, done } = renderAccept({ props: { revision: stale } });
    const d = await dlg();
    await fill(d);
    await user().click(submit(d));
    const banner = await within(d).findByRole('alert');
    expect(banner.getAttribute('data-error-code')).toBe('VERSION_CONFLICT');
    await user().click(within(banner).getByRole('button', { name: '최신 내용 불러오기' }));
    await waitFor(() => expect(within(d).queryByRole('alert')).toBeNull());
    expect(within(d).getByLabelText('증빙 참조')).toHaveProperty('value', 'CNT-2026-114');
    await user().click(submit(d));
    await waitFor(() => expect(done).toHaveLength(1));
    expect(server.posts().map((p) => p.ifMatch)).toEqual(['"4"', '"5"']);
  });

  it('같은 입력으로 이미 수락된 견적에 다시 보내면 200으로 첫 결과(성공 처리)', async () => {
    const { server, done } = renderAccept();
    const d = await dlg();
    await fill(d);
    await user().click(submit(d));
    await waitFor(() => expect(done).toHaveLength(1));
    cleanup();
    // 같은 입력의 재요청(새 키, 개정 version은 수락 뒤 6) → 서버는 200 + 첫 결과
    const again = renderAccept({ server, props: { revision: { ...server.revision(), version: 6, sentAt: '2026-11-27T01:00:00.000Z' } } });
    const d2 = await dlg();
    await fill(d2);
    await user().click(submit(d2));
    await waitFor(() => expect(again.done).toHaveLength(1));
    expect(server.posts().at(-1)!.key).not.toBe(server.posts()[0]!.key);
    expect(server.revision().version).toBe(6);
  });

  it('다른 입력으로 이미 수락된 견적은 409 ALREADY_ACCEPTED', async () => {
    const { server } = renderAccept();
    const d = await dlg();
    await fill(d);
    await user().click(submit(d));
    await waitFor(() => expect(server.revision().status).toBe('ACCEPTED'));
    cleanup();
    renderAccept({ server, props: { revision: { ...server.revision(), version: 6 } } });
    const d2 = await dlg();
    await fill(d2, { evidence: 'OTHER-DOC' });
    await user().click(submit(d2));
    const banner = await within(d2).findByRole('alert');
    expect(banner.getAttribute('data-error-code')).toBe('ALREADY_ACCEPTED');
  });
});
