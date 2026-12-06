// @vitest-environment jsdom
/**
 * V4-BE-b 계약(235b84c) — 고객·담당자·Lead·영업기회 **단건** 응답의 `availableActions`(`log-activity`·`add-task`)로 `＋ 활동 기록`·`＋ Task`를 판단한다.
 * 표의 각 칸(가능 / 비활성 + 사유 / 항목 없음)을 상세 화면별로 고정한다. 화면은 레코드 상태로 스스로 판단하지 않는다(가짜 응답이 표대로 준다 — 실서버 값은 live 시험).
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCombined } from '../src/dev/activity/composite';
import { createFakeCustomerServer } from '../src/dev/customer/fakeCustomerServer';
import { createFakeOpportunityServer } from '../src/dev/opportunity/fakeOpportunityServer';
import { newServer, renderActivity, setupDom, timelineLoaded, type Base } from './helpers/activityEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const ARCHIVED = '보관된 고객입니다.';
const CLOSED = (s: string) => `종결된 대상에는 새 Task를 만들 수 없습니다. (${s})`;

/** 활동 탭의 `＋ 활동 기록`(없으면 null) — 버튼과 옆 사유 */
async function logButton() {
  await timelineLoaded();
  const btn = screen.queryByRole('button', { name: '＋ 활동 기록' });
  const reason = document.querySelector('[data-slot="create-blocked"]')?.textContent ?? null;
  return { btn, enabled: !!btn && btn.getAttribute('aria-disabled') === null, reason };
}
/** 열린 Task 패널의 `＋ Task`(없으면 null) */
async function addButton() {
  await waitFor(() => expect(document.querySelector('[data-state-region="record-open-tasks"]:not([data-state="loading"])')).toBeTruthy());
  const panel = document.querySelector<HTMLElement>('[data-section="r-tasks"]')!;
  const btn = within(panel).queryByRole('button', { name: '＋ Task' });
  const reason = panel.querySelector('[data-slot="add-blocked"]')?.textContent ?? null;
  return { btn, enabled: !!btn && btn.getAttribute('aria-disabled') === null, reason };
}

interface Row {
  name: string;
  base: Base;
  path: string;
  log: 'enabled' | string; // 'enabled' 또는 비활성 사유 문구
  add: 'enabled' | 'none' | string;
  prepare?: (s: ReturnType<typeof newServer>) => void;
}

const TABLE: Row[] = [
  { name: '고객(활성)', base: 'customer', path: '/accounts/a-0031', log: 'enabled', add: 'enabled' },
  { name: '고객(보관)', base: 'customer', path: '/accounts/a-0200', log: ARCHIVED, add: ARCHIVED },
  { name: '담당자(활성, 고객 활성)', base: 'customer', path: '/contacts/c-0001', log: 'enabled', add: 'none' },
  { name: '담당자(고객 보관)', base: 'customer', path: '/contacts/c-0005', log: ARCHIVED, add: 'none' }, // 비활성이기도 하지만 고객 보관이 우선
  { name: 'Lead(진행 중)', base: 'lead', path: '/leads/l-0231', log: 'enabled', add: 'enabled' },
  { name: 'Lead(전환 완료)', base: 'lead', path: '/leads/l-0235', log: 'enabled', add: CLOSED('전환 완료') },
  { name: 'Lead(부적격)', base: 'lead', path: '/leads/l-0234', log: 'enabled', add: CLOSED('부적격') },
  { name: '영업기회(진행 중)', base: 'opportunity', path: '/opportunities/op-0412', log: 'enabled', add: 'enabled' },
  { name: '영업기회(성공)', base: 'opportunity', path: '/opportunities/op-0420', log: 'enabled', add: CLOSED('성공') },
  { name: '영업기회(실패)', base: 'opportunity', path: '/opportunities/op-0421', log: 'enabled', add: CLOSED('실패') },
];

describe.each(TABLE)('$name — 서버가 준 값대로', (row) => {
  it(`활동 기록: ${row.log === 'enabled' ? '활성' : `비활성 + 사유 「${row.log}」`}`, async () => {
    renderActivity(`${row.path}?tab=activity`, { base: row.base });
    const s = await logButton();
    expect(s.btn).toBeTruthy();
    if (row.log === 'enabled') {
      expect(s.enabled).toBe(true);
      expect(s.reason).toBeNull();
    } else {
      expect(s.enabled).toBe(false);
      expect(s.reason).toBe(row.log);
      expect(s.btn!.getAttribute('aria-describedby')).toBe('activity-create-reason');
      expect(s.btn!.getAttribute('title')).toBe(row.log);
    }
  });

  it(`Task 추가: ${row.add === 'none' ? '패널·버튼 없음(담당자)' : row.add === 'enabled' ? '활성' : `비활성 + 사유 「${row.add}」`}`, async () => {
    renderActivity(row.path, { base: row.base });
    if (row.add === 'none') {
      await screen.findByRole('tab', { name: /활동/ });
      expect(document.querySelector('[data-section="r-tasks"]')).toBeNull();
      return;
    }
    await waitFor(() => expect(document.querySelector('[data-section="r-tasks"]')).toBeTruthy());
    const s = await addButton();
    expect(s.btn).toBeTruthy();
    if (row.add === 'enabled') {
      expect(s.enabled).toBe(true);
      expect(s.reason).toBeNull();
    } else {
      expect(s.enabled).toBe(false);
      expect(s.reason).toBe(row.add);
      expect(s.btn!.getAttribute('aria-describedby')).toBe('open-tasks-reason');
    }
  });

  it('권한 없음 = 항목 없음 → 두 버튼 모두 그리지 않는다', async () => {
    renderActivity(`${row.path}?tab=activity`, { base: row.base, perms: { activity: false, task: false } });
    const s = await logButton();
    expect(s.btn).toBeNull();
    if (row.add !== 'none') {
      await waitFor(() => expect(document.querySelector('[data-section="r-tasks"]')).toBeTruthy());
      expect((await addButton()).btn).toBeNull();
    }
  });
});

describe('표의 나머지 칸 — 서버 상태를 만들어 고정', () => {
  it('담당자(비활성, 고객 활성): log-activity 비활성 + CONTACT_NOT_IN_ACCOUNT 문구', async () => {
    const inner = createFakeCustomerServer();
    inner.contacts.find((c) => c.id === 'c-0004')!.status = 'INACTIVE'; // 고객 a-0077(활성)의 담당자
    renderActivity('/contacts/c-0004?tab=activity', { server: createCombined(inner) as ReturnType<typeof newServer> });
    const s = await logButton();
    expect(s.enabled).toBe(false);
    expect(s.reason).toBe('비활성 담당자에게는 활동을 기록할 수 없습니다.');
  });

  it('영업기회(종결 + 고객 보관): 고객 보관이 종결보다 우선 — 두 행위 모두 ACCOUNT_ARCHIVED', async () => {
    const inner = createFakeOpportunityServer();
    inner.customers.accounts.find((a) => a.id === 'a-0077')!.status = 'ARCHIVED'; // op-0421(실패)의 고객
    const server = createCombined(inner) as ReturnType<typeof newServer>;
    renderActivity('/opportunities/op-0421?tab=activity', { server });
    const log = await logButton();
    expect(log.enabled).toBe(false);
    expect(log.reason).toBe(ARCHIVED);
    const add = await addButton();
    expect(add.enabled).toBe(false);
    expect(add.reason).toBe(ARCHIVED);
  });

  it('비활성 버튼은 눌러도 모달이 열리지 않는다(활동·Task 모두)', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const u = userEvent.setup({ delay: null });
    renderActivity('/leads/l-0235?tab=activity', { base: 'lead' });
    const add = await addButton();
    await u.click(add.btn!);
    expect(screen.queryByRole('dialog')).toBeNull();
    const log = await logButton();
    await u.click(log.btn!);
    await screen.findByRole('dialog', { name: '활동을 기록합니다.' }); // 가능이므로 열린다
  });

  it('헤더 액션·⋯ 메뉴에는 두 행위가 나타나지 않는다(비활성으로 보여 주는 것은 탭·패널의 버튼뿐)', async () => {
    renderActivity('/opportunities/op-0412', { base: 'opportunity' });
    await screen.findByRole('heading', { level: 2, name: '라인 증설' });
    const actions = document.querySelector<HTMLElement>('[data-slot="record-actions"]');
    for (const name of ['＋ 활동 기록', '활동 기록', '＋ Task', 'Task 추가']) expect(actions ? within(actions).queryByRole('button', { name }) : null).toBeNull();
    expect(actions?.querySelectorAll('[data-action="log-activity"], [data-action="add-task"]') ?? []).toHaveLength(0);
    cleanup();
    renderActivity('/accounts/a-0031', { base: 'customer' });
    await screen.findByRole('heading', { level: 2, name: '세림전자' });
    const acts = document.querySelector<HTMLElement>('[data-slot="record-actions"]');
    expect(acts?.querySelectorAll('[data-action="log-activity"], [data-action="add-task"]') ?? []).toHaveLength(0);
    expect(within(acts!).queryByRole('button', { name: /활동 기록|Task/ })).toBeNull();
  });
});
