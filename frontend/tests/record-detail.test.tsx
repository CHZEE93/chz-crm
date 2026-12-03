// @vitest-environment jsdom
/**
 * FE-03d 레코드 상세 틀·서랍.
 *
 *   부품: 헤더 액션(availableActions 세 경우) · 단계 진행 바(다음 = 확인 신호, 이전 = 사유 신호, 성공 비활성, 종결, 키보드) ·
 *         탭(URL 동기화·키보드) · 서랍/레이어(초점 가둠·Esc·복귀) · 관련 패널·타임라인·좁은 화면 안내 마크업
 *   조립: 개발 전용 예시 `/dev/list/opportunities/:id`를 셸 안에서 그려 헤더 → 진행 바 → 확인 창 → 행위 호출(If-Match) → 토스트·오류,
 *         서랍 초점 복귀, 목록 → 상세 → 브레드크럼 복귀·이전/다음
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter, createMemoryRouter, useLocation, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REASON_FALLBACK_KO, describeReason } from '../src/api/errorCatalog';
import { buildRoutes } from '../src/app/routes';
import { FAKE_USERS } from '../src/auth/fakeUsers';
import { PERM, type CurrentUser } from '../src/auth/user';
import { UserProvider } from '../src/auth/UserContext';
import { HeaderActions, resolveActions, type ActionSpec, type AvailableAction, type ResolvedAction } from '../src/detail/actions';
import { Drawer } from '../src/detail/Drawer';
import { NarrowNote, RecordColumns, RelatedPanel, RelatedSection, TaskRow, Timeline } from '../src/detail/parts';
import { StageBar, directionOf, type StageClosed, type StageDef, type StageMoveRequest } from '../src/detail/StageBar';
import { MOVE_TEXT, StageMoveDialogs } from '../src/detail/StageMoveDialogs';
import { TabPanel, Tabs, useTabIds, useTabParam, type TabDef } from '../src/detail/Tabs';
import { DevListApp } from '../src/dev/list/DevListApp';
import { createFakeListServer, type FakeListServer } from '../src/dev/list/fakeServer';

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  sessionStorage.clear();
});
afterEach(() => cleanup());

// ---------------------------------------------------------------- 헤더 액션

const SPECS: ActionSpec[] = [
  { action: 'logActivity', label: '활동 기록', placement: 'secondary' },
  { action: 'edit', label: '수정', placement: 'secondary' },
  { action: 'acceptLatestQuotation', label: '고객 수락 기록', placement: 'primary' },
  { action: 'viewActivities', label: '활동 전체 보기', placement: 'more', local: true },
  { action: 'createQuotation', label: '＋ 견적 작성', placement: 'more' },
  { action: 'fail', label: '실패 처리', placement: 'path', danger: true },
];

function renderActions(available: AvailableAction[], onAction: (a: ResolvedAction) => void = () => {}) {
  const resolved = resolveActions(SPECS, available);
  return { resolved, ...render(<HeaderActions actions={resolved} onAction={onAction} />) };
}

describe('헤더 액션 — availableActions로 그린다 (api-conventions §3.1)', () => {
  it('① enabled: true — 누를 수 있다. 주 버튼은 보조 버튼들 뒤, `⋯`가 맨 끝', async () => {
    const onAction = vi.fn();
    renderActions(
      [
        { action: 'logActivity', enabled: true },
        { action: 'edit', enabled: true },
        { action: 'acceptLatestQuotation', enabled: true },
      ],
      onAction,
    );
    const names = [...document.querySelectorAll('.c-actions > .p-btn')].map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(names).toEqual(['활동 기록', '수정', '고객 수락 기록', '더보기']);
    const primary = screen.getByRole('button', { name: '고객 수락 기록' });
    expect(primary.className).toBe('p-btn primary');
    expect(primary.getAttribute('aria-disabled')).toBeNull();
    await userEvent.click(primary);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0]![0]).toMatchObject({ action: 'acceptLatestQuotation', enabled: true });
  });

  it('② enabled: false — 비활성(aria-disabled) + 사유(reasonCode → 매핑표 문구), 눌러도 아무 일도 없다', async () => {
    const onAction = vi.fn();
    renderActions(
      [
        { action: 'logActivity', enabled: true },
        { action: 'edit', enabled: false, reasonCode: 'QUOTATION_NOT_EDITABLE' },
        { action: 'acceptLatestQuotation', enabled: false, reasonCode: 'ALREADY_ACCEPTED' },
      ],
      onAction,
    );
    const edit = screen.getByRole('button', { name: '수정' });
    expect(edit.getAttribute('aria-disabled')).toBe('true');
    expect(edit.getAttribute('title')).toBe('작성중 상태에서만 수정할 수 있습니다.');
    expect(edit.getAttribute('title')).toBe(describeReason('QUOTATION_NOT_EDITABLE'));
    // 보조 기술: 접근 설명으로 사유
    const desc = document.getElementById(edit.getAttribute('aria-describedby')!)!;
    expect(desc.textContent).toBe('작성중 상태에서만 수정할 수 있습니다.');
    // 비활성이어도 초점은 받는다(사유를 읽을 수 있게), 누르면 아무 일도 없다
    edit.focus();
    expect(document.activeElement).toBe(edit);
    await userEvent.click(edit);
    await userEvent.click(screen.getByRole('button', { name: '고객 수락 기록' }));
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '고객 수락 기록' }).getAttribute('title')).toBe('이미 수락된 견적입니다.');
  });

  it('② 코드가 매핑표에 없거나 문서 문구가 없으면 기본 사유', () => {
    expect(describeReason('NO_SUCH_CODE')).toBe(REASON_FALLBACK_KO);
    expect(describeReason(undefined)).toBe(REASON_FALLBACK_KO);
    expect(describeReason('INTERNAL_ERROR')).toBe('요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.');
  });

  it('③ 목록에 없는 행위는 그리지 않는다 — 주 버튼도 없다(0개)', () => {
    const { resolved } = renderActions([{ action: 'logActivity', enabled: true }]);
    expect(screen.queryByRole('button', { name: '수정' })).toBeNull();
    expect(screen.queryByRole('button', { name: '고객 수락 기록' })).toBeNull();
    expect(document.querySelector('.p-btn.primary')).toBeNull();
    expect(resolved.primary).toBeNull();
    expect(resolved.path).toEqual([]); // 실패 처리 — 목록에 없으므로 진행 바 쪽에도 없다
  });

  it('`⋯` 메뉴: 활동 전체 보기(local)는 늘 있고, 비활성 항목은 사유가 항목 옆에 보인다 · 항목이 없으면 `⋯`도 없다', async () => {
    const onAction = vi.fn();
    renderActions([{ action: 'createQuotation', enabled: false, reasonCode: 'SECOND_QUOTATION_LINEAGE' }], onAction);
    await userEvent.click(screen.getByRole('button', { name: '더보기' }));
    const menu = screen.getByRole('menu', { name: '더보기' });
    const create = within(menu).getByRole('menuitem', { name: /견적 작성/ }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    expect(create.querySelector('small')!.textContent).toBe('이 영업기회에는 이미 견적이 있습니다. 기존 견적에서 개정을 작성해주세요.');
    await userEvent.click(within(menu).getByRole('menuitem', { name: '활동 전체 보기' }));
    expect(onAction.mock.calls[0]![0]).toMatchObject({ action: 'viewActivities' });
    // 닫은 뒤 초점은 `⋯`로
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '더보기' }));
    cleanup();
    const only = resolveActions([{ action: 'x', label: 'x', placement: 'secondary' }], [{ action: 'x', enabled: true }]);
    render(<HeaderActions actions={only} onAction={() => {}} />);
    expect(screen.queryByRole('button', { name: '더보기' })).toBeNull();
  });

  it('주 버튼이 둘 이상 정의돼도 주 버튼은 하나 — 나머지는 보조', () => {
    const r = resolveActions(
      [
        { action: 'a', label: 'A', placement: 'primary' },
        { action: 'b', label: 'B', placement: 'primary' },
      ],
      [
        { action: 'a', enabled: true },
        { action: 'b', enabled: true },
      ],
    );
    expect(r.primary?.action).toBe('a');
    expect(r.secondary.map((x) => x.action)).toEqual(['b']);
  });
});

// ---------------------------------------------------------------- 단계 진행 바

const STAGES: StageDef[] = [
  { id: 's1', label: '자격 확인', category: 'OPEN', order: 1 },
  { id: 's2', label: '제안', category: 'OPEN', order: 2 },
  { id: 's3', label: '협상', category: 'OPEN', order: 3 },
  { id: 's4', label: '성공', category: 'WON', order: 4 },
  { id: 's5', label: '실패', category: 'LOST', order: 5 },
];

function Bar({ currentId = 's2', closed = null, onRequestMove = () => {} }: { currentId?: string; closed?: StageClosed | null; onRequestMove?: (r: StageMoveRequest) => void }) {
  return <StageBar stages={STAGES} currentId={currentId} closed={closed} onRequestMove={onRequestMove} trailing={<button className="p-btn danger">실패 처리</button>} />;
}

describe('단계 진행 바', () => {
  it('완료 ✓ · 현재 ●+글자 · 미래 · 성공(견적 수락 시) — 색 외 표시, LOST 단계는 그리지 않는다', () => {
    render(<Bar />);
    const list = screen.getByRole('list', { name: '단계 진행 (현재: 제안)' });
    const steps = [...list.querySelectorAll('.c-step')].map((s) => s.textContent!.replace(/\s+/g, ' ').trim());
    expect(steps).toEqual(['✓자격 확인', '●제안 현재', '협상', '성공 견적 수락 시']);
    const cur = list.querySelector('[aria-current="step"]')!;
    expect(cur.textContent).toContain('현재');
    expect(screen.getByRole('button', { name: '자격 확인 (완료) — 이 단계로 되돌리기, 사유 필요' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '협상 — 이 단계로 이동' })).toBeTruthy();
    // 오른쪽 끝 위험 행위 자리
    expect(screen.getByRole('button', { name: '실패 처리' }).className).toBe('p-btn danger');
  });

  it('다음(진행 방향) 단계를 누르면 이동하지 않고 forward 신호만 — 호출부가 확인 창을 연다', async () => {
    const onRequestMove = vi.fn();
    render(<Bar onRequestMove={onRequestMove} />);
    await userEvent.click(screen.getByRole('button', { name: '협상 — 이 단계로 이동' }));
    expect(onRequestMove).toHaveBeenCalledTimes(1);
    const req = onRequestMove.mock.calls[0]![0] as StageMoveRequest;
    expect(req.direction).toBe('forward');
    expect(req.to.id).toBe('s3');
    expect(req.from.id).toBe('s2');
  });

  it('이전 단계를 누르면 backward 신호 — 사유를 받아야 한다', async () => {
    const onRequestMove = vi.fn();
    render(<Bar onRequestMove={onRequestMove} />);
    await userEvent.click(screen.getByRole('button', { name: /자격 확인 \(완료\)/ }));
    expect((onRequestMove.mock.calls[0]![0] as StageMoveRequest).direction).toBe('backward');
    expect(directionOf(STAGES, 's2', 's1')).toBe('backward');
    expect(directionOf(STAGES, 's2', 's3')).toBe('forward');
  });

  it('성공 단계는 누를 수 없다 — aria-disabled + "견적 수락 시", 신호 없음, 초점은 받는다', async () => {
    const onRequestMove = vi.fn();
    render(<Bar onRequestMove={onRequestMove} />);
    const won = screen.getByRole('button', { name: /성공 — 견적 수락 시 자동 처리/ });
    expect(won.getAttribute('aria-disabled')).toBe('true');
    expect(won.textContent).toContain('견적 수락 시');
    expect(won.getAttribute('title')).toBe('성공은 견적의 고객 수락 기록으로 처리됩니다.');
    await userEvent.click(won);
    expect(onRequestMove).not.toHaveBeenCalled();
    won.focus();
    expect(document.activeElement).toBe(won);
  });

  it('현재 단계를 눌러도 신호가 없다', async () => {
    const onRequestMove = vi.fn();
    render(<Bar onRequestMove={onRequestMove} />);
    await userEvent.click(document.querySelector('[aria-current="step"]')!);
    expect(onRequestMove).not.toHaveBeenCalled();
  });

  it('종결(성공): 진행 단계 모두 ✓ + `✓ 성공` + 종료일, 누를 수 있는 단계가 없다', () => {
    render(<Bar closed={{ outcome: 'WON', closedAt: '2026-11-30' }} />);
    const list = screen.getByRole('list', { name: '단계 진행 (종결: 성공)' });
    expect([...list.querySelectorAll('.c-step')].map((s) => s.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['✓자격 확인', '✓제안', '✓협상', '✓성공 2026-11-30']);
    expect(list.querySelectorAll('button')).toHaveLength(0);
    expect(list.querySelector('.c-won')).toBeTruthy();
  });

  it('종결(실패): `✕ 실패` + 종료일·사유', () => {
    render(<Bar closed={{ outcome: 'LOST', closedAt: '2026-11-12', reason: '가격' }} />);
    const list = screen.getByRole('list', { name: '단계 진행 (종결: 실패)' });
    const end = list.querySelector('.c-lost')!;
    expect(end.textContent!.replace(/\s+/g, ' ').trim()).toBe('✕실패 2026-11-12 · 가격');
    expect(end.getAttribute('tabindex')).toBe('0');
  });

  it('키보드: 바 전체가 탭 순서에 하나(로빙), ←→ Home End로 단계 사이를 옮긴다', async () => {
    const user = userEvent.setup();
    render(<Bar />);
    const btns = [...document.querySelectorAll<HTMLElement>('button.c-step')];
    expect(btns.map((b) => b.tabIndex)).toEqual([-1, 0, -1, -1]); // 현재 단계만 tabindex 0
    btns[1]!.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(btns[2]);
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(btns[3]); // 성공(비활성)까지 이동
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(btns[3]); // 끝에서 멈춤
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(btns[0]);
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(btns[3]);
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(btns[2]);
    // 로빙: 초점이 있는 단계가 tabindex 0
    expect(btns.map((b) => b.tabIndex)).toEqual([-1, -1, 0, -1]);
  });

  it('키보드: Enter·Space로 누른다(→ 신호)', async () => {
    const user = userEvent.setup();
    const onRequestMove = vi.fn();
    render(<Bar onRequestMove={onRequestMove} />);
    screen.getByRole('button', { name: '협상 — 이 단계로 이동' }).focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onRequestMove).toHaveBeenCalledTimes(2);
  });
});

describe('확인 창·사유 입력 (최소 구현, FE-03e가 교체)', () => {
  function Flow({ onConfirm }: { onConfirm: (r: StageMoveRequest, i: { reason?: string }) => void }) {
    const [req, setReq] = useState<StageMoveRequest | null>(null);
    return (
      <>
        <StageBar stages={STAGES} currentId="s2" onRequestMove={setReq} />
        <StageMoveDialogs request={req} onConfirm={(r, i) => { setReq(null); onConfirm(r, i); }} onCancel={() => setReq(null)} />
      </>
    );
  }

  it('다음 단계: 제목 `\'협상\' 단계로 이동합니다.`, 본문 없음, 버튼 취소·이동 — 이동하면 확정', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Flow onConfirm={onConfirm} />);
    await user.click(screen.getByRole('button', { name: '협상 — 이 단계로 이동' }));
    const dlg = screen.getByRole('dialog', { name: "'협상' 단계로 이동합니다." });
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(dlg.querySelector('.p-modal-b')).toBeNull();
    expect([...dlg.querySelectorAll('button')].map((b) => b.textContent)).toEqual([MOVE_TEXT.cancel, MOVE_TEXT.confirm]);
    expect(onConfirm).not.toHaveBeenCalled(); // 누른 것만으로는 이동하지 않는다
    await user.click(within(dlg).getByRole('button', { name: '이동' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0]![0].to.id).toBe('s3');
    expect(onConfirm.mock.calls[0]![1]).toEqual({});
  });

  it('취소·Esc: 아무것도 바뀌지 않고 초점은 누른 단계로 돌아온다', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Flow onConfirm={onConfirm} />);
    const step = screen.getByRole('button', { name: '협상 — 이 단계로 이동' });
    await user.click(step);
    await user.click(screen.getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(step);
    await user.click(step);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(step);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('이전 단계: 사유 입력이 필수 — 비어 있으면 이동 비활성, 채우면 reason과 함께 확정', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Flow onConfirm={onConfirm} />);
    await user.click(screen.getByRole('button', { name: /자격 확인 \(완료\)/ }));
    const dlg = screen.getByRole('dialog', { name: MOVE_TEXT.backwardTitle });
    const ok = within(dlg).getByRole('button', { name: '이동' }) as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    const reason = within(dlg).getByLabelText(MOVE_TEXT.reasonLabel);
    expect(document.activeElement).toBe(reason); // 사유 칸에 초점
    await user.type(reason, '  요구 사양 재확인  ');
    expect(ok.disabled).toBe(false);
    await user.click(ok);
    expect(onConfirm.mock.calls[0]![0].direction).toBe('backward');
    expect(onConfirm.mock.calls[0]![1]).toEqual({ reason: '요구 사양 재확인' });
  });
});

// ---------------------------------------------------------------- 탭

const TAB_DEFS: TabDef[] = [
  { id: 'overview', label: '개요' },
  { id: 'activity', label: '활동', count: 12 },
  { id: 'quote', label: '견적', count: 1 },
  { id: 'log', label: '변경 이력' },
];

function TabsDemo() {
  const prefix = useTabIds();
  const [sel, select] = useTabParam(TAB_DEFS);
  const loc = useLocation();
  return (
    <>
      <Tabs tabs={TAB_DEFS} selectedId={sel} onSelect={select} label="영업기회 내용" idPrefix={prefix} />
      {TAB_DEFS.map((t) => (
        <TabPanel key={t.id} idPrefix={prefix} id={t.id} selected={sel === t.id}>
          본문 {t.label}
        </TabPanel>
      ))}
      <output data-testid="loc">{loc.pathname + loc.search + loc.hash}</output>
      <output data-testid="state">{JSON.stringify(loc.state)}</output>
    </>
  );
}
const renderTabs = (entry: string | { pathname: string; search?: string; hash?: string; state?: unknown } = '/r/1') =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <TabsDemo />
    </MemoryRouter>,
  );
const loc = () => screen.getByTestId('loc').textContent;

describe('탭 — WAI-ARIA, URL 동기화', () => {
  it('tablist·tab·tabpanel 연결, 건수 배지, 선택 탭만 tabindex 0, 선택 패널만 내용', () => {
    renderTabs();
    const list = screen.getByRole('tablist', { name: '영업기회 내용' });
    const tabs = within(list).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['개요', '활동 12', '견적 1', '변경 이력']);
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false', 'false']);
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1, -1]);
    const panel = screen.getByRole('tabpanel', { name: '개요' });
    expect(panel.getAttribute('id')).toBe(tabs[0]!.getAttribute('aria-controls'));
    expect(panel.textContent).toBe('본문 개요');
    expect(document.querySelectorAll('[role="tabpanel"]:not([hidden])')).toHaveLength(1);
    expect(tabs[1]!.querySelector('.c-tabn')!.textContent).toBe('12');
  });

  it('탭을 누르면 URL이 바뀐다(?tab=) — 기본 탭은 URL에 쓰지 않고, 다른 파라미터·해시·기록 상태는 보존한다', async () => {
    const user = userEvent.setup();
    renderTabs({ pathname: '/r/1', search: '?x=1', hash: '#h', state: { chzList: { path: '/l', search: '', index: 2 } } });
    await user.click(screen.getByRole('tab', { name: /^활동/ }));
    expect(loc()).toBe('/r/1?x=1&tab=activity#h');
    expect(screen.getByRole('tabpanel', { name: /활동/ }).textContent).toBe('본문 활동');
    expect(screen.getByTestId('state').textContent).toBe('{"chzList":{"path":"/l","search":"","index":2}}');
    await user.click(screen.getByRole('tab', { name: '개요' }));
    expect(loc()).toBe('/r/1?x=1#h');
  });

  it('URL의 tab으로 열린다(링크 공유·새로고침). 정의에 없는 값은 기본 탭', () => {
    renderTabs('/r/1?tab=quote');
    expect(screen.getByRole('tab', { name: /^견적/ }).getAttribute('aria-selected')).toBe('true');
    cleanup();
    renderTabs('/r/1?tab=nope');
    expect(screen.getByRole('tab', { name: '개요' }).getAttribute('aria-selected')).toBe('true');
  });

  it('키보드: ← → Home End로 바로 전환(선택과 초점 함께), 끝에서 순환', async () => {
    const user = userEvent.setup();
    renderTabs();
    screen.getByRole('tab', { name: '개요' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: /^활동/ }));
    expect(loc()).toBe('/r/1?tab=activity');
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: '변경 이력' }));
    expect(loc()).toBe('/r/1?tab=log');
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: '개요' }));
    expect(loc()).toBe('/r/1');
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: '변경 이력' }).getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{Home}');
    expect(screen.getByRole('tab', { name: '개요' }).getAttribute('aria-selected')).toBe('true');
    // 선택 탭만 탭 순서
    expect([...document.querySelectorAll<HTMLElement>('[role="tab"]')].map((t) => t.tabIndex)).toEqual([0, -1, -1, -1]);
  });

  it('키를 빠르게 연달아 눌러도 초점이 있는 탭 기준으로 움직인다(선택 갱신이 늦어도 어긋나지 않음)', async () => {
    const user = userEvent.setup({ delay: null });
    renderTabs();
    screen.getByRole('tab', { name: '개요' }).focus();
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: '변경 이력' }));
    expect(loc()).toBe('/r/1?tab=log');
  });

  it('탭을 바꿔도 기록 항목을 쌓지 않는다(replace)', async () => {
    const user = userEvent.setup();
    renderTabs();
    const before = window.history.length;
    await user.click(screen.getByRole('tab', { name: /^활동/ }));
    await user.click(screen.getByRole('tab', { name: /^견적/ }));
    expect(window.history.length).toBe(before);
  });
});

// ---------------------------------------------------------------- 서랍·레이어

function DrawerDemo({ onClose = () => {} }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  const [n, setN] = useState(0);
  return (
    <div data-focus-region="" tabIndex={-1} id="region">
      <button type="button" data-focus-key="open-task" onClick={() => setOpen(true)}>
        {/* n이 바뀌면 key가 달라 요소가 새로 만들어진다(다시 그려진 경우) */}
        <span key={n}>Task 열기</span>
      </button>
      <button type="button" onClick={() => setN((x) => x + 1)}>
        다시 그리기
      </button>
      {open && (
        <Drawer
          title="견적 회신 확인"
          onClose={() => {
            setOpen(false);
            onClose();
          }}
          footer={
            <>
              <button type="button">처리</button>
            </>
          }
        >
          <input aria-label="메모" />
        </Drawer>
      )}
    </div>
  );
}

describe('서랍 — 오른쪽 480 떠 있는 레이어', () => {
  it('role=dialog·aria-modal·제목 연결, 머리(제목·✕)/본문/푸터, 열면 초점이 서랍 안으로', async () => {
    const user = userEvent.setup();
    render(<DrawerDemo />);
    await user.click(screen.getByRole('button', { name: 'Task 열기' }));
    const dlg = screen.getByRole('dialog', { name: '견적 회신 확인' });
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(dlg.className).toContain('c-drawer');
    expect(dlg.querySelector('.c-drawer-h h2')!.textContent).toBe('견적 회신 확인');
    expect(dlg.querySelector('.c-drawer-b')).toBeTruthy();
    expect(dlg.querySelector('.c-drawer-f')).toBeTruthy();
    expect(dlg.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(within(dlg).getByRole('button', { name: '닫기' })); // 첫 초점 요소 = ✕
  });

  it('초점 가둠: Tab·Shift+Tab이 서랍 안에서만 돈다, 밖으로 나간 초점은 되돌린다', async () => {
    const user = userEvent.setup();
    render(<DrawerDemo />);
    await user.click(screen.getByRole('button', { name: 'Task 열기' }));
    const dlg = screen.getByRole('dialog');
    const inside = [...dlg.querySelectorAll<HTMLElement>('button, input')];
    expect(inside.length).toBe(3); // ✕, 메모, 처리
    for (let i = 0; i < 7; i++) {
      await user.tab();
      expect(dlg.contains(document.activeElement)).toBe(true);
    }
    for (let i = 0; i < 4; i++) {
      await user.tab({ shift: true });
      expect(dlg.contains(document.activeElement)).toBe(true);
    }
    // 끝에서 Tab → 처음으로, 처음에서 Shift+Tab → 끝으로
    inside[inside.length - 1]!.focus();
    await user.tab();
    expect(document.activeElement).toBe(inside[0]);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(inside[inside.length - 1]);
    // 밖의 요소로 초점을 억지로 옮겨도 되돌아온다
    act(() => screen.getByRole('button', { name: '다시 그리기' }).focus());
    expect(dlg.contains(document.activeElement)).toBe(true);
  });

  it('Esc·✕·닫기로 닫고, 닫은 뒤 초점은 연 요소로', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<DrawerDemo onClose={onClose} />);
    const opener = screen.getByRole('button', { name: 'Task 열기' });
    await user.click(opener);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    await user.click(opener);
    await user.click(screen.getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('연 요소가 사라지고 같은 키도 없으면 소속 영역(data-focus-region)의 첫 초점 요소로', async () => {
    const user = userEvent.setup();
    function Region() {
      const [shown, setShown] = useState(true);
      const [open, setOpen] = useState(false);
      return (
        <>
          <div data-focus-region="" id="reg">
            {shown && (
              <button type="button" onClick={() => setOpen(true)}>
                항목
              </button>
            )}
            <button type="button">다른 버튼</button>
          </div>
          {open && (
            <Drawer
              title="서랍"
              onClose={() => {
                setShown(false); // 연 항목이 사라진다(예: 완료 처리로 목록에서 빠짐)
                setOpen(false);
              }}
            >
              본문
            </Drawer>
          )}
        </>
      );
    }
    render(<Region />);
    await user.click(screen.getByRole('button', { name: '항목' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: '항목' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '다른 버튼' }));
  });
});

/** 연 요소가 다시 그려져 새 요소가 된 경우(같은 data-focus-key) */
function ReRender() {
  const [open, setOpen] = useState(false);
  const [gen, setGen] = useState(0);
  return (
    <>
      <div data-focus-region="">
        <button key={gen} type="button" data-focus-key="k1" onClick={() => setOpen(true)}>
          열기
        </button>
      </div>
      {open && (
        <Drawer
          title="서랍"
          onClose={() => {
            setGen((g) => g + 1);
            setOpen(false);
          }}
        >
          본문
        </Drawer>
      )}
      <output data-testid="gen">{gen}</output>
    </>
  );
}

describe('딤(배경) 클릭 — 입력이 없는 확인 창만 닫는다(입력 유실 방지)', () => {
  it('서랍은 딤을 눌러도 닫히지 않는다', async () => {
    const user = userEvent.setup();
    render(<DrawerDemo />);
    await user.click(screen.getByRole('button', { name: 'Task 열기' }));
    await user.click(document.querySelector<HTMLElement>('.c-drawer-ov')!);
    expect(screen.queryByRole('dialog', { name: '견적 회신 확인' })).not.toBeNull();
  });

  function Flow({ from }: { from: string }) {
    const [req, setReq] = useState<StageMoveRequest | null>(null);
    return (
      <>
        <StageBar stages={STAGES} currentId="s2" onRequestMove={setReq} />
        <StageMoveDialogs request={req} onConfirm={() => {}} onCancel={() => setReq(null)} />
        <output>{from}</output>
      </>
    );
  }

  it('확인 창(입력 없음)은 딤 클릭으로 닫히고 초점이 돌아온다 · 안에서 끌다 딤에서 떼는 것은 닫지 않는다', async () => {
    const user = userEvent.setup();
    render(<Flow from="x" />);
    const step = screen.getByRole('button', { name: '협상 — 이 단계로 이동' });
    await user.click(step);
    const overlay = document.querySelector<HTMLElement>('.p-overlay')!;
    fireEvent.pointerDown(document.querySelector('.p-modal')!);
    fireEvent.click(overlay);
    expect(screen.queryByRole('dialog', { name: /단계로 이동/ })).not.toBeNull();
    await user.click(overlay);
    expect(screen.queryByRole('dialog', { name: /단계로 이동/ })).toBeNull();
    expect(document.activeElement).toBe(step);
  });

  it('사유 입력 창은 딤을 눌러도 닫히지 않는다', async () => {
    const user = userEvent.setup();
    render(<Flow from="y" />);
    await user.click(screen.getByRole('button', { name: /자격 확인 \(완료\)/ }));
    await user.type(screen.getByLabelText(MOVE_TEXT.reasonLabel), '입력 중');
    await user.click(document.querySelector<HTMLElement>('.p-overlay')!);
    expect(screen.queryByRole('dialog', { name: MOVE_TEXT.backwardTitle })).not.toBeNull();
    expect((screen.getByLabelText(MOVE_TEXT.reasonLabel) as HTMLTextAreaElement).value).toBe('입력 중');
  });
});

describe('서랍 — 다시 그려진 연 요소', () => {
  it('같은 키의 새 요소로 초점', async () => {
    const user = userEvent.setup();
    render(<ReRender />);
    const first = screen.getByRole('button', { name: '열기' });
    await user.click(first);
    await user.keyboard('{Escape}');
    const next = screen.getByRole('button', { name: '열기' });
    expect(next).not.toBe(first); // key가 바뀌어 새 요소
    expect(first.isConnected).toBe(false);
    expect(document.activeElement).toBe(next);
  });
});

// ---------------------------------------------------------------- 관련 패널·타임라인·안내 마크업

describe('관련 패널·타임라인·좁은 화면 안내', () => {
  it('본문 카드 + 관련 패널 320, 묶음 제목·건수·열기/＋ 추가 자리, Task 행', async () => {
    const onOpen = vi.fn();
    render(
      <MemoryRouter>
        <RecordColumns
          mainLabel="영업기회 내용"
          main={<span>본문</span>}
          related={
            <RelatedPanel>
              <RelatedSection id="r-task" title="Task" count={3} action={<button className="p-link">＋ 추가</button>}>
                <TaskRow title="견적 회신 확인" due="2026-11-30" late today onOpen={onOpen} focusKey="task-1" />
              </RelatedSection>
            </RelatedPanel>
          }
        />
      </MemoryRouter>,
    );
    expect(document.querySelector('.c-rec-cols > section.c-rec-main[aria-label="영업기회 내용"]')).toBeTruthy();
    const panel = screen.getByRole('complementary', { name: '관련 정보' });
    expect(panel.className).toBe('p-card c-related');
    const sec = within(panel).getByRole('region', { name: 'Task' });
    expect(sec.querySelector('.c-rel-h .p-count')!.textContent).toBe('3');
    expect(sec.querySelector('.c-task .c-sub')!.textContent).toBe('기한 2026-11-30 (오늘)지연');
    await userEvent.click(within(sec).getByRole('button', { name: '견적 회신 확인' }));
    expect(onOpen).toHaveBeenCalled();
  });

  it('타임라인 항목: <time datetime>, 유형 칩, Lead에서, 작성자, 요약', () => {
    render(<Timeline items={[{ id: 'a', at: '2026-11-24', relative: '7일 전', type: '통화', fromLead: true, title: '최초 문의 응대', by: '지은솔', body: '웹 문의 후 요구 사양 확인.' }]} />);
    const li = document.querySelector('ul.c-tl > li')!;
    expect(li.querySelector('time')!.getAttribute('datetime')).toBe('2026-11-24');
    expect(li.querySelector('time small')!.textContent).toBe('7일 전');
    expect([...li.querySelectorAll('.c-tl-h .p-chip')].map((c) => c.textContent)).toEqual(['통화', 'Lead에서']);
    expect(li.querySelector('.c-tl-h b')!.textContent).toBe('최초 문의 응대');
    expect(li.querySelector('p')!.textContent).toBe('웹 문의 후 요구 사양 확인.');
  });

  it('좁은 화면 안내 기본 문구', () => {
    render(<NarrowNote />);
    expect(document.querySelector('.c-narrow-note')!.textContent).toBe('품목 편집은 더 넓은 화면에서 할 수 있습니다.');
  });
});

// ---------------------------------------------------------------- 예시 화면 조립 (/dev/list/opportunities/:id)

const ALL: CurrentUser = { ...FAKE_USERS.SALES_MANAGER, id: 'all', permissions: Object.values(PERM) };
type Entry = string | { pathname: string; search?: string; hash?: string; state?: unknown };

function renderDev(entry: Entry, server: FakeListServer = createFakeListServer({ baseDelay: 0 })) {
  const dev: RouteObject[] = [{ path: 'dev/list/*', element: <DevListApp server={server} />, handle: { title: '목록 뷰 예시 (개발 전용)' } }];
  const router = createMemoryRouter(buildRoutes([], dev, { auth: false }), { initialEntries: [entry] });
  const utils = render(
    <UserProvider initialUser={ALL}>
      <RouterProvider router={router} />
    </UserProvider>,
  );
  return { router, server, ...utils };
}
const titleRow = () => document.querySelector<HTMLElement>('.c-rh-title')!;
async function openDetail(id: string, server?: FakeListServer, entry?: Entry) {
  const r = renderDev(entry ?? `/dev/list/opportunities/${id}`, server);
  await waitFor(() => expect(document.querySelector('.c-rh-title h2')).toBeTruthy());
  return r;
}

describe('영업기회 상세 예시 — 헤더 조립', () => {
  it('OP-0412: 이름·상태 칩·핵심 필드 6개·액션(활동 기록·수정·주 버튼 고객 수락 기록·⋯)·진행 바(실패 처리 오른쪽 끝)', async () => {
    await openDetail('OP-0412');
    const title = document.querySelector('.c-rh-title')!;
    expect(title.querySelector('h2')!.textContent).toBe('라인 증설');
    expect(title.querySelector('.p-st.doing')!.textContent).toBe('제안');
    const fields = [...document.querySelectorAll('.c-fields > div')].map((d) => d.querySelector('dt')!.textContent);
    expect(fields).toEqual(['고객사', '담당', '예상 공급가액', '예상 수주일', '고객 담당자', '번호']);
    expect(document.querySelector('.c-fields > div:last-child')!.className).toBe('c-hide-sm');
    expect(within(title as HTMLElement).getByRole('button', { name: '고객 수락 기록' }).className).toBe('p-btn primary');
    expect(within(title as HTMLElement).getByRole('button', { name: '활동 기록' })).toBeTruthy();
    expect(within(title as HTMLElement).getByRole('button', { name: '수정' })).toBeTruthy();
    // 위험 행위는 진행 바 오른쪽 끝
    const path = document.querySelector('.c-pathrow')!;
    expect(within(path as HTMLElement).getByRole('button', { name: '실패 처리' }).className).toBe('p-btn danger');
    expect(path.lastElementChild!.textContent).toBe('실패 처리');
    // 마지막 줄 c-last, 첫 줄 c-first, 이름 줄 sticky 대상
    expect(document.querySelector('.c-rh.c-first')).toBeTruthy();
    expect(document.querySelector('.c-rh.c-last .c-pathrow')).toBeTruthy();
    expect(document.querySelector('.c-rec')!.contains(document.querySelector('.c-rec-cols'))).toBe(true);
  });

  it('`⋯` 메뉴: 활동 전체 보기 · ＋ Task 추가 · ＋ 견적 작성(비활성 + 사유) — 소유자 이관은 권한이 없어 없다', async () => {
    await openDetail('OP-0412');
    await userEvent.click(screen.getByRole('button', { name: '더보기' }));
    const menu = screen.getByRole('menu', { name: '더보기' });
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['활동 전체 보기', '＋ Task 추가', '＋ 견적 작성이 영업기회에는 이미 견적이 있습니다. 기존 견적에서 개정을 작성해주세요.']);
    expect((within(menu).getByRole('menuitem', { name: /견적 작성/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('주 버튼 0개: 발송된 견적이 없거나 권한이 없는 기회(다른 담당자·견적 없음)는 수정·주 버튼이 없다', async () => {
    const server = createFakeListServer({ baseDelay: 0 });
    const i = server.opportunities.findIndex((o, k) => k > 0 && o.status === 'OPEN' && o.owner.id !== 'u-eunsol' && k % 3 === 1);
    await openDetail(server.opportunities[i]!.id, server);
    expect(document.querySelector('.c-actions .p-btn.primary')).toBeNull();
    expect(within(titleRow()).queryByRole('button', { name: '수정' })).toBeNull(); // 권한이 없는 행위는 그리지 않는다
    expect(within(titleRow()).queryByRole('button', { name: '고객 수락 기록' })).toBeNull();
    expect(within(titleRow()).getByRole('button', { name: '활동 기록' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '더보기' }));
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['활동 전체 보기']);
  });

  it('작성중 견적(내 기회): 주 버튼 없음, 견적 작성은 비활성 + 사유', async () => {
    const server = createFakeListServer({ baseDelay: 0 });
    const i = server.opportunities.findIndex((o, k) => k > 0 && o.status === 'OPEN' && o.owner.id === 'u-eunsol' && k % 3 === 2);
    await openDetail(server.opportunities[i]!.id, server);
    expect(document.querySelector('.c-actions .p-btn.primary')).toBeNull();
    expect(within(titleRow()).getByRole('button', { name: '수정' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '더보기' }));
    expect((screen.getByRole('menuitem', { name: /견적 작성/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('종결(성공): 헤더 액션은 `수락된 견적 보기`만, 진행 바 전체가 종결 상태, 실패 처리 없음', async () => {
    const server = createFakeListServer({ baseDelay: 0 });
    const won = server.opportunities.find((o) => o.status === 'WON')!;
    await openDetail(won.id, server);
    expect([...document.querySelectorAll('.c-actions .p-btn')].map((b) => b.textContent)).toEqual(['수락된 견적 보기']);
    expect(document.querySelector('.c-actions .p-hint')!.textContent).toContain('수락 공급가액');
    expect(document.querySelector('.c-path.c-closed .c-won')!.textContent).toContain('성공');
    expect(document.querySelector('.c-pathrow .p-btn')).toBeNull();
    expect(document.querySelectorAll('.c-path button').length).toBe(0);
  });

  it('종결(실패): 진행 바에 ✕ 실패 + 사유, 재개 안내', async () => {
    const server = createFakeListServer({ baseDelay: 0 });
    const lost = server.opportunities.find((o) => o.status === 'LOST')!;
    await openDetail(lost.id, server);
    expect(document.querySelector('.c-path.c-closed .c-lost')!.textContent).toContain(lost.lostReason!);
    expect(document.querySelector('.c-actions .p-hint')!.textContent).toBe('재개는 영업 관리자만 할 수 있습니다.');
  });

  it('없는 기회: 틀(브레드크럼)은 유지하고 `영업기회를 찾을 수 없습니다.` + 목록으로, 영역 속성 error', async () => {
    renderDev('/dev/list/opportunities/OP-9999');
    await screen.findByText('영업기회를 찾을 수 없습니다.');
    expect(screen.getByRole('navigation', { name: '위치' })).toBeTruthy();
    const region = document.querySelector('[data-state-region="opportunity-detail"]')!;
    expect(region.getAttribute('data-state')).toBe('error');
    expect(region.getAttribute('role')).toBe('alert');
    expect(screen.getByRole('link', { name: '목록으로' }).getAttribute('href')).toBe('/dev/list/opportunities');
  });
});

describe('영업기회 상세 예시 — 단계 이동 (확인 창 → 행위 호출 → 토스트·오류)', () => {
  it('다음 단계: 확인 창 → 이동 → move-stage(If-Match = 상세 version, 새 멱등 키) → 단계·변경 이력 갱신 + 토스트', async () => {
    const user = userEvent.setup();
    const server = createFakeListServer({ baseDelay: 0 });
    await openDetail('OP-0412', server);
    const version = server.opportunities.find((o) => o.id === 'OP-0412')!.version;
    await user.click(screen.getByRole('button', { name: '협상 — 이 단계로 이동' }));
    expect(server.requests.some((r) => r.method === 'POST')).toBe(false); // 확인 전에는 호출하지 않는다
    await user.click(within(screen.getByRole('dialog', { name: "'협상' 단계로 이동합니다." })).getByRole('button', { name: '이동' }));
    await waitFor(() => expect(document.querySelector('[data-state-region="toast"] .p-toast')?.textContent).toBe("'협상' 단계로 이동했습니다."));
    const post = server.requests.find((r) => r.method === 'POST')!;
    expect(post.path).toBe('/api/v1/opportunities/OP-0412/actions/move-stage');
    expect(post.headers.get('If-Match')).toBe(`"${version}"`);
    expect(post.headers.get('Idempotency-Key')).toBeTruthy();
    expect(JSON.parse(post.body!)).toEqual({ stageId: 'st-negotiate' });
    await waitFor(() => expect(document.querySelector('.c-rh-title .p-st.doing')!.textContent).toBe('협상'));
    expect(document.querySelector('.c-path [aria-current="step"]')!.textContent).toContain('협상');
    // 닫은 뒤 초점은 누른 단계(같은 대상)로
    expect((document.activeElement as HTMLElement).getAttribute('data-focus-key')).toBe('step-st-negotiate');
    await user.click(screen.getByRole('tab', { name: '변경 이력' }));
    expect(within(screen.getByRole('tabpanel', { name: '변경 이력' })).getByText('단계 제안 → 협상')).toBeTruthy();
  });

  it('이전 단계: 사유 입력 → reason과 함께 호출', async () => {
    const user = userEvent.setup();
    const server = createFakeListServer({ baseDelay: 0 });
    await openDetail('OP-0412', server);
    await user.click(screen.getByRole('button', { name: /자격 확인 \(완료\)/ }));
    const dlg = screen.getByRole('dialog', { name: MOVE_TEXT.backwardTitle });
    await user.type(within(dlg).getByLabelText(MOVE_TEXT.reasonLabel), '요구 사양 재확인');
    await user.click(within(dlg).getByRole('button', { name: '이동' }));
    await waitFor(() => expect(document.querySelector('.c-rh-title .p-st.doing')!.textContent).toBe('자격 확인'));
    expect(JSON.parse(server.requests.find((r) => r.method === 'POST')!.body!)).toEqual({ stageId: 'st-qualify', reason: '요구 사양 재확인' });
  });

  it('취소하면 호출도 변화도 없고 초점은 누른 단계로', async () => {
    const user = userEvent.setup();
    const server = createFakeListServer({ baseDelay: 0 });
    await openDetail('OP-0412', server);
    const step = screen.getByRole('button', { name: '협상 — 이 단계로 이동' });
    await user.click(step);
    await user.click(screen.getByRole('button', { name: '취소' }));
    expect(server.requests.some((r) => r.method === 'POST')).toBe(false);
    expect(document.querySelector('.c-path [aria-current="step"]')!.textContent).toContain('제안');
    expect(document.activeElement).toBe(step);
  });

  it('서버가 거부하면 헤더 아래 빨강 한 줄(원인 + 요청 참조), 단계는 그대로, 토스트 없음', async () => {
    const user = userEvent.setup();
    const server = createFakeListServer({ baseDelay: 0 });
    await openDetail('OP-0412', server);
    await user.click(screen.getByRole('button', { name: '협상 — 이 단계로 이동' }));
    server.setScenario('error500');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '이동' }));
    const line = await screen.findByRole('alert');
    expect(line.className).toContain('c-err-line');
    expect(line.getAttribute('data-state')).toBe('error');
    expect(line.textContent).toContain('요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.');
    expect(line.textContent).toMatch(/요청 참조 [0-9a-f]{32}/);
    expect(document.querySelector('.c-rh .c-err-line')).toBeTruthy(); // 헤더 안(핵심 필드 아래)
    expect(document.querySelector('[data-state-region="toast"] .p-toast')).toBeNull();
    expect(document.querySelector('.c-path [aria-current="step"]')!.textContent).toContain('제안');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('영업기회 상세 예시 — 탭·서랍·관련 패널', () => {
  it('탭: 개요(기본 정보 + 최근 활동 3건) · 활동 12 · 견적 1 · 변경 이력, URL ?tab= 동기화, 목록 맥락 보존', async () => {
    const user = userEvent.setup();
    const { router } = await openDetail('OP-0412');
    const tabs = within(screen.getByRole('tablist', { name: '영업기회 내용' })).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['개요', '활동 12', '견적 1', '변경 이력']);
    expect(document.querySelectorAll('#h-recent ~ .c-tl li, section[aria-labelledby="h-recent"] .c-tl li')).toHaveLength(3);
    await user.click(tabs[1]!);
    expect(router.state.location.search).toBe('?tab=activity');
    expect(document.querySelectorAll('section[aria-labelledby="h-acts"] .c-tl li')).toHaveLength(4);
    expect(screen.getByRole('button', { name: /더 보기 \(12건 중 4건 표시\)/ })).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: /^견적/ }));
    expect(document.querySelector('.c-narrow-note')).toBeTruthy(); // CSS가 1099 이하에서만 보이게 한다
    expect(screen.getByRole('table')).toBeTruthy();
  });

  it('관련 패널 320: 고객사(열기) · Task(＋ 추가, 3건) · 견적 요약(열기, ERP 요청)', async () => {
    await openDetail('OP-0412');
    const panel = screen.getByRole('complementary', { name: '관련 정보' });
    expect(within(panel).getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['고객사', 'Task', '견적']);
    expect(within(panel).getByRole('link', { name: '고객사 세림전자 열기' }).getAttribute('href')).toBe('/dev/list/accounts/A-0031');
    expect(within(within(panel).getByRole('region', { name: 'Task' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['＋ 추가', '사양서 재확인', '견적 회신 확인', '설치 일정 협의']);
    expect(within(panel).getByText('ERP 요청')).toBeTruthy();
  });

  it('Task 서랍: 열면 초점이 서랍 안으로, Esc로 닫으면 연 Task로 돌아온다 · 한 번에 하나', async () => {
    const user = userEvent.setup();
    await openDetail('OP-0412');
    const task = screen.getByRole('button', { name: '견적 회신 확인' });
    await user.click(task);
    const dlg = screen.getByRole('dialog', { name: '견적 회신 확인' });
    expect(dlg.contains(document.activeElement)).toBe(true);
    expect(dlg.textContent).toContain('기한');
    expect(document.querySelectorAll('.c-layer[role="dialog"]')).toHaveLength(1);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(task);
  });

  it('헤더 `활동 기록`: FE-03e 활동 기록 모달 → 취소하면 `활동 기록` 버튼으로, `⋯` 메뉴 항목은 `⋯`로 돌아온다', async () => {
    const user = userEvent.setup();
    await openDetail('OP-0412');
    const log = within(document.querySelector('.c-rh-title') as HTMLElement).getByRole('button', { name: '활동 기록' });
    await user.click(log);
    expect(screen.getByRole('dialog', { name: '활동을 기록합니다.' })).toBeTruthy();
    await user.click(document.querySelector('[data-action="cancel"]')!);
    expect(document.activeElement).toBe(log);
    const more = screen.getByRole('button', { name: '더보기' });
    await user.click(more);
    await user.click(screen.getByRole('menuitem', { name: '＋ Task 추가' }));
    expect(screen.getByRole('dialog', { name: 'Task 추가' })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(more);
  });

  it('`활동 전체 보기`(⋯)는 활동 탭으로 옮긴다', async () => {
    const user = userEvent.setup();
    const { router } = await openDetail('OP-0412');
    await user.click(screen.getByRole('button', { name: '더보기' }));
    await user.click(screen.getByRole('menuitem', { name: '활동 전체 보기' }));
    expect(router.state.location.search).toBe('?tab=activity');
  });

  it('빈 활동·빈 Task·견적 없음은 상태 영역(opportunity-activities·opportunity-tasks·opportunity-quote-summary, data-state=empty)', async () => {
    const server = createFakeListServer({ baseDelay: 0 });
    // 활동 없음(k % 7 === 3) · Task 없음(진행중이 아니거나 k % 5 === 2) · 견적 없음(k % 3 === 1)인 기회
    const k = server.opportunities.findIndex((_o, n) => n > 0 && n % 7 === 3 && n % 5 === 2 && n % 3 === 1 && server.opportunities[n]!.status !== 'WON');
    await openDetail(server.opportunities[k >= 0 ? k : 3]!.id, server);
    const act = document.querySelector('[data-state-region="opportunity-activities"]')!;
    expect(act.getAttribute('data-state')).toBe('empty');
    expect(act.textContent).toContain('기록된 활동이 없습니다.');
    const tasks = document.querySelector('[data-state-region="opportunity-tasks"]');
    if (k >= 0) {
      expect(tasks!.textContent).toBe('예정된 Task가 없습니다.');
      expect(document.querySelector('[data-state-region="opportunity-quote-summary"]')!.textContent).toBe('작성된 견적이 없습니다.');
    }
  });
});

describe('목록 → 상세 → 복귀 (예시 화면 조립)', () => {
  it('목록에서 행을 열면 상세 헤더가 나오고, 이전·다음이 목록 순서로 움직이며, 브레드크럼으로 돌아오면 그 행에 초점', async () => {
    const user = userEvent.setup();
    const { router } = renderDev('/dev/list/opportunities');
    await waitFor(() => expect(document.querySelector('tr[data-row-id] a.c-rowlink')).toBeTruthy());
    const firstId = document.querySelector<HTMLElement>('tr[data-row-id]')!.dataset.rowId!;
    await user.click(document.querySelector('tr[data-row-id] a.c-rowlink')!);
    await waitFor(() => expect(document.querySelector('.c-rh-title h2')).toBeTruthy());
    expect(router.state.location.pathname).toBe(`/dev/list/opportunities/${firstId}`);
    await waitFor(() => expect(document.querySelector('.c-recnav b')!.textContent).toBe('1'));
    const next = screen.getByRole('link', { name: /^다음 영업기회: / });
    await user.click(next);
    await waitFor(() => expect(document.querySelector('.c-recnav b')!.textContent).toBe('2'));
    await waitFor(() => expect(document.querySelector('.c-rh-title h2')).toBeTruthy());
    await user.click(within(screen.getByRole('navigation', { name: '위치' })).getByRole('link', { name: '영업기회' }));
    await waitFor(() => expect(document.querySelector('tr[data-row-id]')).toBeTruthy());
    const secondId = router.state.location.hash.replace('#r=', '');
    await waitFor(() => expect((document.activeElement as HTMLElement).closest('tr')?.dataset.rowId).toBe(secondId));
  });
});
