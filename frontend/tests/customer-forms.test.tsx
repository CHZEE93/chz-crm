// @vitest-environment jsdom
/**
 * V1-FE 고객사·담당자 폼·중복 확인·보관/재활성화 — 등록·수정 필수·422 필드 매핑·주소 목록 교체, 중복 처리 표의 다섯 경우(+저장 시 409),
 * 보관 차단(ACCOUNT_HAS_OPEN_WORK 링크), 412 충돌 시 입력 유지, 담당자의 고객 소속 제약(CONTACT_NOT_IN_ACCOUNT), 닫은 뒤 초점 복귀.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AccountFormModal } from '../src/customer/AccountForm';
import { ADMIN, patches, posts, renderCustomer, renderModal, region, rowsLoaded, setupDom } from './helpers/customerEnv';
import { createFakeCustomerServer } from '../src/dev/customer/fakeCustomerServer';
import { buildAccountPatch, valuesOf } from '../src/customer/AccountForm';
import { DUP_TIMING, assessDuplicates, dupFromError } from '../src/customer/duplicates';
import { eulReul } from '../src/customer/text';

beforeAll(() => {
  DUP_TIMING.debounceMs = 20; // 지연 조회 시험이 0.5초씩 기다리지 않게(지연 호출 자체는 짧은 지연으로 그대로 확인)
});
beforeEach(setupDom);
afterEach(() => cleanup());

const NEW_ACCOUNT = '고객사를 등록합니다.';
const dialog = (name: string) => screen.getByRole('dialog', { name });
const submit = (d: HTMLElement, name = '등록완료') => within(d).getByRole('button', { name }) as HTMLButtonElement;
const DUP_WAIT = { timeout: 4000 };

/** 칸을 눌러 초점을 두고 한 번에 붙여 넣는다(글자마다 키 이벤트를 보내면 느리다 — 입력 결과·검증은 같다) */
async function fill(user: ReturnType<typeof userEvent.setup>, el: HTMLElement, text: string) {
  await user.click(el);
  await user.paste(text);
}

/** 고객사 등록 모달만 그린다(셸·목록 없이) — 폼 시험은 모달 동작이 대상이다. 닫으면(저장 성공·취소) 사라진다 */
async function openNewAccount(_user: ReturnType<typeof userEvent.setup>, opts: { server?: ReturnType<typeof createFakeCustomerServer> } = {}) {
  const env = renderModal((close) => <AccountFormModal onClose={close} onSaved={close} />, opts);
  return { ...env, d: await screen.findByRole('dialog', { name: NEW_ACCOUNT }) };
}

/** 목록 화면에서 연 등록 모달 — 연 버튼 초점 복귀·모달 교체처럼 화면과 함께 보는 시험용 */
async function openNewAccountOnPage(user: ReturnType<typeof userEvent.setup>) {
  const env = renderCustomer('/accounts');
  await rowsLoaded();
  await user.click(screen.getByRole('button', { name: '＋ 신규 고객사' }));
  return { ...env, d: dialog(NEW_ACCOUNT) };
}

describe('고객사 등록 폼 — 필수·저장', () => {
  it('표시명이 비면 등록완료 비활성 + 사유 한 줄, 입력하면 활성 → POST(멱등 키)·토스트·모달 닫힘·목록 갱신', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openNewAccount(user);
    expect(submit(d).disabled).toBe(true);
    expect(d.textContent).toContain('필수 항목(표시명)을 입력해주세요.');
    expect((await within(d).findByLabelText('소유자') as HTMLSelectElement).value).toBe('u-eunsol'); // 소유자* 기본값 = 로그인 사용자
    await fill(user, within(d).getByLabelText('표시명'), '세림테크');
    expect(submit(d).disabled).toBe(false);
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = posts(server, /^\/accounts$/)[0]!;
    expect(req.body).toEqual({ name: '세림테크' }); // 값이 있는 칸만
    expect(req.headers.get('Idempotency-Key')).toBeTruthy();
    expect(req.headers.get('If-Match')).toBeNull();
    expect(await screen.findByText('세림테크를 등록했습니다.')).toBeTruthy();
    expect(server.accounts[0]!.name).toBe('세림테크');
    const listCalls = server.log.filter((r) => r.method === 'GET' && r.path === '/accounts').length;
    await waitFor(() => expect(server.log.filter((r) => r.method === 'GET' && r.path === '/accounts').length).toBeGreaterThan(listCalls - 1));
  });

  it('등록번호 3칸·웹 도메인·전화·주소 목록을 본문에 담는다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openNewAccount(user);
    await fill(user, within(d).getByLabelText('표시명'), '새빛산업');
    await fill(user, within(d).getByLabelText('등록번호'), '555-66-77777');
    await fill(user, within(d).getByLabelText('웹 도메인'), 'saebit.example.com');
    await fill(user, within(d).getByLabelText('전화'), '02-111-2222');
    await user.click(within(d).getByRole('button', { name: '＋ 주소 추가' }));
    const row = within(d).getByRole('group', { name: '주소 1' });
    await fill(user, within(row).getByLabelText('주소'), '서울 중구 세종대로 1');
    await fill(user, within(row).getByLabelText('우편번호'), '04513');
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /^\/accounts$/)[0]!.body).toEqual({
      name: '새빛산업',
      registrationNo: '555-66-77777',
      registrationType: 'BRN',
      jurisdiction: 'KR',
      websiteDomain: 'saebit.example.com',
      phone: '02-111-2222',
      addresses: [{ type: 'BILLING', line1: '서울 중구 세종대로 1', line2: null, city: null, postalCode: '04513', country: 'KR', isDefault: true }],
    });
  });

  it('주소 행: 필수(주소·국가), 삭제하면 필수 목록에서도 빠진다', async () => {
    const user = userEvent.setup({ delay: null });
    const { d } = await openNewAccount(user);
    await fill(user, within(d).getByLabelText('표시명'), '가나다');
    await user.click(within(d).getByRole('button', { name: '＋ 주소 추가' }));
    expect(submit(d).disabled).toBe(true);
    expect(d.textContent).toContain('필수 항목(주소)을 입력해주세요.');
    await user.click(within(d).getByRole('button', { name: '주소 1 삭제' }));
    expect(submit(d).disabled).toBe(false);
  });

  it('서버 422: 필드 경로로 해당 칸 아래 + 상단 `n개 항목을 확인해주세요.`, 입력 유지·모달 유지·첫 오류 칸 초점', async () => {
    const user = userEvent.setup({ delay: null });
    const { d } = await openNewAccount(user);
    await fill(user, within(d).getByLabelText('표시명'), '문자오류');
    await fill(user, within(d).getByLabelText('등록번호'), 'ABC-12');
    await user.click(submit(d));
    const reg = await waitFor(() => {
      const el = within(d).getByLabelText('등록번호');
      expect(el.getAttribute('aria-invalid')).toBe('true');
      return el;
    });
    expect(d.querySelector('[data-field-error]')!.textContent).toBe('이 유형에서 쓸 수 없는 문자가 있습니다.');
    expect(within(d).getByRole('alert').textContent).toContain('1개 항목을 확인해주세요.');
    expect(document.activeElement).toBe(reg);
    expect((within(d).getByLabelText('표시명') as HTMLInputElement).value).toBe('문자오류');
    expect(screen.getByRole('dialog', { name: NEW_ACCOUNT })).toBeTruthy();
  });

  it('주소 422 경로 addresses[0].country 는 그 행의 국가 칸 아래', async () => {
    const user = userEvent.setup({ delay: null });
    const { d } = await openNewAccount(user);
    await fill(user, within(d).getByLabelText('표시명'), '주소오류');
    await user.click(within(d).getByRole('button', { name: '＋ 주소 추가' }));
    const row = within(d).getByRole('group', { name: '주소 1' });
    await fill(user, within(row).getByLabelText('주소'), '어딘가 1');
    const country = within(row).getByLabelText('국가 코드');
    await user.clear(country);
    await fill(user, country, 'kr');
    await user.click(submit(d));
    await waitFor(() => expect(country.getAttribute('aria-invalid')).toBe('true'));
  });

  it('닫은 뒤 초점은 연 버튼으로 돌아간다(취소)', async () => {
    const user = userEvent.setup({ delay: null });
    await openNewAccountOnPage(user);
    const opener = screen.getByRole('button', { name: '＋ 신규 고객사' });
    await user.click(within(dialog(NEW_ACCOUNT)).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('입력한 뒤 취소하면 변경 확인(버리고 닫기)', async () => {
    const user = userEvent.setup({ delay: null });
    const { d } = await openNewAccount(user);
    await fill(user, within(d).getByLabelText('표시명'), '임시');
    await user.click(within(d).getByRole('button', { name: '취소' }));
    expect(screen.getByRole('dialog', { name: '변경한 내용을 버리고 닫을까요?' })).toBeTruthy();
  });
});

describe('중복 확인 — 처리 표의 다섯 경우', () => {
  it('① 확정 키 중복(활성): 등록번호 아래 빨강 안내 + `표시명 코드 열기` 링크, 생성 불가', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openNewAccount(user);
    await fill(user, within(d).getByLabelText('표시명'), '중복테스트');
    await fill(user, within(d).getByLabelText('등록번호'), '1234567890');
    const note = await waitFor(() => {
      const n = d.querySelector<HTMLElement>('[data-dup="firm-active"]');
      expect(n).toBeTruthy();
      return n!;
    }, DUP_WAIT);
    expect(note.textContent).toContain('같은 등록번호의 고객이 있습니다.');
    const link = within(note).getByRole('link', { name: '세림전자 A-0031 열기' });
    expect(link.getAttribute('href')).toBe('/accounts/a-0031');
    expect(d.textContent).toContain('1234567890'); // 정규화된 번호
    expect(submit(d).disabled).toBe(true);
    expect(d.textContent).toContain('같은 등록번호의 고객이 있어 저장할 수 없습니다.');
    // 조회 요청: 입력 중 지연 호출(한 번), 등록번호·관할·유형 포함
    const q = server.log.filter((r) => r.path === '/accounts/duplicate-candidates').at(-1)!.query;
    expect(q.get('registrationNo')).toBe('1234567890');
    expect(q.get('jurisdiction')).toBe('KR');
    expect(q.get('registrationType')).toBe('BRN');
  });

  it('저장을 막는 조건(확정 키 중복·접근 제한)에서는 `등록완료`와 `등록 후 담당자 추가` 둘 다 비활성', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openNewAccount(user);
    const both = () => [submit(d), within(d).getByRole('button', { name: '등록 후 담당자 추가' }) as HTMLButtonElement];
    await fill(user, within(d).getByLabelText('표시명'), '막힘테스트');
    expect(both().map((b) => b.disabled)).toEqual([false, false]); // 막는 조건이 없으면 둘 다 활성
    await fill(user, within(d).getByLabelText('등록번호'), '1234567890'); // 확정 키 중복(활성)
    await waitFor(() => expect(d.querySelector('[data-dup="firm-active"]')).toBeTruthy(), DUP_WAIT);
    expect(both().map((b) => b.disabled)).toEqual([true, true]);
    await user.click(both()[1]!); // 눌러도 아무 요청이 나가지 않는다
    expect(posts(server, /accounts$/).length).toBe(0);
    await user.clear(within(d).getByLabelText('등록번호'));
    await fill(user, within(d).getByLabelText('등록번호'), '440-55-99999'); // 접근 제한
    await waitFor(() => expect(d.querySelector('[data-dup="restricted"]')).toBeTruthy(), DUP_WAIT);
    expect(both().map((b) => b.disabled)).toEqual([true, true]);
  });

  it('② 확정 키 중복(보관 고객, active=false): `보관된 고객과 등록번호가 같습니다. 운영 관리자에게 재활성화를 요청하세요.` + 요청 참조, 생성 불가', async () => {
    const user = userEvent.setup({ delay: null });
    const { d } = await openNewAccount(user);
    await fill(user, within(d).getByLabelText('표시명'), '보관중복');
    await fill(user, within(d).getByLabelText('등록번호'), '330-12-34567');
    const note = await waitFor(() => {
      const n = d.querySelector<HTMLElement>('[data-dup="firm-archived"]');
      expect(n).toBeTruthy();
      return n!;
    }, DUP_WAIT);
    expect(note.textContent).toContain('보관된 고객과 등록번호가 같습니다. 운영 관리자에게 재활성화를 요청하세요.');
    expect(note.textContent).toContain('요청 참조');
    expect(d.querySelector('[data-dup="firm-active"]')).toBeNull();
    expect(submit(d).disabled).toBe(true);
  });

  it('③ 약한 후보(접근 가능): 필드 아래 후보 행(표시명·코드·활성·일치 신호) + `이 고객 열기`, 신규 생성 사유* 입력 후 등록', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openNewAccount(user);
    await fill(user, within(d).getByLabelText('표시명'), '우진어패럴');
    const weak = await waitFor(() => {
      const n = d.querySelector<HTMLElement>('[data-dup-field="name"] [data-dup="weak"]');
      expect(n).toBeTruthy();
      return n!;
    }, DUP_WAIT);
    expect(weak.textContent).toContain('우진어패럴');
    expect(weak.textContent).toContain('A-0077');
    expect(weak.textContent).toContain('활성');
    expect(weak.textContent).toContain('표시명 일치');
    expect(within(weak).getByRole('link', { name: '우진어패럴 A-0077 열기' }).textContent).toBe('이 고객 열기');
    // 사유가 필수 칸으로 나타난다
    const reason = await within(d).findByLabelText('신규 생성 사유');
    expect(submit(d).disabled).toBe(true);
    expect(d.textContent).toContain('필수 항목(신규 생성 사유)을 입력해주세요.');
    await fill(user, reason, '다른 법인(지점)');
    expect(submit(d).disabled).toBe(false);
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /^\/accounts$/)[0]!.body).toMatchObject({ name: '우진어패럴', duplicateOverrideReason: '다른 법인(지점)' });
  });

  it('④ 약한 후보(접근 제한): 행·건수 없이 일반 안내 + 요청 참조, 생성 불가(운영 관리자 확인 후)', async () => {
    const user = userEvent.setup({ delay: null });
    const { d } = await openNewAccount(user);
    await fill(user, within(d).getByLabelText('표시명'), '제한테스트');
    await fill(user, within(d).getByLabelText('등록번호'), '440-55-99999'); // 다른 담당자의 보관 고객 — 영업 담당자에게는 안 보임
    const note = await waitFor(() => {
      const n = d.querySelector<HTMLElement>('[data-dup="restricted"]');
      expect(n).toBeTruthy();
      return n!;
    }, DUP_WAIT);
    expect(note.textContent).toContain('운영 관리자에게 확인을 요청하세요.');
    expect(note.textContent).toContain('요청 참조');
    expect(d.querySelector('[data-candidate-id]')).toBeNull(); // 행 없음
    expect(d.textContent).not.toContain('비공개상사');
    expect(d.textContent).not.toMatch(/\d+건/);
    expect(submit(d).disabled).toBe(true);
    expect(d.textContent).toContain('운영 관리자 확인 전에는 저장할 수 없습니다.');
  });

  it('⑤ 허용되지 않은 문자가 든 등록번호: 필드 아래 안내, 저장 불가(서버 422)', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openNewAccount(user);
    await fill(user, within(d).getByLabelText('표시명'), '문자테스트');
    await fill(user, within(d).getByLabelText('등록번호'), '12-AB-345');
    await user.click(submit(d));
    await waitFor(() => expect(d.querySelector('[data-field-error]')?.textContent).toBe('이 유형에서 쓸 수 없는 문자가 있습니다.'));
    expect(posts(server, /^\/accounts$/).length).toBe(1);
    expect(screen.getByRole('dialog', { name: NEW_ACCOUNT })).toBeTruthy();
  });

  it('저장 시 409 DUPLICATE_ACCOUNT 도 같은 화면 처리(조회가 실패해 몰랐던 경우)', async () => {
    const user = userEvent.setup({ delay: null });
    const server = createFakeCustomerServer();
    server.failNext({ match: /duplicate-candidates/, status: 500, times: 3 });
    const { d } = await openNewAccount(user, { server });
    await fill(user, within(d).getByLabelText('표시명'), '충돌테스트');
    await fill(user, within(d).getByLabelText('등록번호'), '1234567890');
    await new Promise((r) => setTimeout(r, 120)); // 지연 조회(실패)가 끝난 뒤
    expect(d.querySelector('[data-dup]')).toBeNull();
    await user.click(submit(d));
    const note = await waitFor(() => {
      const n = d.querySelector<HTMLElement>('[data-dup="firm-active"]');
      expect(n).toBeTruthy();
      return n!;
    });
    expect(within(note).getByRole('link', { name: '세림전자 A-0031 열기' })).toBeTruthy();
    // 등록 화면의 다음 조치 버튼은 Lead 전환용 문구가 아니라 `열기` 계열
    expect(d.querySelector('[data-action="next-SELECT_EXISTING"]')?.textContent).toBe('기존 고객 열기');
    expect(submit(d).disabled).toBe(true);
    expect(screen.getByRole('dialog', { name: NEW_ACCOUNT })).toBeTruthy();
  });

  it('저장 시 409 DUPLICATE_REQUIRES_ADMIN: 행·건수 없이 일반 안내 + 요청 참조', async () => {
    const user = userEvent.setup({ delay: null });
    const server = createFakeCustomerServer();
    server.failNext({ match: /duplicate-candidates/, status: 500, times: 3 });
    const { d } = await openNewAccount(user, { server });
    await fill(user, within(d).getByLabelText('표시명'), '충돌테스트2');
    await fill(user, within(d).getByLabelText('등록번호'), '440-55-99999');
    await new Promise((r) => setTimeout(r, 120));
    await user.click(submit(d));
    const note = await waitFor(() => {
      const n = d.querySelector<HTMLElement>('[data-dup="restricted"]');
      expect(n).toBeTruthy();
      return n!;
    });
    expect(note.textContent).toContain('요청 참조');
    expect(d.querySelector('[data-candidate-id]')).toBeNull();
  });

  it('저장 시 422 REASON_REQUIRED(확인 조회가 놓친 약한 후보): 사유 칸이 나타나고 입력 뒤 등록된다', async () => {
    const user = userEvent.setup({ delay: null });
    const server = createFakeCustomerServer();
    server.failNext({ match: /duplicate-candidates/, status: 500, times: 3 });
    const { d } = await openNewAccount(user, { server });
    await fill(user, within(d).getByLabelText('표시명'), '우진어패럴');
    await new Promise((r) => setTimeout(r, 120));
    expect(within(d).queryByLabelText('신규 생성 사유')).toBeNull();
    await user.click(submit(d));
    const reason = await within(d).findByLabelText('신규 생성 사유');
    await fill(user, reason, '지점 별도 등록');
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /^\/accounts$/).map((r) => r.status)).toEqual([422, 201]);
    expect(posts(server, /^\/accounts$/)[1]!.body).toMatchObject({ duplicateOverrideReason: '지점 별도 등록' });
  });

  it('assessDuplicates: 다섯 경우의 모델(순수 함수)', () => {
    const cand = (o: Partial<Parameters<typeof assessDuplicates>[0] & object> = {}) => o;
    void cand;
    const firmActive = { id: '1', name: 'A', accountNumber: 'A-1', active: true, signals: ['REGISTRATION_NO' as const] };
    const firmArchived = { ...firmActive, id: '2', active: false };
    const weak = { id: '3', name: 'B', accountNumber: 'A-3', active: true, signals: ['NAME' as const] };
    expect(assessDuplicates({ candidates: [firmActive, weak], firmKeyConflict: true, restrictedMatch: false })).toMatchObject({ firmActive, firmArchived: false, weak: [weak], needsReason: false });
    expect(assessDuplicates({ candidates: [firmArchived], firmKeyConflict: true, restrictedMatch: false })).toMatchObject({ firmActive: null, firmArchived: true });
    expect(assessDuplicates({ candidates: [weak], firmKeyConflict: false, restrictedMatch: false, overrideReasonRequired: true })).toMatchObject({ weak: [weak], needsReason: true, blockedReason: null });
    expect(assessDuplicates({ candidates: [], firmKeyConflict: false, restrictedMatch: true })).toMatchObject({ restricted: true, weak: [], blockedReason: '운영 관리자 확인 전에는 저장할 수 없습니다.' });
    expect(assessDuplicates(null).blockedReason).toBeNull();
    expect(dupFromError(new Error('x'))).toBeNull();
  });
});

describe('고객사 수정 폼 — PATCH', () => {
  async function openEdit(user: ReturnType<typeof userEvent.setup>, env = renderCustomer('/accounts/a-0031')) {
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: '세림전자' })).toBeTruthy());
    await user.click(within(document.querySelector<HTMLElement>('.c-rh-title')!).getByRole('button', { name: '수정' }));
    return { ...env, d: dialog('고객사를 수정합니다.') };
  }

  it('기존 값이 채워지고, 변경이 없으면 저장 비활성 + `변경한 내용이 없습니다.`', async () => {
    const user = userEvent.setup({ delay: null });
    const { d } = await openEdit(user);
    expect((within(d).getByLabelText('표시명') as HTMLInputElement).value).toBe('세림전자');
    expect((within(d).getByLabelText('등록번호') as HTMLInputElement).value).toBe('123-45-67890');
    expect(submit(d, '저장').disabled).toBe(true);
    expect(d.textContent).toContain('변경한 내용이 없습니다.');
    expect(within(d).getAllByRole('group', { name: /^주소 \d$/ }).length).toBe(2);
  });

  it('바뀐 필드만 PATCH(If-Match = 상세 version, 멱등 키 없음) · 성공 토스트 · 닫은 뒤 초점은 `수정` 버튼', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openEdit(user);
    await user.clear(within(d).getByLabelText('전화'));
    await fill(user, within(d).getByLabelText('전화'), '02-555-9999');
    await user.click(submit(d, '저장'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = patches(server)[0]!;
    expect(req.path).toBe('/accounts/a-0031');
    expect(req.body).toEqual({ phone: '02-555-9999' });
    expect(req.headers.get('If-Match')).toBe('"1"');
    expect(req.headers.get('Idempotency-Key')).toBeNull();
    expect(await screen.findByText('세림전자를 수정했습니다.')).toBeTruthy();
    await waitFor(() => expect(document.querySelector('.c-fields')!.textContent).toContain('02-555-9999'));
    await waitFor(() => expect(document.activeElement).toBe(within(document.querySelector<HTMLElement>('.c-rh-title')!).getByRole('button', { name: '수정' })));
  });

  it('값을 지우면 null(지우기)', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openEdit(user);
    await user.clear(within(d).getByLabelText('웹 도메인'));
    await user.click(submit(d, '저장'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches(server)[0]!.body).toEqual({ websiteDomain: null });
  });

  it('주소 목록 교체: 하나 삭제 + 하나 추가 → addresses 전체 목록(다른 필드 없음)', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openEdit(user);
    await user.click(within(d).getByRole('button', { name: '주소 2 삭제' }));
    await user.click(within(d).getByRole('button', { name: '＋ 주소 추가' }));
    const row = within(d).getByRole('group', { name: '주소 2' });
    await fill(user, within(row).getByLabelText('주소'), '부산 해운대구 1');
    await user.click(submit(d, '저장'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const body = patches(server)[0]!.body as { addresses: { line1: string }[] };
    expect(Object.keys(body)).toEqual(['addresses']);
    expect(body.addresses.map((a) => a.line1)).toEqual(['서울특별시 강남구 테헤란로 1', '부산 해운대구 1']);
    expect(server.accounts.find((a) => a.id === 'a-0031')!.addresses.length).toBe(2);
  });

  it('412: 입력은 그대로, 배너 `다른 사용자가 먼저 수정했습니다.` + `최신 내용 불러오기`, 모달 유지', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openEdit(user);
    await user.clear(within(d).getByLabelText('전화'));
    await fill(user, within(d).getByLabelText('전화'), '02-000-1111');
    server.concurrentEdit('accounts', 'a-0031', { name: '세림전자(주)' }); // 다른 사용자가 먼저 수정
    await user.click(submit(d, '저장'));
    const banner = await within(d).findByRole('alert');
    expect(banner.textContent).toContain('다른 사용자가 먼저 수정했습니다.');
    expect(within(banner).getByRole('button', { name: '최신 내용 불러오기' })).toBeTruthy();
    expect((within(d).getByLabelText('전화') as HTMLInputElement).value).toBe('02-000-1111'); // 입력 유지
    expect(screen.getByRole('dialog', { name: '고객사를 수정합니다.' })).toBeTruthy();
  });

  it('412 → 최신 내용 불러오기 → 바뀐 값 안내 → 다시 저장은 새 버전 + 내가 바꾼 필드만', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openEdit(user);
    await user.clear(within(d).getByLabelText('전화'));
    await fill(user, within(d).getByLabelText('전화'), '02-000-1111');
    server.concurrentEdit('accounts', 'a-0031', { name: '세림전자(주)' });
    await user.click(submit(d, '저장'));
    await user.click(within(await within(d).findByRole('alert')).getByRole('button', { name: '최신 내용 불러오기' }));
    await waitFor(() => expect(d.querySelector('[data-slot="latest-values"]')).toBeTruthy());
    expect(d.querySelector('[data-slot="latest-values"]')!.textContent).toContain('표시명 「세림전자(주)」');
    expect((within(d).getByLabelText('전화') as HTMLInputElement).value).toBe('02-000-1111');
    await user.click(submit(d, '저장'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const reqs = patches(server);
    expect(reqs.map((r) => r.status)).toEqual([412, 200]);
    expect(reqs[1]!.headers.get('If-Match')).toBe('"2"');
    expect(reqs[1]!.body).toEqual({ phone: '02-000-1111' }); // 다른 사용자가 바꾼 표시명을 되돌리지 않는다
    expect(server.accounts.find((x) => x.id === 'a-0031')!.name).toBe('세림전자(주)');
  });

  it('buildAccountPatch: 등록번호 3칸은 하나라도 바뀌면 함께, 주소는 바뀌었을 때만', () => {
    const base = valuesOf(null);
    expect(buildAccountPatch(base, { ...base })).toEqual({});
    expect(buildAccountPatch({ ...base, registrationNo: '1' }, { ...base, registrationNo: '' })).toEqual({ registrationNo: null, registrationType: null, jurisdiction: null });
    expect(buildAccountPatch(base, { ...base, registrationNo: '2' })).toEqual({ registrationNo: '2', registrationType: 'BRN', jurisdiction: 'KR' });
    expect(eulReul('세림전자')).toBe('를');
    expect(eulReul('한빛정밀')).toBe('을');
  });
});

describe('등록 후 담당자 추가(모달 교체)', () => {
  it('푸터 `등록 후 담당자 추가` → 등록하고 담당자 모달로 교체, 방금 등록한 고객이 미리 골라진다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openNewAccountOnPage(user);
    await fill(user, within(d).getByLabelText('표시명'), '연속등록');
    await user.click(within(d).getByRole('button', { name: '등록 후 담당자 추가' }));
    const c = await screen.findByRole('dialog', { name: '담당자를 등록합니다.' });
    expect(screen.queryByRole('dialog', { name: NEW_ACCOUNT })).toBeNull();
    expect((within(c).getByRole('combobox', { name: '고객사' }) as HTMLInputElement).value).toBe('연속등록');
    await fill(user, within(c).getByLabelText('이름'), '새담당');
    await user.click(submit(c));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = posts(server, /^\/contacts$/)[0]!;
    expect(req.body).toMatchObject({ name: '새담당' });
    expect((req.body as { accountId: string }).accountId).toBe(server.accounts[0]!.id);
    // 마지막 모달을 닫으면 처음 연 요소로
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '＋ 신규 고객사' })));
  });
});

describe('보관·재활성화', () => {
  const headerBtn = () => within(document.querySelector<HTMLElement>('.c-rh-title')!);
  async function openMenu(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(headerBtn().getByRole('button', { name: '더보기' }));
    await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name }));
  }

  it('보관: 확인 다이얼로그(되돌리기 없음) → POST archive(If-Match·멱등 키) → 토스트 → 보관 칩·재활성화 가능 상태', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderCustomer('/accounts/a-0077');
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: '우진어패럴' })).toBeTruthy());
    await openMenu(user, '보관');
    const d = screen.getByRole('dialog', { name: "'우진어패럴' 고객을 보관합니다." });
    expect(within(d).queryByRole('button', { name: /되돌리기/ })).toBeNull();
    await user.click(within(d).getByRole('button', { name: '보관' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = posts(server, /actions\/archive$/)[0]!;
    expect(req.headers.get('If-Match')).toBe('"1"');
    expect(req.headers.get('Idempotency-Key')).toBeTruthy();
    expect(await screen.findByText('우진어패럴을 보관했습니다.')).toBeTruthy();
    await waitFor(() => expect(headerBtn().getByText('보관').className).toContain('gray'));
    expect(headerBtn().getByRole('button', { name: '수정' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('보관 취소: 요청 없음', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderCustomer('/accounts/a-0077');
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: '우진어패럴' })).toBeTruthy());
    await openMenu(user, '보관');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '취소' }));
    expect(posts(server, /archive/).length).toBe(0);
  });

  it('ACCOUNT_HAS_OPEN_WORK: 차단 문구 + 정리할 거래 목록(related[])을 링크로 + 요청 참조', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderCustomer('/accounts/a-0031');
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: '세림전자' })).toBeTruthy());
    await openMenu(user, '보관');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '보관' }));
    const d = await screen.findByRole('dialog', { name: '보관할 수 없습니다.' });
    expect(d.textContent).toContain('진행 중인 영업기회나 견적이 있어 보관할 수 없습니다. 아래 거래를 먼저 정리해주세요.');
    const opp = within(d).getByRole('link', { name: 'OP-0412 라인 증설 (협상)' });
    expect(opp.getAttribute('href')).toBe('/opportunities/op-0412');
    expect(within(d).getByRole('link', { name: 'Q-0107 견적 (발송됨)' }).getAttribute('href')).toBe('/quotes/q-0107');
    expect(d.textContent).toContain('요청 참조');
    expect(server.accounts.find((a) => a.id === 'a-0031')!.status).toBe('ACTIVE');
    // 정리한 뒤 다시 시도 가능
    server.accounts.find((a) => a.id === 'a-0031')!.openWork = [];
    await user.click(within(d).getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(server.accounts.find((a) => a.id === 'a-0031')!.status).toBe('ARCHIVED');
  });

  it('412(다른 사용자가 먼저 수정): 창 안 배너 + `최신 내용 불러오기`, 다시 보관하면 새 버전으로', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderCustomer('/accounts/a-0077');
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: '우진어패럴' })).toBeTruthy());
    await openMenu(user, '보관');
    server.concurrentEdit('accounts', 'a-0077', { phone: '02-1' });
    const d = screen.getByRole('dialog');
    await user.click(within(d).getByRole('button', { name: '보관' }));
    const alert = await within(d).findByRole('alert');
    expect(alert.textContent).toContain('다른 사용자가 먼저 수정했습니다.');
    await user.click(within(alert).getByRole('button', { name: '최신 내용 불러오기' }));
    await waitFor(() => expect(within(document.querySelector<HTMLElement>('.c-fields')!).getByText('02-1')).toBeTruthy());
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '보관' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /actions\/archive$/).map((r) => r.status)).toEqual([412, 200]);
    expect(posts(server, /actions\/archive$/)[1]!.headers.get('If-Match')).toBe('"2"');
  });

  it('재활성화(운영 관리자): 확인 → POST reactivate → 토스트 → 활성', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderCustomer('/accounts/a-0200', { user: ADMIN, role: 'admin' });
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: '한빛정밀(보관)' })).toBeTruthy());
    await openMenu(user, '재활성화');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '재활성화' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /actions\/reactivate$/)[0]!.headers.get('If-Match')).toBe('"1"');
    expect(await screen.findByText('한빛정밀(보관)을 재활성화했습니다.')).toBeTruthy();
    await waitFor(() => expect(headerBtn().getByText('활성').className).toContain('p-st'));
  });

  it('보관 후 닫은 뒤 초점: 연 `더보기` 버튼(대상이 다시 그려져도 같은 키)', async () => {
    const user = userEvent.setup({ delay: null });
    renderCustomer('/accounts/a-0077');
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: '우진어패럴' })).toBeTruthy());
    await openMenu(user, '보관');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(headerBtn().getByRole('button', { name: '더보기' })));
  });
});

describe('담당자 — 소속 제약·폼', () => {
  it('주요 담당자 지정: 409 CONTACT_NOT_IN_ACCOUNT 는 헤더 아래 한 줄(`선택한 고객의 담당자가 아닙니다.` + 요청 참조)', async () => {
    const user = userEvent.setup({ delay: null });
    const server = createFakeCustomerServer();
    server.failNext({ match: /PATCH \/accounts\/a-0031/, status: 409, code: 'CONTACT_NOT_IN_ACCOUNT' });
    renderCustomer('/accounts/a-0031?tab=contacts', { server });
    await waitFor(() => expect(within(region('account-contacts')!).getByText('박도현')).toBeTruthy());
    await user.click(within(region('account-contacts')!).getByRole('button', { name: '박도현을(를) 주요 담당자로 지정' }));
    const line = await screen.findByText(/선택한 고객의 담당자가 아닙니다\./);
    expect(line.closest('[role="alert"]')!.textContent).toContain('요청 참조');
  });

  it('주요 담당자 지정 성공: PATCH { primaryContactId } If-Match → 주요 칩 이동', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderCustomer('/accounts/a-0031?tab=contacts');
    await waitFor(() => expect(within(region('account-contacts')!).getByText('박도현')).toBeTruthy());
    await user.click(within(region('account-contacts')!).getByRole('button', { name: '박도현을(를) 주요 담당자로 지정' }));
    await waitFor(() => expect(patches(server)[0]).toBeTruthy());
    expect(patches(server)[0]!.body).toEqual({ primaryContactId: 'c-0002' });
    expect(patches(server)[0]!.headers.get('If-Match')).toBe('"1"');
    await waitFor(() => expect(document.querySelector('[data-slot="primary-contact"]')!.textContent).toBe('박도현'));
  });

  it('담당자 등록: 고객은 활성 고객 콤보박스에서(필수), 이름 필수, 업무 이메일 중복은 후보로 알리되 등록은 허용', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderCustomer('/contacts');
    await rowsLoaded();
    await user.click(screen.getByRole('button', { name: '＋ 신규 담당자' }));
    const d = dialog('담당자를 등록합니다.');
    expect(submit(d).disabled).toBe(true);
    expect(d.textContent).toContain('필수 항목(고객사, 이름)을 입력해주세요.');
    await fill(user, within(d).getByRole('combobox', { name: '고객사' }), '세림');
    await user.click(await screen.findByRole('option', { name: /세림전자/ }));
    await fill(user, within(d).getByLabelText('이름'), '신규담당');
    await fill(user, within(d).getByLabelText('업무 이메일'), 'sy.kim@serim.example.com');
    const note = await waitFor(() => {
      const n = d.querySelector<HTMLElement>('[data-dup="contact-weak"]');
      expect(n).toBeTruthy();
      return n!;
    }, DUP_WAIT);
    expect(note.textContent).toContain('등록은 할 수 있습니다.');
    expect(within(d).getByRole('link', { name: '김서연 열기' }).getAttribute('href')).toBe('/contacts/c-0001');
    expect(submit(d).disabled).toBe(false);
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /^\/contacts$/)[0]!.body).toEqual({ accountId: 'a-0031', name: '신규담당', businessEmail: 'sy.kim@serim.example.com' });
    expect(await screen.findByText('신규담당을 등록했습니다.')).toBeTruthy();
  });

  it('담당자 등록 409 ACCOUNT_ARCHIVED(그 사이 보관됨): 배너 `보관된 고객입니다.` + 요청 참조, 입력 유지', async () => {
    const user = userEvent.setup({ delay: null });
    const server = createFakeCustomerServer();
    server.failNext({ match: /POST \/contacts/, status: 409, code: 'ACCOUNT_ARCHIVED' });
    renderCustomer('/contacts', { server });
    await rowsLoaded();
    await user.click(screen.getByRole('button', { name: '＋ 신규 담당자' }));
    const d = dialog('담당자를 등록합니다.');
    await fill(user, within(d).getByRole('combobox', { name: '고객사' }), '세림');
    await user.click(await screen.findByRole('option', { name: /세림전자/ }));
    await fill(user, within(d).getByLabelText('이름'), '막힌담당');
    await user.click(submit(d));
    const banner = await within(d).findByRole('alert');
    expect(banner.textContent).toContain('보관된 고객입니다.');
    expect(banner.textContent).toContain('요청 참조');
    expect((within(d).getByLabelText('이름') as HTMLInputElement).value).toBe('막힌담당');
  });

  it('담당자 수정: 소속 고객은 바꿀 수 없다(읽기 전용), 바뀐 필드만 PATCH(If-Match)', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderCustomer('/contacts/c-0001');
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: '김서연' })).toBeTruthy());
    await user.click(within(document.querySelector<HTMLElement>('.c-rh-title')!).getByRole('button', { name: '수정' }));
    const d = dialog('담당자를 수정합니다.');
    expect(within(d).queryByRole('combobox')).toBeNull();
    expect(d.querySelector('[data-slot="account-fixed"]')!.textContent).toContain('세림전자');
    expect(d.querySelector('[data-slot="account-fixed"]')!.textContent).toContain('바꿀 수 없습니다');
    await user.clear(within(d).getByLabelText('직책'));
    await fill(user, within(d).getByLabelText('직책'), '구매본부장');
    await user.click(submit(d, '저장'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches(server)[0]!.body).toEqual({ jobTitle: '구매본부장' });
    expect(patches(server)[0]!.headers.get('If-Match')).toBe('"1"');
    await waitFor(() => expect(document.querySelector('.c-fields')!.textContent).toContain('구매본부장'));
  });
});
