// @vitest-environment jsdom
/**
 * V3-FE 영업기회 등록·수정 폼 — 필수, 422 필드 매핑, 412 입력 유지, Money(Decimal 문자열) 유지. 응답은 가짜 응답 계층 — **실서버 대조 아님**.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeOpportunityServer, type FakeOpportunityServer } from '../src/dev/opportunity/fakeOpportunityServer';
import { buildOpportunityCreate, buildOpportunityPatch, mapOpportunityField, opportunityValuesOf, OpportunityFormModal } from '../src/opportunity/OpportunityForm';
import type { OpportunityDetail } from '../src/opportunity/api';
import { patches, posts, renderOpportunity, renderOppModal, setupDom } from './helpers/opportunityEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const fill = async (u: ReturnType<typeof user>, el: HTMLElement, text: string) => {
  await u.click(el);
  await u.paste(text);
};
const submitBtn = (d: HTMLElement, name: string) => within(d).getByRole('button', { name }) as HTMLButtonElement;
async function detailOf(server: FakeOpportunityServer, id: string): Promise<OpportunityDetail> {
  const res = await server.fetch(`/api/v1/opportunities/${id}`);
  return (await res.json()) as OpportunityDetail;
}
async function newForm(server = createFakeOpportunityServer()) {
  const env = renderOppModal((close) => <OpportunityFormModal onClose={close} onSaved={close} />, { server });
  return { ...env, d: await screen.findByRole('dialog', { name: '영업기회를 등록합니다.' }) };
}
async function pickAccount(u: ReturnType<typeof user>, d: HTMLElement, text = '세림') {
  await fill(u, within(d).getByRole('combobox', { name: '고객사' }), text);
  await u.click(await screen.findByRole('option', { name: /세림전자/ }));
}

describe('등록', () => {
  it('필수(기회명·고객사·소유자)가 비면 등록 불가 + 사유 한 줄, 채우면 POST — 본문은 값이 있는 칸만, 소유자는 나라서 생략, 시작 단계 선택은 없다', async () => {
    const u = user();
    const { server, d } = await newForm();
    const submit = submitBtn(d, '등록완료');
    expect(submit.disabled).toBe(true);
    expect(d.textContent).toMatch(/필수 항목\(.*기회명/);
    expect(within(d).queryByLabelText('단계')).toBeNull(); // 계약에 단계 선택 필드가 없다 — 시작은 첫 진행 단계
    await fill(u, within(d).getByLabelText('기회명'), '신규 건');
    expect(submit.disabled).toBe(true); // 고객사 필수
    await pickAccount(u, d);
    expect((await within(d).findByLabelText('소유자')) as HTMLSelectElement).toHaveProperty('value', 'u-eunsol');
    expect(submit.disabled).toBe(false);
    await u.click(submit);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = posts(server, /^\/opportunities$/)[0]!;
    expect(req.body).toEqual({ accountId: 'a-0031', name: '신규 건' });
    expect(req.headers.get('Idempotency-Key')).toBeTruthy();
    expect(req.headers.get('If-Match')).toBeNull();
    expect(server.opportunities[0]!.name).toBe('신규 건');
    expect(server.opportunities[0]!.stageId).toBe('s-qual');
  });

  it('예상 공급가액은 Decimal 문자열 그대로(숫자 변환 없음, 통화 동반) · 예상 수주일 · 다른 소유자 선택 → ownerUserId', async () => {
    const u = user();
    const { server, d } = await newForm();
    await fill(u, within(d).getByLabelText('기회명'), '금액 건');
    await pickAccount(u, d);
    await fill(u, within(d).getByLabelText('예상 공급가액'), '85000000');
    await u.type(within(d).getByLabelText('예상 수주일'), '2026-12-31');
    await u.selectOptions(await within(d).findByLabelText('소유자'), 'u-minjae');
    await u.click(submitBtn(d, '등록완료'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const body = posts(server, /^\/opportunities$/)[0]!.body as { expectedAmount: { currency: string; amount: unknown } };
    expect(body).toEqual({ accountId: 'a-0031', name: '금액 건', ownerUserId: 'u-minjae', expectedAmount: { currency: 'KRW', amount: '85000000' }, expectedCloseDate: '2026-12-31' });
    expect(typeof body.expectedAmount.amount).toBe('string');
  });

  it('금액 칸은 통화 자릿수(KRW 0)를 넘는 소수 붙여넣기를 받지 않는다', async () => {
    const u = user();
    const { d } = await newForm();
    await fill(u, within(d).getByLabelText('예상 공급가액'), '12.5');
    expect((within(d).getByLabelText('예상 공급가액') as HTMLInputElement).value).toBe('');
  });

  it('담당자: 고객을 고르기 전에는 비활성, 고르면 그 고객의 활성 담당자만, 고객을 바꾸면 비운다 → primaryContactId', async () => {
    const u = user();
    const { server, d } = await newForm();
    const contact = () => within(d).getByLabelText('담당자') as HTMLSelectElement;
    expect(contact().disabled).toBe(true);
    await pickAccount(u, d);
    await waitFor(() => expect(contact().disabled).toBe(false));
    await waitFor(() => expect([...contact().options].map((o) => o.textContent)).toEqual(['선택 안 함', '김서연 · 구매팀장', '박도현 · 생산관리']));
    await u.selectOptions(contact(), 'c-0002');
    await fill(u, within(d).getByLabelText('기회명'), '담당자 건');
    await u.click(submitBtn(d, '등록완료'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /^\/opportunities$/)[0]!.body).toEqual({ accountId: 'a-0031', name: '담당자 건', primaryContactId: 'c-0002' });
  });

  it('422: 서버 필드 경로가 해당 칸 아래에 표시된다(accountId → 고객사, expectedAmount.amount → 예상 공급가액)', async () => {
    const u = user();
    const server = createFakeOpportunityServer();
    server.failNext({ match: /POST \/opportunities$/, status: 422, errors: [{ field: 'name', code: 'REQUIRED' }, { field: 'expectedAmount.amount', code: 'DECIMAL_SCALE_EXCEEDED' }, { field: 'accountId', code: 'INVALID_CHOICE' }] });
    const { d } = await newForm(server);
    await fill(u, within(d).getByLabelText('기회명'), '신규 건');
    await pickAccount(u, d);
    await u.click(submitBtn(d, '등록완료'));
    const err = (field: string) => d.querySelector<HTMLElement>(`[data-field="${field}"] [data-field-error]`)?.textContent;
    await waitFor(() => expect(err('amount')).toBe('소수 자릿수가 너무 많습니다.'));
    expect(err('name')).toBe('필수 항목입니다.');
    expect(err('account')).toBe('선택할 수 없는 값입니다.');
    expect(screen.getByRole('dialog')).toBeTruthy(); // 입력은 그대로 — 모달 유지
    expect((within(d).getByLabelText('기회명') as HTMLInputElement).value).toBe('신규 건');
  });

  it('409 ACCOUNT_ARCHIVED → 오류 표시, 입력 유지', async () => {
    const u = user();
    const server = createFakeOpportunityServer();
    server.customers.accounts.find((a) => a.id === 'a-0031')!.status = 'ARCHIVED';
    const { d } = await newForm(server);
    await fill(u, within(d).getByLabelText('기회명'), '신규 건');
    // 보관 고객은 후보에 없으므로 활성 고객으로 고른 뒤, 그 사이 보관된 상황을 서버 실패로 흉내 낸다
    server.customers.accounts.find((a) => a.id === 'a-0031')!.status = 'ACTIVE';
    await pickAccount(u, d);
    server.customers.accounts.find((a) => a.id === 'a-0031')!.status = 'ARCHIVED';
    await u.click(submitBtn(d, '등록완료'));
    await waitFor(() => expect(d.textContent).toMatch(/보관/));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('수정', () => {
  async function editForm(server = createFakeOpportunityServer()) {
    const detail = await detailOf(server, 'op-0412');
    const env = renderOppModal((close) => <OpportunityFormModal opportunity={detail} onClose={close} onSaved={close} />, { server });
    return { ...env, d: await screen.findByRole('dialog', { name: '영업기회를 수정합니다.' }) };
  }

  it('현재 값이 채워지고(금액 문자열 그대로) 고객사는 바꿀 수 없다, 변경이 없으면 저장 불가 + 사유', async () => {
    const { d } = await editForm();
    expect((within(d).getByLabelText('기회명') as HTMLInputElement).value).toBe('라인 증설');
    expect((within(d).getByLabelText('예상 공급가액') as HTMLInputElement).value).toBe('85,000,000'); // 표시만 콤마 — 값은 문자열
    expect((within(d).getByLabelText('예상 수주일') as HTMLInputElement).value).toBe('2099-12-20');
    expect(d.querySelector('[data-slot="account-fixed"]')?.textContent).toContain('세림전자');
    expect(within(d).queryByRole('combobox', { name: '고객사' })).toBeNull();
    expect(within(d).queryByLabelText('소유자')).toBeNull();
    expect(submitBtn(d, '저장').disabled).toBe(true);
    expect(d.textContent).toContain('변경한 내용이 없습니다.');
  });

  it('PATCH — 바뀐 필드만(금액은 Money 문자열, 지운 날짜는 null), If-Match = 보던 version, 멱등 키 없음', async () => {
    const u = user();
    const { server, d } = await editForm();
    const name = within(d).getByLabelText('기회명') as HTMLInputElement;
    await u.clear(name);
    await u.type(name, '라인 증설 2차');
    await u.clear(within(d).getByLabelText('예상 공급가액'));
    await u.type(within(d).getByLabelText('예상 공급가액'), '90000000');
    await u.clear(within(d).getByLabelText('예상 수주일'));
    await u.click(submitBtn(d, '저장'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = patches(server)[0]!;
    expect(req.body).toEqual({ name: '라인 증설 2차', expectedAmount: { currency: 'KRW', amount: '90000000' }, expectedCloseDate: null });
    expect(req.headers.get('If-Match')).toBe('"3"');
    expect(req.headers.get('Idempotency-Key')).toBeNull();
    expect(server.opportunities.find((o) => o.id === 'op-0412')!.expectedAmount).toBe('90000000');
  });

  it('412: 입력은 그대로 + `최신 내용 불러오기` → 최신 값 안내, 다시 저장하면 내가 바꾼 필드만 새 버전으로', async () => {
    const u = user();
    const { server, d } = await editForm();
    const name = within(d).getByLabelText('기회명') as HTMLInputElement;
    await u.clear(name);
    await u.type(name, '내가 바꾼 이름');
    server.concurrentEdit('op-0412', { expectedCloseDate: '2099-11-01' });
    await u.click(submitBtn(d, '저장'));
    const reload = await within(d).findByRole('button', { name: '최신 내용 불러오기' });
    expect(name.value).toBe('내가 바꾼 이름'); // 입력 유지
    await u.click(reload);
    await waitFor(() => expect(d.querySelector('[data-slot="latest-values"]')?.textContent).toContain('예상 수주일 「2099-11-01」'));
    expect(name.value).toBe('내가 바꾼 이름');
    await u.click(submitBtn(d, '저장'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const second = patches(server).at(-1)!;
    expect(second.body).toEqual({ name: '내가 바꾼 이름' }); // 다른 사용자가 바꾼 수주일은 되돌리지 않는다
    expect(second.headers.get('If-Match')).toBe('"4"');
    expect(server.opportunities.find((o) => o.id === 'op-0412')!.expectedCloseDate).toBe('2099-11-01');
  });
});

describe('목록에서 등록', () => {
  it('`＋ 신규 영업기회` → 모달 → 등록 → 닫힘·토스트·목록에 새 행, 초점은 버튼으로', async () => {
    const u = user();
    renderOpportunity('/opportunities');
    await waitFor(() => expect(document.querySelector('tr[data-row-id]')).toBeTruthy());
    const btn = screen.getByRole('button', { name: '＋ 신규 영업기회' });
    await u.click(btn);
    const d = await screen.findByRole('dialog', { name: '영업기회를 등록합니다.' });
    await fill(u, within(d).getByLabelText('기회명'), '목록 등록 건');
    await pickAccount(u, d);
    await u.click(submitBtn(d, '등록완료'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('목록 등록 건을 등록했습니다.')).toBeTruthy();
    await waitFor(() => expect(document.body.textContent).toContain('목록 등록 건'));
    expect(document.activeElement).toBe(btn);
  });
});

describe('본문 만들기·필드 매핑(순수 함수)', () => {
  it('buildOpportunityCreate/Patch · mapOpportunityField', async () => {
    const detail = await detailOf(createFakeOpportunityServer(), 'op-0412');
    const init = opportunityValuesOf(detail, 'u-eunsol');
    expect(buildOpportunityPatch(init, init, 'KRW')).toEqual({});
    expect(buildOpportunityPatch(init, { ...init, amount: '' , primaryContactId: ''}, 'KRW')).toEqual({ expectedAmount: null, primaryContactId: null });
    expect(buildOpportunityCreate({ ...init, ownerUserId: 'u-eunsol', account: { value: 'a-1', label: '고객' }, primaryContactId: '', amount: '', closeDate: '' }, 'KRW', 'u-eunsol')).toEqual({ accountId: 'a-1', name: '라인 증설' });
    expect(mapOpportunityField('accountId')).toBe('account');
    expect(mapOpportunityField('expectedAmount.currency')).toBe('amount');
    expect(mapOpportunityField('expectedCloseDate')).toBe('closeDate');
    expect(mapOpportunityField('name')).toBe('name');
  });
});

describe('개발 모드(StrictMode) — 수정 모달을 열어도 담당자 선택이 비워지지 않는다', () => {
  it('op-0412(담당자 김서연)를 수정으로 열면 담당자 칸에 그 값이 남아 있고, 고객을 바꿀 수 없으니 변경 없음으로 보인다', async () => {
    const server = createFakeOpportunityServer();
    const detail = await detailOf(server, 'op-0412');
    renderOppModal((close) => (
      <StrictMode>
        <OpportunityFormModal opportunity={detail} onClose={close} onSaved={close} />
      </StrictMode>
    ), { server });
    const d = await screen.findByRole('dialog', { name: '영업기회를 수정합니다.' });
    const select = (await within(d).findByLabelText('담당자')) as HTMLSelectElement;
    await waitFor(() => expect([...select.options].some((o) => o.value === 'c-0001')).toBe(true));
    expect(select.value).toBe('c-0001');
    expect(submitBtn(d, '저장').disabled).toBe(true); // 값이 지워졌다면 변경이 있는 것으로 잡힌다
  });
});
