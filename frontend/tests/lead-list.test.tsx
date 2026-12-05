// @vitest-environment jsdom
/**
 * V2-FE Lead 목록 — 실제 경로(/leads)를 셸 안에서 그려 시험한다. 응답은 계약 기준 가짜 응답 계층(실서버 대조 아님).
 * 다루는 것: 조건 ↔ URL ↔ 요청 파라미터(상태·소유자·출처·검색·정렬), 열, 신규 표시, 주 버튼의 권한 노출, 상태 5종, 행 클릭 = 상세.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeLeadServer } from '../src/dev/lead/fakeLeadServer';
import { LEAD_READER, listLoaded, region, renderLead, setupDom, type User } from './helpers/leadEnv';
import { rowIds } from './helpers/customerEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const lastList = (server: ReturnType<typeof createFakeLeadServer>) => server.log.filter((r) => r.method === 'GET' && r.path === '/leads').at(-1)!;
const pickFromDrop = async (user: User, filter: string, item: string) => {
  await user.click(await screen.findByRole('button', { name: new RegExp(`^${filter}`) }));
  await user.click(screen.getByRole('menuitemradio', { name: item }));
};

describe('Lead 목록 — 조건 ↔ URL', () => {
  it('처음 조회: 진행 중(신규·접촉중·적격)·sort=-createdAt·page 1, 기본값은 URL에 쓰지 않는다. 영업 담당자는 자기 소유만', async () => {
    const { server, router } = renderLead('/leads');
    await listLoaded();
    const q = lastList(server).query;
    expect(q.getAll('status')).toEqual(['NEW', 'CONTACTING', 'QUALIFIED']);
    expect(q.get('sort')).toBe('-createdAt');
    expect(q.get('page')).toBe('1');
    expect(Number(q.get('pageSize'))).toBeLessThanOrEqual(200);
    expect(router.state.location.search).toBe('');
    expect(screen.getByRole('heading', { level: 2, name: 'Lead' })).toBeTruthy();
    expect(document.querySelector('[data-slot="count"]')!.textContent).toMatch(/건$/);
    const ids = rowIds();
    expect(ids).toContain('l-0231');
    expect(ids).not.toContain('l-0234'); // 부적격
    expect(ids).not.toContain('l-0235'); // 전환
    expect(ids).not.toContain('l-0236'); // 남의 Lead
  });

  it('열: 회사·상태·담당자 이름·출처·소유자·등록일(계약 정렬 키 companyName·createdAt만 정렬 가능)', async () => {
    renderLead('/leads');
    await listLoaded();
    const heads = [...document.querySelectorAll('thead th')].map((th) => th.textContent!.replace(/[↕↑↓]/g, '').trim());
    expect(heads).toEqual(['회사', '상태', '담당자 이름', '출처', '소유자', '등록일']);
    expect(screen.getByRole('button', { name: /^회사/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^등록일/ })).toBeTruthy();
    expect(within(document.querySelector('thead') as HTMLElement).queryByRole('button', { name: /^출처/ })).toBeNull();
  });

  it('신규 Lead는 회사 이름 뒤에 빨간 점(이름 `신규`), 다른 상태에는 없다', async () => {
    renderLead('/leads');
    await listLoaded();
    const newRow = document.querySelector('tr[data-row-id="l-0232"]')!;
    expect(newRow.querySelector('.c-newdot')!.getAttribute('aria-label')).toBe('신규');
    expect(within(newRow as HTMLElement).getByText('신규', { selector: '.p-chip' })).toBeTruthy();
    expect(document.querySelector('tr[data-row-id="l-0231"] .c-newdot')).toBeNull();
    expect(within(document.querySelector('tr[data-row-id="l-0231"]') as HTMLElement).getByText('적격').className).toContain('p-st');
  });

  it('`전환`을 고르면 URL ?status=converted, 요청 status=CONVERTED, 뒤로가기로 진행 중 복귀', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, router } = renderLead('/leads');
    await listLoaded();
    await pickFromDrop(user, '상태', '전환');
    await waitFor(() => expect(router.state.location.search).toBe('?status=converted'));
    await waitFor(() => expect(lastList(server).query.getAll('status')).toEqual(['CONVERTED']));
    await waitFor(() => expect(rowIds()).toEqual(['l-0235']));
    await act(async () => {
      await router.navigate(-1);
    });
    await waitFor(() => expect(router.state.location.search).toBe(''));
    await waitFor(() => expect(lastList(server).query.getAll('status')).toEqual(['NEW', 'CONTACTING', 'QUALIFIED']));
  });

  it('`전체`는 상태 조건 없이, `부적격`은 DISQUALIFIED만 조회', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderLead('/leads?status=all');
    await listLoaded();
    expect(lastList(server).query.has('status')).toBe(false);
    await pickFromDrop(user, '상태', '부적격');
    await waitFor(() => expect(lastList(server).query.getAll('status')).toEqual(['DISQUALIFIED']));
    await waitFor(() => expect(rowIds()).toEqual(['l-0234']));
  });

  it('소유자·출처 필터: 조회 계층 선택지, URL ?owner·?source, 요청 ownerUserId·sourceCode(코드값 id)', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, router } = renderLead('/leads', { role: 'manager', user: { ...(await import('./helpers/customerEnv')).MANAGER } });
    await listLoaded();
    await pickFromDrop(user, '출처', '소개');
    await waitFor(() => expect(router.state.location.search).toBe('?source=s2'));
    await waitFor(() => expect(lastList(server).query.get('sourceCode')).toBe('s2'));
    await waitFor(() => expect(rowIds()).toEqual(['l-0232']));
    await pickFromDrop(user, '소유자', '한도윤 (나)');
    await waitFor(() => expect(router.state.location.search).toBe('?owner=u-manager&source=s2'));
    await waitFor(() => expect(lastList(server).query.get('ownerUserId')).toBe('u-manager'));
    await waitFor(() => expect(region('lead-list')!.getAttribute('data-state')).toBe('no-results'));
  });

  it('검색 Enter → q(회사명·담당자 이름·이메일은 서버), 정렬 헤더 → sort, 페이지는 1로', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, router } = renderLead('/leads?page=2');
    await listLoaded();
    await user.type(screen.getByRole('textbox', { name: 'Lead 검색' }), '새빛{Enter}');
    await waitFor(() => expect(lastList(server).query.get('q')).toBe('새빛'));
    expect(router.state.location.search).toBe('?q=%EC%83%88%EB%B9%9B');
    await waitFor(() => expect(rowIds()).toEqual(['l-0232']));
    await user.click(screen.getByRole('button', { name: /^회사/ }));
    await waitFor(() => expect(lastList(server).query.get('sort')).toBe('companyName'));
    await user.click(screen.getByRole('button', { name: /^회사/ }));
    await waitFor(() => expect(lastList(server).query.get('sort')).toBe('-companyName'));
  });

  it('잘못된 URL 값(없는 상태)은 기본값으로 읽는다', async () => {
    const { server } = renderLead('/leads?status=zzz&sort=bogus&page=0');
    await listLoaded();
    const q = lastList(server).query;
    expect(q.getAll('status')).toEqual(['NEW', 'CONTACTING', 'QUALIFIED']);
    expect(q.get('sort')).toBe('-createdAt');
  });
});

describe('Lead 목록 — 권한·이동', () => {
  it('lead.create가 있으면 주 버튼 `＋ 신규 Lead`, 없으면 그리지 않는다', async () => {
    const a = renderLead('/leads');
    await listLoaded();
    expect(screen.getByRole('button', { name: '＋ 신규 Lead' }).className).toContain('primary');
    a.unmount();
    cleanup();
    renderLead('/leads', { user: LEAD_READER });
    await listLoaded();
    expect(screen.queryByRole('button', { name: '＋ 신규 Lead' })).toBeNull();
  });

  it('행의 이름 링크를 누르면 상세(/leads/:id)로 간다', async () => {
    const user = userEvent.setup({ delay: null });
    const { router } = renderLead('/leads');
    await listLoaded();
    await user.click(within(document.querySelector('tr[data-row-id="l-0231"]') as HTMLElement).getByRole('link', { name: /대성기계/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/leads/l-0231'));
    expect(await screen.findByRole('heading', { level: 2, name: '대성기계(주)' })).toBeTruthy();
  });

  it('`＋ 신규 Lead`는 등록 모달을 연다', async () => {
    const user = userEvent.setup({ delay: null });
    renderLead('/leads');
    await listLoaded();
    await user.click(screen.getByRole('button', { name: '＋ 신규 Lead' }));
    expect(await screen.findByRole('dialog', { name: 'Lead를 등록합니다.' })).toBeTruthy();
  });
});

describe('Lead 목록 — 상태 5종', () => {
  it('검색 결과 없음: 문구 + 필터 초기화 + 신규 Lead(CTA), 초기화하면 행 복구', async () => {
    const user = userEvent.setup({ delay: null });
    renderLead('/leads');
    await listLoaded();
    await user.type(screen.getByRole('textbox', { name: 'Lead 검색' }), 'zzz{Enter}');
    await waitFor(() => expect(region('lead-list')!.getAttribute('data-state')).toBe('no-results'));
    expect(region('lead-list')!.textContent).toContain('조건에 맞는 Lead가 없습니다.');
    expect(screen.getAllByRole('button', { name: '＋ 신규 Lead' }).length).toBe(2); // 머리 주 버튼 + 결과 없음 CTA
    await user.click(screen.getByRole('button', { name: '필터 초기화' }));
    await listLoaded();
    expect(region('lead-list')!.getAttribute('data-state')).toBeNull();
  });

  it('오류 500: 영역 role=alert, 원인·요청 참조 + 다시 시도 → 행 복구', async () => {
    const user = userEvent.setup({ delay: null });
    const server = createFakeLeadServer();
    server.failNext({ match: /GET \/leads\?/, status: 500, times: 1 });
    renderLead('/leads', { server });
    await waitFor(() => expect(region('lead-list')!.getAttribute('data-state')).toBe('error'));
    const r = region('lead-list')!;
    expect(r.getAttribute('role')).toBe('alert');
    expect(r.textContent).toContain('요청 참조');
    await user.click(within(r).getByRole('button', { name: '다시 시도' }));
    await listLoaded();
  });

  it('로딩 → 행: 첫 조회 동안 data-state=loading·aria-busy', async () => {
    const server = createFakeLeadServer({ latencyMs: 60 });
    renderLead('/leads', { server });
    expect(region('lead-list')!.getAttribute('data-state')).toBe('loading');
    expect(region('lead-list')!.getAttribute('aria-busy')).toBe('true');
    expect(region('lead-list')!.textContent).toContain('Lead를 불러오는 중입니다.');
    await listLoaded();
  });

  it('빈 화면(목록이 비어 있고 조건도 기본): 등록 안내 문구', async () => {
    const server = createFakeLeadServer();
    server.leads.length = 0;
    renderLead('/leads', { server });
    await waitFor(() => expect(region('lead-list')!.getAttribute('data-state')).toBe('empty'));
    expect(region('lead-list')!.textContent).toContain('등록된 Lead가 없습니다.');
    expect(region('lead-list')!.textContent).toContain('상단의 신규 Lead 버튼으로 등록해보세요.');
  });

  it('필터 목록(출처) 조회가 실패해도 목록은 쓸 수 있다 — `출처 불러오기 실패 · 다시 시도`', async () => {
    const user = userEvent.setup({ delay: null });
    const server = createFakeLeadServer();
    server.failNext({ match: /code-sets\/LEAD_SOURCE/, status: 500, times: 1 });
    renderLead('/leads', { server });
    await listLoaded();
    const retry = await screen.findByRole('button', { name: '출처 불러오기 실패 · 다시 시도' });
    expect(region('source-filter')!.getAttribute('data-state')).toBe('error');
    await user.click(retry);
    expect(await screen.findByRole('button', { name: /^출처/ })).toBeTruthy();
  });
});
