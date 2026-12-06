// @vitest-environment jsdom
/**
 * 활동·Task 결합 — 레코드 상세(고객사·Lead·영업기회)의 `열린 Task` 관련 패널, `전체 보기` 연결 필터, 종결 대상에서의 `＋ Task`·활동 기록, 서로의 건수 갱신.
 * 응답은 계약 기준 가짜 응답 계층(활동 + Task, 고정 시각) — **실서버 대조는 live 시험이 한다**.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OpenTasksPanel, allTasksHref, taskBlockReason } from '../src/task/OpenTasksPanel';
import { MANAGER, newServer, renderActivity, renderPiece, setupDom, timelineLoaded, type Base } from './helpers/activityEnv';
import { PERM } from '../src/auth/user';
import { FAKE_USERS } from '../src/auth/fakeUsers';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const panel = () => document.querySelector<HTMLElement>('[data-section="r-tasks"]')!;
const rows = () => [...panel().querySelectorAll<HTMLElement>('.c-task .c-tasklink')].map((b) => b.textContent);
const count = () => panel().querySelector('.p-count')?.textContent;
const addBtn = () => within(panel()).getByRole('button', { name: '＋ Task' });
const REP_NO_TASK_READ = { ...FAKE_USERS.SALES_REP, id: 'u-eunsol', name: '지은솔', permissions: FAKE_USERS.SALES_REP.permissions.filter((p) => p !== PERM.taskRead) };
const REP_NO_TASK_CREATE = { ...FAKE_USERS.SALES_REP, id: 'u-eunsol', name: '지은솔', permissions: FAKE_USERS.SALES_REP.permissions.filter((p) => p !== PERM.taskCreate) };

/** 서랍은 불러오는 동안과 뒤의 틀이 다른 요소라 매번 다시 찾는다 */
const drawerBtn = (name: string) => waitFor(() => within(document.querySelector<HTMLElement>('.c-drawer')!).getByRole('button', { name }));

async function open(path: string, base: Base, opts: Parameters<typeof renderActivity>[1] = {}) {
  const env = renderActivity(path, { base, ...opts });
  await waitFor(() => expect(document.querySelector('[data-section="r-tasks"]')).toBeTruthy());
  await waitFor(() => expect(panel().getAttribute('data-section')).toBe('r-tasks'));
  await waitFor(() => expect(document.querySelector('[data-state-region="record-open-tasks"]:not([data-state="loading"])')).toBeTruthy());
  return env;
}

describe('보조 함수', () => {
  it('막는 사유는 한 함수: 종결(Lead·영업기회)과 보관 고객', () => {
    expect(taskBlockReason({ kind: 'lead', id: 'l', label: 'x', status: 'QUALIFIED' })).toBeNull();
    expect(taskBlockReason({ kind: 'lead', id: 'l', label: 'x', status: 'CONVERTED' })).toContain('종결된 대상에는 새 Task를 만들 수 없습니다.');
    expect(taskBlockReason({ kind: 'lead', id: 'l', label: 'x', status: 'DISQUALIFIED' })).toContain('부적격');
    expect(taskBlockReason({ kind: 'opportunity', id: 'o', label: 'x', status: 'WON' })).toContain('성공');
    expect(taskBlockReason({ kind: 'opportunity', id: 'o', label: 'x', status: 'LOST' })).toContain('실패');
    expect(taskBlockReason({ kind: 'account', id: 'a', label: 'x', accountArchived: true })).toBe('보관된 고객입니다.');
    expect(taskBlockReason({ kind: 'opportunity', id: 'o', label: 'x', status: 'OPEN', availableActions: [{ enabled: false, reasonCode: 'ACCOUNT_ARCHIVED' }] })).toBe('보관된 고객입니다.');
  });
  it('전체 보기 주소: 그 레코드의 연결 필터, 전체 범위는 권한이 있을 때만', () => {
    expect(allTasksHref({ kind: 'opportunity', id: 'op-1' }, false)).toBe('/tasks?opportunity=op-1');
    expect(allTasksHref({ kind: 'account', id: 'a-1' }, true)).toBe('/tasks?scope=all&account=a-1');
  });
});

describe('열린 Task 패널 — 영업기회 상세', () => {
  it('건수(relatedCounts.openTasks)·기한 순 목록·지남 칩(서버 값)·전체 보기', async () => {
    await open('/opportunities/op-0412', 'opportunity');
    expect(count()).toBe('1');
    expect(rows()).toEqual(['견적 회신 확인']);
    expect(panel().querySelector('.c-task')!.textContent).toContain('기한 2026-11-27');
    expect(panel().querySelector('.c-task')!.textContent).toContain('지연'); // 서버 isOverdue
    expect(within(panel()).getByRole('link', { name: '전체 보기' }).getAttribute('href')).toBe('/tasks?opportunity=op-0412');
  });

  it('영업 관리자의 전체 보기는 범위 전체', async () => {
    await open('/opportunities/op-0412', 'opportunity', { user: MANAGER });
    expect(within(panel()).getByRole('link', { name: '전체 보기' }).getAttribute('href')).toBe('/tasks?scope=all&opportunity=op-0412');
  });

  it('최대 5건만, 기한 오름차순. 건수는 전체 열린 Task 수', async () => {
    const server = newServer({ base: 'opportunity' });
    const base = server.taskServer.tasks[0]!;
    for (let i = 0; i < 6; i += 1) {
      server.taskServer.tasks.push({ ...base, id: `t-x${i}`, title: `추가 ${i}`, dueDate: `2026-12-0${i + 1}`, dueAt: `2026-12-0${i + 1}T15:00:00Z`, isOverdue: false, dueBucket: 'LATER' });
    }
    await open('/opportunities/op-0412', 'opportunity', { server });
    expect(rows()).toHaveLength(5);
    expect(rows()[0]).toBe('견적 회신 확인'); // 가장 이른 기한
    expect(count()).toBe('7');
  });

  it('Task가 없으면 `예정된 Task가 없습니다.`', async () => {
    const server = newServer({ base: 'opportunity' });
    server.taskServer.tasks.length = 0;
    await open('/opportunities/op-0412', 'opportunity', { server });
    expect(panel().textContent).toContain('예정된 Task가 없습니다.');
    expect(count()).toBe('0');
  });

  it('항목 제목 = Task 서랍', async () => {
    const u = user();
    await open('/opportunities/op-0412', 'opportunity');
    await u.click(within(panel()).getByRole('button', { name: '견적 회신 확인' }));
    await drawerBtn('완료 처리');
    expect(document.querySelector('.c-drawer')!.textContent).toContain('견적 회신 확인');
  });

  it('＋ Task: 그 영업기회가 연결로 채워진 등록 폼 → POST opportunityId, 패널 건수·목록 갱신, 토스트', async () => {
    const u = user();
    const env = await open('/opportunities/op-0412', 'opportunity');
    await u.click(addBtn());
    const d = await screen.findByRole('dialog', { name: 'Task를 등록합니다.' });
    expect((within(d).getByRole('combobox', { name: /연결할 영업기회/ }) as HTMLInputElement).value).toBe('라인 증설'); // 연결이 미리 채워진다
    await u.type(within(d).getByLabelText('제목'), '제안서 보내기');
    fireEvent.change(within(d).getByLabelText('기한'), { target: { value: '2026-12-04' } });
    await u.click(within(d).getByRole('button', { name: '등록' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const post = env.server.taskServer.tasks.at(-1)!;
    expect(post.title).toBe('제안서 보내기');
    expect(post.opportunity?.id).toBe('op-0412');
    await waitFor(() => expect(count()).toBe('2'));
    expect(rows()).toContain('제안서 보내기');
    expect(screen.getByText("'제안서 보내기' Task를 등록했습니다.")).toBeTruthy();
    await waitFor(() => expect((document.activeElement as HTMLElement).getAttribute('data-focus-key')).toBe('act-add-task'));
  });

  it('권한: task.read가 없으면 패널이 없고, task.create가 없으면 ＋ Task가 없다', async () => {
    renderActivity('/opportunities/op-0412', { base: 'opportunity', user: REP_NO_TASK_READ });
    await screen.findByRole('heading', { level: 2, name: '라인 증설' });
    expect(document.querySelector('[data-section="r-tasks"]')).toBeNull();
    cleanup();
    await open('/opportunities/op-0412', 'opportunity', { user: REP_NO_TASK_CREATE });
    expect(within(panel()).queryByRole('button', { name: '＋ Task' })).toBeNull();
    expect(rows()).toHaveLength(1);
  });
});

describe('종결 대상 — Task 등록은 막고 활동 기록은 된다', () => {
  const CASES: { name: string; base: Base; path: string; heading: string; reason: string }[] = [
    { name: '전환 완료 Lead', base: 'lead', path: '/leads/l-0235', heading: '우진어패럴', reason: '종결된 대상에는 새 Task를 만들 수 없습니다. (전환 완료)' },
    { name: '부적격 Lead', base: 'lead', path: '/leads/l-0234', heading: '남산정밀', reason: '종결된 대상에는 새 Task를 만들 수 없습니다. (부적격)' },
    { name: '성공 영업기회', base: 'opportunity', path: '/opportunities/op-0420', heading: '성공한 건', reason: '종결된 대상에는 새 Task를 만들 수 없습니다. (성공)' },
    { name: '실패 영업기회', base: 'opportunity', path: '/opportunities/op-0421', heading: '실패한 건', reason: '종결된 대상에는 새 Task를 만들 수 없습니다. (실패)' },
  ];

  it.each(CASES)('$name: ＋ Task 비활성 + 사유(누르면 아무 일 없음), ＋ 활동 기록은 활성', async (c) => {
    const u = user();
    await open(c.path, c.base);
    const add = addBtn();
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(panel().querySelector('[data-slot="add-blocked"]')!.textContent).toBe(c.reason);
    expect(add.getAttribute('aria-describedby')).toBe('open-tasks-reason');
    await u.click(add);
    expect(screen.queryByRole('dialog')).toBeNull();
    // 활동은 같은 화면에서 기록할 수 있다
    await u.click(screen.getByRole('tab', { name: /활동/ }));
    await timelineLoaded();
    expect(screen.getByRole('button', { name: '＋ 활동 기록' }).getAttribute('aria-disabled')).toBeNull();
  });

  it('이미 있는 Task는 종결 대상에서도 서랍에서 완료·Task 취소를 할 수 있다', async () => {
    const u = user();
    const server = newServer({ base: 'opportunity' });
    const t = { ...server.taskServer.tasks[0]!, id: 't-closed-opp', title: '종결 기회의 Task', opportunity: { id: 'op-0421', name: '실패한 건', opportunityNumber: 'OP-0421' } };
    server.taskServer.tasks.push(t);
    await open('/opportunities/op-0421', 'opportunity', { server });
    expect(rows()).toEqual(['종결 기회의 Task']);
    await u.click(within(panel()).getByRole('button', { name: '종결 기회의 Task' }));
    expect((await drawerBtn('완료 처리')).getAttribute('aria-disabled')).toBeNull();
    expect((await drawerBtn('Task 취소')).getAttribute('aria-disabled')).toBeNull();
  });

  it('보관 고객: ＋ Task 비활성 + 보관된 고객입니다.', async () => {
    await open('/accounts/a-0200', 'customer');
    expect(addBtn().getAttribute('aria-disabled')).toBe('true');
    expect(panel().querySelector('[data-slot="add-blocked"]')!.textContent).toBe('보관된 고객입니다.');
  });
});

describe('고객사·Lead 상세, 담당자 상세', () => {
  it('고객사 상세: 패널 건수·목록(accountId 필터)과 전체 보기 / 진행 중 Lead는 ＋ Task 활성', async () => {
    const server = newServer({ base: 'customer' });
    server.taskServer.tasks.push({ ...server.taskServer.tasks[0]!, id: 't-acc', title: '세림 방문 준비', opportunity: null, account: { id: 'a-0031', name: '세림전자', accountNumber: 'A-0031' } });
    await open('/accounts/a-0031', 'customer', { server });
    expect(count()).toBe('1');
    expect(rows()).toEqual(['세림 방문 준비']);
    expect(within(panel()).getByRole('link', { name: '전체 보기' }).getAttribute('href')).toBe('/tasks?account=a-0031');
    expect(addBtn().getAttribute('aria-disabled')).toBeNull();
    cleanup();
    await open('/leads/l-0231', 'lead');
    expect(addBtn().getAttribute('aria-disabled')).toBeNull();
    expect(within(panel()).getByRole('link', { name: '전체 보기' }).getAttribute('href')).toBe('/tasks?lead=l-0231');
  });

  it('담당자 상세에는 열린 Task 묶음이 없다(계약에 Task 연결이 없다)', async () => {
    renderActivity('/contacts/c-0001', { base: 'customer' });
    await screen.findByRole('heading', { level: 2, name: '김서연' });
    expect(document.querySelector('[data-section="r-tasks"]')).toBeNull();
  });
});

describe('전체 보기 → Task 목록의 연결 필터', () => {
  it('링크를 누르면 /tasks에 연결 필터가 걸려 서버 필터로 가고, 필터 해제로 풀린다', async () => {
    const u = user();
    const env = await open('/opportunities/op-0412', 'opportunity');
    await u.click(within(panel()).getByRole('link', { name: '전체 보기' }));
    await waitFor(() => expect(env.router.state.location.pathname).toBe('/tasks'));
    await waitFor(() => expect(document.querySelector('[data-slot="record-filter"]')).toBeTruthy());
    expect(document.querySelector('[data-slot="record-filter"]')!.textContent).toContain('영업기회의 Task만 보는 중');
    await waitFor(() => expect(env.server.taskServer.log.some((r) => r.query.get('opportunityId') === 'op-0412')).toBe(true));
    await waitFor(() => expect(document.querySelectorAll('tr[data-row-id]')).toHaveLength(1));
    await u.click(screen.getByRole('button', { name: '필터 해제' }));
    await waitFor(() => expect(document.querySelector('[data-slot="record-filter"]')).toBeNull());
    await waitFor(() => expect(document.querySelectorAll('tr[data-row-id]').length).toBeGreaterThan(1));
  });
});

describe('서로의 건수 갱신', () => {
  it('활동을 기록하면 탭 건수, Task를 완료하면 패널 건수가 갱신된다(서로 다른 쪽은 그대로)', async () => {
    const u = user();
    await open('/opportunities/op-0412', 'opportunity');
    await screen.findByRole('tab', { name: '활동 4' });
    await u.click(screen.getByRole('tab', { name: '활동 4' }));
    await timelineLoaded();
    await u.click(screen.getByRole('button', { name: '＋ 활동 기록' }));
    const d = await screen.findByRole('dialog', { name: '활동을 기록합니다.' });
    await u.click(within(d).getByLabelText(/제목/));
    await u.paste('건수 확인');
    await u.click(within(d).getByRole('button', { name: '기록' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: '활동 5' })).toBeTruthy());
    expect(count()).toBe('1'); // Task 건수는 그대로

    await u.click(within(panel()).getByRole('button', { name: '견적 회신 확인' }));
    await u.click(await drawerBtn('완료 처리'));
    const dlg = await screen.findByRole('dialog', { name: /완료 처리합니다/ });
    await u.click(within(dlg).getByRole('button', { name: '완료 처리' }));
    await waitFor(() => expect(count()).toBe('0'));
    expect(screen.getByRole('tab', { name: '활동 5' })).toBeTruthy(); // 활동 건수는 그대로
  });
});

describe('Task 취소 버튼 이름', () => {
  it('서랍 푸터·확인 창 모두 `Task 취소`(창 닫기 `취소`와 구분)', async () => {
    const u = user();
    await open('/opportunities/op-0412', 'opportunity');
    await u.click(within(panel()).getByRole('button', { name: '견적 회신 확인' }));
    await u.click(await drawerBtn('Task 취소'));
    const dlg = await screen.findByRole('dialog', { name: /Task를 취소합니다/ });
    expect(within(dlg).getByRole('button', { name: '취소' })).toBeTruthy(); // 창 닫기
    expect(within(dlg).getByRole('button', { name: 'Task 취소' })).toBeTruthy(); // 확인
  });
});


describe('개발 모드(StrictMode)에서도 미리 채운 연결이 남는다', () => {
  it('고객사 패널의 ＋ Task → 연결할 고객사가 채워져 있다(이중 실행 효과가 지우지 않는다)', async () => {
    const u = user();
    renderPiece(
      <StrictMode>
        <OpenTasksPanel target={{ kind: 'account', id: 'a-0031', label: '세림전자' }} />
      </StrictMode>,
    );
    await waitFor(() => expect(document.querySelector('[data-state-region="record-open-tasks"]:not([data-state="loading"])')).toBeTruthy());
    await u.click(within(panel()).getByRole('button', { name: '＋ Task' }));
    const d = await screen.findByRole('dialog', { name: 'Task를 등록합니다.' });
    expect((within(d).getByRole('combobox', { name: /연결할 고객사/ }) as HTMLInputElement).value).toBe('세림전자');
  });
});

describe('서랍에서 완료·취소해 항목이 패널에서 사라질 때의 초점(공통 경로, 시간 지연 없음)', () => {
  async function completeFirst(server: ReturnType<typeof newServer>) {
    const u = user();
    await open('/opportunities/op-0412', 'opportunity', { server });
    await u.click(within(panel()).getByRole('button', { name: '견적 회신 확인' }));
    await u.click(await drawerBtn('완료 처리'));
    const dlg = await screen.findByRole('dialog', { name: /완료 처리합니다/ });
    await u.click(within(dlg).getByRole('button', { name: '완료 처리' }));
    await waitFor(() => expect(document.querySelector('.c-drawer [data-action="follow-up"]')).toBeTruthy()); // 종결 표시
    await u.keyboard('{Escape}'); // 서랍을 닫는다 — 이때부터 패널의 규칙
    return u;
  }
  it('다음 항목이 있으면 다음 항목의 제목으로', async () => {
    const server = newServer({ base: 'opportunity' });
    server.taskServer.tasks.push({ ...server.taskServer.tasks[0]!, id: 't-next', title: '두 번째 Task', dueDate: '2099-01-01', dueAt: '2099-01-01T15:00:00Z', isOverdue: false, dueBucket: 'LATER' });
    await completeFirst(server);
    await waitFor(() => expect(rows()).toEqual(['두 번째 Task']));
    await waitFor(() => expect((document.activeElement as HTMLElement).getAttribute('data-focus-key')).toBe('open-task-t-next'));
  });
  it('다음 항목이 없으면 패널의 ＋ Task로', async () => {
    await completeFirst(newServer({ base: 'opportunity' }));
    await waitFor(() => expect(rows()).toEqual([]));
    await waitFor(() => expect((document.activeElement as HTMLElement).getAttribute('data-focus-key')).toBe('act-add-task'));
  });
  it('서랍 안에서는: 완료 뒤 초점이 후속 Task 만들기로(다음에 할 수 있는 행위), 비활성 버튼에는 두지 않는다', async () => {
    const u = user();
    await open('/opportunities/op-0412', 'opportunity');
    await u.click(within(panel()).getByRole('button', { name: '견적 회신 확인' }));
    await u.click(await drawerBtn('Task 취소'));
    const dlg = await screen.findByRole('dialog', { name: /Task를 취소합니다/ });
    await u.type(within(dlg).getByLabelText('취소 사유'), '중단');
    await u.click(within(dlg).getByRole('button', { name: 'Task 취소' }));
    await waitFor(() => expect((document.activeElement as HTMLElement).getAttribute('data-action')).toBe('follow-up'));
    expect(document.activeElement!.getAttribute('aria-disabled')).toBeNull();
  });
});
