// @vitest-environment jsdom
/**
 * V4-FE-a 활동 기록·수정 — 유형별 필수, 연결 고정, 고객의 담당자만, 422·409 처리, 성공 반영(타임라인·건수·토스트), 수정(읽기 전용 필드·412), 상세 서랍.
 * 응답은 계약(de45e33) 기준 가짜 응답 계층 — **실서버 대조 아님**.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildActivityCreate, buildActivityPatch, activityValuesOf, mapActivityField } from '../src/activity/ActivityForm';
import type { ActivityTarget } from '../src/activity/api';
import { findAction, logActivityReason } from '../src/activity/api';
import { createFakeActivityServer, type FakeActivityServer } from '../src/dev/activity/fakeActivityServer';
import { createFakeCustomerServer } from '../src/dev/customer/fakeCustomerServer';
import { MANAGER, fill, itemIds, newServer, renderActivity, setupDom, timelineLoaded } from './helpers/activityEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const posts = (s: FakeActivityServer) => s.log.filter((r) => r.method === 'POST' && r.path === '/activities');
const patches = (s: FakeActivityServer) => s.log.filter((r) => r.method === 'PATCH');
const submitBtn = (d: HTMLElement, name: string) => within(d).getByRole('button', { name }) as HTMLButtonElement;
const fieldLabel = (d: HTMLElement, field: string) => d.querySelector(`[data-field="${field}"] label, [data-field="${field}"] .p-label`) as HTMLElement;
const isRequired = (d: HTMLElement, field: string) => fieldLabel(d, field).className.includes('p-req');

async function openAccountForm(server?: FakeActivityServer) {
  const env = renderActivity('/accounts/a-0031?tab=activity', { server });
  await timelineLoaded();
  const u = user();
  await u.click(await screen.findByRole('button', { name: '＋ 활동 기록' }));
  const d = await screen.findByRole('dialog', { name: '활동을 기록합니다.' });
  return { ...env, u, d };
}

describe('보조 함수', () => {
  const target: ActivityTarget = { kind: 'opportunity', id: 'op-1', label: '건' };
  it('기록 본문은 값이 있는 칸만, 연결 키는 레코드 종류대로, 발생 시각은 기업 시간대 ISO', () => {
    const v = { ...activityValuesOf(null), subject: ' 전화 ', body: '', occurredAt: '2026-11-30T09:00' };
    expect(buildActivityCreate(v, target)).toEqual({ activityType: 'CALL', opportunityId: 'op-1', subject: '전화', occurredAt: '2026-11-30T00:00:00.000Z' });
    expect(buildActivityCreate({ ...activityValuesOf(null), subject: 'a', contactId: 'c-1' }, { kind: 'account', id: 'a-1', label: 'x' })).toEqual({ activityType: 'CALL', accountId: 'a-1', subject: 'a', contactId: 'c-1' });
    // 고객사가 아닌 곳에서는 담당자 선택이 없다
    expect(buildActivityCreate({ ...activityValuesOf(null), subject: 'a', contactId: 'c-1' }, { kind: 'lead', id: 'l-1', label: 'x' })).toEqual({ activityType: 'CALL', leadId: 'l-1', subject: 'a' });
  });
  it('수정 본문은 바뀐 필드만(지운 칸 = null)', () => {
    const a = { ...activityValuesOf(null), subject: '제목', body: '내용', occurredAt: '2026-11-30T09:00' };
    expect(buildActivityPatch(a, { ...a, subject: '새 제목' })).toEqual({ subject: '새 제목' });
    expect(buildActivityPatch(a, { ...a, body: '' })).toEqual({ body: null });
    expect(buildActivityPatch(a, a)).toEqual({});
  });
  it('연결 키의 서버 오류는 연결 영역으로, 담당자 선택이 있으면 담당자 칸으로', () => {
    expect(mapActivityField('accountId')).toBe('link');
    expect(mapActivityField('opportunityId')).toBe('link');
    expect(mapActivityField('contactId')).toBe('link');
    expect(mapActivityField('contactId', true)).toBe('contactId');
    expect(mapActivityField('subject')).toBe('subject');
  });
  it('비활성 사유는 서버 reasonCode에서: 보관 고객은 공용 문구, 비활성 담당자는 버튼 맥락 문구, 가능·항목 없음은 사유 없음', () => {
    expect(logActivityReason({ action: 'log-activity', enabled: false, reasonCode: 'ACCOUNT_ARCHIVED' })).toBe('보관된 고객입니다.');
    expect(logActivityReason({ action: 'log-activity', enabled: false, reasonCode: 'CONTACT_NOT_IN_ACCOUNT' })).toBe('비활성 담당자에게는 활동을 기록할 수 없습니다.');
    expect(logActivityReason({ action: 'log-activity', enabled: true, reasonCode: null })).toBeNull();
    expect(logActivityReason(undefined)).toBeNull();
    expect(findAction([{ action: 'update', enabled: true, reasonCode: null }], 'log-activity')).toBeUndefined();
  });
});

describe('기록 모달', () => {
  it('연결은 열린 레코드로 고정 표시, 유형 5종 세그먼트, 발생 시각 도움말(비우면 지금)', async () => {
    const { d } = await openAccountForm();
    expect(d.querySelector('[data-slot="link-fixed"]')!.textContent).toBe('고객사 세림전자');
    expect(within(within(d).getByRole('radiogroup', { name: '유형' })).getAllByRole('radio').map((r) => r.textContent)).toEqual(['통화', '이메일', '방문', '미팅', '메모']);
    expect(d.textContent).toContain('비워 두면 기록하는 지금 시각으로 저장됩니다.');
  });

  it('유형에 따라 필수가 바뀐다: 통화 = 제목*, 메모 = 내용*(제목은 선택) — 별표와 사유 줄이 함께 바뀐다', async () => {
    const { u, d } = await openAccountForm();
    const submit = submitBtn(d, '기록');
    expect(isRequired(d, 'subject')).toBe(true);
    expect(isRequired(d, 'body')).toBe(false);
    expect(submit.disabled).toBe(true);
    expect(d.textContent).toContain('필수 항목(제목)을 입력해주세요.');
    await u.click(within(d).getByRole('radio', { name: '메모' }));
    expect(isRequired(d, 'subject')).toBe(false);
    expect(isRequired(d, 'body')).toBe(true);
    expect(d.textContent).toContain('필수 항목(내용)을 입력해주세요.');
    expect(submit.disabled).toBe(true);
    await fill(u, within(d).getByLabelText(/내용/), '메모 내용');
    expect(submit.disabled).toBe(false);
    await u.click(within(d).getByRole('radio', { name: '방문' }));
    expect(submit.disabled).toBe(true); // 제목이 다시 필수
  });

  it('통화 기록: POST 본문은 값이 있는 칸만(발생 시각 생략 = 서버 지금), 멱등 키, 저장 뒤 맨 위 반영 + 토스트 + 건수 갱신', async () => {
    const server = newServer();
    const { u, d } = await openAccountForm(server);
    expect(itemIds()[0]).toBe('ac-01');
    await fill(u, within(d).getByLabelText(/제목/), '견적 문의 전화');
    await u.click(submitBtn(d, '기록'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = posts(server)[0]!;
    expect(req.body).toEqual({ activityType: 'CALL', accountId: 'a-0031', subject: '견적 문의 전화' });
    expect(req.headers.get('Idempotency-Key')).toBeTruthy();
    expect(req.headers.get('If-Match')).toBeNull();
    await waitFor(() => expect(itemIds()[0]).toBe('ac-901')); // 서버 현재 시각이 가장 최신 → 맨 위
    expect(document.querySelector('[data-activity-id="ac-901"]')!.textContent).toContain('견적 문의 전화');
    expect(screen.getByText('활동을 기록했습니다.')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('tab', { name: '활동 5' })).toBeTruthy());
    // 초점은 `＋ 활동 기록`으로 돌아온다
    await waitFor(() => expect((document.activeElement as HTMLElement).getAttribute('data-action')).toBe('create-activity'));
  });

  it('발생 시각을 넣으면 기업 시간대 ISO로 보낸다', async () => {
    const server = newServer();
    const { u, d } = await openAccountForm(server);
    await fill(u, within(d).getByLabelText(/제목/), '지난 통화');
    fireEvent.change(within(d).getByLabelText('발생 시각'), { target: { value: '2026-11-29T09:30' } });
    await u.click(submitBtn(d, '기록'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((posts(server)[0]!.body as { occurredAt: string }).occurredAt).toBe('2026-11-29T00:30:00.000Z');
  });

  it('메모는 제목 없이 내용만으로 기록된다', async () => {
    const server = newServer();
    const { u, d } = await openAccountForm(server);
    await u.click(within(d).getByRole('radio', { name: '메모' }));
    await fill(u, within(d).getByLabelText(/내용/), '구두 합의 사항');
    await u.click(submitBtn(d, '기록'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server)[0]!.body).toEqual({ activityType: 'NOTE', accountId: 'a-0031', body: '구두 합의 사항' });
  });

  it('고객사에서 열면 담당자를 고를 수 있고 그 고객의 활성 담당자만 나온다 → contactId', async () => {
    const server = newServer();
    const { u, d } = await openAccountForm(server);
    const select = (await within(d).findByLabelText('담당자')) as HTMLSelectElement;
    const names = [...select.options].map((o) => o.textContent);
    expect(names).toEqual(['선택 안 함', '김서연 · 구매팀장', '박도현 · 생산관리']); // 다른 고객의 담당자(이주원·최민아)·비활성은 없다
    await fill(u, within(d).getByLabelText(/제목/), '담당자 통화');
    await u.selectOptions(select, 'c-0002');
    await u.click(submitBtn(d, '기록'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server)[0]!.body).toEqual({ activityType: 'CALL', accountId: 'a-0031', subject: '담당자 통화', contactId: 'c-0002' });
    const saved = server.activities.find((a) => a.id === 'ac-901')!;
    expect(saved.contact?.name).toBe('박도현');
  });

  it('영업기회·Lead·담당자에서 열면 담당자 선택이 없고 그 레코드로 고정된다', async () => {
    for (const [path, base, link, key, id] of [
      ['/opportunities/op-0412?tab=activity', 'opportunity', '영업기회 라인 증설', 'opportunityId', 'op-0412'],
      ['/leads/l-0231?tab=activity', 'lead', 'Lead 대성기계(주)', 'leadId', 'l-0231'],
      ['/contacts/c-0001?tab=activity', 'customer', '담당자 김서연', 'contactId', 'c-0001'],
    ] as const) {
      const server = newServer({ base });
      renderActivity(path, { server });
      await timelineLoaded();
      const u = user();
      await u.click(screen.getByRole('button', { name: '＋ 활동 기록' }));
      const d = await screen.findByRole('dialog', { name: '활동을 기록합니다.' });
      expect(d.querySelector('[data-slot="link-fixed"]')!.textContent).toBe(link);
      expect(within(d).queryByLabelText('담당자')).toBeNull();
      await fill(u, within(d).getByLabelText(/제목/), '연결 확인');
      await u.click(submitBtn(d, '기록'));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(posts(server)[0]!.body).toEqual({ activityType: 'CALL', [key]: id, subject: '연결 확인' });
      cleanup();
    }
  });

  it('영업기회에 기록하면 서버가 고객을 채운다 — 같은 고객사 타임라인에도 보인다', async () => {
    const server = newServer({ base: 'opportunity' });
    renderActivity('/opportunities/op-0412?tab=activity', { server });
    await timelineLoaded();
    const u = user();
    await u.click(screen.getByRole('button', { name: '＋ 활동 기록' }));
    const d = await screen.findByRole('dialog');
    await fill(u, within(d).getByLabelText(/제목/), '고객 자동');
    await u.click(submitBtn(d, '기록'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(server.activities.find((a) => a.id === 'ac-901')!.account?.id).toBe('a-0031');
  });
});

describe('기록 오류', () => {
  it('422 연결 없음 REQUIRED(field accountId) → 연결 영역에 표시, 입력은 그대로', async () => {
    const server = newServer();
    const { u, d } = await openAccountForm(server);
    await fill(u, within(d).getByLabelText(/제목/), '입력 유지');
    server.failNext({ match: /^\/activities$/, method: 'POST', status: 422, errors: [{ field: 'accountId', code: 'REQUIRED' }] });
    await u.click(submitBtn(d, '기록'));
    const err = await waitFor(() => {
      const el = d.querySelector('[data-field="link"] [data-field-error]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(err.textContent).toBe('필수 항목입니다.');
    expect(d.querySelector('[data-slot="link"]')!.getAttribute('aria-invalid')).toBe('true');
    expect((within(d).getByLabelText(/제목/) as HTMLInputElement).value).toBe('입력 유지');
    await waitFor(() => expect(document.activeElement).toBe(d.querySelector('[data-slot="link"]')));
  });

  it('422 제목·내용 필수는 그 칸 아래에', async () => {
    const server = newServer();
    const { u, d } = await openAccountForm(server);
    await fill(u, within(d).getByLabelText(/제목/), '서버가 거부');
    server.failNext({ match: /^\/activities$/, method: 'POST', status: 422, errors: [{ field: 'subject', code: 'REQUIRED' }] });
    await u.click(submitBtn(d, '기록'));
    await waitFor(() => expect(d.querySelector('[data-field="subject"] [data-field-error]')).toBeTruthy());
  });

  it('409 CONTACT_NOT_IN_ACCOUNT → 공통 문구, 모달 유지(입력 보존)', async () => {
    const server = newServer();
    const { u, d } = await openAccountForm(server);
    await fill(u, within(d).getByLabelText(/제목/), '불일치');
    server.failNext({ match: /^\/activities$/, method: 'POST', status: 409, code: 'CONTACT_NOT_IN_ACCOUNT' });
    await u.click(submitBtn(d, '기록'));
    await within(d).findByText(/선택한 고객의 담당자가 아닙니다/);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect((within(d).getByLabelText(/제목/) as HTMLInputElement).value).toBe('불일치');
  });

  it('409 ACCOUNT_ARCHIVED(열어 둔 사이 보관됨) → 공통 문구', async () => {
    const server = newServer();
    const { u, d } = await openAccountForm(server);
    await fill(u, within(d).getByLabelText(/제목/), '보관됨');
    server.failNext({ match: /^\/activities$/, method: 'POST', status: 409, code: 'ACCOUNT_ARCHIVED' });
    await u.click(submitBtn(d, '기록'));
    await within(d).findByText(/보관된 고객입니다/);
  });

  it('서버가 보관 고객에 기록을 거부한다(실제 가짜 서버 규칙) — 보관 고객 id로 직접 POST하면 409', async () => {
    const server = createFakeActivityServer(createFakeCustomerServer({ role: 'rep' }));
    const res = await server.fetch('/api/v1/activities', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ activityType: 'CALL', accountId: 'a-0200', subject: 'x' }) });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('ACCOUNT_ARCHIVED');
  });
});

describe('상세 서랍 → 수정', () => {
  async function openDrawer(id: string, opts: { manager?: boolean; server?: FakeActivityServer } = {}) {
    const server = opts.server ?? newServer({ base: 'opportunity', role: opts.manager ? 'manager' : 'rep' });
    renderActivity('/opportunities/op-0412?tab=activity', { server, user: opts.manager ? MANAGER : undefined });
    await timelineLoaded();
    const u = user();
    const opener = document.querySelector<HTMLElement>(`[data-activity-open="${id}"]`)!;
    await u.click(opener);
    const drawer = await screen.findByRole('dialog');
    return { server, u, drawer, opener };
  }

  it('항목을 누르면 서랍에 상세(제목·내용·발생 시각·작성자·연결), 작성자에게는 `수정`', async () => {
    const { drawer } = await openDrawer('ac-01');
    const text = drawer.textContent!;
    expect(text).toContain('사양 협의 미팅');
    expect(text).toContain('다음 주까지 견적 초안을 보내기로 함.');
    expect(text).toContain('2026-11-30 14:30');
    expect(text).toContain('지은솔');
    expect(text).toContain('세림전자');
    await within(drawer).findByRole('button', { name: '수정' });
  });

  it('작성자가 아니면 영업 담당자에게 `수정`이 없다(원본 Lead 활동 — 다른 사람 작성), 영업 관리자에게는 있다', async () => {
    const a = await openDrawer('ac-04');
    expect(a.drawer.textContent).toContain('원본 Lead의 활동');
    await waitFor(() => expect(within(a.drawer).queryByRole('button', { name: '수정' })).toBeNull());
    expect(a.drawer.querySelector('[data-action="drawer-dismiss"]')).toBeTruthy();
    cleanup();
    const b = await openDrawer('ac-04', { manager: true });
    await within(b.drawer).findByRole('button', { name: '수정' });
  });

  it('수정 모달: 유형·연결은 읽기 전용, 제목·내용·발생 시각만 편집 — PATCH는 바뀐 필드만 + If-Match, 저장 뒤 토스트·타임라인 반영·초점 복귀', async () => {
    const { server, u, drawer, opener } = await openDrawer('ac-01');
    await u.click(await within(drawer).findByRole('button', { name: '수정' }));
    const d = await screen.findByRole('dialog', { name: '활동을 수정합니다.' });
    expect(within(d).queryByRole('radiogroup', { name: '유형' })).toBeNull();
    expect(d.querySelector('[data-slot="type-fixed"]')!.textContent).toContain('미팅');
    expect(d.querySelector('[data-slot="link-fixed"]')!.textContent).toBe('고객사 세림전자 · 담당자 김서연 · 영업기회 라인 증설');
    expect(within(d).queryByLabelText('담당자')).toBeNull();
    const subject = within(d).getByLabelText(/제목/) as HTMLInputElement;
    expect(subject.value).toBe('사양 협의 미팅');
    expect((within(d).getByLabelText('발생 시각') as HTMLInputElement).value).toBe('2026-11-30T14:30');
    const save = submitBtn(d, '저장');
    expect(save.disabled).toBe(true); // 바뀐 것이 없다
    expect(d.textContent).toContain('변경한 내용이 없습니다.');
    await u.clear(subject);
    await fill(u, subject, '사양 협의 및 일정');
    expect(save.disabled).toBe(false);
    await u.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = patches(server)[0]!;
    expect(req.path).toBe('/activities/ac-01');
    expect(req.body).toEqual({ subject: '사양 협의 및 일정' });
    expect(req.headers.get('If-Match')).toBe('"1"');
    expect(screen.getByText('활동을 수정했습니다.')).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[data-activity-id="ac-01"]')!.textContent).toContain('사양 협의 및 일정'));
    await waitFor(() => expect((document.activeElement as HTMLElement).getAttribute('data-focus-key')).toBe(opener.getAttribute('data-focus-key')));
  });

  it('발생 시각 수정은 기업 시간대 ISO로, 시각을 바꾸면 날짜 묶음 자리가 옮겨진다', async () => {
    const { server, u, drawer } = await openDrawer('ac-02');
    await u.click(await within(drawer).findByRole('button', { name: '수정' }));
    const d = await screen.findByRole('dialog', { name: '활동을 수정합니다.' });
    fireEvent.change(within(d).getByLabelText('발생 시각'), { target: { value: '2026-11-27T10:00' } });
    await u.click(submitBtn(d, '저장'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches(server)[0]!.body).toEqual({ occurredAt: '2026-11-27T01:00:00.000Z' });
    await waitFor(() => expect(itemIds()).toEqual(['ac-01', 'ac-02', 'ac-03', 'ac-04'])); // 11-27 > 11-26 이라 ac-02가 ac-03 앞에 남는다
  });

  it('412: 입력은 그대로 + `최신 내용 불러오기` → 바뀐 최신 값을 알리고, 다시 저장하면 새 버전으로 내가 바꾼 필드만', async () => {
    const { server, u, drawer } = await openDrawer('ac-01');
    await u.click(await within(drawer).findByRole('button', { name: '수정' }));
    const d = await screen.findByRole('dialog', { name: '활동을 수정합니다.' });
    const subject = within(d).getByLabelText(/제목/) as HTMLInputElement;
    await u.clear(subject);
    await fill(u, subject, '내가 고친 제목');
    server.concurrentEdit('ac-01', { subject: '다른 사람이 고친 제목' });
    await u.click(submitBtn(d, '저장'));
    const reload = await within(d).findByRole('button', { name: '최신 내용 불러오기' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(subject.value).toBe('내가 고친 제목'); // 입력 유지
    await u.click(reload);
    await within(d).findByText(/다른 사용자가 바꾼 최신 값: 제목 「다른 사람이 고친 제목」/);
    expect(subject.value).toBe('내가 고친 제목');
    await u.click(submitBtn(d, '저장'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches(server)).toHaveLength(2);
    expect(patches(server)[1]!.headers.get('If-Match')).toBe('"2"');
    expect(patches(server)[1]!.body).toEqual({ subject: '내가 고친 제목' });
    expect(server.activities.find((a) => a.id === 'ac-01')!.subject).toBe('내가 고친 제목');
  });

  it('메모 수정: 내용을 비우면(필수) 저장할 수 없다', async () => {
    const { u, drawer } = await openDrawer('ac-03');
    await u.click(await within(drawer).findByRole('button', { name: '수정' }));
    const d = await screen.findByRole('dialog', { name: '활동을 수정합니다.' });
    expect(isRequired(d, 'body')).toBe(true);
    expect(isRequired(d, 'subject')).toBe(false);
    await u.clear(within(d).getByLabelText(/내용/));
    expect(submitBtn(d, '저장').disabled).toBe(true);
    expect(d.textContent).toContain('필수 항목(내용)을 입력해주세요.');
  });
});
