// 고객사·담당자 화면 시험 공통 — 셸(라우터) 안에서 실제 경로(/accounts …)를 그리고, 응답은 가짜 응답 계층(계약 기준)이 준다.
import { QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { render, waitFor } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { expect, vi } from 'vitest';
import { createApiClient } from '../../src/api/client';
import { createQueryClient } from '../../src/api/query';
import { buildRoutes } from '../../src/app/routes';
import { UserProvider } from '../../src/auth/UserContext';
import { ToastProvider } from '../../src/ui/toast';
import { FAKE_USERS } from '../../src/auth/fakeUsers';
import { PERM, type CurrentUser } from '../../src/auth/user';
import { ApiProvider } from '../../src/customer/api';
import { createFakeCustomerServer, type FakeCustomerServer, type ViewerRole } from '../../src/dev/customer/fakeCustomerServer';

export const REP: CurrentUser = { ...FAKE_USERS.SALES_REP, id: 'u-eunsol', name: '지은솔' };
export const MANAGER: CurrentUser = { ...FAKE_USERS.SALES_MANAGER, id: 'u-manager' };
export const ADMIN: CurrentUser = { ...FAKE_USERS.ADMIN, id: 'u-admin' };
/** 고객 조회만 있는 사용자(등록 권한 없음) */
export const READER: CurrentUser = { ...FAKE_USERS.SALES_REP, id: 'u-reader', permissions: [PERM.accountRead, PERM.contactRead] };

type Entry = string | { pathname: string; search?: string; hash?: string; state?: unknown };

export interface Env {
  server: FakeCustomerServer;
  router: ReturnType<typeof createMemoryRouter>;
}

export function setupDom() {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  sessionStorage.clear();
}

export function renderCustomer(entry: Entry, opts: { user?: CurrentUser; role?: ViewerRole; server?: FakeCustomerServer } = {}): Env & ReturnType<typeof render> {
  const server = opts.server ?? createFakeCustomerServer({ role: opts.role ?? 'rep' });
  const api = createApiClient({ fetch: server.fetch, getCsrfToken: () => 'test-csrf' });
  const router = createMemoryRouter(buildRoutes([], [], { auth: false }), { initialEntries: [entry] });
  const qc = createQueryClient();
  qc.setDefaultOptions({ queries: { retry: false, staleTime: 0 } });
  const utils = render(
    <QueryClientProvider client={qc}>
      <ApiProvider value={api}>
        <UserProvider initialUser={opts.user ?? REP}>
          <RouterProvider router={router} />
        </UserProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
  return { server, router, ...utils };
}

export const region = (name: string) => document.querySelector<HTMLElement>(`[data-state-region="${name}"]`);
export const rowIds = () => [...document.querySelectorAll<HTMLElement>('tr[data-row-id]')].map((tr) => tr.dataset.rowId!);
export async function rowsLoaded() {
  await waitFor(() => expect(document.querySelector('tr[data-row-id]')).toBeTruthy());
}
export const posts = (server: FakeCustomerServer, path: RegExp) => server.log.filter((r) => r.method === 'POST' && path.test(r.path));
export const patches = (server: FakeCustomerServer) => server.log.filter((r) => r.method === 'PATCH');

function ModalHost({ children }: { children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(true);
  return open ? children(() => setOpen(false)) : null;
}

/** 모달 하나만 그린다(셸·목록 없이 — 폼 시험을 가볍게). 라우터·조회·토스트·사용자는 화면과 같은 제공자 */
export function renderModal(ui: (close: () => void) => ReactNode, opts: { user?: CurrentUser; role?: ViewerRole; server?: FakeCustomerServer } = {}) {
  const server = opts.server ?? createFakeCustomerServer({ role: opts.role ?? 'rep' });
  const api = createApiClient({ fetch: server.fetch, getCsrfToken: () => 'test-csrf' });
  const router = createMemoryRouter([{ path: '*', element: <ModalHost>{ui}</ModalHost> }], { initialEntries: ['/'] });
  const qc = createQueryClient();
  qc.setDefaultOptions({ queries: { retry: false, staleTime: 0 } });
  const utils = render(
    <QueryClientProvider client={qc}>
      <ApiProvider value={api}>
        <UserProvider initialUser={opts.user ?? REP}>
          <ToastProvider>
            <RouterProvider router={router} />
          </ToastProvider>
        </UserProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
  return { server, router, ...utils };
}
