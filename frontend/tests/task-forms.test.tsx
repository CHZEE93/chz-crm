// @vitest-environment jsdom
/**
 * V4-FE-b Task 등록·수정 폼 — 필수, 기한 정확히 하나, 담당 제한(권한), 연결 선택, 422·409·403 매핑. 응답은 가짜 응답 계층 — **실서버 대조 아님**.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeTaskServer } from '../src/dev/task/fakeTaskServer';
import { TaskFormModal } from '../src/task/TaskForm';
import { MANAGER, REP, posts, renderTaskModal, setupDom } from './helpers/taskEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const submitBtn = (d: HTMLElement) => within(d).getByRole('button', { name: '등록' }) as HTMLButtonElement;
async function newForm(opts: Parameters<typeof renderTaskModal>[1] = {}) {
  const env = renderTaskModal((close) => <TaskFormModal mode="create" onClose={close} onSaved={close} />, opts);
  return { ...env, d: await screen.findByRole('dialog', { name: 'Task를 등록합니다.' }) };
}
const setDate = (d: HTMLElement, label: string, value: string) => fireEvent.change(within(d).getByLabelText(label), { target: { value } });

describe('등록', () => {
  it('제목·기한이 비면 등록 불가 + 사유 한 줄, 채우면 POST — 담당은 나(생략), 연결·메모 없음', async () => {
    const u = user();
    const { server, d } = await newForm();
    expect(submitBtn(d).disabled).toBe(true);
    expect(d.textContent).toMatch(/필수 항목\(.*제목/);
    await u.type(within(d).getByLabelText('제목'), '견적서 보내기');
    expect(submitBtn(d).disabled).toBe(true); // 기한 필수
    setDate(d, '기한', '2026-12-04');
    expect(submitBtn(d).disabled).toBe(false);
    await u.click(submitBtn(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = posts(server, /^\/tasks$/)[0]!;
    expect(req.body).toEqual({ title: '견적서 보내기', dueDate: '2026-12-04' });
    expect(req.headers.get('Idempotency-Key')).toBeTruthy();
    expect(req.headers.get('If-Match')).toBeNull();
    expect(server.tasks.at(-1)!.title).toBe('견적서 보내기');
  });

  it('기한은 정확히 하나만 — 날짜만 → dueDate, 날짜와 시각 → dueAt(기업 시간대 → UTC), 전환하면 다른 쪽은 보내지 않는다', async () => {
    const u = user();
    const { server, d } = await newForm();
    await u.type(within(d).getByLabelText('제목'), 'A');
    setDate(d, '기한', '2026-12-04'); // 날짜만으로 먼저 입력
    await u.click(within(d).getByRole('radio', { name: '날짜와 시각' }));
    expect(within(d).queryByLabelText('기한')).toBeNull(); // 날짜 칸은 교체된다
    expect(submitBtn(d).disabled).toBe(true); // 시각 칸이 비어 있다
    setDate(d, '기한 (날짜와 시각)', '2026-12-04T09:15');
    await u.click(submitBtn(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const body = posts(server, /^\/tasks$/)[0]!.body as Record<string, unknown>;
    expect(body).toEqual({ title: 'A', dueAt: '2026-12-04T00:15:00.000Z' });
    expect(body).not.toHaveProperty('dueDate');
  });

  it('담당: 영업 담당자는 본인 고정(선택 칸 없음), 영업 관리자는 활성 구성원 선택 → ownerUserId', async () => {
    const u = user();
    const rep = await newForm();
    expect(rep.d.querySelector('[data-slot="owner-fixed"]')?.textContent).toContain('지은솔');
    expect(within(rep.d).queryByLabelText('담당')).toBeNull();
    cleanup();
    const { server, d } = await newForm({ role: 'manager', user: MANAGER });
    await u.type(within(d).getByLabelText('제목'), 'B');
    setDate(d, '기한', '2026-12-04');
    const sel = (await within(d).findByLabelText('담당')) as HTMLSelectElement;
    expect(sel.value).toBe('u-manager'); // 기본 = 나
    await u.selectOptions(sel, 'u-minjae');
    await u.click(submitBtn(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /^\/tasks$/)[0]!.body).toMatchObject({ ownerUserId: 'u-minjae' });
  });

  it('연결: 종류를 고르고 검색 선택 → 그 id 하나만 보낸다(고객사 → accountId), 종류를 바꾸면 선택이 비워진다', async () => {
    const u = user();
    const { server, d } = await newForm();
    await u.type(within(d).getByLabelText('제목'), 'C');
    setDate(d, '기한', '2026-12-04');
    await u.click(within(d).getByRole('radio', { name: '영업기회' }));
    const combo = within(d).getByRole('combobox', { name: /연결할 영업기회/ });
    await u.click(combo);
    await u.paste('라인');
    await u.click(await screen.findByRole('option', { name: /라인 증설/ }));
    expect((combo as HTMLInputElement).value).toBe('라인 증설');
    await u.click(within(d).getByRole('radio', { name: '고객사' }));
    const acct = within(d).getByRole('combobox', { name: /연결할 고객사/ });
    expect((acct as HTMLInputElement).value).toBe('');
    await u.click(acct);
    await u.paste('세림');
    await u.click(await screen.findByRole('option', { name: /세림전자/ }));
    await u.click(submitBtn(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const body = posts(server, /^\/tasks$/)[0]!.body as Record<string, unknown>;
    expect(body).toEqual({ title: 'C', dueDate: '2026-12-04', accountId: 'ac-1' });
  });

  it('연결 종류 선택에는 조회 권한이 있는 종류만 나온다', async () => {
    const { d } = await newForm({ user: { ...REP, permissions: [...REP.permissions.filter((p) => p !== 'opportunity.read' && p !== 'lead.read')] } });
    const names = within(d).getAllByRole('radio').map((r) => r.textContent);
    expect(names).toEqual(expect.arrayContaining(['연결 없음', '고객사']));
    expect(names).not.toContain('영업기회');
    expect(names).not.toContain('Lead');
  });

  it('422 필드 매핑: 서버가 제목을 거부하면 제목 칸 아래, 기한이 둘이거나 없다는 거부는 배너(요약) — 입력은 유지', async () => {
    const u = user();
    const { server, d } = await newForm();
    server.failNext({ match: /^POST \/tasks/, status: 422, errors: [{ field: 'title', code: 'INVALID_VALUE', message: '제목이 올바르지 않습니다.' }] });
    await u.type(within(d).getByLabelText('제목'), '  ');
    await u.clear(within(d).getByLabelText('제목'));
    await u.type(within(d).getByLabelText('제목'), 'D');
    setDate(d, '기한', '2026-12-04');
    await u.click(submitBtn(d));
    await waitFor(() => expect(d.querySelector('[data-field-error]')).toBeTruthy());
    expect(within(d).getByLabelText('제목').getAttribute('aria-invalid')).toBe('true');
    expect((within(d).getByLabelText('제목') as HTMLInputElement).value).toBe('D');
  });

  it('409 INACTIVE_ASSIGNEE → 담당 칸 아래 안내(영업 관리자)', async () => {
    const u = user();
    const { server, d } = await newForm({ role: 'manager', user: MANAGER });
    server.failNext({ match: /^POST \/tasks/, status: 409, code: 'INACTIVE_ASSIGNEE' });
    await u.type(within(d).getByLabelText('제목'), 'E');
    setDate(d, '기한', '2026-12-04');
    await u.selectOptions(await within(d).findByLabelText('담당'), 'u-minjae');
    await u.click(submitBtn(d));
    await waitFor(() => expect(d.querySelector('[data-field-error]')).toBeTruthy());
    const field = within(d).getByLabelText('담당');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(d.querySelector('[data-field-error]')?.textContent).toContain('비활성');
  });

  it('403(타인에게 배정) → 담당 칸 오류', async () => {
    const u = user();
    const { server, d } = await newForm({ role: 'manager', user: MANAGER });
    server.failNext({ match: /^POST \/tasks/, status: 403, code: 'FORBIDDEN' });
    await u.type(within(d).getByLabelText('제목'), 'F');
    setDate(d, '기한', '2026-12-04');
    await u.selectOptions(await within(d).findByLabelText('담당'), 'u-minjae');
    await u.click(submitBtn(d));
    await waitFor(() => expect(within(d).getByLabelText('담당').getAttribute('aria-invalid')).toBe('true'));
  });

  it('409 ACCOUNT_ARCHIVED → 연결 칸 아래 안내', async () => {
    const u = user();
    const { server, d } = await newForm();
    server.failNext({ match: /^POST \/tasks/, status: 409, code: 'ACCOUNT_ARCHIVED' });
    await u.type(within(d).getByLabelText('제목'), 'G');
    setDate(d, '기한', '2026-12-04');
    await u.click(within(d).getByRole('radio', { name: '고객사' }));
    await u.click(within(d).getByRole('combobox', { name: /연결할 고객사/ }));
    await u.paste('세림');
    await u.click(await screen.findByRole('option', { name: /세림전자/ }));
    await u.click(submitBtn(d));
    await waitFor(() => expect(within(d).getByRole('combobox', { name: /연결할 고객사/ }).getAttribute('aria-invalid')).toBe('true'));
    expect(d.querySelector('[data-field-error]')?.textContent).toContain('보관');
  });
});

describe('종결 대상(409 TASK_TARGET_CLOSED, 계약 32cf45b)', () => {
  const lead = { kind: 'lead' as const, id: 'ld-conv', label: '전환된 상사' };
  const newWith = async (prefill: { link?: { kind: 'lead' | 'opportunity'; id: string; label: string } }) => {
    const env = renderTaskModal((close) => <TaskFormModal mode="create" prefill={prefill} onClose={close} onSaved={close} />);
    return { ...env, d: await screen.findByRole('dialog', { name: 'Task를 등록합니다.' }) };
  };

  it('연결 검색: 종결된 영업기회·Lead는 종결 표시와 함께 보이되 선택할 수 없다', async () => {
    const u = user();
    const { d } = await newForm();
    await u.click(within(d).getByRole('radio', { name: '영업기회' }));
    await u.click(within(d).getByRole('combobox', { name: /연결할 영업기회/ }));
    await u.paste('건');
    const won = await screen.findByRole('option', { name: /수주 완료 건/ });
    expect(won.getAttribute('aria-disabled')).toBe('true');
    expect(won.textContent).toContain('종결(성공)');
    await u.click(won);
    expect((within(d).getByRole('combobox', { name: /연결할 영업기회/ }) as HTMLInputElement).value).not.toBe('수주 완료 건'); // 선택되지 않는다
    await u.click(within(d).getByRole('radio', { name: 'Lead' }));
    await u.click(within(d).getByRole('combobox', { name: /연결할 Lead/ }));
    await u.paste('상사');
    expect((await screen.findByRole('option', { name: /전환된 상사/ })).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('option', { name: /부적격 상사/ }).textContent).toContain('종결(부적격)');
  });

  it('전환 완료 Lead → 409: 연결 칸에 안내 + related의 진행 중 영업기회로 `연결 바꾸기` 한 번 → 영업기회로 다시 저장', async () => {
    const u = user();
    const { server, d } = await newWith({ link: lead });
    await u.type(within(d).getByLabelText('제목'), '전환 후 확인');
    setDate(d, '기한', '2026-12-04');
    await u.click(submitBtn(d));
    const field = await within(d).findByRole('combobox', { name: /연결할 Lead/ });
    await waitFor(() => expect(field.getAttribute('aria-invalid')).toBe('true'));
    expect(d.querySelector('[data-field-error]')?.textContent).toBe('종결된 대상에는 새 Task를 만들 수 없습니다. 진행 중인 대상을 선택해주세요.');
    const swap = within(d).getByRole('button', { name: "'라인 증설'(으)로 연결 바꾸기" });
    await u.click(swap);
    const combo = within(d).getByRole('combobox', { name: /연결할 영업기회/ }) as HTMLInputElement;
    expect(combo.value).toBe('라인 증설');
    expect(combo.getAttribute('aria-invalid')).toBeNull();
    expect(d.querySelector('[data-slot="link-swapped"]')?.textContent).toContain('라인 증설');
    await u.click(submitBtn(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const bodies = posts(server, /^\/tasks$/).map((r) => r.body);
    expect(bodies[0]).toMatchObject({ leadId: 'ld-conv' });
    expect(bodies[1]).toEqual({ title: '전환 후 확인', dueDate: '2026-12-04', opportunityId: 'op-0412' });
  });

  it('related가 비면(성공한 영업기회 등) 버튼 없이 `진행 중인 대상을 선택하세요.` 안내만', async () => {
    const u = user();
    const { d } = await newWith({ link: { kind: 'opportunity', id: 'op-0420', label: '수주 완료 건' } });
    await u.type(within(d).getByLabelText('제목'), 'X');
    setDate(d, '기한', '2026-12-04');
    await u.click(submitBtn(d));
    await waitFor(() => expect(d.querySelector('[data-slot="closed-target"]')).toBeTruthy());
    expect(d.querySelector('[data-slot="closed-target"]')?.textContent).toBe('진행 중인 대상을 선택하세요.');
    expect(within(d).queryByRole('button', { name: /연결 바꾸기/ })).toBeNull();
    await waitFor(() => expect(d.querySelector('[data-field-error]')?.textContent ?? '').toContain('종결된 대상'));
  });

  it('후속 Task의 원본 연결이 종결이면 연결을 직접 고르게 풀린다(원본 참조는 유지)', async () => {
    const u = user();
    const followUp = { taskId: 't-9', title: '원본', opportunity: null, lead: { id: 'ld-conv', companyName: '전환된 상사' }, account: null };
    const { server } = renderTaskModal((close) => <TaskFormModal mode="create" prefill={{ followUpOf: followUp }} onClose={close} onSaved={close} />);
    const d = await screen.findByRole('dialog', { name: '후속 Task를 등록합니다.' });
    expect(d.querySelector('[data-slot="links-fixed"]')).toBeTruthy();
    await u.type(within(d).getByLabelText('제목'), '후속');
    setDate(d, '기한', '2026-12-04');
    await u.click(submitBtn(d));
    await waitFor(() => expect(d.querySelector('[data-slot="links-fixed"]')).toBeNull());
    await u.click(within(d).getByRole('button', { name: "'라인 증설'(으)로 연결 바꾸기" }));
    await u.click(submitBtn(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /^\/tasks$/).at(-1)!.body).toEqual({ title: '후속', dueDate: '2026-12-04', reopenedFromTaskId: 't-9', opportunityId: 'op-0412' });
  });

});

describe('수정', () => {
  it('제목·메모만 수정(기한·담당·연결은 안내), 412는 입력을 둔 채 최신 내용 불러오기', async () => {
    const u = user();
    const server = createFakeTaskServer();
    const task = server.tasks.find((t) => t.id === 't-4')!;
    renderTaskModal((close) => <TaskFormModal mode="edit" task={task} onClose={close} onSaved={close} />, { server });
    const d = await screen.findByRole('dialog', { name: 'Task를 수정합니다.' });
    expect(within(d).queryByLabelText('기한')).toBeNull();
    expect(d.textContent).toContain('기한 변경');
    server.concurrentEdit('t-4', { title: '사양서 발송(수정됨)' });
    const title = within(d).getByLabelText('제목');
    await u.clear(title);
    await u.type(title, '내가 고친 제목');
    await u.click(within(d).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(within(d).getByRole('button', { name: '최신 내용 불러오기' })).toBeTruthy());
    expect((within(d).getByLabelText('제목') as HTMLInputElement).value).toBe('내가 고친 제목');
    await u.click(within(d).getByRole('button', { name: '최신 내용 불러오기' }));
    expect(d.querySelector('[data-slot="latest-values"]')?.textContent).toContain('사양서 발송(수정됨)');
    await u.click(within(d).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(server.tasks.find((t) => t.id === 't-4')!.title).toBe('내가 고친 제목');
  });
});
