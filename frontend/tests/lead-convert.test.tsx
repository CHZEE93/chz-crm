// @vitest-environment jsdom
/**
 * V2-FE Lead 전환 — 고객(새·기존) × 담당자(새·기존) 조합, 멱등 키(같은 입력 재시도 = 같은 키), 중복 고객 409 → `기존 고객 연결로 바꾸기`,
 * ALREADY_CONVERTED, 422 필드 매핑, 412, 전환 뒤 읽기 전용. 영업기회 부분(ConvertOpportunity.tsx, 계약 4cc1511)은 요청 모양·null 결과 표시를 확인한다.
 * 응답은 계약 기준 가짜 응답 계층(실서버 대조 아님).
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DUP_TIMING } from '../src/customer/duplicates';
import { createFakeLeadServer, type FakeLead, type FakeLeadServer } from '../src/dev/lead/fakeLeadServer';
import { buildConvertBody, defaultConvertValues, mapConvertField } from '../src/lead/ConvertDialog';
import { buildConvertOpportunity, mapOpportunityField } from '../src/lead/ConvertOpportunity';
import type { LeadDetail } from '../src/lead/api';
import { fill, header, leadLoaded, pathBar, posts, region, renderLead, setupDom, step, type User } from './helpers/leadEnv';

beforeAll(() => {
  DUP_TIMING.debounceMs = 20; // 지연 조회 시험이 0.5초씩 기다리지 않게
});
beforeEach(setupDom);
afterEach(() => cleanup());

const TITLE = 'Lead를 고객으로 전환합니다.';
const UNIQUE = '유니크산업';

/** 다른 고객과 겹치지 않는 적격 Lead를 하나 더한다(중복 판정이 흐름을 가리지 않게) */
function server_(patch: Partial<FakeLead> = {}): { server: FakeLeadServer; id: string } {
  const server = createFakeLeadServer();
  server.leads.unshift({
    id: 'l-0900',
    companyName: UNIQUE,
    contactName: '송하준',
    email: 'hj.song@unique.example.com',
    phone: '010-1111-2222',
    source: { id: 's1', code: 'WEB', label: '웹 문의' },
    owner: { id: 'u-eunsol', name: '지은솔' },
    status: 'QUALIFIED',
    disqualifyReason: null,
    disqualifyNote: null,
    version: 1,
    createdAt: '2026-11-24T01:00:00Z',
    updatedAt: '2026-11-24T01:00:00Z',
    conversion: null,
    ...patch,
  });
  return { server, id: 'l-0900' };
}

async function openConvert(user: User, server: FakeLeadServer, id = 'l-0900') {
  const env = renderLead(`/leads/${id}`, { server });
  await leadLoaded(server.leads.find((l) => l.id === id)!.companyName);
  const opener = within(header()).getByRole('button', { name: '▶ 전환' });
  await user.click(opener);
  const d = await screen.findByRole('dialog', { name: TITLE });
  return { ...env, d, opener };
}
const submit = (d: HTMLElement) => within(d).getByRole('button', { name: '전환' }) as HTMLButtonElement;
const lastConvert = (server: FakeLeadServer) => posts(server, /\/actions\/convert$/).at(-1)!;

async function pickAccount(user: User, d: HTMLElement, text: string, option: string) {
  await user.click(within(d).getByRole('radio', { name: '기존 고객 연결' }));
  const input = within(d).getByRole('combobox', { name: /연결할 고객/ });
  await fill(user, input, text);
  await user.click(await within(d).findByRole('option', { name: new RegExp(option) }));
}

describe('전환 모달 — 구성', () => {
  it('wide 모달: 왼쪽 Lead 요약, 고객사·담당자·영업기회(함께 생성됩니다) 구역, 기본값은 Lead 값', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    const { d } = await openConvert(user, server);
    expect(d.textContent).toContain('송하준');
    expect(d.textContent).toContain('웹 문의');
    expect((within(d).getByLabelText('표시명') as HTMLInputElement).value).toBe(UNIQUE);
    expect((within(d).getByLabelText('이름') as HTMLInputElement).value).toBe('송하준');
    expect((within(d).getAllByLabelText('전화').at(-1) as HTMLInputElement).value).toBe('010-1111-2222');
    expect((within(d).getByLabelText('기회명') as HTMLInputElement).value).toBe(UNIQUE);
    expect(d.textContent).toContain('영업기회 (함께 생성됩니다)');
    expect(within(d).getByRole('radio', { name: '새 고객 등록' }).getAttribute('aria-checked')).toBe('true');
    expect(within(d).getByRole('radio', { name: '새 담당자' }).getAttribute('aria-checked')).toBe('true');
    expect(submit(d).disabled).toBe(false);
  });

  it('필수가 비면 `전환` 비활성 + 사유(표시명·기회명)', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    const { d } = await openConvert(user, server);
    await user.clear(within(d).getByLabelText('표시명'));
    await user.clear(within(d).getByLabelText('기회명'));
    expect(submit(d).disabled).toBe(true);
    expect(d.textContent).toContain('필수 항목(표시명, 기회명)을 입력해주세요.');
  });

  it('새 고객이면 `기존 담당자`는 고를 수 없다(비활성 + 안내), 기존 고객을 고르면 열린다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    const { d } = await openConvert(user, server);
    const existing = within(d).getByRole('radio', { name: '기존 담당자' }) as HTMLButtonElement;
    expect(existing.disabled).toBe(true);
    expect(d.textContent).toContain('새 고객에는 기존 담당자를 연결할 수 없습니다.');
    await pickAccount(user, d, '세림', '세림전자');
    expect((within(d).getByRole('radio', { name: '기존 담당자' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('기존 담당자는 선택한 고객의 활성 담당자만(/contacts?accountId), 고객을 바꾸면 선택이 비워진다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    const { d } = await openConvert(user, server);
    expect(within(d).getByRole('radio', { name: '새 고객 등록' })).toBeTruthy();
    await pickAccount(user, d, '세림', '세림전자');
    await user.click(within(d).getByRole('radio', { name: '기존 담당자' }));
    const sel = (await within(d).findByLabelText('연결할 담당자')) as HTMLSelectElement;
    await waitFor(() => expect([...sel.options].map((o) => o.text)).toContain('김서연 · sy.kim@serim.example.com'));
    const req = server.log.filter((r) => r.method === 'GET' && r.path === '/contacts').at(-1)!;
    expect(req.query.get('accountId')).toBe('a-0031');
    expect(req.query.get('status')).toBe('ACTIVE');
    await user.selectOptions(sel, '김서연 · sy.kim@serim.example.com');
    expect(sel.value).toBe('c-0001');
    // 고객을 바꾸면 담당자 선택이 비워진다
    const input = within(d).getByRole('combobox', { name: /연결할 고객/ });
    await user.clear(input);
    await fill(user, input, '우진');
    await user.click(await within(d).findByRole('option', { name: /우진어패럴/ }));
    await waitFor(() => expect((within(d).getByLabelText('연결할 담당자') as HTMLSelectElement).value).toBe(''));
  });

  it('새 고객을 고른 뒤 기존 담당자 모드에서 새 고객으로 돌아오면 담당자는 `새 담당자`로 되돌아간다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    const { d } = await openConvert(user, server);
    await pickAccount(user, d, '세림', '세림전자');
    await user.click(within(d).getByRole('radio', { name: '기존 담당자' }));
    await user.click(within(d).getByRole('radio', { name: '새 고객 등록' }));
    await waitFor(() => expect(within(d).getByRole('radio', { name: '새 담당자' }).getAttribute('aria-checked')).toBe('true'));
  });
});

describe('전환 — 고객 × 담당자 조합', () => {
  it('새 고객 × 새 담당자: 본문·If-Match·Idempotency-Key, 성공 → 모달 닫힘·토스트·전환 칩·전환 결과·읽기 전용', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    const { d } = await openConvert(user, server);
    await fill(user, within(d).getByLabelText('웹 도메인'), 'unique.example.com');
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = lastConvert(server);
    expect(req.headers.get('If-Match')).toBe('"1"');
    expect(req.headers.get('Idempotency-Key')).toBeTruthy(); // 전환은 항상 키를 보낸다
    expect(req.body).toEqual({
      account: { mode: 'NEW', name: UNIQUE, websiteDomain: 'unique.example.com' },
      contact: { mode: 'NEW', name: '송하준', businessPhone: '010-1111-2222', businessEmail: 'hj.song@unique.example.com' },
      opportunity: { name: UNIQUE, ownerUserId: 'u-eunsol' },
    });
    expect(await screen.findByText('송하준 Lead를 전환했습니다.')).toBeTruthy();
    await waitFor(() => expect(within(header()).getByText('전환', { selector: '.p-chip' })).toBeTruthy());
    expect(server.accounts.some((a) => a.name === UNIQUE)).toBe(true);
    const card = document.querySelector('[data-state-region="lead-conversion"]') as HTMLElement;
    expect(within(card).getByRole('link', { name: new RegExp(`^${UNIQUE} A-`) }).getAttribute('href')).toMatch(/^\/accounts\/a-/);
    expect(within(card).getByRole('link', { name: '송하준' }).getAttribute('href')).toMatch(/^\/contacts\/c-/);
    expect(card.textContent).toMatch(/OP-\d+ 유니크산업/);
    // 읽기 전용: 수정·전환·이관·부적격·진행 클릭 모두 없다
    for (const n of ['수정', '▶ 전환', '재개', '더보기']) expect(within(header()).queryByRole('button', { name: n })).toBeNull();
    expect(within(pathBar()).queryByRole('button', { name: '부적격 처리' })).toBeNull();
    expect(pathBar().querySelector('[data-closed="WON"]')!.textContent).toContain('전환');
    expect(document.activeElement).not.toBe(document.body);
  });

  it('기존 고객 × 기존 담당자: account/contact EXISTING 본문, 새 고객·담당자는 만들지 않는다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    const before = { a: server.accounts.length, c: server.contacts.length };
    const { d } = await openConvert(user, server);
    await pickAccount(user, d, '세림', '세림전자');
    await user.click(within(d).getByRole('radio', { name: '기존 담당자' }));
    await user.selectOptions(await within(d).findByLabelText('연결할 담당자'), '김서연 · sy.kim@serim.example.com');
    expect(d.textContent).toContain('기존 고객·담당자의 값은 덮어쓰지 않습니다.');
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(lastConvert(server).body).toMatchObject({ account: { mode: 'EXISTING', accountId: 'a-0031' }, contact: { mode: 'EXISTING', contactId: 'c-0001' } });
    expect(server.accounts).toHaveLength(before.a);
    expect(server.contacts).toHaveLength(before.c);
    const card = document.querySelector('[data-state-region="lead-conversion"]') as HTMLElement;
    expect(within(card).getByRole('link', { name: /세림전자/ }).getAttribute('href')).toBe('/accounts/a-0031');
  });

  it('기존 고객 × 새 담당자: 새 담당자가 그 고객 아래 생기고 고객은 새로 만들지 않는다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    const nAccounts = server.accounts.length;
    const { d } = await openConvert(user, server);
    await pickAccount(user, d, '세림', '세림전자');
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(lastConvert(server).body).toMatchObject({ account: { mode: 'EXISTING', accountId: 'a-0031' }, contact: { mode: 'NEW', name: '송하준' } });
    expect(server.accounts).toHaveLength(nAccounts);
    expect(server.contacts.find((c) => c.name === '송하준')!.accountId).toBe('a-0031');
  });

  it('예상 금액·예상 종료일·소유자: Money(통화 동반) 문자열, 비우면 보내지 않는다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    const { d } = await openConvert(user, server);
    await fill(user, within(d).getByLabelText('예상 금액'), '12500000');
    await fill(user, within(d).getByLabelText('예상 종료일'), '2026-12-20');
    await user.selectOptions(await within(d).findByLabelText('소유자', { selector: '[name="opportunityOwnerId"]' }), '한민재 · 영업 담당자');
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((lastConvert(server).body as { opportunity: unknown }).opportunity).toEqual({
      name: UNIQUE,
      ownerUserId: 'u-minjae',
      expectedAmount: { amount: '12500000', currency: 'KRW' },
      expectedCloseDate: '2026-12-20',
    });
  });
});

describe('전환 — 멱등 키', () => {
  it('응답을 못 받은 재시도(같은 입력)는 같은 Idempotency-Key, 입력을 고치면 새 키', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    const inner = server.fetch;
    let drop = 1;
    server.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (/\/actions\/convert$/.test(String(input)) && drop-- > 0) {
        await inner(input, init); // 서버는 처리했지만 응답이 유실됐다
        throw new TypeError('network down');
      }
      return inner(input, init);
    }) as typeof fetch;
    const { d } = await openConvert(user, server);
    await user.click(submit(d));
    await waitFor(() => expect(d.textContent).toMatch(/서버에 연결하지 못했습니다|다시 시도/));
    const first = lastConvert(server).headers.get('Idempotency-Key');
    expect(first).toBeTruthy();
    await user.click(within(d).getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const keys = posts(server, /\/actions\/convert$/).map((r) => r.headers.get('Idempotency-Key'));
    expect(keys).toEqual([first, first]); // 같은 키 → 서버는 처음 결과를 그대로(새 기록 없음)
    expect(server.accounts.filter((a) => a.name === UNIQUE)).toHaveLength(1);
  });

  it('더블 클릭해도 요청은 한 번', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    server.setLatency(30);
    const { d } = await openConvert(user, server);
    await user.dblClick(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /\/actions\/convert$/)).toHaveLength(1);
  });
});

describe('전환 — 중복 고객·오류', () => {
  it('등록번호가 같은 활성 고객: 입력 중 안내 + `전환` 막힘, `이 고객에 연결`로 기존 고객 연결로 바꾼다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    const { d } = await openConvert(user, server);
    await fill(user, within(d).getByLabelText('등록번호'), '123-45-67890');
    await waitFor(() => expect(d.querySelector('[data-dup="firm-active"]')).toBeTruthy(), { timeout: 4000 });
    expect(d.querySelector('[data-dup="firm-active"]')!.textContent).toContain('같은 등록번호의 고객이 있습니다.');
    expect(submit(d).disabled).toBe(true);
    expect(d.textContent).toContain('같은 등록번호의 고객이 있어 저장할 수 없습니다.');
    await user.click(within(d).getByRole('button', { name: /세림전자 A-0031 이 고객에 연결/ }));
    expect(within(d).getByRole('radio', { name: '기존 고객 연결' }).getAttribute('aria-checked')).toBe('true');
    expect((within(d).getByRole('combobox', { name: /연결할 고객/ }) as HTMLInputElement).value).toBe('세림전자');
    expect(submit(d).disabled).toBe(false);
  });

  it('약한 후보(표시명 일치): `신규 생성 사유*` 필수 → 사유와 함께 새 고객 생성, 또는 `이 고객에 연결`', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_({ companyName: '우진어패럴', id: 'l-0901' });
    const { d } = await openConvert(user, server, 'l-0901');
    await waitFor(() => expect(d.querySelector('[data-dup="weak"]')).toBeTruthy(), { timeout: 4000 });
    const reason = await within(d).findByLabelText('신규 생성 사유');
    expect(submit(d).disabled).toBe(true);
    expect(within(d).getByRole('button', { name: /우진어패럴 A-0077 이 고객에 연결/ })).toBeTruthy();
    await fill(user, reason, '다른 법인임');
    expect(submit(d).disabled).toBe(false);
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((lastConvert(server).body as { account: unknown }).account).toEqual({ mode: 'NEW', name: '우진어패럴', duplicateOverrideReason: '다른 법인임' });
  });

  it('저장 때 409 DUPLICATE_ACCOUNT: 필드 아래 안내 + 배너 `기존 고객 연결로 바꾸기` → EXISTING으로 전환, 입력 유지, 아무것도 만들지 않음', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    server.failNext({ match: /duplicate-candidates/, status: 500, times: 5 }); // 입력 중 확인이 실패해도 저장 때 서버가 판정한다
    const nAccounts = server.accounts.length;
    const { d } = await openConvert(user, server);
    await fill(user, within(d).getByLabelText('등록번호'), '123-45-67890');
    await fill(user, within(d).getByLabelText('기회명'), ' 확장');
    await user.click(submit(d));
    const banner = await waitFor(() => {
      const el = d.querySelector<HTMLElement>('[role="alert"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(banner.textContent).toContain('같은 등록번호의 고객이 있습니다.');
    expect(banner.textContent).toContain('요청 참조');
    expect(d.querySelector('[data-dup="firm-active"]')).toBeTruthy();
    expect(server.accounts).toHaveLength(nAccounts);
    await user.click(within(banner).getByRole('button', { name: '기존 고객 연결로 바꾸기' }));
    expect(within(d).getByRole('radio', { name: '기존 고객 연결' }).getAttribute('aria-checked')).toBe('true');
    expect((within(d).getByRole('combobox', { name: /연결할 고객/ }) as HTMLInputElement).value).toBe('세림전자');
    expect(d.querySelector('[role="alert"]')).toBeNull();
    expect((within(d).getByLabelText('기회명') as HTMLInputElement).value).toBe(`${UNIQUE} 확장`); // 입력 유지
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(lastConvert(server).body).toMatchObject({ account: { mode: 'EXISTING', accountId: 'a-0031' } });
  });

  it('서버 422 account.duplicateOverrideReason(입력 중 확인이 놓친 약한 중복): 신규 생성 사유 칸이 나타나고 그 아래에 오류, 사유를 적으면 전환된다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_({ companyName: '우진어패럴', id: 'l-0902' });
    server.failNext({ match: /duplicate-candidates/, status: 500, times: 5 });
    const { d } = await openConvert(user, server, 'l-0902');
    await user.click(submit(d));
    const field = await waitFor(() => {
      const el = d.querySelector<HTMLElement>('[data-field="duplicateOverrideReason"]');
      expect(el).toBeTruthy();
      return el!;
    });
    await waitFor(() => expect(field.querySelector('[data-field-error]')).toBeTruthy());
    await fill(user, within(field).getByLabelText('신규 생성 사유'), '다른 법인임');
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((lastConvert(server).body as { account: unknown }).account).toEqual({ mode: 'NEW', name: '우진어패럴', duplicateOverrideReason: '다른 법인임' });
  });

  it('409 ALREADY_CONVERTED(다른 사용자가 먼저 전환): 배너 `전환 결과 보기` → 모달을 닫고 전환 결과를 보인다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    const { d } = await openConvert(user, server);
    // 다른 사용자가 다른 입력으로 먼저 전환했다(버전은 그대로라 If-Match는 통과 — 서버가 ALREADY_CONVERTED로 판정)
    const l = server.leads.find((x) => x.id === 'l-0900')!;
    l.status = 'CONVERTED';
    l.conversion = { convertedAt: '2026-12-01T01:00:00Z', accountId: 'a-0031', contactId: 'c-0001', opportunity: { id: 'op-9', name: '먼저 만든 기회', opportunityNumber: 'OP-0009' }, fingerprint: 'other' };
    await user.click(submit(d));
    const banner = await waitFor(() => {
      const el = d.querySelector<HTMLElement>('[role="alert"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(banner.textContent).toContain('이미 전환된 Lead입니다.');
    await user.click(within(banner).getByRole('button', { name: '전환 결과 보기' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const card = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-state-region="lead-conversion"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(card.textContent).toContain('먼저 만든 기회');
    expect(within(header()).queryByRole('button', { name: '▶ 전환' })).toBeNull();
  });

  it('422: 서버 필드 경로(opportunity.name·contact.name)가 해당 필드 아래로 매핑되고 입력은 유지된다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    server.failNext({ match: /actions\/convert/, status: 422, errors: [{ field: 'opportunity.name', code: 'REQUIRED' }, { field: 'contact.name', code: 'REQUIRED' }] });
    const { d } = await openConvert(user, server);
    await user.click(submit(d));
    await waitFor(() => expect(d.querySelectorAll('[data-field-error]').length).toBe(2));
    expect(within(d.querySelector('[data-field="opportunityName"]') as HTMLElement).getByText('필수 항목입니다.')).toBeTruthy();
    expect(within(d.querySelector('[data-field="contactName"]') as HTMLElement).getByText('필수 항목입니다.')).toBeTruthy();
    expect(d.textContent).toContain('2개 항목을 확인해주세요.');
    expect((within(d).getByLabelText('표시명') as HTMLInputElement).value).toBe(UNIQUE);
  });

  it('412: 입력은 그대로, `최신 내용 불러오기` 뒤 새 버전(If-Match)으로 다시 보낼 수 있다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    const { d } = await openConvert(user, server);
    server.concurrentLeadEdit('l-0900', { phone: '010-9999-0000' });
    await user.click(submit(d));
    const banner = await waitFor(() => {
      const el = d.querySelector<HTMLElement>('[role="alert"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(banner.textContent).toContain('다른 사용자가 먼저 수정했습니다.');
    await user.click(within(banner).getByRole('button', { name: '최신 내용 불러오기' }));
    await waitFor(() => expect(d.querySelector('[role="alert"]')).toBeNull());
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /\/actions\/convert$/).map((r) => r.headers.get('If-Match'))).toEqual(['"1"', '"2"']);
  });

  it('Esc로 닫으면 초점이 `▶ 전환` 버튼으로 돌아간다(입력이 바뀌었으면 버림 확인 먼저)', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = server_();
    const { opener } = await openConvert(user, server);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(opener);
  });
});

describe('전환 — 전환된 Lead 화면', () => {
  it('전환된 Lead(l-0235): 액션 없음, 전환 결과 카드(고객사·담당자 링크·영업기회 텍스트), 진행 바 `✓ 전환`', async () => {
    renderLead('/leads/l-0235', { role: 'manager', user: { ...(await import('./helpers/customerEnv')).MANAGER } });
    await leadLoaded('우진어패럴');
    const card = (await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-state-region="lead-conversion"]');
      expect(el).toBeTruthy();
      return el!;
    })) as HTMLElement;
    expect(within(card).getByRole('link', { name: /우진어패럴 A-0077/ }).getAttribute('href')).toBe('/accounts/a-0077');
    expect(within(card).getByRole('link', { name: '최민아' }).getAttribute('href')).toBe('/contacts/c-0004');
    expect(card.textContent).toContain('OP-0501 우진어패럴 라인 증설');
    expect(within(card).getByRole('link', { name: /OP-0501 우진어패럴 라인 증설/ }).getAttribute('href')).toBe('/opportunities/op-0501'); // 영업기회 상세 링크
    expect(header().querySelectorAll('.c-actions button').length).toBe(0);
    expect(step('CONVERTED')).toBeFalsy();
    expect(pathBar().querySelector('[data-closed="WON"]')).toBeTruthy();
  });

  it('권한 범위 밖 전환 결과(null)는 `확인할 수 있는 권한이 없습니다.`', async () => {
    const server = createFakeLeadServer();
    server.leads.find((l) => l.id === 'l-0235')!.conversion!.accountId = 'a-0300'; // 남의 보관 고객 — 영업 담당자에게는 보이지 않는다
    server.leads.find((l) => l.id === 'l-0235')!.conversion!.opportunity = null; // 영업기회도 조회 권한 밖(null)
    renderLead('/leads/l-0235', { server });
    await leadLoaded('우진어패럴');
    const card = (await waitFor(() => document.querySelector<HTMLElement>('[data-state-region="lead-conversion"]')!)) as HTMLElement;
    expect(card.textContent).toContain('확인할 수 있는 권한이 없습니다.');
    expect(card.querySelector('[data-slot="conversion-opportunity-hidden"]')).toBeTruthy();
    expect(region('lead-conversion')).toBeTruthy();
  });
});

describe('전환 요청 변환(순수 함수)', () => {
  const lead = {
    id: 'l-1',
    version: 1,
    companyName: '가나다(주)',
    contactName: null,
    phone: null,
    email: null,
    owner: { id: 'u-1', name: '나' },
  } as unknown as LeadDetail;

  it('buildConvertBody: 값이 있는 칸만, 등록번호 3칸은 번호가 있을 때만, 사유는 보일 때만', () => {
    const v = defaultConvertValues(lead, 'u-1');
    expect(buildConvertBody(v, { currency: 'KRW', withReason: false })).toEqual({
      account: { mode: 'NEW', name: '가나다(주)' },
      contact: { mode: 'NEW', name: '' },
      opportunity: { name: '가나다(주)', ownerUserId: 'u-1' },
    });
    const w = { ...v, registrationNo: ' 123-45-67890 ', duplicateOverrideReason: '다른 곳', contactName: '홍길동', contactEmail: 'a@b.co' };
    const body = buildConvertBody(w, { currency: 'KRW', withReason: true });
    expect(body.account).toEqual({ mode: 'NEW', name: '가나다(주)', registrationNo: '123-45-67890', registrationType: 'BRN', jurisdiction: 'KR', duplicateOverrideReason: '다른 곳' });
    expect(body.contact).toEqual({ mode: 'NEW', name: '홍길동', businessEmail: 'a@b.co' });
    expect((buildConvertBody(w, { currency: 'KRW', withReason: false }).account as { duplicateOverrideReason?: string }).duplicateOverrideReason).toBeUndefined();
  });

  it('금액은 Decimal 문자열 + 통화(JSON number 아님), 비우면 생략', () => {
    const base = { opportunityName: '기회', opportunityOwnerId: '', opportunityAmount: '', opportunityCloseDate: '' };
    expect(buildConvertOpportunity(base, 'USD')).toEqual({ name: '기회' });
    expect(buildConvertOpportunity({ ...base, opportunityAmount: '1250.50' }, 'USD').expectedAmount).toEqual({ amount: '1250.50', currency: 'USD' });
  });

  it('서버 필드 경로 → 폼 이름', () => {
    expect(mapConvertField('account.registrationNo')).toBe('registrationNo');
    expect(mapConvertField('contact.businessEmail')).toBe('contactEmail');
    expect(mapConvertField('account.accountId')).toBe('existingAccount');
    expect(mapConvertField('opportunity.expectedAmount.amount')).toBe('opportunityAmount');
    expect(mapOpportunityField('opportunity.name')).toBe('opportunityName');
    expect(mapConvertField('opportunity.expectedAmount.currency')).toBe('opportunityAmount');
    expect(mapConvertField('nothing')).toBeNull();
  });
});
