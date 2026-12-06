// @vitest-environment jsdom
/**
 * V4-FE-b Task 상세 서랍 — 행 클릭 → 서랍(URL ?task=), availableActions 경우별, 완료·취소(사유 필수)·기한 변경·재배정, 종결 Task의 후속 만들기, 오류 처리.
 * 응답은 계약(de45e33) 기준 가짜 응답 계층(고정 시각) — **실서버 대조 아님**.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeTaskServer } from '../src/dev/task/fakeTaskServer';
import { MANAGER, READER, posts, patches, region, renderTasks, rowsLoaded, setupDom } from './helpers/taskEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const search = (env: { router: { state: { location: { search: string } } } }) => env.router.state.location.search;
const drawer = () => document.querySelector<HTMLElement>('.c-drawer')!;
const inDrawer = () => within(drawer());
async function openDrawer(entry: string, opts: Parameters<typeof renderTasks>[1] = {}) {
  const env = renderTasks(entry, opts);
  await waitFor(() => expect(drawer()).toBeTruthy());
  await waitFor(() => expect(drawer().querySelector('[data-slot="due"]')).toBeTruthy());
  return env;
}
const btn = (name: string | RegExp) => inDrawer().getByRole('button', { name }) as HTMLButtonElement;

describe('서랍 열기', () => {
  it('행의 제목을 누르면 서랍이 열리고(URL ?task=) 목록 조건은 그대로, 본문에 필드가 보인다', async () => {
    const u = user();
    const env = renderTasks('/tasks?q=견적');
    await rowsLoaded();
    await u.click(screen.getByRole('link', { name: '견적 회신 확인' }));
    await waitFor(() => expect(drawer()).toBeTruthy());
    expect(search(env)).toBe('?q=%EA%B2%AC%EC%A0%81&task=t-1');
    expect(drawer().getAttribute('aria-modal')).toBe('true');
    await waitFor(() => expect(drawer().querySelector('[data-slot="due"]')).toBeTruthy());
    expect(inDrawer().getByRole('heading', { name: '견적 회신 확인' })).toBeTruthy();
    expect(drawer().querySelector('[data-slot="due"]')?.textContent).toBe('2026-11-27');
    expect(drawer().querySelector('[data-chip="overdue"]')?.textContent).toContain('지남');
    expect(drawer().querySelector('[data-slot="owner"]')?.textContent).toBe('지은솔');
    expect(drawer().querySelector('[data-slot="links"]')?.textContent).toContain('라인 증설');
    expect(drawer().querySelector('[data-slot="description"]')?.textContent).toBe('한빛정밀 견적 회신 확인');
    expect(region('task-detail')).toBeTruthy();
  });

  it('행 빈 곳을 눌러도 열리고, Esc·✕로 닫으면 목록 조건만 남고 초점은 그 행의 링크로 돌아간다', async () => {
    const u = user();
    const env = renderTasks('/tasks');
    await rowsLoaded();
    await u.click(document.querySelector('tr[data-row-id="t-2"] td:nth-child(3)')!);
    await waitFor(() => expect(drawer()).toBeTruthy());
    expect(search(env)).toBe('?task=t-2');
    await u.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('.c-drawer')).toBeNull());
    expect(search(env)).toBe('');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('link', { name: '계약서 검토' })));
  });

  it('주소로 직접 연 서랍(?task=)도 열리고, 없는 Task는 안내', async () => {
    await openDrawer('/tasks?task=t-2');
    expect(drawer().querySelector('[data-chip="today"]')).toBeTruthy();
    expect(drawer().querySelector('[data-slot="due"]')?.textContent).toBe('2026-11-28 14:30');
    cleanup();
    renderTasks('/tasks?task=nope');
    await waitFor(() => expect(inDrawer().getByText('Task를 찾을 수 없습니다.')).toBeTruthy());
  });
});

describe('availableActions 경우별 버튼', () => {
  it('열린 Task(영업 담당자): 완료 처리 · 기한 변경 · 취소 · ⋯(수정) — 재배정은 없다', async () => {
    const u = user();
    await openDrawer('/tasks?task=t-1');
    expect(btn('완료 처리').getAttribute('aria-disabled')).toBeNull();
    expect(btn('기한 변경')).toBeTruthy();
    expect(btn('Task 취소')).toBeTruthy();
    await u.click(btn('더보기'));
    expect(screen.getByRole('menuitem', { name: /수정/ })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /재배정/ })).toBeNull();
  });

  it('영업 관리자: ⋯에 재배정이 있다', async () => {
    const u = user();
    await openDrawer('/tasks?scope=all&task=t-3', { role: 'manager', user: MANAGER });
    await u.click(btn('더보기'));
    expect(screen.getByRole('menuitem', { name: /재배정/ })).toBeTruthy();
  });

  it('완료된 Task: 모든 행위가 비활성 + 사유, 완료 시각, `후속 Task 만들기`', async () => {
    await openDrawer('/tasks?status=done&task=t-5');
    for (const name of ['완료 처리', '기한 변경', 'Task 취소']) {
      expect(btn(name).getAttribute('aria-disabled')).toBe('true');
      expect(btn(name).getAttribute('title')).toContain('이미 완료되었거나 취소된 Task');
    }
    expect(drawer().querySelector('[data-slot="completed-at"]')?.textContent).toBe('2026-11-21 12:00');
    expect(btn('후속 Task 만들기')).toBeTruthy();
    expect(drawer().querySelector('[data-chip="overdue"], [data-chip="today"]')).toBeNull();
  });

  it('취소된 Task: 취소 사유를 보인다', async () => {
    await openDrawer('/tasks?status=cancelled&task=t-6');
    expect(drawer().querySelector('[data-slot="cancel-reason"]')?.textContent).toBe('행사 취소');
    expect(btn('후속 Task 만들기')).toBeTruthy();
  });

  it('권한이 없는 행위는 그리지 않는다(서버가 목록에서 뺌)', async () => {
    const server = createFakeTaskServer();
    const t = server.tasks.find((x) => x.id === 't-1')!;
    // 서버가 complete·cancel·update를 주지 않는 경우를 흉내: 응답을 바꿔 보낸다
    const orig = server.fetch;
    server.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await orig(input, init);
      if (new URL(String(input), 'http://x').pathname.endsWith(`/tasks/${t.id}`) && (init?.method ?? 'GET') === 'GET') {
        const body = await res.json();
        body.availableActions = body.availableActions.filter((a: { action: string }) => a.action === 'change-due');
        return new Response(JSON.stringify(body), { status: 200, headers: res.headers });
      }
      return res;
    }) as typeof fetch;
    await openDrawer('/tasks?task=t-1', { server });
    expect(inDrawer().queryByRole('button', { name: '완료 처리' })).toBeNull();
    expect(inDrawer().queryByRole('button', { name: 'Task 취소' })).toBeNull();
    expect(btn('기한 변경')).toBeTruthy();
    expect(inDrawer().queryByRole('button', { name: '더보기' })).toBeNull();
  });
});

describe('행위', () => {
  it('완료 처리(서랍): 확인 창 → complete → 서랍이 완료 상태로(행위 비활성) + 토스트', async () => {
    const u = user();
    const env = await openDrawer('/tasks?task=t-1');
    await u.click(btn('완료 처리'));
    const dlg = await screen.findByRole('dialog', { name: /완료 처리합니다/ });
    await u.click(within(dlg).getByRole('button', { name: '완료 처리' }));
    await waitFor(() => expect(drawer().querySelector('[data-chip="status"]')?.textContent).toBe('완료'));
    expect(posts(env.server, /actions\/complete$/)[0]!.headers.get('If-Match')).toBe('"1"');
    expect(btn('기한 변경').getAttribute('aria-disabled')).toBe('true');
    expect(region('toast')?.textContent).toContain("'견적 회신 확인' Task를 완료 처리했습니다.");
    expect(drawer().querySelector('[data-chip="overdue"]')).toBeNull(); // 종결은 지연이 아니다(서버 값)
  });

  it('취소: 사유가 비면 확인 불가, 사유를 쓰면 cancel { reason } → 취소 상태 + 사유 표시, 초점은 서랍 안으로', async () => {
    const u = user();
    const env = await openDrawer('/tasks?task=t-1');
    await u.click(btn('Task 취소'));
    const dlg = await screen.findByRole('dialog', { name: /취소합니다/ });
    const ok = within(dlg).getByRole('button', { name: 'Task 취소' }) as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    expect(document.activeElement).toBe(within(dlg).getByLabelText('취소 사유'));
    await u.type(within(dlg).getByLabelText('취소 사유'), '고객 요청으로 중단');
    await u.click(ok);
    await waitFor(() => expect(drawer().querySelector('[data-chip="status"]')?.textContent).toBe('취소'));
    expect(posts(env.server, /actions\/cancel$/)[0]!.body).toEqual({ reason: '고객 요청으로 중단' });
    expect(drawer().querySelector('[data-slot="cancel-reason"]')?.textContent).toBe('고객 요청으로 중단');
    await waitFor(() => expect(drawer().contains(document.activeElement)).toBe(true));
  });

  it('취소: 서버의 422 REASON_REQUIRED는 사유 칸 아래에 표시', async () => {
    const u = user();
    const env = await openDrawer('/tasks?task=t-1');
    env.server.failNext({ match: /actions\/cancel/, status: 422, errors: [{ field: 'reason', code: 'REASON_REQUIRED', message: '취소 사유를 입력해주세요.' }] });
    await u.click(btn('Task 취소'));
    const dlg = await screen.findByRole('dialog', { name: /취소합니다/ });
    await u.type(within(dlg).getByLabelText('취소 사유'), '사유');
    await u.click(within(dlg).getByRole('button', { name: 'Task 취소' }));
    await waitFor(() => expect(dlg.querySelector('[data-field-error]')).toBeTruthy());
    expect(dlg.querySelector('[data-field-error]')?.textContent).toBeTruthy();
    expect(drawer().querySelector('[data-chip="status"]')?.textContent).toBe('열림');
  });

  it('기한 변경: 날짜만 → dueDate 하나만 전송, 서버가 다시 판정한 값(오늘 → 이후)으로 서랍·목록 갱신', async () => {
    const u = user();
    const env = await openDrawer('/tasks?task=t-2');
    await u.click(btn('기한 변경'));
    const dlg = await screen.findByRole('dialog', { name: /기한을 변경합니다/ });
    expect(dlg.textContent).toContain('현재 기한: 2026-11-28 14:30');
    expect((within(dlg).getByRole('radio', { name: '날짜와 시각' })).getAttribute('aria-checked')).toBe('true'); // 현재 값의 모드로 시작
    await u.click(within(dlg).getByRole('radio', { name: '날짜만' }));
    fireEvent.change(within(dlg).getByLabelText('새 기한'), { target: { value: '2026-12-20' } });
    await u.click(within(dlg).getByRole('button', { name: '변경' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /기한을 변경합니다/ })).toBeNull());
    const body = posts(env.server, /actions\/change-due$/)[0]!.body;
    expect(body).toEqual({ dueDate: '2026-12-20' });
    await waitFor(() => expect(drawer().querySelector('[data-slot="due"]')?.textContent).toBe('2026-12-20'));
    expect(drawer().querySelector('[data-chip="today"]')).toBeNull();
  });

  it('기한 변경: 날짜와 시각 → dueAt(ISO, 기업 시간대 → UTC) 하나만 전송', async () => {
    const u = user();
    const env = await openDrawer('/tasks?task=t-1');
    await u.click(btn('기한 변경'));
    const dlg = await screen.findByRole('dialog', { name: /기한을 변경합니다/ });
    await u.click(within(dlg).getByRole('radio', { name: '날짜와 시각' }));
    fireEvent.change(within(dlg).getByLabelText('새 기한 (날짜와 시각)'), { target: { value: '2026-12-01T14:30' } });
    await u.click(within(dlg).getByRole('button', { name: '변경' }));
    await waitFor(() => expect(posts(env.server, /actions\/change-due$/)).toHaveLength(1));
    expect(posts(env.server, /actions\/change-due$/)[0]!.body).toEqual({ dueAt: '2026-12-01T05:30:00.000Z' });
    await waitFor(() => expect(drawer().querySelector('[data-slot="due"]')?.textContent).toBe('2026-12-01 14:30'));
  });

  it('기한 변경: 새 기한이 비면 변경 불가(필수)', async () => {
    const u = user();
    await openDrawer('/tasks?task=t-1');
    await u.click(btn('기한 변경'));
    const dlg = await screen.findByRole('dialog', { name: /기한을 변경합니다/ });
    expect((within(dlg).getByRole('button', { name: '변경' }) as HTMLButtonElement).disabled).toBe(false); // 현재 값(날짜만)이 채워져 있다
    fireEvent.change(within(dlg).getByLabelText('새 기한'), { target: { value: '' } });
    await waitFor(() => expect((within(dlg).getByRole('button', { name: '변경' }) as HTMLButtonElement).disabled).toBe(true));
  });

  it('재배정(영업 관리자): 현재 담당은 선택지에서 빠지고, 고르면 reassign { ownerUserId } → 담당 갱신', async () => {
    const u = user();
    const env = await openDrawer('/tasks?scope=all&task=t-3', { role: 'manager', user: MANAGER });
    await u.click(btn('더보기'));
    await u.click(screen.getByRole('menuitem', { name: /재배정/ }));
    const dlg = await screen.findByRole('dialog', { name: /재배정합니다/ });
    expect(dlg.textContent).toContain('현재 담당: 한민재');
    const sel = (await within(dlg).findByLabelText('새 담당')) as HTMLSelectElement;
    expect([...sel.options].map((o) => o.value)).not.toContain('u-minjae');
    await u.selectOptions(sel, 'u-eunsol');
    await u.click(within(dlg).getByRole('button', { name: '재배정' }));
    await waitFor(() => expect(drawer().querySelector('[data-slot="owner"]')?.textContent).toBe('지은솔'));
    expect(posts(env.server, /actions\/reassign$/)[0]!.body).toEqual({ ownerUserId: 'u-eunsol' });
    expect(region('toast')?.textContent).toContain('지은솔에게 재배정했습니다.');
  });

  it('재배정: 409 INACTIVE_ASSIGNEE → 담당 칸 아래 안내(창은 유지)', async () => {
    const u = user();
    const env = await openDrawer('/tasks?scope=all&task=t-3', { role: 'manager', user: MANAGER });
    env.server.failNext({ match: /actions\/reassign/, status: 409, code: 'INACTIVE_ASSIGNEE' });
    await u.click(btn('더보기'));
    await u.click(screen.getByRole('menuitem', { name: /재배정/ }));
    const dlg = await screen.findByRole('dialog', { name: /재배정합니다/ });
    await u.selectOptions(await within(dlg).findByLabelText('새 담당'), 'u-eunsol');
    await u.click(within(dlg).getByRole('button', { name: '재배정' }));
    await waitFor(() => expect(dlg.querySelector('[data-field-error]')).toBeTruthy());
    expect(dlg.querySelector('[data-field-error]')?.textContent).toContain('비활성');
    expect(drawer().querySelector('[data-slot="owner"]')?.textContent).toBe('한민재');
  });

  it('수정: 제목·메모만 PATCH(If-Match), 바뀐 필드만 보낸다', async () => {
    const u = user();
    const env = await openDrawer('/tasks?task=t-4');
    await u.click(btn('더보기'));
    await u.click(screen.getByRole('menuitem', { name: /수정/ }));
    const dlg = await screen.findByRole('dialog', { name: 'Task를 수정합니다.' });
    expect((within(dlg).getByRole('button', { name: '저장' }) as HTMLButtonElement).disabled).toBe(true); // 변경 없음
    const title = within(dlg).getByLabelText('제목');
    await u.clear(title);
    await u.type(title, '사양서 재발송');
    await u.click(within(dlg).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Task를 수정합니다.' })).toBeNull());
    const req = patches(env.server)[0]!;
    expect(req.body).toEqual({ title: '사양서 재발송' });
    expect(req.headers.get('If-Match')).toBe('"1"');
    expect(req.headers.get('Idempotency-Key')).toBeNull();
    await waitFor(() => expect(inDrawer().getByRole('heading', { name: '사양서 재발송' })).toBeTruthy());
  });
});

describe('종결·충돌', () => {
  it('종결된 Task의 `후속 Task 만들기` → 같은 연결 + 원본 참조로 등록 → 토스트', async () => {
    const u = user();
    const env = await openDrawer('/tasks?status=done&task=t-5');
    await u.click(btn('후속 Task 만들기'));
    const dlg = await screen.findByRole('dialog', { name: '후속 Task를 등록합니다.' });
    expect(dlg.querySelector('[data-slot="follow-up-of"]')?.textContent).toContain('샘플 출고 확인');
    expect(dlg.querySelector('[data-slot="links-fixed"]')?.textContent).toContain('공조 설비 개선');
    await u.type(within(dlg).getByLabelText('제목'), '샘플 재출고');
    fireEvent.change(within(dlg).getByLabelText('기한'), { target: { value: '2026-12-05' } });
    await u.click(within(dlg).getByRole('button', { name: '등록' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /후속 Task를 등록/ })).toBeNull());
    expect(posts(env.server, /^\/tasks$/)[0]!.body).toEqual({ title: '샘플 재출고', dueDate: '2026-12-05', reopenedFromTaskId: 't-5', opportunityId: 'op-0413' });
    expect(region('toast')?.textContent).toContain('후속 Task를 등록했습니다.');
    expect(env.server.tasks.at(-1)!.reopenedFromTaskId).toBe('t-5');
  });

  it('열려 있던 서랍에서 이미 종결된 Task를 완료하려 하면(409 TASK_CLOSED) 창이 닫히고 서랍에 오류 + `후속 Task 만들기`', async () => {
    const u = user();
    const env = await openDrawer('/tasks?task=t-1');
    env.server.failNext({ match: /actions\/complete/, status: 409, code: 'TASK_CLOSED', nextAction: 'CREATE_FOLLOW_UP' });
    await u.click(btn('완료 처리'));
    await u.click(within(await screen.findByRole('dialog', { name: /완료 처리합니다/ })).getByRole('button', { name: '완료 처리' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /완료 처리합니다/ })).toBeNull());
    const err = drawer().querySelector<HTMLElement>('[data-error-code="TASK_CLOSED"]')!;
    expect(err.textContent).toContain('이미 완료되었거나 취소된 Task입니다.');
    await u.click(within(err).getByRole('button', { name: '후속 Task 만들기' }));
    expect(await screen.findByRole('dialog', { name: '후속 Task를 등록합니다.' })).toBeTruthy();
  });

  it('기한 변경 중 409 TASK_CLOSED → 창 안 배너의 `후속 Task 만들기`가 같은 흐름', async () => {
    const u = user();
    const env = await openDrawer('/tasks?task=t-1');
    env.server.failNext({ match: /actions\/change-due/, status: 409, code: 'TASK_CLOSED', nextAction: 'CREATE_FOLLOW_UP' });
    await u.click(btn('기한 변경'));
    const dlg = await screen.findByRole('dialog', { name: /기한을 변경합니다/ });
    fireEvent.change(within(dlg).getByLabelText('새 기한'), { target: { value: '2026-12-20' } });
    await u.click(within(dlg).getByRole('button', { name: '변경' }));
    const banner = await within(dlg).findByRole('alert');
    expect(banner.textContent).toContain('이미 완료되었거나 취소된 Task입니다.');
    await u.click(within(banner).getByRole('button', { name: '후속 Task 만들기' }));
    expect(await screen.findByRole('dialog', { name: '후속 Task를 등록합니다.' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: /기한을 변경합니다/ })).toBeNull();
  });

  it('412: 취소 중 다른 사용자가 바꿨으면 배너 + 최신 내용 불러오기 후 새 버전으로 다시', async () => {
    const u = user();
    const env = await openDrawer('/tasks?task=t-1');
    env.server.concurrentEdit('t-1', { description: '다른 사용자가 고침' });
    await u.click(btn('Task 취소'));
    const dlg = await screen.findByRole('dialog', { name: /취소합니다/ });
    await u.type(within(dlg).getByLabelText('취소 사유'), '중단');
    await u.click(within(dlg).getByRole('button', { name: 'Task 취소' }));
    await waitFor(() => expect(within(dlg).getByRole('button', { name: '최신 내용 불러오기' })).toBeTruthy());
    expect(within(dlg).getByLabelText('취소 사유')).toHaveProperty('value', '중단'); // 입력 유지
    await u.click(within(dlg).getByRole('button', { name: '최신 내용 불러오기' }));
    await u.click(within(dlg).getByRole('button', { name: 'Task 취소' }));
    await waitFor(() => expect(drawer().querySelector('[data-chip="status"]')?.textContent).toBe('취소'));
    expect(posts(env.server, /actions\/cancel$/).map((r) => r.headers.get('If-Match'))).toEqual(['"1"', '"2"']);
  });

  it('조회 전용 사용자(READER)의 서랍: 서버가 준 행위만(여기서는 가짜 서버가 전부 줌) — 연결은 링크 없이 글자', async () => {
    await openDrawer('/tasks?task=t-1', { user: READER });
    expect(drawer().querySelector('[data-slot="links"] a')).toBeNull();
  });
});

describe('서랍을 닫은 뒤 목록의 초점(상태 기반 — 시간 지연 없음)', () => {
  const active = () => document.activeElement as HTMLElement;
  const activeRow = () => active().closest('tr[data-row-id]')?.getAttribute('data-row-id');

  it('행에서 연 서랍을 그냥 닫으면 그 행의 링크로 돌아온다', async () => {
    const u = user();
    renderTasks('/tasks');
    await rowsLoaded();
    await u.click(screen.getByRole('link', { name: '계약서 검토' }));
    await waitFor(() => expect(drawer().querySelector('[data-slot="due"]')).toBeTruthy());
    await u.keyboard('{Escape}');
    await waitFor(() => expect(drawer()).toBeNull());
    await waitFor(() => expect(activeRow()).toBe('t-2'));
  });

  it('서랍에서 완료해 행이 열린 목록에서 빠지면 다음 순서의 행 링크로(목록 재조회가 끝난 뒤에도 초점이 body로 떨어지지 않는다)', async () => {
    const u = user();
    renderTasks('/tasks');
    await rowsLoaded();
    await u.click(screen.getByRole('link', { name: '견적 회신 확인' }));
    await waitFor(() => expect(drawer().querySelector('[data-slot="due"]')).toBeTruthy());
    await u.click(btn('완료 처리'));
    const dlg = await screen.findByRole('dialog', { name: /완료 처리합니다/ });
    await u.click(within(dlg).getByRole('button', { name: '완료 처리' }));
    await waitFor(() => expect(drawer().querySelector('[data-chip="status"]')?.textContent).toBe('완료'));
    await u.keyboard('{Escape}');
    await waitFor(() => expect(drawer()).toBeNull());
    await waitFor(() => expect(document.querySelector('tr[data-row-id="t-1"]')).toBeNull());
    await waitFor(() => expect(active().hasAttribute('data-row-link')).toBe(true));
    expect(activeRow()).not.toBe('t-1');
  });

  it('주소로 바로 연 서랍(연 요소 없음)을 닫으면 첫 행 링크로', async () => {
    const u = user();
    await openDrawer('/tasks?task=t-4');
    await u.keyboard('{Escape}');
    await waitFor(() => expect(drawer()).toBeNull());
    await waitFor(() => expect(active().hasAttribute('data-row-link')).toBe(true));
  });
});
