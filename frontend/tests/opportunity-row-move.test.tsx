// @vitest-environment jsdom
/**
 * V3-FE-d 영업기회 테이블 행 `⋯` 메뉴 — Kanban 카드 메뉴와 같은 이동 코드(`useStageMove`). 응답은 계약 기준 가짜 응답 계층 — **실서버 대조는 live 확인(문서)**.
 * 규칙: 전진 = 바로 + 토스트 / 역행 = 사유 다이얼로그(취소 = 그대로) / 실패 처리 = 사유 모달 / 불가 = 비활성 + 사유 / 읽기만 = 메뉴 없음 / 오류 = 오류 토스트.
 * 초점: 행이 남으면 그 행의 `⋯`, 사라지면 다음 행의 `⋯`, 다음 행이 없으면 목록의 첫 초점 요소.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { READER, REP, gets, posts, renderOpportunity, rowIds, rowsLoaded, setupDom } from './helpers/opportunityEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const render = (entry = '/opportunities', opts: Parameters<typeof renderOpportunity>[1] = {}) => renderOpportunity(entry, opts);
const menuBtn = (name: string) => screen.getByRole('button', { name: `${name} 이동 메뉴` });
const toastText = () => document.querySelector('.p-toast')?.textContent ?? '';
const changeStage = (s: ReturnType<typeof render>['server']) => posts(s, /actions\/change-stage$/);
const rowOf = (id: string) => document.querySelector<HTMLElement>(`tr[data-row-id="${id}"]`);
const focusKey = () => document.activeElement?.getAttribute('data-focus-key');

describe('행 `⋯` 메뉴', () => {
  it('버튼 이름에 기회명이 들어가고, 열기 전에는 단건을 조회하지 않는다. 열면 단건 조회 뒤 항목이 나온다(현재 단계·성공 항목 없음)', async () => {
    const u = user();
    const env = render();
    await rowsLoaded();
    expect(gets(env.server, /\/opportunities\/op-0413$/)).toHaveLength(0);
    await u.click(menuBtn('설비 교체 건'));
    const menu = await screen.findByRole('menu', { name: '설비 교체 건 이동 메뉴' });
    await waitFor(() => expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(["'제안'(으)로 이동", "'협상'(으)로 이동", '실패 처리']));
    expect(gets(env.server, /\/opportunities\/op-0413$/)).toHaveLength(1);
  });

  it('전진: 바로 change-stage(If-Match = 단건 version) + 토스트, 단계 칸이 서버 값으로 바뀌고 초점은 그 행의 `⋯`', async () => {
    const u = user();
    const env = render();
    await rowsLoaded();
    expect(rowOf('op-0413')!.textContent).toContain('자격 확인');
    await u.click(menuBtn('설비 교체 건'));
    await u.click(await screen.findByRole('menuitem', { name: "'제안'(으)로 이동" }));
    await waitFor(() => expect(toastText()).toBe("'설비 교체 건' 기회를 '제안' 단계로 이동했습니다."));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(changeStage(env.server)).toHaveLength(1);
    expect(changeStage(env.server)[0]!.body).toEqual({ stageId: 's-prop' });
    expect(changeStage(env.server)[0]!.headers.get('if-match')).toBeTruthy();
    await waitFor(() => expect(rowOf('op-0413')!.textContent).toContain('제안'));
    await waitFor(() => expect(focusKey()).toBe('more-op-0413'));
  });

  it('역행: 사유 다이얼로그 — 취소하면 요청 없음·초점은 그 행의 `⋯`, 확인하면 reason과 함께 이동', async () => {
    const u = user();
    const env = render();
    await rowsLoaded();
    await u.click(menuBtn('연간 공급')); // 협상
    await u.click(await screen.findByRole('menuitem', { name: "'자격 확인'(으)로 이동" }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('이전 단계로 되돌립니다.')).toBeTruthy();
    await u.click(within(dialog).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(changeStage(env.server)).toHaveLength(0);
    expect(document.activeElement).toBe(menuBtn('연간 공급'));

    await u.click(menuBtn('연간 공급'));
    await u.click(await screen.findByRole('menuitem', { name: "'자격 확인'(으)로 이동" }));
    const d2 = await screen.findByRole('dialog');
    await u.type(within(d2).getByRole('textbox'), '고객 요청으로 재검토');
    await u.click(within(d2).getByRole('button', { name: '이동' }));
    await waitFor(() => expect(changeStage(env.server)).toHaveLength(1));
    expect(changeStage(env.server)[0]!.body).toEqual({ stageId: 's-qual', reason: '고객 요청으로 재검토' });
    await waitFor(() => expect(rowOf('op-0414')!.textContent).toContain('자격 확인'));
    await waitFor(() => expect(focusKey()).toBe('more-op-0414'));
  });

  it('실패 처리: 사유 모달 → lose → 진행 중 목록에서 행이 빠지고 초점은 다음 행의 `⋯`', async () => {
    const u = user();
    const env = render();
    await rowsLoaded();
    const ids = rowIds();
    const next = ids[ids.indexOf('op-0413') + 1]!;
    await u.click(menuBtn('설비 교체 건'));
    await u.click(await screen.findByRole('menuitem', { name: '실패 처리' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/영업기회를 실패 처리합니다/)).toBeTruthy();
    await u.selectOptions(await within(dialog).findByRole('combobox', { name: /실패 사유/ }), 'lr-price');
    await u.click(within(dialog).getByRole('button', { name: '실패 처리' }));
    await waitFor(() => expect(posts(env.server, /actions\/lose$/)).toHaveLength(1));
    await waitFor(() => expect(rowOf('op-0413')).toBeNull());
    await waitFor(() => expect(focusKey()).toBe(`more-${next}`));
  });

  it('마지막 행을 옮겨 사라지면(다음 행 없음) 초점은 목록의 첫 초점 요소', async () => {
    const u = user();
    render('/opportunities?stage=s-qual'); // 자격 확인 단계만: 설비 교체 건·파일럿 도입
    await rowsLoaded();
    const ids = rowIds();
    const last = ids[ids.length - 1]!;
    const name = rowOf(last)!.querySelector('[data-row-link]')!.textContent!;
    await u.click(menuBtn(name));
    await u.click(await screen.findByRole('menuitem', { name: "'제안'(으)로 이동" }));
    await waitFor(() => expect(rowOf(last)).toBeNull());
    const list = document.querySelector<HTMLElement>('[data-state-region="opportunity-list"]')!;
    await waitFor(() => expect(list.contains(document.activeElement)).toBe(true));
    expect(document.activeElement).toBe(list.querySelector('a[href], button:not(:disabled)'));
  });

  it('단계 필터에서 벗어나는 이동: 행이 사라지고 초점은 다음 행의 `⋯`', async () => {
    const u = user();
    render('/opportunities?stage=s-qual');
    await rowsLoaded();
    const ids = rowIds();
    expect(ids.length).toBeGreaterThan(1);
    const first = ids[0]!;
    const name = rowOf(first)!.querySelector('[data-row-link]')!.textContent!;
    await u.click(menuBtn(name));
    await u.click(await screen.findByRole('menuitem', { name: "'제안'(으)로 이동" }));
    await waitFor(() => expect(rowOf(first)).toBeNull());
    await waitFor(() => expect(focusKey()).toBe(`more-${ids[1]}`));
  });
});

describe('불가·권한·오류', () => {
  it('이동할 수 없는 단건(종결 등)이면 항목이 비활성 + 사유, 눌러도 요청이 없다', async () => {
    const u = user();
    const env = render();
    await rowsLoaded();
    env.server.concurrentEdit('op-0413', { status: 'LOST', stageId: 's-lost' });
    await u.click(menuBtn('설비 교체 건'));
    const item = (await screen.findByRole('menuitem', { name: /'제안'.으.로 이동/ })) as HTMLButtonElement;
    expect(item.disabled).toBe(true);
    expect(item.textContent).toContain('상태가 바뀌어');
    await u.click(item);
    expect(changeStage(env.server)).toHaveLength(0);
  });

  it('성공·실패 보기의 행에는 메뉴가 없다(screen-spec §4)', async () => {
    render('/opportunities?status=won');
    await rowsLoaded();
    expect(screen.queryByRole('button', { name: /이동 메뉴$/ })).toBeNull();
  });

  it('읽기만 가능한 사용자에게는 메뉴 버튼이 없다 / 실패 처리 권한이 없으면 그 항목만 없다', async () => {
    const r = render('/opportunities', { user: READER });
    await rowsLoaded();
    expect(screen.queryByRole('button', { name: /이동 메뉴$/ })).toBeNull();
    r.unmount();
    render('/opportunities', { user: { ...REP, permissions: REP.permissions.filter((p) => p !== 'opportunity.lose') } });
    await rowsLoaded();
    await user().click(menuBtn('설비 교체 건'));
    await screen.findByRole('menuitem', { name: "'제안'(으)로 이동" });
    expect(screen.queryByRole('menuitem', { name: '실패 처리' })).toBeNull();
  });

  it('412는 공통 문구의 오류 토스트이고 단계 칸은 그대로(서버 값으로 다시 조회)', async () => {
    const u = user();
    const env = render();
    await rowsLoaded();
    env.server.failNext({ match: /actions\/change-stage$/, status: 412, code: 'VERSION_CONFLICT' });
    await u.click(menuBtn('설비 교체 건'));
    await u.click(await screen.findByRole('menuitem', { name: "'제안'(으)로 이동" }));
    await waitFor(() => expect(toastText()).toContain('이동하지 못했습니다'));
    expect(toastText()).toContain('다른 사용자가 먼저 수정했습니다');
    expect(document.querySelector('.p-toast')?.getAttribute('data-tone')).toBe('error');
    expect(rowOf('op-0413')!.textContent).toContain('자격 확인');
    await waitFor(() => expect(focusKey()).toBe('more-op-0413'));
  });
});
