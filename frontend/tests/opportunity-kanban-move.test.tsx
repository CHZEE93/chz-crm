// @vitest-environment jsdom
/**
 * V3-FE-b Kanban 단계 이동 — 드래그와 카드 `⋯` 메뉴가 같은 이동 함수를 쓴다. 응답은 계약 기준 가짜 응답 계층 — **실서버 대조는 live 확인(문서)**.
 * 규칙: 전진 = 바로 / 역행 = 사유 다이얼로그 / 같은 열 = 무동작 / availableActions 없음·불가 = 이동 불가 / 실패 시 원위치 + 오류 / 성공 뒤 summary 재조회 / 요청 중 재이동 불가.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeOpportunityServer } from '../src/dev/opportunity/fakeOpportunityServer';
import { READER, REP, gets, posts, renderOpportunity, setupDom } from './helpers/opportunityEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const card = (id: string) => document.querySelector<HTMLElement>(`.c-kcard[data-card-id="${id}"]`)!;
const col = (stageId: string) => document.querySelector<HTMLElement>(`.c-kcol[data-stage-id="${stageId}"]`)!;
const inCol = (stageId: string) => [...col(stageId).querySelectorAll<HTMLElement>('.c-kcard')].map((c) => c.dataset.cardId);
const menuBtn = (name: string) => screen.getByRole('button', { name: `${name} 이동 메뉴` });
const toastText = () => document.querySelector('.p-toast')?.textContent ?? '';
const changeStage = (s: ReturnType<typeof createFakeOpportunityServer>) => posts(s, /actions\/change-stage$/);
async function boardLoaded() {
  await waitFor(() => expect(document.querySelector('[data-card-link]')).toBeTruthy());
  await waitFor(() => expect(document.querySelector('[data-state-region="kanban-column"][data-state="loading"]')).toBeNull());
}
/** 브라우저 기본 드래그 경로(dragstart → dragover → drop) */
function drag(id: string, toStage: string) {
  const dataTransfer = { data: {} as Record<string, string>, setData(k: string, v: string) { this.data[k] = v; }, getData(k: string) { return this.data[k]; }, effectAllowed: '', dropEffect: '' };
  fireEvent.dragStart(card(id), { dataTransfer });
  fireEvent.dragOver(col(toStage), { dataTransfer });
  fireEvent.drop(col(toStage), { dataTransfer });
  fireEvent.dragEnd(card(id), { dataTransfer });
  return dataTransfer;
}
const render = (opts: Parameters<typeof renderOpportunity>[1] = {}) => renderOpportunity('/opportunities?view=kanban', opts);

describe('드래그 이동', () => {
  it('전진: 놓는 즉시 change-stage(If-Match = 단건 version), 토스트, 두 열과 열 머리를 서버 값으로 다시 조회', async () => {
    const env = render();
    await boardLoaded();
    const summaryBefore = gets(env.server, /stage-summary$/).length;
    drag('op-0413', 's-prop'); // 자격 확인 → 제안
    await waitFor(() => expect(toastText()).toBe("'설비 교체 건' 기회를 '제안' 단계로 이동했습니다."));
    expect(changeStage(env.server)).toHaveLength(1);
    expect(changeStage(env.server)[0]!.body).toEqual({ stageId: 's-prop' });
    expect(changeStage(env.server)[0]!.headers.get('if-match')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull(); // 전진에는 확인 창이 없다
    await waitFor(() => expect(inCol('s-prop')).toContain('op-0413'));
    expect(inCol('s-qual')).not.toContain('op-0413');
    await waitFor(() => expect(gets(env.server, /stage-summary$/).length).toBeGreaterThan(summaryBefore));
    expect(col('s-prop').querySelector('.c-kn')?.textContent).toBe('2건');
  });

  it('역행: 놓는 즉시 사유 다이얼로그 — 취소하면 카드 그대로·요청 없음, 확인하면 reason과 함께 이동', async () => {
    const u = user();
    const env = render();
    await boardLoaded();
    drag('op-0412', 's-qual'); // 제안 → 자격 확인(역행)
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('이전 단계로 되돌립니다.')).toBeTruthy();
    expect(inCol('s-prop')).toContain('op-0412'); // 확인 전에는 옮기지 않는다
    await u.click(within(dialog).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(changeStage(env.server)).toHaveLength(0);
    expect(inCol('s-prop')).toContain('op-0412');
    // 포커스는 그 카드의 메뉴 버튼으로
    expect(document.activeElement).toBe(menuBtn('라인 증설'));

    drag('op-0412', 's-qual');
    const d2 = await screen.findByRole('dialog');
    await u.click(within(d2).getByRole('button', { name: '이동' })); // 사유 없이는 보내지 않는다
    expect(changeStage(env.server)).toHaveLength(0);
    await u.type(within(d2).getByRole('textbox'), '고객 요청으로 재검토');
    await u.click(within(d2).getByRole('button', { name: '이동' }));
    await waitFor(() => expect(changeStage(env.server)).toHaveLength(1));
    expect(changeStage(env.server)[0]!.body).toEqual({ stageId: 's-qual', reason: '고객 요청으로 재검토' });
    await waitFor(() => expect(inCol('s-qual')).toContain('op-0412'));
    expect(toastText()).toBe("'라인 증설' 기회를 '자격 확인' 단계로 이동했습니다.");
    await waitFor(() => expect(document.activeElement).toBe(menuBtn('라인 증설')));
  });

  it('같은 열에 놓으면 아무 일도 없다', async () => {
    const env = render();
    await boardLoaded();
    drag('op-0413', 's-qual');
    await new Promise((r) => setTimeout(r, 30));
    expect(changeStage(env.server)).toHaveLength(0);
    expect(toastText()).toBe('');
  });

  it('드래그 중: 끌린 카드는 흐리고, 열 머리에 문구가 붙는다(색만으로 구분하지 않는다)', async () => {
    render();
    await boardLoaded();
    const dataTransfer = { setData() {}, getData: () => '', effectAllowed: '', dropEffect: '' };
    fireEvent.dragStart(card('op-0413'), { dataTransfer });
    await waitFor(() => expect(card('op-0413').dataset.dragging).toBe('true'));
    expect(col('s-qual').dataset.drop).toBe('same');
    expect(col('s-prop').dataset.drop).toBe('ready');
    expect(col('s-prop').textContent).toContain('놓을 수 있음');
    fireEvent.dragOver(col('s-prop'), { dataTransfer });
    await waitFor(() => expect(col('s-prop').dataset.drop).toBe('over'));
    expect(col('s-prop').textContent).toContain('여기로 이동');
    fireEvent.dragEnd(card('op-0413'), { dataTransfer });
    await waitFor(() => expect(col('s-prop').dataset.drop).toBeUndefined());
  });

  it('권한: 이동 권한이 없으면 드래그 손잡이·이동 메뉴가 없다', async () => {
    render({ user: READER });
    await boardLoaded();
    expect(card('op-0413').getAttribute('draggable')).toBe('false');
    expect(document.querySelector('.c-kmenu')).toBeNull();
  });
});

describe('오류 — 카드 원위치 + 오류 토스트', () => {
  it.each([
    [412, 'VERSION_CONFLICT', '다른 사용자가 먼저 수정했습니다'],
    [409, 'INVALID_STATE_TRANSITION', null],
    [403, 'FORBIDDEN', null],
  ])('%i 거부', async (status, code, text) => {
    const env = render();
    await boardLoaded();
    env.server.failNext({ match: /actions\/change-stage$/, status, code });
    drag('op-0413', 's-prop');
    await waitFor(() => expect(toastText()).toContain('이동하지 못했습니다'));
    if (text) expect(toastText()).toContain(text);
    expect(document.querySelector('.p-toast')?.getAttribute('data-tone')).toBe('error');
    await waitFor(() => expect(inCol('s-qual')).toContain('op-0413'));
    expect(inCol('s-prop')).not.toContain('op-0413');
  });

  it('422(역행 사유 거부)는 다이얼로그 안에 보이고 카드는 원위치', async () => {
    const u = user();
    const env = render();
    await boardLoaded();
    env.server.failNext({ match: /actions\/change-stage$/, status: 422, code: 'VALIDATION_FAILED', errors: [{ field: 'reason', code: 'REASON_REQUIRED' }] });
    drag('op-0412', 's-qual');
    const dialog = await screen.findByRole('dialog');
    await u.type(within(dialog).getByRole('textbox'), '사유');
    await u.click(within(dialog).getByRole('button', { name: '이동' }));
    await waitFor(() => expect(document.querySelector('[data-field-error]')).toBeTruthy());
    expect(inCol('s-prop')).toContain('op-0412');
  });

  it('availableActions에 change-stage가 없으면(이미 성공·실패 등) 이동하지 않고 사유를 알린다', async () => {
    const env = render();
    await boardLoaded();
    env.server.concurrentEdit('op-0413', { status: 'LOST', stageId: 's-lost' });
    drag('op-0413', 's-prop');
    await waitFor(() => expect(toastText()).toContain('이동하지 못했습니다'));
    expect(changeStage(env.server)).toHaveLength(0);
  });

  it('요청 중인 카드는 다시 끌 수 없다(중복 요청 방지)', async () => {
    const env = render();
    await boardLoaded();
    env.server.setLatency(60);
    drag('op-0413', 's-prop');
    drag('op-0413', 's-nego'); // 첫 요청이 끝나기 전
    await waitFor(() => expect(toastText()).toContain('이동했습니다'));
    expect(changeStage(env.server)).toHaveLength(1);
  });
});

describe('`⋯` 메뉴 — 키보드·터치 대안(같은 이동 함수)', () => {
  it('버튼 이름에 카드 이름이 들어가고, 키보드로 열어 이동하면 초점이 새 위치의 같은 카드 메뉴 버튼에 있다', async () => {
    const u = user();
    const env = render();
    await boardLoaded();
    const btn = menuBtn('설비 교체 건');
    btn.focus();
    await u.keyboard('{Enter}');
    const menu = await screen.findByRole('menu', { name: '설비 교체 건 이동' });
    await waitFor(() => expect(within(menu).getByRole('menuitem', { name: /'제안'\(으\)로 이동/ })).toBeTruthy());
    const labels = within(menu).getAllByRole('menuitem').map((i) => i.textContent);
    expect(labels).toEqual(["'제안'(으)로 이동", "'협상'(으)로 이동", '실패 처리']); // 지금 단계·성공 항목은 없다
    await waitFor(() => expect(document.activeElement).toBe(within(menu).getAllByRole('menuitem')[0]));
    await u.keyboard('{Enter}');
    await waitFor(() => expect(changeStage(env.server)).toHaveLength(1));
    await waitFor(() => expect(inCol('s-prop')).toContain('op-0413'));
    await waitFor(() => expect(document.activeElement).toBe(menuBtn('설비 교체 건')));
    expect(toastText()).toContain("'제안' 단계로 이동했습니다");
  });

  it('Shift+F10·컨텍스트 메뉴 키로도 열린다', async () => {
    const u = user();
    render();
    await boardLoaded();
    document.querySelector<HTMLElement>('[data-card-link][data-card-id="op-0414"]')!.focus();
    await u.keyboard('{Shift>}{F10}{/Shift}');
    expect(await screen.findByRole('menu', { name: '연간 공급 이동' })).toBeTruthy();
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    fireEvent.keyDown(document.querySelector('[data-card-link][data-card-id="op-0414"]')!, { key: 'ContextMenu' });
    expect(await screen.findByRole('menu', { name: '연간 공급 이동' })).toBeTruthy();
  });

  it('역행 항목은 사유 다이얼로그를 열고, 닫으면 그 카드의 메뉴 버튼으로 초점이 돌아온다', async () => {
    const u = user();
    const env = render();
    await boardLoaded();
    await u.click(menuBtn('연간 공급')); // 협상
    await u.click(await screen.findByRole('menuitem', { name: "'자격 확인'(으)로 이동" }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('이전 단계로 되돌립니다.')).toBeTruthy();
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(changeStage(env.server)).toHaveLength(0);
    expect(document.activeElement).toBe(menuBtn('연간 공급'));
  });

  it('`실패 처리` → 실패 사유 모달(상세와 같은 것) → lose', async () => {
    const u = user();
    const env = render();
    await boardLoaded();
    await u.click(menuBtn('설비 교체 건'));
    await u.click(await screen.findByRole('menuitem', { name: '실패 처리' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/영업기회를 실패 처리합니다/)).toBeTruthy();
    await u.selectOptions(await within(dialog).findByRole('combobox', { name: /실패 사유/ }), 'lr-price');
    await u.click(within(dialog).getByRole('button', { name: '실패 처리' }));
    await waitFor(() => expect(posts(env.server, /actions\/lose$/)).toHaveLength(1));
    await waitFor(() => expect(inCol('s-qual')).not.toContain('op-0413'));
  });

  it('이동 권한이 없는 단건(enabled:false)이면 항목이 비활성 + 사유', async () => {
    const u = user();
    const env = render();
    await boardLoaded();
    env.server.concurrentEdit('op-0413', { status: 'LOST', stageId: 's-lost' });
    await u.click(menuBtn('설비 교체 건'));
    const item = (await screen.findByRole('menuitem', { name: /'제안'.으.로 이동/ })) as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    expect(item.textContent).toContain('상태가 바뀌어'); // 비활성 사유(availableActions의 reasonCode 문구)
    await u.click(item);
    expect(changeStage(env.server)).toHaveLength(0);
  });

  it('읽기만 가능한 사용자에게는 메뉴 버튼이 없다 / 실패 처리 권한이 없으면 그 항목만 없다', async () => {
    render({ user: { ...REP, permissions: REP.permissions.filter((p) => p !== 'opportunity.lose') } });
    await boardLoaded();
    const u = user();
    await u.click(menuBtn('설비 교체 건'));
    await screen.findByRole('menuitem', { name: "'제안'(으)로 이동" });
    expect(screen.queryByRole('menuitem', { name: '실패 처리' })).toBeNull();
  });
});

describe('열 폭', () => {
  it('열은 늘어나 폭을 채우고(flex-grow) 최소 폭(264)을 가진다 — 좁으면 컨테이너 안 가로 스크롤', async () => {
    render();
    await boardLoaded();
    // jsdom은 레이아웃이 없다 — 규칙은 CSS에 있다: 브라우저 측정은 opportunity-check(1440·1920·1100·1024·390)
    const css = readFileSync(resolve(__dirname, '../src/styles/crm-ext.css'), 'utf8');
    expect(css).toMatch(/\.c-kcol \{[^}]*flex: 1 1 264px;[^}]*min-width: 264px;/);
    expect(css).toMatch(/\.c-board \{[^}]*overflow-x: auto;/);
    expect(css).toMatch(/\.c-board \.c-kcol \{ flex: none; min-width: 0; \}/); // 720 미만 세로 쌓기
  });
});
