// Task 화면 시험 공통 — 셸(라우터) 안에서 실제 경로(/tasks …)를 그리고, 응답은 가짜 응답 계층(계약 기준, 고정 시각)이 준다.
import { QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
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
import { createFakeTaskServer, type FakeTaskServer, type TaskViewerRole } from '../../src/dev/task/fakeTaskServer';
import { ToastProvider } from '../../src/ui/toast';

export const REP: CurrentUser = { ...FAKE_USERS.SALES_REP, id: 'u-eunsol', name: '지은솔' };
export const MANAGER: CurrentUser = { ...FAKE_USERS.SALES_MANAGER, id: 'u-manager', name: '한도윤' };
/** Task 조회만 있는 사용자(등록·완료 권한 없음, 연결 대상 조회도 없음) */
export const READER: CurrentUser = { ...FAKE_USERS.SALES_REP, id: 'u-eunsol', permissions: [PERM.taskRead] };

type Entry = string | { pathname: string; search?: string; hash?: string; state?: unknown };

export function setupDom() {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  sessionStorage.clear();
}

function providers(server: FakeTaskServer, user: CurrentUser, child: ReactNode) {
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

export function renderTasks(entry: Entry, opts: { user?: CurrentUser; role?: TaskViewerRole; server?: FakeTaskServer } = {}) {
  const user = opts.user ?? (opts.role === 'manager' ? MANAGER : REP);
  const server = opts.server ?? createFakeTaskServer({ role: opts.role ?? (user === MANAGER ? 'manager' : 'rep') });
  const router = createMemoryRouter(buildRoutes([], [], { auth: false }), { initialEntries: [entry] });
  const utils = render(providers(server, user, <RouterProvider router={router} />));
  return { server, router, ...utils };
}

function ModalHost({ children }: { children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(true);
  return open ? children(() => setOpen(false)) : null;
}

/** 모달 하나만 그린다(셸·목록 없이 — 폼 시험을 가볍게) */
export function renderTaskModal(ui: (close: () => void) => ReactNode, opts: { user?: CurrentUser; role?: TaskViewerRole; server?: FakeTaskServer } = {}) {
  const user = opts.user ?? (opts.role === 'manager' ? MANAGER : REP);
  const server = opts.server ?? createFakeTaskServer({ role: opts.role ?? (user === MANAGER ? 'manager' : 'rep') });
  const router = createMemoryRouter([{ path: '*', element: <ModalHost>{ui}</ModalHost> }], { initialEntries: ['/'] });
  const utils = render(providers(server, user, <RouterProvider router={router} />));
  return { server, router, ...utils };
}

export const region = (name: string) => document.querySelector<HTMLElement>(`[data-state-region="${name}"]`);
export const rowIds = () => [...document.querySelectorAll<HTMLElement>('tr[data-row-id]')].map((tr) => tr.dataset.rowId!);
export async function rowsLoaded() {
  await waitFor(() => expect(document.querySelector('tr[data-row-id]')).toBeTruthy());
}
export const posts = (server: FakeTaskServer, path: RegExp) => server.log.filter((r) => r.method === 'POST' && path.test(r.path));
export const patches = (server: FakeTaskServer) => server.log.filter((r) => r.method === 'PATCH');
export const gets = (server: FakeTaskServer, path: RegExp) => server.log.filter((r) => r.method === 'GET' && path.test(r.path));
