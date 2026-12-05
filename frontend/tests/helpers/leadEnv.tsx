// Lead 화면 시험 공통 — 고객사·담당자 시험 환경(customerEnv)에 Lead 가짜 응답 계층을 꽂는다.
import { screen, waitFor, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { expect } from 'vitest';
import { PERM, type CurrentUser } from '../../src/auth/user';
import { FAKE_USERS } from '../../src/auth/fakeUsers';
import { createFakeLeadServer, type FakeLeadServer, type ViewerRole } from '../../src/dev/lead/fakeLeadServer';
import { MANAGER, REP, renderCustomer, renderModal, setupDom } from './customerEnv';

export { MANAGER, REP, setupDom };
export { region, posts, patches } from './customerEnv';

/** Lead 조회만 있는 사용자(등록 권한 없음) */
export const LEAD_READER: CurrentUser = { ...FAKE_USERS.SALES_REP, id: 'u-eunsol', name: '지은솔', permissions: [PERM.leadRead] };

export type User = ReturnType<typeof userEvent.setup>;

export function renderLead(entry: Parameters<typeof renderCustomer>[0], opts: { user?: CurrentUser; role?: ViewerRole; server?: FakeLeadServer } = {}) {
  const server = opts.server ?? createFakeLeadServer({ role: opts.role ?? 'rep' });
  const env = renderCustomer(entry, { user: opts.user, server });
  return { ...env, server };
}

export function renderLeadModal(ui: (close: () => void) => React.ReactNode, opts: { user?: CurrentUser; role?: ViewerRole; server?: FakeLeadServer } = {}) {
  const server = opts.server ?? createFakeLeadServer({ role: opts.role ?? 'rep' });
  const env = renderModal(ui, { user: opts.user, server });
  return { ...env, server };
}

export const asManager = (): { user: CurrentUser; role: ViewerRole } => ({ user: MANAGER, role: 'manager' });

export const header = () => document.querySelector<HTMLElement>('.c-rh-title')!;
export const pathBar = () => document.querySelector<HTMLElement>('[data-slot="stage-bar"]')!;
export const step = (id: string) => pathBar().querySelector<HTMLElement>(`[data-stage-id="${id}"]`)!;

export async function leadLoaded(name: string | RegExp) {
  await waitFor(() => expect(screen.getByRole('heading', { level: 2, name })).toBeTruthy());
}
export async function listLoaded() {
  await waitFor(() => expect(document.querySelector('tr[data-row-id]')).toBeTruthy());
}
export async function openMore(user: User) {
  await user.click(within(header()).getByRole('button', { name: '더보기' }));
  return screen.getByRole('menu');
}
/** 칸을 눌러 초점을 두고 한 번에 붙여 넣는다(글자마다 키 이벤트를 보내면 느리다) */
export async function fill(user: User, el: HTMLElement, text: string) {
  await user.click(el);
  await user.paste(text);
}
