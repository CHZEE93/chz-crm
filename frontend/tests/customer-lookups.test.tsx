// @vitest-environment jsdom
/**
 * V1-FE-b 고객사·담당자 후속 — 소유자 선택·이관, 분류 선택·필터, 담당자 비활성화·재활성. 응답은 계약 기준 가짜 응답 계층(실서버 대조 아님).
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AccountFormModal } from '../src/customer/AccountForm';
import { ContactFormModal } from '../src/customer/ContactForm';
import { buildAccountPatch, valuesOf } from '../src/customer/AccountForm';
import { DUP_TIMING } from '../src/customer/duplicates';
import { createFakeCustomerServer, type FakeCustomerServer } from '../src/dev/customer/fakeCustomerServer';
import { parseListState } from '../src/list/listState';
import { accountList } from '../src/customer/lists';
import { MANAGER, REP, posts, patches, renderCustomer, renderModal, rowIds, rowsLoaded, setupDom } from './helpers/customerEnv';

beforeAll(() => {
  DUP_TIMING.debounceMs = 20;
});
beforeEach(setupDom);
afterEach(() => cleanup());

const header = () => document.querySelector<HTMLElement>('.c-rh-title')!;
type U = ReturnType<typeof userEvent.setup>;
const user = () => userEvent.setup({ delay: null });
async function loaded(name: string | RegExp) {
  await waitFor(() => expect(screen.getByRole('heading', { level: 2, name })).toBeTruthy());
}
async function openMore(u: U) {
  await u.click(within(header()).getByRole('button', { name: '더보기' }));
  return screen.getByRole('menu');
}
const gets = (server: FakeCustomerServer, path: RegExp) => server.log.filter((r) => r.method === 'GET' && path.test(r.path));
const lastList = (server: FakeCustomerServer, path: string) => server.log.filter((r) => r.method === 'GET' && r.path === path).at(-1)!;
const submitBtn = (d: HTMLElement, name: string) => within(d).getByRole('button', { name }) as HTMLButtonElement;
const optionTexts = (sel: HTMLElement) => [...sel.querySelectorAll('option')].map((o) => o.textContent);

async function newAccountForm(server = createFakeCustomerServer()) {
  const env = renderModal((close) => <AccountFormModal onClose={close} onSaved={close} />, { server });
  return { ...env, d: await screen.findByRole('dialog', { name: '고객사를 등록합니다.' }) };
}

// ---------------------------------------------------------------- 소유자 선택

describe('소유자 선택 — 등록 폼', () => {
  it('기본값은 로그인 사용자, 선택지는 이름 · 역할, 기본값 그대로면 본문에 ownerUserId를 싣지 않는다', async () => {
    const u = user();
    const { server, d } = await newAccountForm();
    const sel = (await within(d).findByLabelText('소유자')) as HTMLSelectElement;
    expect(sel.value).toBe('u-eunsol');
    expect(optionTexts(sel)).toEqual(['선택', '지은솔 · 영업 담당자', '한도윤 · 영업 관리자', '한민재 · 영업 담당자', '윤서진 · 운영 관리자']);
    await u.click(within(d).getByLabelText('표시명'));
    await u.paste('세림테크');
    await u.click(submitBtn(d, '등록완료'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /^\/accounts$/)[0]!.body).toEqual({ name: '세림테크' });
  });

  it('다른 구성원을 고르면 ownerUserId로 보낸다 → 등록된 고객의 소유자', async () => {
    const u = user();
    const { server, d } = await newAccountForm();
    await u.selectOptions(await within(d).findByLabelText('소유자'), 'u-minjae');
    await u.click(within(d).getByLabelText('표시명'));
    await u.paste('세림테크');
    await u.click(submitBtn(d, '등록완료'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /^\/accounts$/)[0]!.body).toEqual({ name: '세림테크', ownerUserId: 'u-minjae' });
    expect(server.accounts[0]!.owner.name).toBe('한민재');
  });

  it('조회 실패 → 선택 칸 대신 오류 상태 + 다시 시도, 폼의 다른 입력은 유지, 다시 시도하면 선택 칸이 돌아온다', async () => {
    const u = user();
    const server = createFakeCustomerServer();
    server.failNext({ match: /assignable-members/, status: 500 });
    const { d } = await newAccountForm(server);
    await u.click(within(d).getByLabelText('표시명'));
    await u.paste('세림테크');
    const region = await waitFor(() => {
      const el = d.querySelector<HTMLElement>('[data-state-region="owner-select"][data-state="error"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(region.textContent).toContain('소유자 목록을 불러오지 못했습니다.');
    expect((within(d).getByLabelText('표시명') as HTMLInputElement).value).toBe('세림테크');
    // 오류 중에도 기본값(본인)으로 등록할 수 있다
    expect(submitBtn(d, '등록완료').disabled).toBe(false);
    await u.click(within(region).getByRole('button', { name: '다시 시도' }));
    expect(((await within(d).findByLabelText('소유자')) as HTMLSelectElement).value).toBe('u-eunsol');
    expect((within(d).getByLabelText('표시명') as HTMLInputElement).value).toBe('세림테크');
  });

  it('화면 문구에 마크다운 기호(백틱)가 그대로 보이지 않는다: 등록 폼 도움말', async () => {
    const { d } = await newAccountForm();
    await within(d).findByLabelText('소유자');
    expect(d.textContent).toContain('등록 뒤에는 소유자 이관으로 바꿉니다.');
    expect(d.textContent).not.toContain(String.fromCharCode(96));
  });

  it('수정 폼에는 소유자 칸이 없다(이관은 따로)', async () => {
    renderCustomer('/accounts/a-0031');
    await loaded('세림전자');
    await userEvent.setup({ delay: null }).click(within(header()).getByRole('button', { name: '수정' }));
    const d = screen.getByRole('dialog', { name: '고객사를 수정합니다.' });
    expect(within(d).queryByLabelText('소유자')).toBeNull();
  });

  it('담당자 등록 폼: 소유자 기본값 = 로그인 사용자, 다른 구성원 선택 → ownerUserId', async () => {
    const u = user();
    const env = renderModal((close) => <ContactFormModal account={{ id: 'a-0031', name: '세림전자' }} onClose={close} onSaved={close} />);
    const d = await screen.findByRole('dialog', { name: '담당자를 등록합니다.' });
    const sel = (await within(d).findByLabelText('소유자')) as HTMLSelectElement;
    expect(sel.value).toBe('u-eunsol');
    await u.selectOptions(sel, 'u-minjae');
    await u.click(within(d).getByLabelText('이름'));
    await u.paste('송가은');
    await u.click(submitBtn(d, '등록완료'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(env.server, /^\/contacts$/)[0]!.body).toEqual({ accountId: 'a-0031', name: '송가은', ownerUserId: 'u-minjae' });
  });
});

// ---------------------------------------------------------------- 소유자 이관

describe('소유자 이관 — 고객사 상세', () => {
  it('`availableActions`에 transfer가 있는 사용자(영업 관리자)에게만 `소유자 이관`이 보인다', async () => {
    const u = user();
    const a = renderCustomer('/accounts/a-0031', { user: REP, role: 'rep' });
    await loaded('세림전자');
    expect(within(await openMore(u)).queryByRole('menuitem', { name: '소유자 이관' })).toBeNull();
    a.unmount();
    cleanup();
    renderCustomer('/accounts/a-0031', { user: MANAGER, role: 'manager' });
    await loaded('세림전자');
    expect(within(await openMore(u)).getByRole('menuitem', { name: '소유자 이관' })).toBeTruthy();
  });

  it('보관 고객은 enabled:false → 비활성 + 사유(보관된 고객입니다.)', async () => {
    const u = user();
    renderCustomer('/accounts/a-0200', { user: MANAGER, role: 'manager' });
    await loaded('한빛정밀(보관)');
    const item = within(await openMore(u)).getByRole('menuitem', { name: /소유자 이관/ }) as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    expect(item.textContent).toContain('보관된 고객입니다.');
  });

  it('모달: 현재 소유자는 선택지에 없다 → 새 소유자 선택 → POST transfer(If-Match·멱등 키·본문) → 토스트·닫힘·초점 복귀·소유자 갱신', async () => {
    const u = user();
    const { server } = renderCustomer('/accounts/a-0031', { user: MANAGER, role: 'manager' });
    await loaded('세림전자');
    await openMore(u);
    await u.click(screen.getByRole('menuitem', { name: '소유자 이관' }));
    const d = await screen.findByRole('dialog', { name: "'세림전자' 고객사의 소유자를 이관합니다." });
    expect(d.textContent).toContain('현재 소유자: 지은솔');
    const sel = (await within(d).findByLabelText('새 소유자')) as HTMLSelectElement;
    expect(optionTexts(sel)).toEqual(['구성원 선택', '한도윤 · 영업 관리자', '한민재 · 영업 담당자', '윤서진 · 운영 관리자']);
    expect(submitBtn(d, '이관').disabled).toBe(true); // 새 소유자* 필수
    await u.selectOptions(sel, 'u-minjae');
    await u.click(submitBtn(d, '이관'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = posts(server, /\/accounts\/a-0031\/actions\/transfer$/)[0]!;
    expect(req.body).toEqual({ ownerUserId: 'u-minjae' });
    expect(req.headers.get('If-Match')).toBe('"1"');
    expect(req.headers.get('Idempotency-Key')).toBeTruthy();
    expect(await screen.findByText('세림전자의 소유자를 한민재(으)로 이관했습니다.')).toBeTruthy();
    await waitFor(() => expect(document.querySelector('.c-fields')!.textContent).toContain('한민재'));
    await waitFor(() => expect(document.activeElement).toBe(within(header()).getByRole('button', { name: '더보기' })));
  });

  it('412: 입력(새 소유자)은 그대로 + `최신 내용 불러오기` → 새 버전으로 다시 이관', async () => {
    const u = user();
    const { server } = renderCustomer('/accounts/a-0031', { user: MANAGER, role: 'manager' });
    await loaded('세림전자');
    await openMore(u);
    await u.click(screen.getByRole('menuitem', { name: '소유자 이관' }));
    const d = await screen.findByRole('dialog', { name: /소유자를 이관합니다/ });
    await u.selectOptions(await within(d).findByLabelText('새 소유자'), 'u-minjae');
    server.concurrentEdit('accounts', 'a-0031', { phone: '02-999-0000' });
    await u.click(submitBtn(d, '이관'));
    const reload = await within(d).findByRole('button', { name: '최신 내용 불러오기' });
    expect((within(d).getByLabelText('새 소유자') as HTMLSelectElement).value).toBe('u-minjae');
    await u.click(reload);
    await waitFor(() => expect(within(d).queryByRole('button', { name: '최신 내용 불러오기' })).toBeNull());
    await u.click(submitBtn(d, '이관'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const sent = posts(server, /actions\/transfer$/);
    expect(sent.map((r) => r.headers.get('If-Match'))).toEqual(['"1"', '"2"']); // 처음은 보고 있던 버전, 최신을 불러온 뒤는 새 버전
    expect(server.accounts.find((a) => a.id === 'a-0031')!.owner.id).toBe('u-minjae');
  });

  it('409 INACTIVE_ASSIGNEE·403 은 창 안 배너 — 창은 열려 있다', async () => {
    const u = user();
    const { server } = renderCustomer('/accounts/a-0031', { user: MANAGER, role: 'manager' });
    await loaded('세림전자');
    await openMore(u);
    await u.click(screen.getByRole('menuitem', { name: '소유자 이관' }));
    const d = await screen.findByRole('dialog', { name: /소유자를 이관합니다/ });
    await u.selectOptions(await within(d).findByLabelText('새 소유자'), 'u-minjae');
    server.failNext({ match: /actions\/transfer/, status: 409, code: 'INACTIVE_ASSIGNEE' });
    await u.click(submitBtn(d, '이관'));
    await waitFor(() => expect(d.textContent).toContain('비활성 사용자에게 배정할 수 없습니다.'));
    expect(screen.getByRole('dialog', { name: /소유자를 이관합니다/ })).toBeTruthy();
  });

  it('구성원 조회 실패 → 오류 상태 + 다시 시도, 이관 버튼은 목록을 불러온 뒤에만', async () => {
    const u = user();
    const { server } = renderCustomer('/accounts/a-0031', { user: MANAGER, role: 'manager' });
    await loaded('세림전자');
    server.failNext({ match: /assignable-members/, status: 500 });
    await openMore(u);
    await u.click(screen.getByRole('menuitem', { name: '소유자 이관' }));
    const d = await screen.findByRole('dialog', { name: /소유자를 이관합니다/ });
    const err = await waitFor(() => {
      const el = d.querySelector<HTMLElement>('[data-state-region="owner-select"][data-state="error"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(submitBtn(d, '이관').disabled).toBe(true);
    expect(d.textContent).toContain('소유자 목록을 불러온 뒤 이관할 수 있습니다.');
    await u.click(within(err).getByRole('button', { name: '다시 시도' }));
    expect(await within(d).findByLabelText('새 소유자')).toBeTruthy();
  });

  it('이관 뒤 접근 수준이 SUMMARY로 바뀌면 요약 보기로 전환하고 안내 + 제목으로 초점', async () => {
    const u = user();
    const server = createFakeCustomerServer({ role: 'rep' });
    server.setRepCanTransfer(true); // 계약은 영업 관리자만 — 전환 처리를 시험하려고 연다
    renderCustomer('/accounts/a-0031', { user: REP, role: 'rep', server });
    await loaded('세림전자');
    await openMore(u);
    await u.click(screen.getByRole('menuitem', { name: '소유자 이관' }));
    const d = await screen.findByRole('dialog', { name: /소유자를 이관합니다/ });
    await u.selectOptions(await within(d).findByLabelText('새 소유자'), 'u-minjae');
    await u.click(submitBtn(d, '이관'));
    await waitFor(() => expect(document.querySelector('[data-access-level="SUMMARY"]')).toBeTruthy());
    expect(document.querySelector('[data-slot="transferred-notice"]')!.textContent).toContain('요약 보기');
    await waitFor(() => expect(document.activeElement?.id).toBe('rec-name'));
    expect(screen.queryByRole('button', { name: '더보기' })).toBeNull();
  });
});

describe('소유자 이관 — 담당자 상세', () => {
  it('영업 관리자: `소유자 이관` → POST /contacts/{id}/actions/transfer', async () => {
    const u = user();
    const { server } = renderCustomer('/contacts/c-0001', { user: MANAGER, role: 'manager' });
    await loaded('김서연');
    await openMore(u);
    await u.click(screen.getByRole('menuitem', { name: '소유자 이관' }));
    const d = await screen.findByRole('dialog', { name: "'김서연' 담당자의 소유자를 이관합니다." });
    await u.selectOptions(await within(d).findByLabelText('새 소유자'), 'u-minjae');
    await u.click(submitBtn(d, '이관'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = posts(server, /\/contacts\/c-0001\/actions\/transfer$/)[0]!;
    expect(req.body).toEqual({ ownerUserId: 'u-minjae' });
    expect(req.headers.get('If-Match')).toBe('"1"');
    await waitFor(() => expect(document.body.textContent).toContain('한민재'));
  });

  it('영업 담당자에게는 이관이 없다', async () => {
    const u = user();
    renderCustomer('/contacts/c-0001');
    await loaded('김서연');
    expect(within(await openMore(u)).queryByRole('menuitem', { name: '소유자 이관' })).toBeNull();
  });
});

// ---------------------------------------------------------------- 분류

describe('분류 — 폼 선택', () => {
  it('선택지는 코드가 아닌 label, 고르면 classificationCode(id)로 보낸다. 고르지 않으면 보내지 않는다', async () => {
    const u = user();
    const { server, d } = await newAccountForm();
    const sel = (await within(d).findByLabelText('분류')) as HTMLSelectElement;
    expect(optionTexts(sel)).toEqual(['선택 안 함', '제조', '유통', '서비스', '기타']);
    expect(d.textContent).not.toContain('MFG');
    await u.selectOptions(sel, 'c2');
    await u.click(within(d).getByLabelText('표시명'));
    await u.paste('세림테크');
    await u.click(submitBtn(d, '등록완료'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /^\/accounts$/)[0]!.body).toEqual({ name: '세림테크', classificationCode: 'c2' });
    expect(server.accounts[0]!.classification!.label).toBe('유통');
  });

  it('수정: 현재 분류가 골라져 있고, 바꾸면 PATCH에 classificationCode, 비우면 null', async () => {
    const u = user();
    const { server } = renderCustomer('/accounts/a-0031');
    await loaded('세림전자');
    await u.click(within(header()).getByRole('button', { name: '수정' }));
    const d = screen.getByRole('dialog', { name: '고객사를 수정합니다.' });
    const sel = (await within(d).findByLabelText('분류')) as HTMLSelectElement;
    expect(sel.value).toBe('c1');
    expect(submitBtn(d, '저장').disabled).toBe(true); // 변경 없음
    await u.selectOptions(sel, 'c3');
    await u.click(submitBtn(d, '저장'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches(server)[0]!.body).toEqual({ classificationCode: 'c3' });
    await waitFor(() => expect(header().querySelector('[data-chip="classification"]')!.textContent).toBe('서비스'));
    // 비우기
    await u.click(within(header()).getByRole('button', { name: '수정' }));
    const d2 = screen.getByRole('dialog', { name: '고객사를 수정합니다.' });
    await u.selectOptions(await within(d2).findByLabelText('분류'), '');
    await u.click(submitBtn(d2, '저장'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches(server)[1]!.body).toEqual({ classificationCode: null });
  });

  it('buildAccountPatch: 분류만 바뀌면 그 필드만', () => {
    const a = createFakeCustomerServer().accounts[0]!;
    const base = valuesOf(null);
    expect(buildAccountPatch({ ...base, classificationId: 'c1' }, { ...base, classificationId: 'c2' })).toEqual({ classificationCode: 'c2' });
    expect(buildAccountPatch({ ...base, classificationId: 'c1' }, { ...base, classificationId: 'c1' })).toEqual({});
    void a;
  });

  it.each([
    ['없는 코드셋(404, 기준 정보 시드 전)', () => { const s = createFakeCustomerServer(); s.failNext({ match: /code-sets/, status: 404, code: 'NOT_FOUND', times: 5 }); return s; }],
    ['빈 목록(200 items [])', () => createFakeCustomerServer({ classValues: [] })],
  ])('분류 선택지 없음: %s → 오류가 아니라 `등록된 분류가 없습니다.` 안내, 분류 없이 등록할 수 있다', async (_name, make) => {
    const u = user();
    const server = make();
    const { d } = await newAccountForm(server);
    const region = await waitFor(() => {
      const el = d.querySelector<HTMLElement>('[data-state-region="classification-select"][data-state="empty"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(region.textContent).toBe('ⓘ 등록된 분류가 없습니다.');
    expect(d.querySelector('[data-state="error"]')).toBeNull();
    expect(within(d).queryByRole('button', { name: '다시 시도' })).toBeNull();
    expect(within(d).queryByLabelText('분류')).toBeNull(); // 깨진 빈 선택 칸이 아니다
    await u.click(within(d).getByLabelText('표시명'));
    await u.paste('세림테크');
    await u.click(submitBtn(d, '등록완료'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /^\/accounts$/)[0]!.body).toEqual({ name: '세림테크' });
  });

  it('분류가 없는 상태에서 수정: 이미 걸린 분류는 선택 칸에 남는다(값이 사라지지 않는다)', async () => {
    const { server } = renderCustomer('/accounts/a-0031', { server: createFakeCustomerServer({ classValues: [] }) });
    await loaded('세림전자');
    await user().click(within(header()).getByRole('button', { name: '수정' }));
    const d = screen.getByRole('dialog', { name: '고객사를 수정합니다.' });
    const sel = (await within(d).findByLabelText('분류')) as HTMLSelectElement;
    expect(sel.value).toBe('c1');
    expect(server.accounts[0]!.classification!.id).toBe('c1');
  });

  it('분류 조회 실패(500) → 폼에 오류 상태 + 다시 시도, 다른 입력 유지', async () => {
    const u = user();
    const server = createFakeCustomerServer();
    server.failNext({ match: /code-sets/, status: 500, code: 'INTERNAL_ERROR' });
    const { d } = await newAccountForm(server);
    await u.click(within(d).getByLabelText('표시명'));
    await u.paste('세림테크');
    const err = await waitFor(() => {
      const el = d.querySelector<HTMLElement>('[data-state-region="classification-select"][data-state="error"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(err.textContent).toContain('분류 목록을 불러오지 못했습니다.');
    expect((within(d).getByLabelText('표시명') as HTMLInputElement).value).toBe('세림테크');
    await u.click(within(err).getByRole('button', { name: '다시 시도' }));
    expect(await within(d).findByLabelText('분류')).toBeTruthy();
  });
});

describe('분류 — 목록 필터·표시', () => {
  it('`분류 ⌄` → 유통 선택: URL ?classification=c2, 요청 classificationCode=c2, 버튼 `분류: 유통`, 뒤로가기로 전체', async () => {
    const u = user();
    const { server, router } = renderCustomer('/accounts');
    await rowsLoaded();
    await u.click(await screen.findByRole('button', { name: '분류' }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getAllByRole('menuitemradio').map((i) => i.textContent)).toEqual(['전체', '제조', '유통', '서비스', '기타']);
    await u.click(within(menu).getByRole('menuitemradio', { name: '유통' }));
    await waitFor(() => expect(router.state.location.search).toBe('?classification=c2'));
    await waitFor(() => expect(lastList(server, '/accounts').query.getAll('classificationCode')).toEqual(['c2']));
    expect(screen.getByRole('button', { name: '분류: 유통' })).toBeTruthy();
    await waitFor(() => expect(rowIds().length).toBeGreaterThan(0));
    await waitFor(() => expect(server.accounts.filter((a) => a.status === 'ACTIVE' && a.classification?.id === 'c2').length).toBe(rowIds().length));
  });

  it('URL의 classification이 조건으로 복원된다(새로고침·링크 공유) + 상태와 함께 걸린다', async () => {
    const { server } = renderCustomer('/accounts?status=archived&classification=c1');
    await rowsLoaded();
    const q = lastList(server, '/accounts').query;
    expect(q.get('status')).toBe('ARCHIVED');
    expect(q.getAll('classificationCode')).toEqual(['c1']);
    expect(screen.getByRole('button', { name: '분류: 제조' })).toBeTruthy();
  });

  it('목록에 없는 id는 `알 수 없는 분류`로 남겨 걸린 조건이 보인다 / 형식이 틀린 값은 무시', async () => {
    renderCustomer('/accounts?classification=zz9');
    expect(await screen.findByRole('button', { name: '분류: 알 수 없는 분류' })).toBeTruthy();
    cleanup();
    const bad = parseListState(accountList.state, new URLSearchParams('classification=a b%2F'));
    expect(bad.filters.classification).toBe('');
  });

  it('목록·상세의 분류 표시는 코드가 아닌 label', async () => {
    renderCustomer('/accounts');
    await rowsLoaded();
    const text = document.querySelector('.c-gridbody')!.textContent!;
    expect(text).toContain('제조');
    expect(text).not.toContain('MFG');
  });

  it.each([
    ['없는 코드셋(404)', () => { const s = createFakeCustomerServer(); s.failNext({ match: /code-sets/, status: 404, code: 'NOT_FOUND', times: 5 }); return s; }],
    ['빈 목록', () => createFakeCustomerServer({ classValues: [] })],
  ])('분류 선택지 없음: %s → 필터 자리에 비활성 `분류 · 등록 없음`, 오류·다시 시도 아님, 목록은 그대로', async (_name, make) => {
    renderCustomer('/accounts', { server: make() });
    await rowsLoaded();
    const region = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-state-region="classification-filter"][data-state="empty"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(region.textContent).toBe('분류 · 등록 없음');
    expect(region.querySelector('button')!.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: '분류 불러오기 실패 · 다시 시도' })).toBeNull();
  });

  it('분류 조회 실패(500) → 필터 자리에 `다시 시도`, 목록은 그대로 쓸 수 있다', async () => {
    const u = user();
    const server = createFakeCustomerServer();
    server.failNext({ match: /code-sets/, status: 500, code: 'INTERNAL_ERROR' });
    renderCustomer('/accounts', { server });
    await rowsLoaded();
    const retry = await screen.findByRole('button', { name: '분류 불러오기 실패 · 다시 시도' });
    expect(document.querySelector('[data-state-region="classification-filter"]')!.getAttribute('data-state')).toBe('error');
    await u.click(retry);
    expect(await screen.findByRole('button', { name: '분류' })).toBeTruthy();
  });

  it('선택지는 캐시된다: 목록 + 등록 폼(분류)을 열어도 코드값 조회는 한 번', async () => {
    const u = user();
    const { server } = renderCustomer('/accounts');
    await rowsLoaded();
    await screen.findByRole('button', { name: '분류' });
    await u.click(screen.getByRole('button', { name: '＋ 신규 고객사' }));
    const d = await screen.findByRole('dialog', { name: '고객사를 등록합니다.' });
    await within(d).findByLabelText('분류');
    expect(gets(server, /code-sets/).length).toBe(1);
    expect(gets(server, /assignable-members/).length).toBe(1);
  });
});

// ---------------------------------------------------------------- 담당자 비활성화·재활성

describe('담당자 비활성화·재활성', () => {
  it('내 담당자(영업 담당자): ⋯에 `비활성화`만(재활성은 없다) → 사유 필수 → POST deactivate → 회색 `비활성` 칩·수정 비활성(사유)·초점 복귀', async () => {
    const u = user();
    const { server } = renderCustomer('/contacts/c-0001');
    await loaded('김서연');
    const menu = await openMore(u);
    const items = within(menu).getAllByRole('menuitem').map((i) => i.textContent);
    expect(items).toEqual(['비활성화']);
    await u.click(within(menu).getByRole('menuitem', { name: '비활성화' }));
    const d = await screen.findByRole('dialog', { name: "'김서연' 담당자를 비활성화합니다." });
    const confirm = submitBtn(d, '비활성화');
    expect(confirm.disabled).toBe(true); // 사유*
    const reason = within(d).getByLabelText('사유');
    await u.type(reason, '   ');
    expect(confirm.disabled).toBe(true); // 공백뿐이면 안 된다
    await u.click(reason);
    await u.paste('퇴사');
    expect(confirm.disabled).toBe(false);
    await u.click(confirm);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = posts(server, /\/contacts\/c-0001\/actions\/deactivate$/)[0]!;
    expect(req.body).toEqual({ reason: '퇴사' });
    expect(req.headers.get('If-Match')).toBe('"1"');
    expect(req.headers.get('Idempotency-Key')).toBeTruthy();
    expect(await screen.findByText('김서연을 비활성화했습니다.')).toBeTruthy();
    await waitFor(() => expect(within(header()).getByText('비활성').className).toContain('p-chip gray'));
    const edit = within(header()).getByRole('button', { name: '수정' });
    expect(edit.getAttribute('aria-disabled')).toBe('true');
    expect(edit.getAttribute('title')).toBe('비활성 담당자는 수정할 수 없습니다.');
    // 상태에 맞지 않는 행위는 그리지 않는다: 비활성 담당자에 `비활성화` 없음, 영업 담당자에게 `재활성`은 권한 없음 → `⋯` 자체가 없다
    expect(within(header()).queryByRole('button', { name: '더보기' })).toBeNull();
    // 연 `⋯`가 사라졌으므로 초점은 같은 영역(헤더 액션)의 첫 초점 요소로
    await waitFor(() => expect(document.activeElement).toBe(edit));
  });

  it('영업 관리자: 비활성 담당자의 ⋯에 `재활성`(`비활성화` 없음) → 사유 → POST reactivate → 활성 칩', async () => {
    const u = user();
    const server = createFakeCustomerServer({ role: 'manager' });
    server.contacts.find((c) => c.id === 'c-0002')!.status = 'INACTIVE';
    renderCustomer('/contacts/c-0002', { user: MANAGER, role: 'manager', server });
    await loaded('박도현');
    expect(within(header()).getByText('비활성')).toBeTruthy();
    const menu = await openMore(u);
    expect(within(menu).queryByRole('menuitem', { name: '비활성화' })).toBeNull();
    await u.click(within(menu).getByRole('menuitem', { name: '재활성' }));
    const d = await screen.findByRole('dialog', { name: "'박도현' 담당자를 재활성합니다." });
    await u.click(within(d).getByLabelText('사유'));
    await u.paste('복직');
    await u.click(submitBtn(d, '재활성'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /\/contacts\/c-0002\/actions\/reactivate$/)[0]!.body).toEqual({ reason: '복직' });
    await waitFor(() => expect(within(header()).getByText('활성').className).toContain('p-st'));
    expect(within(header()).getByRole('button', { name: '수정' }).getAttribute('aria-disabled')).toBeNull();
  });

  it('비활성 담당자의 수정 불가 사유는 서버 일반 문구가 아니라 `비활성 담당자는 수정할 수 없습니다.`', async () => {
    const server = createFakeCustomerServer({ role: 'manager' });
    server.contacts.find((c) => c.id === 'c-0002')!.status = 'INACTIVE';
    renderCustomer('/contacts/c-0002', { user: MANAGER, role: 'manager', server });
    await loaded('박도현');
    expect(within(header()).getByRole('button', { name: '수정' }).getAttribute('title')).toBe('비활성 담당자는 수정할 수 없습니다.');
  });

  it('보관 고객의 담당자: `비활성화`·수정은 enabled:false + `보관된 고객입니다.`', async () => {
    const u = user();
    const server = createFakeCustomerServer();
    server.accounts.find((a) => a.id === 'a-0077')!.status = 'ARCHIVED';
    renderCustomer('/contacts/c-0004', { server }); // 소유자 = 나, 소속 고객 = 보관
    await loaded('최민아');
    expect(within(header()).getByRole('button', { name: '수정' }).getAttribute('title')).toBe('보관된 고객입니다.');
    const item = within(await openMore(u)).getByRole('menuitem', { name: /비활성화/ }) as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    expect(item.textContent).toContain('보관된 고객입니다.');
  });

  it('사유 422(REASON_REQUIRED)는 사유 칸 아래에, 창은 열려 있다', async () => {
    const u = user();
    const { server } = renderCustomer('/contacts/c-0001');
    await loaded('김서연');
    await openMore(u);
    await u.click(screen.getByRole('menuitem', { name: '비활성화' }));
    const d = await screen.findByRole('dialog', { name: /비활성화합니다/ });
    await u.click(within(d).getByLabelText('사유'));
    await u.paste('퇴사');
    server.failNext({ match: /actions\/deactivate/, status: 422, errors: [{ field: 'reason', code: 'REASON_REQUIRED' }] });
    await u.click(submitBtn(d, '비활성화'));
    await waitFor(() => expect(d.querySelector('[data-field-error]')).toBeTruthy());
    expect(d.querySelector('[data-field-error]')!.textContent).toContain('사유를 입력');
    expect(screen.getByRole('dialog', { name: /비활성화합니다/ })).toBeTruthy();
  });

  it('412: 창 안 배너 + `최신 내용 불러오기` → 새 버전으로 다시 보낸다', async () => {
    const u = user();
    const { server } = renderCustomer('/contacts/c-0001');
    await loaded('김서연');
    await openMore(u);
    await u.click(screen.getByRole('menuitem', { name: '비활성화' }));
    const d = await screen.findByRole('dialog', { name: /비활성화합니다/ });
    await u.click(within(d).getByLabelText('사유'));
    await u.paste('퇴사');
    server.concurrentEdit('contacts', 'c-0001', { jobTitle: '구매이사' });
    await u.click(submitBtn(d, '비활성화'));
    const reload = await within(d).findByRole('button', { name: '최신 내용 불러오기' });
    await u.click(reload);
    await waitFor(() => expect(within(d).queryByRole('button', { name: '최신 내용 불러오기' })).toBeNull());
    await u.click(submitBtn(d, '비활성화'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /actions\/deactivate$/).map((r) => r.headers.get('If-Match'))).toEqual(['"1"', '"2"']);
    expect(server.contacts.find((c) => c.id === 'c-0001')!.status).toBe('INACTIVE');
  });

  it('대표 담당자를 비활성화하면 고객의 대표 지정이 풀린다(서버) → 고객 상세에 반영', async () => {
    const server = createFakeCustomerServer();
    server.accounts.find((a) => a.id === 'a-0031')!.primaryContactId = 'c-0001';
    const u = user();
    renderCustomer('/contacts/c-0001', { server });
    await loaded('김서연');
    await openMore(u);
    await u.click(screen.getByRole('menuitem', { name: '비활성화' }));
    const d = await screen.findByRole('dialog', { name: /비활성화합니다/ });
    await u.click(within(d).getByLabelText('사유'));
    await u.paste('퇴사');
    await u.click(submitBtn(d, '비활성화'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const a = server.accounts.find((x) => x.id === 'a-0031')!;
    expect(a.primaryContactId).toBeNull();
    expect(a.version).toBe(2);
  });

  it('담당자 목록의 `비활성` 필터는 계약 status=INACTIVE로 (이미 연결됨)', async () => {
    const u = user();
    const { server, router } = renderCustomer('/contacts');
    await rowsLoaded();
    await u.click(screen.getByRole('radio', { name: '비활성' }));
    await waitFor(() => expect(router.state.location.search).toBe('?status=inactive'));
    await waitFor(() => expect(lastList(server, '/contacts').query.get('status')).toBe('INACTIVE'));
  });
});
