// @vitest-environment jsdom
/**
 * V4-FE-a 상세 화면의 `활동` 탭 연결 — 고객사·담당자·Lead·영업기회가 같은 타임라인을 각자의 필터 키로 부른다. 건수 = relatedCounts.activities.
 * 권한별 버튼, 보관 고객 사유, 활동 메뉴(`/activities`) 조건. 응답은 계약(de45e33) 기준 가짜 응답 계층 — **실서버 대조 아님**.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NO_ACTIVITY, feedGets, itemIds, lastFeedQuery, newServer, renderActivity, setupDom, timelineLoaded, type Base } from './helpers/activityEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });

const CASES: { name: string; base: Base; path: string; heading: string | RegExp; count: number; key: string; id: string; ids: string[] }[] = [
  { name: '고객사', base: 'customer', path: '/accounts/a-0031', heading: '세림전자', count: 4, key: 'accountId', id: 'a-0031', ids: ['ac-01', 'ac-02', 'ac-03', 'ac-05'] },
  { name: '담당자', base: 'customer', path: '/contacts/c-0001', heading: '김서연', count: 2, key: 'contactId', id: 'c-0001', ids: ['ac-01', 'ac-05'] },
  { name: 'Lead', base: 'lead', path: '/leads/l-0231', heading: '대성기계(주)', count: 1, key: 'leadId', id: 'l-0231', ids: ['ac-04'] },
  { name: '영업기회', base: 'opportunity', path: '/opportunities/op-0412', heading: '라인 증설', count: 4, key: 'opportunityId', id: 'op-0412', ids: ['ac-01', 'ac-02', 'ac-03', 'ac-04'] },
];

describe.each(CASES)('$name 상세 — 활동 탭', (c) => {
  it(`탭 이름 옆 건수(relatedCounts.activities = ${c.count}), 열면 ${c.key}로 조회해 타임라인을 보인다`, async () => {
    const u = user();
    const { server, router } = renderActivity(c.path, { base: c.base });
    await screen.findByRole('heading', { level: 2, name: c.heading });
    const tab = await screen.findByRole('tab', { name: `활동 ${c.count}` });
    expect(feedGets(server)).toHaveLength(0); // 탭을 열기 전에는 조회하지 않는다
    await u.click(tab);
    await timelineLoaded();
    expect(lastFeedQuery(server).get(c.key)).toBe(c.id);
    expect(lastFeedQuery(server).get('sort')).toBe('-occurredAt');
    expect(lastFeedQuery(server).get('limit')).toBe('20');
    expect(itemIds()).toEqual(c.ids);
    expect(router.state.location.search).toContain('tab=activity');
    expect(screen.getByRole('button', { name: '＋ 활동 기록' })).toBeTruthy();
  });

  it('주소의 ?tab=activity로 바로 열린다', async () => {
    const { server } = renderActivity(`${c.path}?tab=activity`, { base: c.base });
    await timelineLoaded();
    expect(lastFeedQuery(server).get(c.key)).toBe(c.id);
    expect(screen.getByRole('tab', { name: `활동 ${c.count}`, selected: true })).toBeTruthy();
  });

  it('활동 조회 권한이 없으면 탭이 없다', async () => {
    renderActivity(c.path, { base: c.base, user: NO_ACTIVITY });
    await screen.findByRole('heading', { level: 2, name: c.heading });
    expect(screen.queryByRole('tab', { name: /활동/ })).toBeNull();
  });

  it('서버가 log-activity를 주지 않으면(권한 없음) `＋ 활동 기록`이 없다(타임라인은 본다)', async () => {
    renderActivity(`${c.path}?tab=activity`, { base: c.base, perms: { activity: false } }); // 서버가 log-activity 항목을 주지 않는다 = 권한 없음
    await timelineLoaded();
    expect(itemIds().length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: '＋ 활동 기록' })).toBeNull();
  });
});

describe('탭 건수·보관·요약', () => {
  it('relatedCounts.activities가 null이면 건수를 표시하지 않는다', async () => {
    const server = newServer({ base: 'customer' });
    const inner = server.fetch;
    server.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await inner(input, init);
      if (/\/accounts\/a-0031$/.test(String(input)) && (init?.method ?? 'GET') === 'GET') {
        const body = (await res.json()) as { relatedCounts: { activities: number | null } };
        body.relatedCounts.activities = null;
        return new Response(JSON.stringify(body), { status: 200, headers: res.headers });
      }
      return res;
    }) as typeof fetch;
    renderActivity('/accounts/a-0031', { server });
    const tab = await screen.findByRole('tab', { name: '활동' });
    expect(tab.querySelector('.c-tabn')).toBeNull();
  });

  it('보관 고객: `＋ 활동 기록`은 비활성 + 사유(`보관된 고객입니다.`), 눌러도 모달이 열리지 않는다. 이력 조회는 된다', async () => {
    const u = user();
    renderActivity('/accounts/a-0200?tab=activity');
    await timelineLoaded();
    const btn = await screen.findByRole('button', { name: '＋ 활동 기록' });
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(document.querySelector('[data-slot="create-blocked"]')!.textContent).toBe('보관된 고객입니다.');
    expect(btn.getAttribute('aria-describedby')).toBe('activity-create-reason');
    await u.click(btn);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('보관 고객의 담당자 상세도 같은 사유로 막는다(서버 availableActions의 ACCOUNT_ARCHIVED)', async () => {
    renderActivity('/contacts/c-0005?tab=activity');
    await timelineLoaded();
    const btn = await screen.findByRole('button', { name: '＋ 활동 기록' });
    expect(btn.getAttribute('aria-disabled')).toBe('true');
  });

  it('요약 보기(타 담당 고객)에는 활동 탭이 없다', async () => {
    renderActivity('/accounts/a-0102');
    await screen.findByRole('heading', { level: 2, name: '대성기계(주)' });
    expect(screen.queryByRole('tab', { name: /활동/ })).toBeNull();
  });
});

describe('활동 메뉴 화면 — /activities', () => {
  const NAME = '활동 기록';

  it('전체 활동 타임라인 + 조건(유형·작성자·기간·검색)이 조회 파라미터로 간다. 새 활동 기록 버튼은 없다', async () => {
    const u = user();
    const { server } = renderActivity('/activities');
    await screen.findByRole('heading', { level: 2, name: NAME });
    await timelineLoaded();
    expect(itemIds()).toEqual(['ac-01', 'ac-02', 'ac-03', 'ac-04', 'ac-05', 'ac-06']);
    expect(screen.queryByRole('button', { name: /활동 기록$/ })).toBeNull();
    const q0 = lastFeedQuery(server);
    expect(q0.has('accountId') || q0.has('opportunityId')).toBe(false);

    await u.click(within(screen.getByRole('radiogroup', { name: '활동 유형' })).getByRole('radio', { name: '통화' }));
    await waitFor(() => expect(itemIds()).toEqual(['ac-02', 'ac-04']));
    expect(lastFeedQuery(server).getAll('activityType')).toEqual(['CALL']);

    await u.click(screen.getByRole('button', { name: /작성자/ }));
    await u.click(await screen.findByRole('menuitemradio', { name: '한민재' }));
    await waitFor(() => expect(itemIds()).toEqual(['ac-04']));
    expect(lastFeedQuery(server).get('ownerUserId')).toBe('u-minjae');
  });

  it('기간(시작일·종료일)은 기업 시간대 하루 경계로 이상·미만, 검색어는 q', async () => {
    const u = user();
    const { server, router } = renderActivity('/activities');
    await timelineLoaded();
    await u.type(screen.getByLabelText('시작일'), '2026-11-26');
    await u.type(screen.getByLabelText('종료일'), '2026-11-26');
    await waitFor(() => expect(itemIds()).toEqual(['ac-03', 'ac-04']));
    const q = lastFeedQuery(server);
    expect(q.get('occurredAt[gte]')).toBe('2026-11-25T15:00:00.000Z');
    expect(q.get('occurredAt[lt]')).toBe('2026-11-26T15:00:00.000Z');
    expect(router.state.location.search).toContain('from=2026-11-26');

  });

  it('검색 결과 없음 → 초기화하면 전체 목록', async () => {
    const u = user();
    renderActivity('/activities?q=없는말');
    await waitFor(() => expect(document.querySelector('[data-state="no-results"]')).toBeTruthy());
    await u.click(screen.getByRole('button', { name: '필터 초기화' }));
    await waitFor(() => expect(itemIds()).toHaveLength(6));
  });

  it('활동 조회 권한이 없으면 권한 없음 화면', async () => {
    renderActivity('/activities', { user: NO_ACTIVITY });
    await screen.findByText(/권한/);
    expect(document.querySelector('[data-slot="activity-timeline"]')).toBeNull();
  });
});


describe('종결 대상에도 활동을 기록할 수 있다(계약 32cf45b — 막는 조건은 보관 고객뿐)', () => {
  const CLOSED: { name: string; base: Base; path: string; heading: string | RegExp; key: string; id: string }[] = [
    { name: '부적격 Lead', base: 'lead', path: '/leads/l-0234', heading: '남산정밀', key: 'leadId', id: 'l-0234' },
    { name: '전환 완료 Lead', base: 'lead', path: '/leads/l-0235', heading: '우진어패럴', key: 'leadId', id: 'l-0235' },
    { name: '성공 영업기회', base: 'opportunity', path: '/opportunities/op-0420', heading: '성공한 건', key: 'opportunityId', id: 'op-0420' },
    { name: '실패 영업기회', base: 'opportunity', path: '/opportunities/op-0421', heading: '실패한 건', key: 'opportunityId', id: 'op-0421' },
  ];

  it.each(CLOSED)('$name: `＋ 활동 기록`이 활성이고 기록이 된다(읽기 전용 레코드여도)', async (c) => {
    const u = user();
    const server = newServer({ base: c.base });
    renderActivity(`${c.path}?tab=activity`, { server });
    await screen.findByRole('heading', { level: 2, name: c.heading });
    await timelineLoaded();
    const btn = await screen.findByRole('button', { name: '＋ 활동 기록' });
    expect(btn.getAttribute('aria-disabled')).toBeNull();
    expect(document.querySelector('[data-slot="create-blocked"]')).toBeNull();
    await u.click(btn);
    const d = await screen.findByRole('dialog', { name: '활동을 기록합니다.' });
    await u.click(within(d).getByLabelText(/제목/));
    await u.paste('종결 뒤 확인 통화');
    await u.click(within(d).getByRole('button', { name: '기록' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const post = server.log.find((r) => r.method === 'POST' && r.path === '/activities')!;
    expect(post.status).toBe(201);
    expect(post.body).toEqual({ activityType: 'CALL', [c.key]: c.id, subject: '종결 뒤 확인 통화' });
    await waitFor(() => expect(document.querySelector('[data-activity-id="ac-901"]')).toBeTruthy());
  });
});

describe.each(CASES)('$name 상세 — 활동이 없을 때 안내 문구(V3-FE-d)', (c) => {
  const HINT = '활동 기록으로 통화·방문·미팅·메모를 남겨보세요.';
  const empty = () => document.querySelector('[data-state-region="activity-timeline"][data-state="empty"]')?.textContent ?? '';

  it('기록할 수 있으면 `남겨보세요` 권유를 보인다', async () => {
    renderActivity(`${c.path}?tab=activity`, { base: c.base, activities: [] });
    await waitFor(() => expect(empty()).toContain('기록된 활동이 없습니다.'));
    expect(empty()).toContain(HINT);
    expect(screen.getByRole('button', { name: '＋ 활동 기록' }).getAttribute('aria-disabled')).toBeNull();
  });

  it('기록할 수 없으면(log-activity 없음) 권유 없이 `기록된 활동이 없습니다.`만 보인다', async () => {
    renderActivity(`${c.path}?tab=activity`, { base: c.base, activities: [], perms: { activity: false } });
    await waitFor(() => expect(empty()).toContain('기록된 활동이 없습니다.'));
    expect(empty()).not.toContain('남겨보세요');
  });
});

describe('보관 고객 — 활동이 없을 때 안내 문구(V3-FE-d)', () => {
  it('log-activity가 enabled:false(보관)면 권유 없이 `기록된 활동이 없습니다.`만, 사유는 버튼 옆 한 곳에만 보인다', async () => {
    renderActivity('/accounts/a-0200?tab=activity', { activities: [] });
    await waitFor(() => expect(document.querySelector('[data-state-region="activity-timeline"][data-state="empty"]')).toBeTruthy());
    const body = document.querySelector('[data-state-region="activity-timeline"]')!.textContent!;
    expect(body).toContain('기록된 활동이 없습니다.');
    expect(body).not.toContain('남겨보세요');
    expect(within(document.querySelector<HTMLElement>('[data-slot="activity-card"]')!).getAllByText('보관된 고객입니다.')).toHaveLength(1); // 활동 카드 안에서 한 번
    expect(screen.getByRole('button', { name: '＋ 활동 기록' }).getAttribute('aria-disabled')).toBe('true');
  });
});
