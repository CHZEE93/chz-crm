// 견적 전이 화면 시험 공통 — 응답은 가짜 응답 계층(계약 fc3849c 기준, 고정 시계)이 준다. 실서버 대조 아님.
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { vi } from 'vitest';
import { createApiClient } from '../../src/api/client';
import { createQueryClient } from '../../src/api/query';
import { buildRoutes } from '../../src/app/routes';
import { FAKE_USERS } from '../../src/auth/fakeUsers';
import type { CurrentUser } from '../../src/auth/user';
import { UserProvider } from '../../src/auth/UserContext';
import { ApiProvider } from '../../src/customer/api';
import { createFakeQuotationServer, type FakeQuotationServer, type QuotationViewerRole } from '../../src/dev/quotation/fakeQuotationServer';
import { ToastProvider } from '../../src/ui/toast';

export const REP: CurrentUser = { ...FAKE_USERS.SALES_REP, id: 'u-eunsol', name: '지은솔' };
export const MANAGER: CurrentUser = { ...FAKE_USERS.SALES_MANAGER, id: 'u-manager', name: '한도윤' };

export function setupDom() {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  sessionStorage.clear();
}

function providers(server: FakeQuotationServer, user: CurrentUser, child: ReactNode) {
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

const roleOf = (user: CurrentUser): QuotationViewerRole => (user === MANAGER ? 'manager' : 'rep');

/** 셸 안의 실제 경로(`/quotes/approvals` …)를 그린다 */
export function renderQuotes(entry: string, opts: { user?: CurrentUser; server?: FakeQuotationServer } = {}) {
  const user = opts.user ?? MANAGER;
  const server = opts.server ?? createFakeQuotationServer({ role: roleOf(user) });
  const router = createMemoryRouter(buildRoutes([], [], { auth: false }), { initialEntries: [entry] });
  const utils = render(providers(server, user, <RouterProvider router={router} />));
  return { server, router, ...utils };
}

function Host({ children }: { children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(true);
  return open ? children(() => setOpen(false)) : null;
}

/** 컴포넌트 하나만 그린다(셸·목록 없이) */
export function renderWith(ui: ReactNode, opts: { user?: CurrentUser; server?: FakeQuotationServer } = {}) {
  const user = opts.user ?? MANAGER;
  const server = opts.server ?? createFakeQuotationServer({ role: roleOf(user) });
  const router = createMemoryRouter([{ path: '*', element: <Host>{() => ui}</Host> }], { initialEntries: ['/'] });
  const utils = render(providers(server, user, <RouterProvider router={router} />));
  return { server, router, ...utils };
}

export const posts = (server: FakeQuotationServer, path: RegExp) => server.log.filter((r) => r.method === 'POST' && path.test(r.path));
