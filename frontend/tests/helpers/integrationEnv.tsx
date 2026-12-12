// V7-FE 연동 요청 화면 시험 공통 — 응답은 가짜 응답 계층(scripts/integration-fake.mjs, 계약 c202731 기준). 실서버 대조 아님.
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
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
import { ToastProvider } from '../../src/ui/toast';
import { createIntegrationFake, type IntegrationFake } from '../../scripts/integration-fake.mjs';

export const OPERATOR: CurrentUser = { ...FAKE_USERS.INTEGRATION_OPERATOR };
export const REP: CurrentUser = { ...FAKE_USERS.SALES_REP };

export function setupDom() {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  sessionStorage.clear();
}

/** 가짜 응답 계층을 `fetch`로 */
export function fakeFetchOf(fake: IntegrationFake): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      headers[k] = v;
    });
    const res = fake.handle({ method: init?.method ?? 'GET', url: String(input), headers, body: typeof init?.body === 'string' ? init.body : undefined });
    const type = res.status >= 400 ? 'application/problem+json' : 'application/json';
    return new Response(res.status === 204 ? null : res.body, { status: res.status, headers: { 'Content-Type': type, ...res.headers } });
  }) as typeof fetch;
}

function providers(fake: IntegrationFake, user: CurrentUser, child: ReactNode) {
  const api = createApiClient({ fetch: fakeFetchOf(fake), getCsrfToken: () => 'test-csrf' });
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

/** 셸 안의 실제 경로(`/admin/integrations?…`)를 그린다 */
export function renderIntegrations(entry = '/admin/integrations', opts: { user?: CurrentUser; fake?: IntegrationFake } = {}) {
  const fake = opts.fake ?? createIntegrationFake();
  const router = createMemoryRouter(buildRoutes([], [], { auth: false }), { initialEntries: [entry] });
  const utils = render(providers(fake, opts.user ?? OPERATOR, <RouterProvider router={router} />));
  return { fake, router, ...utils };
}

export const calls = (fake: IntegrationFake, method: string, path: RegExp) => fake.log.filter((r) => r.method === method && path.test(r.path));
