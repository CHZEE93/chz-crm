// @vitest-environment jsdom
/**
 * V6-FE-a 신규 견적(영업기회에서) — create-quotation 경우별(없음·가능·SECOND_QUOTATION_LINEAGE·종결), 모달 필드·POST 본문, 409 기존 견적 열기, 영업기회 상세의 견적 탭·관련 패널.
 * 64158ac 시점에는 Backend가 relatedCounts.quotations와 create-quotation을 채우지 않는다 — 가짜 응답에 넣고, 없으면 화면이 그리지 않는 것도 확인한다(실서버 대조는 이번에 하지 않는다).
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../src/api/query';
import { buildRoutes } from '../src/app/routes';
import { UserProvider } from '../src/auth/UserContext';
import { createFakeOpportunityServer } from '../src/dev/opportunity/fakeOpportunityServer';
import { ToastProvider } from '../src/ui/toast';
import { NowContext } from '../src/quotation/now';
import { json, problem } from './helpers/fakeFetch';
import { NOW, QID, REP, createQuotationServer, setupDom } from './helpers/quotationEnv';

type Scenario = 'none' | 'can-create' | 'exists' | 'stale-409';
const OPP = 'op-0412';

interface Harness {
  posts: { headers: Headers; body: unknown }[];
}

function setup(scenario: Scenario, opts: { oppId?: string; countNull?: boolean } = {}) {
  const oppId = opts.oppId ?? OPP;
  const opp = createFakeOpportunityServer({ role: 'rep' });
  const q = createQuotationServer();
  const h: Harness = { posts: [] };
  const lineage = (() => {
    const d = q.detail() as unknown as Record<string, unknown> & { opportunity: Record<string, unknown> };
    const { contact: _c, acceptedRevisionId: _a, latestRevision: _l, revisions: _r, availableActions: _x, ...item } = d;
    void _c; void _a; void _l; void _r; void _x;
    return { ...item, opportunity: { ...d.opportunity, id: oppId } };
  })();
  const created = { ...q.detail(), id: ID_NEW, quoteNumber: 'Q-0100' };
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const path = url.pathname.replace('/api/v1', '');
    const method = init?.method ?? 'GET';
    if (path === '/quotations' && method === 'GET') {
      const has = scenario === 'exists' || scenario === 'stale-409';
      return json({ items: has ? [lineage] : [], page: 1, pageSize: 5, total: has ? 1 : 0 });
    }
    if (path === '/quotations' && method === 'POST') {
      h.posts.push({ headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
      if (scenario === 'stale-409') return problem(409, 'SECOND_QUOTATION_LINEAGE', { nextAction: 'OPEN_EXISTING', related: [{ type: 'quotation', id: QID, label: 'Q-0098' }] });
      return json(created, 201, { ETag: '"1"', Location: `/api/v1/quotations/${ID_NEW}` });
    }
    if (path.startsWith('/quotations/') || path === '/products') {
      if (path === `/quotations/${ID_NEW}`) return json(created, 200, { ETag: '"1"' });
      return q.fetch(input, init);
    }
    const res = await opp.fetch(input, init);
    if (method === 'GET' && new RegExp(`^/opportunities/${oppId}$`).test(path) && res.ok) {
      const data = (await res.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      if (!opts.countNull) data.relatedCounts.quotations = scenario === 'exists' || scenario === 'stale-409' ? 1 : 0;
      if (scenario === 'can-create' || scenario === 'stale-409') data.availableActions = [...data.availableActions, { action: 'create-quotation', enabled: true, reasonCode: null }];
      if (scenario === 'exists') data.availableActions = [...data.availableActions, { action: 'create-quotation', enabled: false, reasonCode: 'SECOND_QUOTATION_LINEAGE' }];
      return json(data, 200, { ETag: `"${data.version}"` });
    }
    return res;
  }) as typeof fetch;
  return { f, h, opp, q };
}
const ID_NEW = '00000000-0000-4000-8000-0000000000aa';

let router: ReturnType<typeof createMemoryRouter>;
function renderOpp(f: typeof fetch, id = OPP, search = '') {
  setupDom(true);
  vi.stubGlobal('fetch', f);
  router = createMemoryRouter(buildRoutes([], [], { auth: false }), { initialEntries: [`/opportunities/${id}${search}`] });
  const qc = createQueryClient();
  qc.setDefaultOptions({ queries: { retry: false, staleTime: 0 } });
  render(
    <QueryClientProvider client={qc}>
      <UserProvider initialUser={REP}>
        <NowContext.Provider value={() => NOW}>
          <ToastProvider>
            <RouterProvider router={router} />
          </ToastProvider>
        </NowContext.Provider>
      </UserProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => setupDom(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const loaded = () => waitFor(() => expect(document.querySelector('[data-slot="record-actions"]')).toBeTruthy());

describe('영업기회에서 견적 만들기', () => {
  it('계약 구현 전(relatedCounts.quotations null, create-quotation 없음): 견적 탭·패널·작성 버튼을 그리지 않는다', async () => {
    const { f } = setup('none', { countNull: true });
    renderOpp(f);
    await loaded();
    expect(screen.queryByRole('tab', { name: /견적/ })).toBeNull();
    expect(document.querySelector('[data-section="r-quote"]')).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /견적 작성/ })).toBeNull();
    expect(screen.queryByText(/견적 작성/)).toBeNull();
  });

  it('create-quotation 가능: 더보기 메뉴 `＋ 견적 작성` → 모달(유효 기한*·고객 담당자 기본값 = 영업기회의 고객 담당자·조건 문구) → POST → 견적 문서 화면', async () => {
    const user = userEvent.setup();
    const { f, h } = setup('can-create');
    renderOpp(f);
    await loaded();
    await user.click(screen.getByRole('button', { name: '더보기' }));
    await user.click(screen.getByRole('menuitem', { name: '＋ 견적 작성' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading').textContent).toBe("'라인 증설' 영업기회의 견적을 작성합니다.");
    const submit = within(dialog).getByRole('button', { name: '작성' });
    expect(submit.hasAttribute('disabled')).toBe(true); // 유효 기한 필수
    expect(within(dialog).getByText(/필수 항목\(유효 기한\)/)).toBeTruthy();
    const contact = within(dialog).getByLabelText('고객 담당자') as HTMLSelectElement;
    await waitFor(() => expect(contact.value).toBe('c-0001')); // 기본값 = 영업기회의 고객 담당자
    await user.type(within(dialog).getByLabelText(/유효 기한/), '2027-01-31');
    await user.type(within(dialog).getByLabelText('조건 문구'), '납품 후 30일');
    await waitFor(() => expect(submit.hasAttribute('disabled')).toBe(false));
    await user.click(submit);
    await waitFor(() => expect(h.posts).toHaveLength(1));
    expect(h.posts[0]!.body).toEqual({ opportunityId: OPP, validUntil: '2027-01-31', contactId: 'c-0001', terms: '납품 후 30일' });
    expect(h.posts[0]!.headers.get('Idempotency-Key')).toBeTruthy();
    expect(h.posts[0]!.headers.get('If-Match')).toBeNull();
    await waitFor(() => expect(router.state.location.pathname).toBe(`/quotes/${ID_NEW}`));
    expect(await screen.findByText(/견적 Q-0100을 작성했습니다/)).toBeTruthy();
  });

  it('SECOND_QUOTATION_LINEAGE로 비활성: 메뉴 항목은 비활성 + 사유, 견적 탭에 기존 견적과 `기존 견적 열기`', async () => {
    const user = userEvent.setup();
    const { f } = setup('exists');
    renderOpp(f);
    await loaded();
    await user.click(screen.getByRole('button', { name: '더보기' }));
    const item = screen.getByRole('menuitem', { name: /견적 작성/ });
    expect((item as HTMLButtonElement).disabled).toBe(true);
    expect(item.textContent).toContain('이미 견적이 있습니다');
    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('tab', { name: /견적/ }));
    await waitFor(() => expect(document.querySelector('[data-slot="revision-table"]')).toBeTruthy());
    expect(document.querySelector('[data-slot="create-blocked"]')!.textContent).toContain('기존 견적 열기');
    expect(screen.getByRole('link', { name: '기존 견적 열기' }).getAttribute('href')).toBe(`/quotes/${QID}`);
    const rows = document.querySelectorAll('[data-slot="revision-table"] tbody tr');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('개정 1');
    expect(rows[0]!.textContent).toContain('작성중');
    expect(rows[0]!.textContent).toContain('76,000,000');
  });

  it('관련 패널의 견적 묶음: 번호·개정·상태·합계 링크(건수 = relatedCounts.quotations)', async () => {
    const { f } = setup('exists');
    renderOpp(f);
    await loaded();
    const sec = await waitFor(() => {
      const s = document.querySelector<HTMLElement>('[data-section="r-quote"]');
      expect(s?.querySelector('[data-slot="related-quotation-link"]')).toBeTruthy();
      return s!;
    });
    expect(sec.querySelector('.p-count')!.textContent).toBe('1');
    expect(within(sec).getByRole('link', { name: 'Q-0098' }).getAttribute('href')).toBe(`/quotes/${QID}`);
    expect(sec.textContent).toContain('83,600,000');
    expect(sec.textContent).toContain('작성중');
  });

  it('견적이 없고 만들 수 있으면 패널과 탭에 `＋ 견적 작성`, 탭 빈 화면 `작성된 견적이 없습니다.`', async () => {
    const user = userEvent.setup();
    const { f } = setup('can-create');
    renderOpp(f);
    await loaded();
    await waitFor(() => expect(document.querySelector('[data-section="r-quote"] [data-action="create-quotation"]')).toBeTruthy());
    await user.click(screen.getByRole('tab', { name: /견적/ }));
    expect(await screen.findByText('작성된 견적이 없습니다.', { selector: 'b' })).toBeTruthy();
  });

  it('409 SECOND_QUOTATION_LINEAGE(다른 곳에서 먼저 만들었을 때): 창 안 배너 + `기존 견적 열기` → 그 견적으로 이동', async () => {
    const user = userEvent.setup();
    const { f, h } = setup('stale-409');
    renderOpp(f);
    await loaded();
    await user.click(screen.getByRole('button', { name: '더보기' }));
    await user.click(screen.getByRole('menuitem', { name: '＋ 견적 작성' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/유효 기한/), '2027-01-31');
    await user.click(within(dialog).getByRole('button', { name: '작성' }));
    await waitFor(() => expect(h.posts).toHaveLength(1));
    expect(await within(dialog).findByText(/이 영업기회에는 이미 견적이 있습니다/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: '기존 견적 열기' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/quotes/${QID}`));
  });

  it('종결된 영업기회(성공·실패)에는 견적 작성 버튼을 그리지 않는다(서버가 항목을 줘도)', async () => {
    const user = userEvent.setup();
    const { f } = setup('can-create', { oppId: 'op-0420' });
    renderOpp(f, 'op-0420');
    await loaded();
    const more = screen.queryByRole('button', { name: '더보기' });
    if (more) {
      await user.click(more);
      expect(screen.queryByRole('menuitem', { name: /견적 작성/ })).toBeNull();
    }
  });
});
