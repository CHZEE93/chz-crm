// 견적 수락 시험 공통 — 모달 하나(또는 임의의 UI)를 가짜 응답 계층(계약 ad6bcaa 기준, 고정 시각) 위에 그린다. 실서버 대조 아님.
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { createApiClient } from '../../src/api/client';
import { createQueryClient } from '../../src/api/query';
import { FAKE_USERS } from '../../src/auth/fakeUsers';
import type { CurrentUser } from '../../src/auth/user';
import { UserProvider } from '../../src/auth/UserContext';
import { ApiProvider } from '../../src/customer/api';
import { ACCOUNT, QUOTATION_ID, SERVER_NOW, createFakeAcceptServer, type FakeAcceptOptions, type FakeAcceptServer } from '../../src/dev/quotation-accept/fakeAcceptServer';
import { AcceptModal, type AcceptModalProps } from '../../src/quotation-accept';
import { ToastProvider } from '../../src/ui/toast';

export const REP: CurrentUser = { ...FAKE_USERS.SALES_REP, id: 'u-eunsol', name: '지은솔' };
export const NOW = () => new Date(SERVER_NOW);

export function setupDom() {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  sessionStorage.clear();
}

export function providers(server: FakeAcceptServer, user: CurrentUser, child: ReactNode) {
  const api = createApiClient({ fetch: server.fetch, getCsrfToken: () => 'test-csrf' });
  const qc = createQueryClient();
  qc.setDefaultOptions({ queries: { retry: false, staleTime: 0 } });
  return (
    <QueryClientProvider client={qc}>
      <ApiProvider value={api}>
        <UserProvider initialUser={user} settings={null}>
          <ToastProvider>
            <MemoryRouter>{child}</MemoryRouter>
          </ToastProvider>
        </UserProvider>
      </ApiProvider>
    </QueryClientProvider>
  );
}

function Host({ children }: { children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(true);
  return open ? children(() => setOpen(false)) : null;
}

export function renderAccept(opts: FakeAcceptOptions & { server?: FakeAcceptServer; user?: CurrentUser; props?: Partial<AcceptModalProps> } = {}) {
  const server = opts.server ?? createFakeAcceptServer(opts);
  const done: unknown[] = [];
  const utils = render(
    providers(
      server,
      opts.user ?? REP,
      <Host>
        {(close) => (
          <AcceptModal
            quotationId={QUOTATION_ID}
            account={ACCOUNT}
            revision={server.revision()}
            now={NOW}
            timezone="Asia/Seoul"
            onDone={(r) => {
              done.push(r);
              close();
            }}
            onClose={close}
            {...opts.props}
          />
        )}
      </Host>,
    ),
  );
  return { server, done, ...utils };
}
