// @vitest-environment jsdom
/**
 * V1-FE 고객사·담당자 상세 — FULL / SUMMARY / 보관 세 보기, `availableActions` 세 경우(없음·enabled:false·enabled:true), 탭·관련 패널, 상태 영역, 권한별 버튼.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, MANAGER, READER, renderCustomer, region, setupDom } from './helpers/customerEnv';
import { createFakeCustomerServer } from '../src/dev/customer/fakeCustomerServer';

beforeEach(setupDom);
afterEach(() => cleanup());

const header = () => document.querySelector<HTMLElement>('.c-rh-title')!;
async function loaded(name: string | RegExp) {
  await waitFor(() => expect(screen.getByRole('heading', { level: 2, name })).toBeTruthy());
}
async function openMore(user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(header()).getByRole('button', { name: '더보기' }));
  return screen.getByRole('menu');
}

describe('고객사 상세 — 전체 보기(내 고객)', () => {
  it('헤더: 표시명·활성 칩·분류 칩, 핵심 필드(고객 코드·소유자), 주 버튼 없음·보조 `수정`', async () => {
    renderCustomer('/accounts/a-0031');
    await loaded('세림전자');
    const h = header();
    expect(within(h).getByText('활성').className).toContain('p-st');
    expect(h.querySelector('[data-chip="classification"]')!.textContent).toBe('제조');
    expect(document.querySelector('.c-fields')!.textContent).toContain('A-0031');
    expect(document.querySelector('.c-fields')!.textContent).toContain('지은솔');
    expect(h.querySelector('.p-btn.primary')).toBeNull();
    expect(within(h).getByRole('button', { name: '수정' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: '위치' }).textContent).toContain('고객사');
  });

  it('탭은 데이터가 있는 것만: 개요 · 담당자(건수) · 활동(V4-FE-a, 건수는 relatedCounts가 null이라 없다) — 영업기회·견적·변경 이력 탭 없음', async () => {
    renderCustomer('/accounts/a-0031');
    await loaded('세림전자');
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent!.replace(/\s+/g, ' ').trim());
    expect(tabs).toEqual(['개요', '담당자 2', '활동']);
    for (const absent of ['영업기회', '견적', '변경 이력']) expect(screen.queryByRole('tab', { name: new RegExp(absent) })).toBeNull();
  });

  it('개요: 기본 정보(등록번호·정규화 번호)·주소 표(기본 칩)', async () => {
    renderCustomer('/accounts/a-0031');
    await loaded('세림전자');
    const text = document.querySelector('.c-rec-main')!.textContent!;
    expect(text).toContain('123-45-67890');
    expect(text).toContain('1234567890');
    expect(text).toContain('서울특별시 강남구 테헤란로 1');
    expect(text).toContain('청구지');
    expect(text).toContain('배송지');
    expect(within(document.querySelector<HTMLElement>('[data-state-region="account-addresses"]')!).getByText('기본')).toBeTruthy();
  });

  it('담당자 탭: 이 고객의 담당자 목록(주요 칩)·`＋ 담당자 추가`, URL ?tab=contacts', async () => {
    const user = userEvent.setup({ delay: null });
    const { router, server } = renderCustomer('/accounts/a-0031');
    await loaded('세림전자');
    await user.click(screen.getByRole('tab', { name: /담당자/ }));
    expect(router.state.location.search).toBe('?tab=contacts');
    await waitFor(() => expect(within(region('account-contacts')!).getByText('김서연')).toBeTruthy());
    const q = server.log.filter((r) => r.path === '/contacts').at(-1)!.query;
    expect(q.get('accountId')).toBe('a-0031');
    expect(within(region('account-contacts')!).getByText('주요')).toBeTruthy();
    expect(within(region('account-contacts')!).getByRole('button', { name: '＋ 담당자 추가' })).toBeTruthy();
  });

  it('관련 패널: 주요 담당자(링크)', async () => {
    renderCustomer('/accounts/a-0031');
    await loaded('세림전자');
    const link = document.querySelector<HTMLAnchorElement>('[data-slot="primary-contact"]')!;
    expect(link.textContent).toBe('김서연');
    expect(link.getAttribute('href')).toBe('/contacts/c-0001');
  });

  it('주요 담당자가 없으면 안내 문구', async () => {
    renderCustomer('/accounts/a-0077');
    await loaded('우진어패럴');
    expect(document.querySelector('[data-slot="primary-contact-empty"]')!.textContent).toBe('지정된 주요 담당자가 없습니다.');
  });

  it('주소가 없으면 빈 화면 상태 영역 account-addresses', async () => {
    renderCustomer('/accounts/a-0077');
    await loaded('우진어패럴');
    expect(region('account-addresses')!.getAttribute('data-state')).toBe('empty');
    expect(region('account-addresses')!.textContent).toContain('등록된 주소가 없습니다.');
  });
});

describe('고객사 상세 — availableActions 세 경우', () => {
  it('① 목록에 없는 행위는 그리지 않는다: 영업 담당자에게 `재활성화`·이관은 없다(권한 없음)', async () => {
    const user = userEvent.setup({ delay: null });
    renderCustomer('/accounts/a-0031');
    await loaded('세림전자');
    const menu = await openMore(user);
    const items = within(menu).getAllByRole('menuitem').map((i) => i.textContent);
    expect(items.join('|')).toContain('＋ 담당자 추가');
    expect(items.join('|')).toContain('보관');
    expect(items.join('|')).not.toContain('재활성화');
    expect(items.join('|')).not.toContain('이관');
  });

  it('② enabled:false 는 비활성 + 사유: 보관 고객의 `수정`·`＋ 담당자 추가`는 `보관된 고객입니다.`', async () => {
    const user = userEvent.setup({ delay: null });
    renderCustomer('/accounts/a-0200');
    await loaded('한빛정밀(보관)');
    const edit = within(header()).getByRole('button', { name: '수정' });
    expect(edit.getAttribute('aria-disabled')).toBe('true');
    expect(edit.getAttribute('title')).toBe('보관된 고객입니다.');
    const menu = await openMore(user);
    const add = within(menu).getByRole('menuitem', { name: /담당자 추가/ });
    expect((add as HTMLButtonElement).disabled).toBe(true);
    expect(add.textContent).toContain('보관된 고객입니다.');
  });

  it('③ enabled:true 는 누를 수 있다: `수정`이 수정 모달을 연다', async () => {
    const user = userEvent.setup({ delay: null });
    renderCustomer('/accounts/a-0031');
    await loaded('세림전자');
    await user.click(within(header()).getByRole('button', { name: '수정' }));
    expect(screen.getByRole('dialog', { name: '고객사를 수정합니다.' })).toBeTruthy();
  });

  it('활성 고객에는 `재활성화`가, 보관 고객에는 `보관`이 없다(상태에 맞지 않는 행위는 그리지 않는다)', async () => {
    const user = userEvent.setup({ delay: null });
    renderCustomer('/accounts/a-0200', { user: ADMIN, role: 'admin' });
    await loaded('한빛정밀(보관)');
    const menu = await openMore(user);
    const names = within(menu).getAllByRole('menuitem').map((i) => i.textContent);
    expect(names.join('|')).toContain('재활성화');
    expect(names.join('|')).not.toMatch(/^보관$|\|보관\|/);
  });
});

describe('고객사 상세 — 보관된 고객', () => {
  it('회색 `보관` 칩, 조회는 가능(주소·담당자), 담당자 추가는 비활성 + 사유, 운영 관리자에게만 `재활성화`', async () => {
    const user = userEvent.setup({ delay: null });
    const rep = renderCustomer('/accounts/a-0200');
    await loaded('한빛정밀(보관)');
    expect(within(header()).getByText('보관').className).toContain('gray');
    expect(within(header()).queryByRole('button', { name: '재활성화' })).toBeNull();
    const menu = await openMore(user);
    expect(within(menu).queryByRole('menuitem', { name: '재활성화' })).toBeNull();
    rep.unmount();
    renderCustomer('/accounts/a-0200', { user: ADMIN, role: 'admin' });
    await loaded('한빛정밀(보관)');
    const menu2 = await openMore(userEvent.setup({ delay: null }));
    expect(within(menu2).getByRole('menuitem', { name: '재활성화' })).toBeTruthy();
  });

  it('담당자 탭의 `＋ 담당자 추가`는 aria-disabled + 사유 글자', async () => {
    const user = userEvent.setup({ delay: null });
    renderCustomer('/accounts/a-0200?tab=contacts');
    await loaded('한빛정밀(보관)');
    await waitFor(() => expect(within(region('account-contacts')!).getByText('정하늘')).toBeTruthy());
    const btn = within(region('account-contacts')!).getByRole('button', { name: '＋ 담당자 추가' });
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    await user.click(btn);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[data-slot="add-contact-reason"]')!.textContent).toBe('보관된 고객입니다.');
  });
});

describe('고객사 상세 — 요약 보기(SUMMARY)', () => {
  it('요약 필드만(코드·표시명·활성), 회색 칩 `요약 보기` + 안내, 편집 액션 없음', async () => {
    renderCustomer('/accounts/a-0102');
    await loaded('대성기계(주)');
    expect(header().textContent).toContain('요약 보기');
    expect(header().querySelector('[data-chip="summary"]')!.className).toContain('gray');
    expect(header().querySelector('[data-slot="summary-note"]')!.textContent).toBe('편집은 소유자만 할 수 있습니다.');
    expect(within(header()).queryByRole('button')).toBeNull(); // 수정·⋯ 없음
    const fields = document.querySelector('.c-fields')!.textContent!;
    expect(fields).toContain('A-0102');
    expect(fields).not.toContain('소유자');
    expect(fields).not.toContain('031-555-0102'); // 전화는 요약 밖
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('요약 보기의 담당자: 이름·업무 이메일·업무 전화만(직책·액션 없음)', async () => {
    renderCustomer('/accounts/a-0102');
    await loaded('대성기계(주)');
    await waitFor(() => expect(within(region('account-contacts')!).getByText('이주원')).toBeTruthy());
    const table = region('account-contacts')!;
    const heads = [...table.querySelectorAll('thead th')].map((t) => t.textContent);
    expect(heads).toEqual(['이름', '업무 전화', '업무 이메일']);
    expect(table.textContent).toContain('jw.lee@daesung.example.com');
    expect(within(table).queryByRole('button')).toBeNull();
  });
});

describe('고객사 상세 — 권한별 버튼', () => {
  it('영업 관리자: 남의 고객도 전체 보기·`수정`, 운영 관리자: 보관·재활성화는 상태에 맞게', async () => {
    renderCustomer('/accounts/a-0102', { user: MANAGER, role: 'manager' });
    await loaded('대성기계(주)');
    expect(header().querySelector('[data-chip="summary"]')).toBeNull();
    expect(within(header()).getByRole('button', { name: '수정' })).toBeTruthy();
  });

  it('조회 권한만 있는 사용자도 서버 응답대로 그린다(요약이면 요약, 액션 목록이 없으면 버튼 없음)', async () => {
    renderCustomer('/accounts/a-0102', { user: READER });
    await loaded('대성기계(주)');
    expect(within(header()).queryByRole('button')).toBeNull();
  });
});

describe('상태 영역 — 불러오는 중·없음·오류', () => {
  it('없는 대상/범위 밖은 같은 화면·같은 문구 + 요청 참조(404), 목록으로 링크', async () => {
    renderCustomer('/accounts/a-0300'); // 남의 보관 고객 — 영업 담당자에게는 없는 것과 같다
    await waitFor(() => expect(region('account-detail')!.getAttribute('data-state')).toBe('error'));
    expect(region('account-detail')!.textContent).toContain('고객사를 찾을 수 없습니다.');
    expect(region('account-detail')!.textContent).toContain('삭제되었거나 접근할 수 없습니다.');
    expect(region('account-detail')!.textContent).toContain('요청 참조');
    expect(screen.getByRole('link', { name: '목록으로' })).toBeTruthy();
  });

  it('로딩: 틀(브레드크럼)을 유지하고 본문에 상태 영역(loading, aria-busy)', async () => {
    const server = createFakeCustomerServer({ latencyMs: 60 });
    renderCustomer('/accounts/a-0031', { server });
    expect(region('account-detail')!.getAttribute('data-state')).toBe('loading');
    expect(region('account-detail')!.getAttribute('aria-busy')).toBe('true');
    expect(region('account-detail')!.textContent).toContain('고객사를 불러오고 있습니다');
    await loaded('세림전자');
  });

  it('오류 500: 원인 + 요청 참조 + 다시 시도 → 복구', async () => {
    const user = userEvent.setup({ delay: null });
    const server = createFakeCustomerServer();
    server.failNext({ match: /GET \/accounts\/a-0031/, status: 500 });
    renderCustomer('/accounts/a-0031', { server });
    await waitFor(() => expect(region('account-detail')!.getAttribute('data-state')).toBe('error'));
    expect(region('account-detail')!.getAttribute('role')).toBe('alert');
    await user.click(within(region('account-detail')!).getByRole('button', { name: '다시 시도' }));
    await loaded('세림전자');
  });

  it('담당자 탭 빈 화면: account-contacts empty', async () => {
    renderCustomer('/accounts/a-1001?tab=contacts');
    await loaded(/샘플고객 001/);
    await waitFor(() => expect(region('account-contacts')!.getAttribute('data-state')).toBe('empty'));
    expect(region('account-contacts')!.textContent).toContain('등록된 담당자가 없습니다.');
  });
});

describe('담당자 상세', () => {
  it('FULL: 헤더 칩·고객사 링크·직책·업무 이메일/전화, 보조 `수정`, 탭 개요·활동, 관련 패널 고객사', async () => {
    renderCustomer('/contacts/c-0001');
    await loaded('김서연');
    expect(within(header()).getByText('활성')).toBeTruthy();
    const fields = document.querySelector('.c-fields')!;
    expect(within(fields as HTMLElement).getByRole('link', { name: '세림전자' }).getAttribute('href')).toBe('/accounts/a-0031');
    expect(fields.textContent).toContain('구매팀장');
    expect(fields.textContent).toContain('sy.kim@serim.example.com');
    expect(within(header()).getByRole('button', { name: '수정' })).toBeTruthy();
    expect(screen.getAllByRole('tab').map((t) => t.textContent!.trim())).toEqual(['개요', '활동']); // 활동 탭(V4-FE-a)
    expect(document.querySelector('[data-section="r-account"]')!.textContent).toContain('A-0031 세림전자');
  });

  it('SUMMARY: `요약 보기` 칩 + 안내, 편집 없음, 이름·업무 이메일·전화만', async () => {
    renderCustomer('/contacts/c-0003');
    await loaded('이주원');
    expect(header().querySelector('[data-chip="summary"]')).toBeTruthy();
    expect(header().querySelector('[data-slot="summary-note"]')!.textContent).toBe('편집은 소유자만 할 수 있습니다.');
    expect(within(header()).queryByRole('button')).toBeNull();
    expect(document.querySelector('.c-rec-main')!.textContent).not.toContain('직책');
  });

  it('소속 고객이 보관이면 `수정`은 비활성 + `보관된 고객입니다.`(담당자는 비활성 칩)', async () => {
    renderCustomer('/contacts/c-0005');
    await loaded('정하늘');
    expect(within(header()).getByText('비활성').className).toContain('gray');
    const edit = within(header()).getByRole('button', { name: '수정' });
    expect(edit.getAttribute('aria-disabled')).toBe('true');
    expect(edit.getAttribute('title')).toBe('보관된 고객입니다.');
  });

  it('없는 담당자: 같은 404 화면(contact-detail)', async () => {
    renderCustomer('/contacts/c-9999');
    await waitFor(() => expect(region('contact-detail')!.getAttribute('data-state')).toBe('error'));
    expect(region('contact-detail')!.textContent).toContain('담당자를 찾을 수 없습니다.');
  });
});
