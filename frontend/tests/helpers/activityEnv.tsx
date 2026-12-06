// 활동 화면 시험 공통 — 고객·Lead·영업기회 가짜 응답 계층을 활동 가짜 응답 계층(고정 시각)으로 감싸고, 실제 경로를 셸 안에서 그린다.
import { QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { expect, vi } from 'vitest';
import { createApiClient } from '../../src/api/client';
import { createQueryClient } from '../../src/api/query';
import { buildRoutes } from '../../src/app/routes';
import { FAKE_USERS } from '../../src/auth/fakeUsers';
import { PERM, type CurrentUser } from '../../src/auth/user';
import { UserProvider } from '../../src/auth/UserContext';
import { ApiProvider } from '../../src/customer/api';
import { createFakeCustomerServer } from '../../src/dev/customer/fakeCustomerServer';
import { createFakeLeadServer } from '../../src/dev/lead/fakeLeadServer';
import { createFakeOpportunityServer } from '../../src/dev/opportunity/fakeOpportunityServer';
import { createCombined } from '../../src/dev/activity/composite';
import type { FakeTaskServer } from '../../src/dev/task/fakeTaskServer';
import type { ActivityRole, FakeActivity, FakeActivityServer } from '../../src/dev/activity/fakeActivityServer';
import { ToastProvider } from '../../src/ui/toast';

export const REP: CurrentUser = { ...FAKE_USERS.SALES_REP, id: 'u-eunsol', name: '지은솔' };
export const MANAGER: CurrentUser = { ...FAKE_USERS.SALES_MANAGER, id: 'u-manager', name: '한도윤' };
/** 활동 조회만 있고 기록 권한은 없는 사용자 */
export const READER: CurrentUser = { ...REP, permissions: REP.permissions.filter((p) => p !== PERM.activityCreate) };
/** 활동 조회 권한이 없는 사용자(탭이 없다) */
export const NO_ACTIVITY: CurrentUser = { ...REP, permissions: REP.permissions.filter((p) => p !== PERM.activityRead && p !== PERM.activityCreate) };

/** 시험이 시각을 고정하는 지금(2026-12-01 14:00 KST, 가짜 서버 NOW와 같은 날) */
export const FIXED_NOW = new Date('2026-12-01T05:00:00Z');

type Entry = string | { pathname: string; search?: string; hash?: string; state?: unknown };
export type Base = 'customer' | 'lead' | 'opportunity';

export function setupDom() {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  sessionStorage.clear();
}

export interface ActivityEnvOpts {
  user?: CurrentUser;
  role?: ActivityRole;
  base?: Base;
  activities?: FakeActivity[];
  server?: FakeActivityServer;
  /** 서버가 단건 availableActions에 `log-activity`·`add-task`를 주는지(권한 없음 = 항목 없음). 기본 둘 다 준다 */
  perms?: { activity?: boolean; task?: boolean };
}

export function newServer(opts: ActivityEnvOpts = {}): FakeActivityServer & { taskServer: FakeTaskServer } {
  if (opts.server) return opts.server as FakeActivityServer & { taskServer: FakeTaskServer };
  const role = opts.role ?? (opts.user === MANAGER ? 'manager' : 'rep');
  const base = opts.base ?? 'customer';
  const inner = base === 'opportunity' ? createFakeOpportunityServer({ role }) : base === 'lead' ? createFakeLeadServer({ role }) : createFakeCustomerServer({ role });
  return createCombined(inner, { role, activities: opts.activities, perms: opts.perms });
}

function providers(server: FakeActivityServer, user: CurrentUser, child: ReactNode) {
  const api = createApiClient({ fetch: server.fetch, getCsrfToken: () => 'test-csrf' });
  const qc = createQueryClient();
  qc.setDefaultOptions({ queries: { retry: false, staleTime: 0 } });
  return (
    <QueryClientProvider client={qc}>
      <ApiProvider value={api}>
        <UserProvider initialUser={user}>
          <ToastProvider>{child}</ToastProvider>
        </UserProvider>
      </ApiProvider>
    </QueryClientProvider>
  );
}

/** 실제 경로(`/opportunities/op-0412?tab=activity` 등)를 셸 안에서 그린다 */
export function renderActivity(entry: Entry, opts: ActivityEnvOpts = {}) {
  const user = opts.user ?? REP;
  const server = newServer(opts);
  const router = createMemoryRouter(buildRoutes([], [], { auth: false }), { initialEntries: [entry] });
  const utils = render(providers(server, user, <RouterProvider router={router} />));
  return { server, router, ...utils };
}

function Host({ children }: { children: ReactNode }) {
  const [open] = useState(true);
  return open ? <>{children}</> : null;
}

/** 화면 조각 하나만 그린다(셸 없이 — 가볍게). 라우터·조회·토스트·사용자는 화면과 같은 제공자 */
export function renderPiece(ui: ReactNode, opts: ActivityEnvOpts = {}) {
  const user = opts.user ?? REP;
  const server = newServer(opts);
  const router = createMemoryRouter([{ path: '*', element: <Host>{ui}</Host> }], { initialEntries: ['/'] });
  const utils = render(providers(server, user, <RouterProvider router={router} />));
  return { server, router, ...utils };
}

export type User = ReturnType<typeof userEvent.setup>;

export const timeline = () => document.querySelector<HTMLElement>('[data-slot="activity-timeline"]')!;
export const region = (name = 'activity-timeline') => document.querySelector<HTMLElement>(`[data-state-region="${name}"]`);
/** 타임라인 항목 id 순서(위 → 아래) */
export const itemIds = () => [...document.querySelectorAll<HTMLElement>('[data-activity-id]')].map((li) => li.dataset.activityId!);
export const dayHeads = () => [...document.querySelectorAll<HTMLElement>('.c-act-dayh time')].map((t) => t.textContent!);
export const feedGets = (server: FakeActivityServer) => server.log.filter((r) => r.method === 'GET' && r.path === '/activities');
export const lastFeedQuery = (server: FakeActivityServer) => feedGets(server).at(-1)!.query;

export async function timelineLoaded() {
  await waitFor(() => expect(document.querySelector('[data-activity-id], [data-state-region="activity-timeline"][data-state="empty"], [data-state-region="activity-timeline"][data-state="error"]')).toBeTruthy());
}

/** 칸을 눌러 초점을 두고 한 번에 붙여 넣는다(글자마다 키 이벤트를 보내면 느리다) */
export async function fill(user: User, el: HTMLElement, text: string) {
  await user.click(el);
  await user.paste(text);
}

export const dialog = () => screen.getByRole('dialog');
export const inDialog = () => within(dialog());

/** 기본 고객이 아닌 곳에서도 쓰는 25건짜리 활동(더 보기 시험) */
export function manyActivities(n: number): FakeActivity[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `m-${String(i + 1).padStart(3, '0')}`,
    activityType: 'CALL' as const,
    subject: `통화 ${i + 1}`,
    body: null,
    durationMin: null,
    // 하루 간격 — 번호가 클수록 최신
    occurredAt: new Date(Date.UTC(2026, 10, 1, 5, 0, 0) + i * 3_600_000).toISOString(),
    author: { id: 'u-eunsol', name: '지은솔' },
    account: { id: 'a-0031', accountNumber: 'A-0031', name: '세림전자' },
    contact: null,
    lead: null,
    opportunity: null,
    version: 1,
    createdAt: '2026-11-20T01:00:00Z',
    updatedAt: '2026-11-20T01:00:00Z',
  }));
}
