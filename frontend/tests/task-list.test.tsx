// @vitest-environment jsdom
/**
 * V4-FE-b Task 목록 — 범위·상태·기한 묶음 ↔ URL, 지연·오늘 표시(서버 값 기준), 날짜만/시각 표시, 완료(목록의 체크), 권한별 노출.
 * 응답은 계약(de45e33) 기준 가짜 응답 계층(고정 시각) — **실서버 대조 아님**. 현재 날짜에 의존하지 않는다.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeTaskServer } from '../src/dev/task/fakeTaskServer';
import { DUE_OPTIONS, formatDue, makeTaskList, taskLinks, zonedLocalToIso, isoToZonedLocal } from '../src/task/tasks';
import { defaultListState } from '../src/list/listState';
import { taskListState } from '../src/task/tasks';
import { MANAGER, READER, gets, posts, region, renderTasks, rowIds, rowsLoaded, setupDom } from './helpers/taskEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const search = (env: { router: { state: { location: { search: string } } } }) => env.router.state.location.search;
const lastList = (server: ReturnType<typeof createFakeTaskServer>) => gets(server, /^\/tasks$/).at(-1)!;
const headers = () => [...document.querySelectorAll('th')].map((th) => th.textContent?.replace(/[↑↓↕]/g, '').trim());
const row = (id: string) => document.querySelector<HTMLElement>(`tr[data-row-id="${id}"]`)!;

describe('도메인 도우미', () => {
  it('목록 정의: 내 것이면 ownerUserId, 전체(권한 있을 때)는 생략, 기한 묶음은 열린 Task에서만', () => {
    const base = defaultListState(taskListState);
    const mine = makeTaskList('me', false).toParams(base);
    expect(mine.filters).toEqual({ status: 'OPEN', ownerUserId: 'me' });
    const allDenied = makeTaskList('me', false).toParams({ ...base, filters: { ...base.filters, scope: 'all' } });
    expect(allDenied.filters).toMatchObject({ ownerUserId: 'me' }); // 권한이 없으면 URL이 all이어도 내 것
    const all = makeTaskList('me', true).toParams({ ...base, filters: { ...base.filters, scope: 'all', due: 'overdue' } });
    expect(all.filters).toEqual({ status: 'OPEN', dueBucket: 'OVERDUE' });
    const done = makeTaskList('me', true).toParams({ ...base, filters: { ...base.filters, scope: 'all', status: 'done', due: 'overdue' } });
    expect(done.filters).toEqual({ status: 'DONE' }); // 완료에서는 기한 묶음을 보내지 않는다
    expect(DUE_OPTIONS.map((o) => o.label)).toEqual(['전체', '지연', '오늘', '이번 주', '이후']);
  });

  it('기한 표기·시각 변환은 기업 시간대(KST) 기준 — 날짜만이면 날짜, 시각이 있으면 날짜 시:분', () => {
    expect(formatDue({ dueAt: '2026-11-27T15:00:00Z', dueDate: '2026-11-27', dueDateOnly: true })).toBe('2026-11-27');
    expect(formatDue({ dueAt: '2026-11-28T05:30:00Z', dueDate: null, dueDateOnly: false })).toBe('2026-11-28 14:30');
    expect(zonedLocalToIso('2026-12-01T14:30')).toBe('2026-12-01T05:30:00.000Z');
    expect(isoToZonedLocal('2026-12-01T05:30:00.000Z')).toBe('2026-12-01T14:30');
    expect(zonedLocalToIso('2026-12-01T00:00', 'UTC')).toBe('2026-12-01T00:00:00.000Z');
  });

  it('연결 링크: 영업기회 · Lead · 고객사 순', () => {
    const links = taskLinks({ opportunity: { id: 'o', name: '기회', opportunityNumber: 'O' }, lead: null, account: { id: 'a', accountNumber: 'A', name: '고객' } });
    expect(links.map((l) => [l.kind, l.to])).toEqual([
      ['opportunity', '/opportunities/o'],
      ['account', '/accounts/a'],
    ]);
  });
});

describe('목록', () => {
  it('내 할 일·열림이 기본 — 기한 오름차순(서버 정렬), 열 구성, 건수, 요청 조건', async () => {
    const env = renderTasks('/tasks');
    await rowsLoaded();
    expect(rowIds()).toEqual(['t-1', 't-2', 't-4']);
    expect(headers()).toEqual(['완료', '제목', '기한', '연결', '담당', '상태']);
    expect(document.querySelector('[data-slot="count"]')?.textContent).toBe('3건');
    const q = lastList(env.server).query;
    expect(q.getAll('status')).toEqual(['OPEN']);
    expect(q.get('ownerUserId')).toBe('u-eunsol');
    expect(q.get('sort')).toBe('dueAt');
    expect(q.get('dueBucket')).toBeNull();
    expect(document.querySelector('[data-filter="scope"]')).toBeNull(); // 영업 담당자는 내 것뿐이라 범위 선택이 없다
    expect(screen.getByRole('radio', { name: '열림' }).getAttribute('aria-checked')).toBe('true');
    expect(region('task-list')).toBeTruthy();
  });

  it('지연·오늘 표시는 서버 값 기준 — 지연은 `⚠ 지남`(글자), 오늘은 `오늘`, 이번 주·이후는 칩 없음 / 날짜만·시각 표시', async () => {
    renderTasks('/tasks');
    await rowsLoaded();
    expect(row('t-1').querySelector('[data-slot="due"]')?.textContent).toContain('2026-11-27');
    expect(row('t-1').querySelector('[data-chip="overdue"]')?.textContent).toContain('지남');
    expect(row('t-2').querySelector('[data-slot="due"]')?.textContent).toContain('2026-11-28 14:30');
    expect(row('t-2').querySelector('[data-chip="today"]')?.textContent).toBe('오늘');
    expect(row('t-2').querySelector('[data-chip="overdue"]')).toBeNull();
    expect(row('t-4').querySelector('[data-slot="due"]')?.textContent?.trim()).toBe('2026-12-10');
    expect(row('t-4').querySelector('[data-chip="overdue"], [data-chip="today"]')).toBeNull();
  });

  it('서버가 지연이라고 하지 않으면 날짜가 지났어도 지남 표시를 하지 않는다(화면이 다시 계산하지 않음)', async () => {
    const server = createFakeTaskServer();
    server.tasks.find((t) => t.id === 't-4')!.isOverdue = true;
    server.tasks.find((t) => t.id === 't-4')!.dueBucket = 'OVERDUE';
    server.tasks.find((t) => t.id === 't-1')!.isOverdue = false;
    server.tasks.find((t) => t.id === 't-1')!.dueBucket = 'LATER';
    renderTasks('/tasks', { server });
    await rowsLoaded();
    expect(row('t-4').querySelector('[data-chip="overdue"]')).toBeTruthy();
    expect(row('t-1').querySelector('[data-chip="overdue"], [data-chip="today"]')).toBeNull();
  });

  it('상태 `완료` → URL·요청 status=DONE, 기한 묶음 줄이 사라지고, 완료 행은 체크 대신 완료 표시 · `취소` → 취소 표시', async () => {
    const u = user();
    const env = renderTasks('/tasks');
    await rowsLoaded();
    expect(document.querySelector('[data-filter="due"]')).toBeTruthy();
    await u.click(screen.getByRole('radio', { name: '완료' }));
    await waitFor(() => expect(rowIds()).toEqual(['t-5']));
    expect(search(env)).toBe('?status=done');
    expect(lastList(env.server).query.getAll('status')).toEqual(['DONE']);
    expect(document.querySelector('[data-filter="due"]')).toBeNull();
    expect(within(row('t-5')).getByRole('img', { name: '완료됨' })).toBeTruthy();
    expect(row('t-5').querySelector('[data-chip="overdue"], [data-chip="today"]')).toBeNull();
    await u.click(screen.getByRole('radio', { name: '취소' }));
    await waitFor(() => expect(rowIds()).toEqual(['t-6']));
    expect(within(row('t-6')).getByRole('img', { name: '취소됨' })).toBeTruthy();
  });

  it('기한 묶음 `지연` → 서버 dueBucket=OVERDUE, URL ?due=overdue · 상태를 바꾸면 묶음은 풀린다', async () => {
    const u = user();
    const env = renderTasks('/tasks');
    await rowsLoaded();
    await u.click(screen.getByRole('radio', { name: '지연' }));
    await waitFor(() => expect(rowIds()).toEqual(['t-1']));
    expect(search(env)).toBe('?due=overdue');
    expect(lastList(env.server).query.get('dueBucket')).toBe('OVERDUE');
    await u.click(screen.getByRole('radio', { name: '오늘' }));
    await waitFor(() => expect(rowIds()).toEqual(['t-2']));
    expect(search(env)).toBe('?due=today');
    await u.click(screen.getByRole('radio', { name: '완료' }));
    await waitFor(() => expect(rowIds()).toEqual(['t-5']));
    expect(search(env)).toBe('?status=done');
  });

  it('조건은 URL에서 복원된다(새로고침) · 검색어는 q', async () => {
    const u = user();
    const env = renderTasks('/tasks?scope=all&due=week&q=방문', { role: 'manager', user: MANAGER });
    await rowsLoaded();
    expect(rowIds()).toEqual(['t-3']);
    expect(screen.getByRole('radio', { name: '이번 주' }).getAttribute('aria-checked')).toBe('true');
    expect((screen.getByLabelText('Task 검색') as HTMLInputElement).value).toBe('방문');
    await u.clear(screen.getByLabelText('Task 검색'));
    await u.type(screen.getByLabelText('Task 검색'), '계약{Enter}');
    await waitFor(() => expect(search(env)).toBe('?scope=all&due=week&q=%EA%B3%84%EC%95%BD'));
    await waitFor(() => expect(region('task-list')?.getAttribute('data-state')).toBe('no-results'));
  });

  it('범위: 영업 담당자에게는 `전체`가 없고(내 것만), 영업 관리자는 `전체` → ownerUserId 없이 모든 담당자 Task', async () => {
    const u = user();
    renderTasks('/tasks');
    await rowsLoaded();
    expect(document.querySelector('[data-filter="scope"]')).toBeNull();
    cleanup();
    const env = renderTasks('/tasks', { role: 'manager', user: MANAGER });
    await waitFor(() => expect(region('task-list')?.getAttribute('data-state')).toBe('empty'));
    await u.click(within(document.querySelector<HTMLElement>('[data-filter="scope"]')!).getByRole('radio', { name: '전체' }));
    await waitFor(() => expect(rowIds()).toEqual(['t-1', 't-2', 't-3', 't-4']));
    expect(search(env)).toBe('?scope=all');
    expect(lastList(env.server).query.get('ownerUserId')).toBeNull();
  });

  it('빈 상태 문구: 내 할 일이 없으면 `등록된 Task가 없습니다.`', async () => {
    renderTasks('/tasks', { role: 'manager', user: MANAGER });
    await waitFor(() => expect(region('task-list')?.getAttribute('data-state')).toBe('empty'));
    expect(region('task-list')?.textContent).toContain('등록된 Task가 없습니다.');
  });

  it('목록 오류는 오류 영역 + 다시 시도', async () => {
    const server = createFakeTaskServer();
    server.failNext({ match: /^GET \/tasks\?/, status: 500, code: 'INTERNAL_ERROR' });
    const u = user();
    renderTasks('/tasks', { server });
    await waitFor(() => expect(region('task-list')?.getAttribute('data-state')).toBe('error'));
    await u.click(within(region('task-list')!).getByRole('button', { name: /다시 시도/ }));
    await rowsLoaded();
    expect(rowIds()).toEqual(['t-1', 't-2', 't-4']);
  });

  it('연결 열: 권한 범위 안의 대상은 링크, 권한이 없으면 글자만', async () => {
    renderTasks('/tasks');
    await rowsLoaded();
    const links = [...row('t-1').querySelectorAll('a.p-link')].map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links).toEqual([
      ['라인 증설', '/opportunities/op-0412'],
      ['세림전자', '/accounts/ac-1'],
    ]);
    cleanup();
    renderTasks('/tasks', { user: READER });
    await rowsLoaded();
    expect(row('t-1').querySelectorAll('a.p-link').length).toBe(0);
    expect(row('t-1').textContent).toContain('라인 증설');
  });

  it('권한별 노출: 등록·완료 권한이 없으면 `＋ 신규 Task`가 없고 완료 체크는 비활성(사유 안내)', async () => {
    renderTasks('/tasks');
    await rowsLoaded();
    expect(screen.getByRole('button', { name: '＋ 신규 Task' })).toBeTruthy();
    cleanup();
    renderTasks('/tasks', { user: READER });
    await rowsLoaded();
    expect(screen.queryByRole('button', { name: '＋ 신규 Task' })).toBeNull();
    const check = screen.getByRole('button', { name: '완료 처리: 견적 회신 확인' });
    expect(check.getAttribute('aria-disabled')).toBe('true');
  });
});

describe('완료(목록의 체크)', () => {
  const check = (title: string) => screen.getByRole('button', { name: `완료 처리: ${title}` });

  it('체크 → 확인 창(되돌릴 수 없음 안내) → complete(If-Match = 목록 항목 version) → 행이 빠지고 토스트에 제목, 초점은 다음 행의 체크로', async () => {
    const u = user();
    const env = renderTasks('/tasks');
    await rowsLoaded();
    await u.click(check('견적 회신 확인'));
    const dlg = await screen.findByRole('dialog', { name: "'견적 회신 확인' Task를 완료 처리합니다." });
    expect(dlg.textContent).toContain('완료 후에는 다시 열 수 없습니다.');
    expect(dlg.textContent).not.toMatch(/되돌리기/);
    await u.click(within(dlg).getByRole('button', { name: '완료 처리' }));
    await waitFor(() => expect(rowIds()).toEqual(['t-2', 't-4']));
    const req = posts(env.server, /^\/tasks\/t-1\/actions\/complete$/)[0]!;
    expect(req.headers.get('If-Match')).toBe('"1"');
    expect(req.headers.get('Idempotency-Key')).toBeTruthy();
    expect(region('toast')?.textContent).toContain("'견적 회신 확인' Task를 완료 처리했습니다.");
    await waitFor(() => expect(document.activeElement).toBe(check('계약서 검토')));
  });

  it('`후속 Task 만들기`를 켜고 완료하면 같은 연결로 등록 폼(원본 참조) — 제출 본문에 reopenedFromTaskId·연결 id', async () => {
    const u = user();
    const env = renderTasks('/tasks');
    await rowsLoaded();
    await u.click(check('견적 회신 확인'));
    const dlg = await screen.findByRole('dialog', { name: /완료 처리합니다/ });
    await u.click(within(dlg).getByLabelText('후속 Task 만들기'));
    await u.click(within(dlg).getByRole('button', { name: '완료 처리' }));
    const form = await screen.findByRole('dialog', { name: '후속 Task를 등록합니다.' });
    expect(form.textContent).toContain('라인 증설');
    await u.click(within(form).getByLabelText('제목'));
    await u.paste('견적 재확인');
    const date = within(form).getByLabelText('기한') as HTMLInputElement;
    await u.type(date, '2026-12-03');
    await u.click(within(form).getByRole('button', { name: '등록' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const body = posts(env.server, /^\/tasks$/)[0]!.body as Record<string, unknown>;
    expect(body).toMatchObject({ title: '견적 재확인', dueDate: '2026-12-03', reopenedFromTaskId: 't-1', opportunityId: 'op-0412', accountId: 'ac-1' });
    expect(body).not.toHaveProperty('dueAt');
  });

  it('409 TASK_CLOSED(이미 종결) → 창이 닫히고 오류 토스트, 목록은 서버 값으로 다시 읽는다(원위치)', async () => {
    const u = user();
    const env = renderTasks('/tasks');
    await rowsLoaded();
    env.server.failNext({ match: /^POST \/tasks\/t-1\/actions\/complete/, status: 409, code: 'TASK_CLOSED', nextAction: 'CREATE_FOLLOW_UP' });
    await u.click(check('견적 회신 확인'));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '완료 처리' }));
    await waitFor(() => expect(region('toast')?.textContent).toContain('이미 완료되었거나 취소된 Task입니다.'));
    expect(region('toast')?.getAttribute('data-state')).toBe('error');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(rowIds()).toContain('t-1');
  });

  it('412 → 창 안 배너 + `최신 내용 불러오기` → 새 버전으로 다시 완료', async () => {
    const u = user();
    const env = renderTasks('/tasks');
    await rowsLoaded();
    env.server.concurrentEdit('t-1', { title: '견적 회신 확인(수정됨)' });
    await u.click(check('견적 회신 확인'));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '완료 처리' }));
    const dlg = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dlg).getByRole('alert')).toBeTruthy());
    expect(rowIds()).toContain('t-1'); // 원위치
    await u.click(within(dlg).getByRole('button', { name: '최신 내용 불러오기' }));
    await waitFor(() => expect(within(screen.getByRole('dialog')).queryByRole('alert')).toBeNull());
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: '완료 처리' }));
    await waitFor(() => expect(rowIds()).not.toContain('t-1'));
    const reqs = posts(env.server, /^\/tasks\/t-1\/actions\/complete$/);
    expect(reqs.map((r) => r.headers.get('If-Match'))).toEqual(['"1"', '"2"']);
  });

  it('403 → 창 안 배너, 목록은 그대로', async () => {
    const u = user();
    const env = renderTasks('/tasks');
    await rowsLoaded();
    env.server.failNext({ match: /^POST \/tasks\/t-2\/actions\/complete/, status: 403, code: 'FORBIDDEN' });
    await u.click(check('계약서 검토'));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '완료 처리' }));
    const dlg = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dlg).getByRole('alert')).toBeTruthy());
    await u.click(within(dlg).getByRole('button', { name: '취소' }));
    expect(rowIds()).toEqual(['t-1', 't-2', 't-4']);
  });
});

describe('연결 대상 필터(레코드 상세의 전체 보기)', () => {
  it('opportunity·lead·account 조건은 서버 필터 opportunityId·leadId·accountId로 간다', () => {
    const base = defaultListState(taskListState);
    const p = makeTaskList('me', false).toParams({ ...base, filters: { ...base.filters, opportunity: 'op-1', account: 'a-1' } });
    expect(p.filters).toEqual({ status: 'OPEN', ownerUserId: 'me', opportunityId: 'op-1', accountId: 'a-1' });
  });
});

describe('기한 묶음은 열린 Task에서만 보낸다(Backend 4a2ff3a: 열림이 아닌 status와 함께면 400 INVALID_FILTER)', () => {
  it('URL에 due=overdue가 남아 있어도 status=done이면 dueBucket을 보내지 않는다', async () => {
    const { server } = renderTasks('/tasks?status=done&due=overdue');
    await rowsLoaded();
    const reqs = gets(server, /^\/tasks$/);
    expect(reqs.length).toBeGreaterThan(0);
    for (const r of reqs) expect(r.query.has('dueBucket')).toBe(false);
    expect(reqs.at(-1)!.query.get('status')).toBe('DONE');
  });
  it('열림이면 보낸다', async () => {
    const { server } = renderTasks('/tasks?status=open&due=overdue');
    await rowsLoaded();
    expect(gets(server, /^\/tasks$/).at(-1)!.query.get('dueBucket')).toBe('OVERDUE');
  });
});
