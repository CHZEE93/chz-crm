// @vitest-environment jsdom
/**
 * V3-FE 영업기회 목록(테이블)·Kanban. 응답은 계약(71d648d) 기준 가짜 응답 계층 — **실서버 대조 아님**.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeOpportunityServer } from '../src/dev/opportunity/fakeOpportunityServer';
import { MANAGER, READER, REP, gets, region, renderOpportunity, rowIds, rowsLoaded, setupDom } from './helpers/opportunityEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const search = (env: { router: { state: { location: { search: string } } } }) => env.router.state.location.search;
const lastList = (server: ReturnType<typeof createFakeOpportunityServer>) => gets(server, /^\/opportunities$/).at(-1)!;
const headers = () => [...document.querySelectorAll('th')].map((th) => th.textContent?.replace(/[↑↓↕▲▼]/g, '').trim());
const cardLink = (id: string) => document.querySelector<HTMLElement>(`[data-card-link][data-card-id="${id}"]`)!;
const colOf = (stageId: string) => document.querySelector<HTMLElement>(`.c-kcol[data-stage-id="${stageId}"]`)!;
async function boardLoaded() {
  await waitFor(() => expect(document.querySelector('[data-card-link]')).toBeTruthy());
  await waitFor(() => expect(document.querySelector('[data-state-region="kanban-column"][data-state="loading"]')).toBeNull());
}

describe('목록(테이블)', () => {
  it('진행중이 기본 — 수정일 내림차순, 열 구성, 금액 문자열 표시, 지난 예상 수주일에 `지남`, 건수', async () => {
    renderOpportunity('/opportunities');
    await rowsLoaded();
    expect(rowIds()).toEqual(['op-0412', 'op-0413', 'op-0414', 'op-0416']); // 다른 담당자의 op-0415는 영업 담당자에게 안 보인다
    expect(headers()).toEqual(expect.arrayContaining(['기회명', '고객사', '단계', '예상 공급가액', '예상 수주일', '담당자', '수정일']));
    const row = document.querySelector<HTMLElement>('tr[data-row-id="op-0412"]')!;
    expect(row.textContent).toContain('라인 증설');
    expect(row.textContent).toContain('세림전자');
    expect(row.textContent).toContain('제안');
    expect(row.textContent).toContain('85,000,000');
    expect(document.querySelector('tr[data-row-id="op-0413"] [data-chip="late"]')?.textContent).toBe('지남');
    expect(document.querySelector('tr[data-row-id="op-0412"] [data-chip="late"]')).toBeNull();
    expect(document.querySelector('[data-slot="count"]')?.textContent).toBe('4건');
  });

  it('상태 `성공` → URL·요청 status=WON, 수락 공급가액·종료일 열, 기본 정렬 -closedAt / `실패` → 종료 사유 열', async () => {
    const u = user();
    const env = renderOpportunity('/opportunities');
    await rowsLoaded();
    await u.click(screen.getByRole('radio', { name: '성공' }));
    await waitFor(() => expect(rowIds()).toEqual(['op-0420']));
    expect(search(env)).toBe('?status=won&sort=-closedAt');
    expect(lastList(env.server).query.getAll('status')).toEqual(['WON']);
    expect(headers()).toEqual(expect.arrayContaining(['수락 공급가액', '종료일']));
    expect(document.querySelector('tr[data-row-id="op-0420"]')?.textContent).toContain('76,000,000');
    await u.click(screen.getByRole('radio', { name: '실패' }));
    await waitFor(() => expect(rowIds()).toEqual(['op-0421']));
    expect(headers()).toContain('종료 사유');
    expect(document.querySelector('tr[data-row-id="op-0421"]')?.textContent).toContain('예산/가격');
  });

  it('`내 것` → ownerUserId=<나>, 조건은 URL에(새로고침해도 같은 조건)', async () => {
    const u = user();
    const env = renderOpportunity('/opportunities');
    await rowsLoaded();
    await u.click(screen.getByRole('radio', { name: '내 것' }));
    await waitFor(() => expect(lastList(env.server).query.get('ownerUserId')).toBe('u-eunsol'));
    expect(search(env)).toBe('?scope=mine');
    cleanup();
    const again = renderOpportunity('/opportunities?scope=mine');
    await rowsLoaded();
    expect(lastList(again.server).query.get('ownerUserId')).toBe('u-eunsol');
    expect(screen.getByRole('radio', { name: '내 것' }).getAttribute('aria-checked')).toBe('true');
  });

  it('담당자 필터(영업 관리자) → ownerUserId=<구성원>, URL ?owner= / 단계 필터 → stageId', async () => {
    const u = user();
    const env = renderOpportunity('/opportunities', { user: MANAGER });
    await rowsLoaded();
    expect(rowIds()).toContain('op-0415');
    await u.click(await screen.findByRole('button', { name: '담당자' }));
    await u.click(screen.getByRole('menuitemradio', { name: '한민재' }));
    await waitFor(() => expect(rowIds()).toEqual(['op-0415']));
    expect(search(env)).toBe('?owner=u-minjae');
    expect(lastList(env.server).query.get('ownerUserId')).toBe('u-minjae');
    await u.click(await screen.findByRole('button', { name: '담당자: 한민재' }));
    await u.click(screen.getByRole('menuitemradio', { name: '전체' }));
    await u.click(await screen.findByRole('button', { name: '단계' }));
    await u.click(screen.getByRole('menuitemradio', { name: '협상' }));
    await waitFor(() => expect(rowIds()).toEqual(['op-0414']));
    expect(lastList(env.server).query.get('stageId')).toBe('s-nego');
    expect(search(env)).toBe('?stage=s-nego');
  });

  it('검색어 → URL ?q=·요청 q, 정렬 헤더 → sort=expectedAmount(Decimal 문자열 정렬은 서버)', async () => {
    const u = user();
    const env = renderOpportunity('/opportunities');
    await rowsLoaded();
    await u.type(screen.getByLabelText('영업기회 검색'), '라인');
    await waitFor(() => expect(rowIds()).toEqual(['op-0412']));
    expect(search(env)).toBe('?q=%EB%9D%BC%EC%9D%B8');
    expect(lastList(env.server).query.get('q')).toBe('라인');
    await u.click(screen.getByRole('button', { name: /예상 공급가액/ }));
    await waitFor(() => expect(search(env)).toContain('sort='));
    expect(lastList(env.server).query.get('sort')).toMatch(/expectedAmount/);
  });

  it('행 클릭 → 상세 페이지, 브레드크럼 `영업기회`로 같은 조건의 목록에 돌아온다', async () => {
    const u = user();
    const env = renderOpportunity('/opportunities?scope=mine');
    await rowsLoaded();
    await u.click(within(document.querySelector<HTMLElement>('tr[data-row-id="op-0414"]')!).getByRole('link', { name: '연간 공급' }));
    await waitFor(() => expect(env.router.state.location.pathname).toBe('/opportunities/op-0414'));
    await screen.findByRole('heading', { level: 2, name: '연간 공급' });
    await u.click(within(document.querySelector<HTMLElement>('.c-crumbrow')!).getByRole('link', { name: '영업기회' }));
    await waitFor(() => expect(env.router.state.location.pathname).toBe('/opportunities'));
    expect(search(env)).toBe('?scope=mine');
    expect(env.router.state.location.hash).toBe('#r=op-0414');
  });

  it('주 버튼 `＋ 신규 영업기회`는 등록 권한이 있을 때만', async () => {
    renderOpportunity('/opportunities');
    await rowsLoaded();
    expect(screen.getByRole('button', { name: '＋ 신규 영업기회' })).toBeTruthy();
    cleanup();
    renderOpportunity('/opportunities', { user: READER });
    await rowsLoaded();
    expect(screen.queryByRole('button', { name: '＋ 신규 영업기회' })).toBeNull();
  });
});

describe('목록 — 화면 상태', () => {
  it('빈 화면 / 검색 결과 없음(필터 초기화) / 오류 → 다시 시도', async () => {
    const u = user();
    const server = createFakeOpportunityServer();
    server.opportunities.length = 0;
    renderOpportunity('/opportunities', { server });
    await waitFor(() => expect(region('opportunity-list')?.getAttribute('data-state')).toBe('empty'));
    expect(region('opportunity-list')?.textContent).toContain('등록된 영업기회가 없습니다.');
    cleanup();

    const env = renderOpportunity('/opportunities?q=없는이름');
    await waitFor(() => expect(region('opportunity-list')?.getAttribute('data-state')).toBe('no-results'));
    expect(region('opportunity-list')?.textContent).toContain('조건에 맞는 영업기회가 없습니다.');
    await u.click(screen.getByRole('button', { name: '필터 초기화' }));
    await rowsLoaded();
    expect(search(env)).toBe('');
    cleanup();

    const bad = createFakeOpportunityServer();
    bad.failNext({ match: /GET \/opportunities\?/, status: 500 });
    renderOpportunity('/opportunities', { server: bad });
    await waitFor(() => expect(region('opportunity-list')?.getAttribute('data-state')).toBe('error'));
    expect(region('opportunity-list')?.textContent).toContain('목록을 불러오지 못했습니다.');
    await u.click(screen.getByRole('button', { name: '다시 시도' }));
    await rowsLoaded();
  });
});

describe('Kanban', () => {
  it('보기 전환은 URL(?view=kanban)에 있고 검색 같은 조건을 이어 간다 — 되돌아와도 유지', async () => {
    const u = user();
    const env = renderOpportunity('/opportunities?q=%EA%B1%B4');
    await rowsLoaded();
    await u.click(screen.getByRole('link', { name: 'Kanban' }));
    await waitFor(() => expect(region('opportunity-board')).toBeTruthy());
    expect(search(env)).toBe('?view=kanban&q=%EA%B1%B4');
    await boardLoaded();
    await u.click(screen.getByRole('link', { name: '테이블' }));
    await rowsLoaded();
    expect(search(env)).toBe('?q=%EA%B1%B4');
    cleanup();
    renderOpportunity('/opportunities?view=kanban');
    await boardLoaded();
    expect(document.querySelector('.c-segnav a[aria-current="page"]')?.textContent).toBe('Kanban');
  });

  it('열 = 진행 단계 순서, 열 머리 = 건수·예상 공급가액 합계(stage-summary), 카드는 단계별 stageId 호출', async () => {
    const env = renderOpportunity('/opportunities?view=kanban');
    await boardLoaded();
    expect([...document.querySelectorAll('.c-kcol')].map((c) => c.getAttribute('data-stage-id'))).toEqual(['s-qual', 's-prop', 's-nego']);
    expect(colOf('s-qual').querySelector('.c-kcol-h')?.textContent).toContain('자격 확인');
    expect(colOf('s-qual').querySelector('.c-kcol-h')?.textContent).toContain('2건');
    expect(colOf('s-qual').querySelector('[data-slot="column-sum"]')?.textContent).toBe('예상 공급가액 12,000,000');
    expect(colOf('s-prop').querySelector('[data-slot="column-sum"]')?.textContent).toBe('예상 공급가액 85,000,000');
    expect(colOf('s-nego').querySelector('[data-slot="column-sum"]')?.textContent).toBe('예상 공급가액 90,000,000');
    expect(document.querySelector('[data-slot="count"]')?.textContent).toBe('4건');
    // 성공·실패 열은 없다
    expect(document.querySelector('.c-kcol[data-stage-id="s-won"]')).toBeNull();
    const calls = gets(env.server, /^\/opportunities$/);
    expect(calls.map((c) => c.query.get('stageId')).sort()).toEqual(['s-nego', 's-prop', 's-qual']);
    expect(calls.every((c) => c.query.get('status') === 'OPEN' && c.query.get('sort') === 'expectedCloseDate')).toBe(true);
    expect(gets(env.server, /stage-summary/)).toHaveLength(1);
    // 카드 3줄
    const card = cardLink('op-0412').closest('.c-kcard')!;
    expect(card.textContent).toContain('라인 증설');
    expect(card.textContent).toContain('세림전자');
    expect(card.textContent).toContain('85,000,000');
    expect(card.textContent).toContain('12-20');
    expect(cardLink('op-0413').closest('.c-kcard')!.querySelector('[data-chip="late"]')).toBeTruthy();
  });

  it('목록과 같은 검색·담당자·내 것 조건을 쓴다 — 요약과 모든 열 호출에 실린다, 일치 없는 열은 `이 단계의 영업기회가 없습니다.`', async () => {
    const env = renderOpportunity('/opportunities?view=kanban&q=%EB%9D%BC%EC%9D%B8&scope=mine');
    await boardLoaded();
    for (const r of [...gets(env.server, /^\/opportunities$/), ...gets(env.server, /stage-summary/)]) {
      expect(r.query.get('q')).toBe('라인');
      expect(r.query.get('ownerUserId')).toBe('u-eunsol');
    }
    expect(colOf('s-qual').textContent).toContain('이 단계의 영업기회가 없습니다.');
    expect(colOf('s-nego').textContent).toContain('이 단계의 영업기회가 없습니다.');
    expect(colOf('s-qual').querySelector('.c-kcol-h')?.textContent).toContain('0건'); // 열을 숨기지 않는다
    expect(cardLink('op-0412')).toBeTruthy();
  });

  it('전체 0건 = `등록된 영업기회가 없습니다.` / 조건 때문에 0건 = `조건에 맞는 영업기회가 없습니다.` + 필터 초기화(열은 유지)', async () => {
    const u = user();
    const empty = createFakeOpportunityServer();
    empty.opportunities.length = 0;
    renderOpportunity('/opportunities?view=kanban', { server: empty });
    await waitFor(() => expect(region('opportunity-board')?.getAttribute('data-state')).toBe('empty'));
    expect(region('opportunity-board')?.textContent).toContain('등록된 영업기회가 없습니다.');
    expect(screen.getByText('Lead를 전환하거나 신규 영업기회를 등록해보세요.')).toBeTruthy();
    expect(document.querySelectorAll('.c-kcol')).toHaveLength(3);
    cleanup();

    const env = renderOpportunity('/opportunities?view=kanban&q=zzz');
    await waitFor(() => expect(region('opportunity-board')?.getAttribute('data-state')).toBe('no-results'));
    expect(document.querySelectorAll('.c-kcol')).toHaveLength(3);
    await u.click(screen.getByRole('button', { name: '필터 초기화' }));
    await boardLoaded();
    expect(search(env)).toBe('?view=kanban');
  });

  it('오류: 요약 실패 → 보드 오류 + 다시 시도 / 한 열만 실패 → 그 열만 오류, 다른 열은 그대로', async () => {
    const u = user();
    const bad = createFakeOpportunityServer();
    bad.failNext({ match: /stage-summary/, status: 500 });
    renderOpportunity('/opportunities?view=kanban', { server: bad });
    await waitFor(() => expect(region('opportunity-board')?.getAttribute('data-state')).toBe('error'));
    expect(region('opportunity-board')?.textContent).toContain('영업기회를 불러오지 못했습니다.');
    await u.click(screen.getByRole('button', { name: '다시 시도' }));
    await boardLoaded();
    cleanup();

    const col = createFakeOpportunityServer();
    col.failNext({ match: /stageId=s-prop/, status: 500 });
    renderOpportunity('/opportunities?view=kanban', { server: col });
    await waitFor(() => expect(colOf('s-prop')?.querySelector('[data-state="error"]')).toBeTruthy());
    expect(colOf('s-prop').textContent).toContain('이 단계의 영업기회를 불러오지 못했습니다.');
    await waitFor(() => expect(cardLink('op-0414')).toBeTruthy());
  });

  it('카드 클릭 = 상세, 브레드크럼은 Kanban(조건 유지, #r=)으로 돌아오고 같은 카드에 초점', async () => {
    const u = user();
    const env = renderOpportunity('/opportunities?view=kanban&scope=mine');
    await boardLoaded();
    await u.click(cardLink('op-0414'));
    await waitFor(() => expect(env.router.state.location.pathname).toBe('/opportunities/op-0414'));
    await screen.findByRole('heading', { level: 2, name: '연간 공급' });
    // Kanban에서 열었으면 이전·다음은 두지 않는다(순서가 없다)
    expect(screen.queryByRole('button', { name: /^이전 영업기회/ })?.hasAttribute('disabled') ?? true).toBe(true);
    await u.click(within(document.querySelector<HTMLElement>('.c-crumbrow')!).getByRole('link', { name: '영업기회' }));
    await waitFor(() => expect(env.router.state.location.pathname).toBe('/opportunities'));
    expect(search(env)).toBe('?view=kanban&scope=mine');
    expect(env.router.state.location.hash).toBe('#r=op-0414');
    await boardLoaded();
    await waitFor(() => expect(document.activeElement).toBe(cardLink('op-0414')));
  });

  it('키보드: ↓↑ 열 안, →← 옆 열의 같은 위치, Home·End 열의 처음·끝', async () => {
    const u = user();
    renderOpportunity('/opportunities?view=kanban');
    await boardLoaded();
    const qual = [...colOf('s-qual').querySelectorAll<HTMLElement>('[data-card-link]')];
    expect(qual).toHaveLength(2);
    qual[0]!.focus();
    await u.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(qual[1]);
    await u.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(qual[0]);
    await u.keyboard('{End}');
    expect(document.activeElement).toBe(qual[1]);
    await u.keyboard('{Home}');
    expect(document.activeElement).toBe(qual[0]);
    await u.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(cardLink('op-0412')); // 제안 열의 첫 카드
    await u.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(cardLink('op-0414'));
    await u.keyboard('{ArrowRight}'); // 끝 — 그대로
    expect(document.activeElement).toBe(cardLink('op-0414'));
    await u.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(cardLink('op-0412'));
  });

  it('권한: 등록 권한이 있을 때만 `＋ 신규 영업기회` (Kanban에서도)', async () => {
    renderOpportunity('/opportunities?view=kanban', { user: READER });
    await boardLoaded();
    expect(screen.queryByRole('button', { name: '＋ 신규 영업기회' })).toBeNull();
    cleanup();
    renderOpportunity('/opportunities?view=kanban', { user: REP });
    await boardLoaded();
    expect(screen.getByRole('button', { name: '＋ 신규 영업기회' })).toBeTruthy();
  });
});
