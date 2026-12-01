// @vitest-environment jsdom
/**
 * FE-03b 셸 연결 — loader가 API 클라이언트의 ApiError를 던지면 화면 오류 경계(ScreenErrorBoundary)가
 * 404·403·401·500·409·412·네트워크를 처리하고 요청 참조를 보여 준다. 셸(내비)은 유지된다.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient, onSessionExpired } from '../src/api';
import { ScreenErrorBoundary } from '../src/app/routes';
import { SCREENS } from '../src/app/screens';
import { UserProvider } from '../src/auth/UserContext';
import { FAKE_USERS } from '../src/auth/fakeUsers';
import { PERM, type CurrentUser } from '../src/auth/user';
import { MSG } from '../src/pages/states';
import { AppShell } from '../src/shell/AppShell';
import { TRACE, fakeFetch, problem, type Reply } from './helpers/fakeFetch';

const ALL: CurrentUser = { ...FAKE_USERS.SALES_MANAGER, id: 'all', permissions: Object.values(PERM) };

function renderWith(reply: Reply) {
  const f = fakeFetch(reply);
  const api = createApiClient({ fetch: f.fetch });
  const routes: RouteObject[] = [
    {
      path: '/',
      Component: AppShell,
      children: [
        {
          ErrorBoundary: ScreenErrorBoundary,
          children: [
            {
              path: 'accounts/:id',
              handle: { title: '고객사', screen: SCREENS.find((s) => s.path === 'accounts/:id') },
              loader: ({ params, request }) => api.get(`/accounts/${params.id}`, { signal: request.signal }),
              Component: () => <p>loaded</p>,
            },
          ],
        },
      ],
    },
  ];
  const router = createMemoryRouter(routes, { initialEntries: ['/accounts/A-1'] });
  render(
    <UserProvider initialUser={ALL}>
      <RouterProvider router={router} />
    </UserProvider>,
  );
  return f.calls;
}

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
});
afterEach(() => cleanup());

describe('ScreenErrorBoundary + ApiError', () => {
  it('404 → 찾을 수 없음 + 요청 참조 + 목록으로, 셸 유지', async () => {
    renderWith(problem(404, 'NOT_FOUND'));
    const alert = await screen.findByRole('alert');
    expect(alert.getAttribute('data-error')).toBe('not-found');
    expect(alert.textContent).toContain(MSG.notFound);
    expect(alert.textContent).toContain(TRACE);
    expect(within(alert).getByRole('link', { name: '목록으로' }).getAttribute('href')).toBe('/accounts');
    expect(screen.getByRole('navigation', { name: '주 메뉴' })).toBeTruthy();
  });

  it('403 → 권한 없음 + 요청 참조', async () => {
    renderWith(problem(403, 'FORBIDDEN'));
    const alert = await screen.findByRole('alert');
    expect(alert.getAttribute('data-error')).toBe('forbidden');
    expect(alert.textContent).toContain(TRACE);
  });

  it('401 → 세션 만료 신호 + 안내(로그인 모달은 FE-04)', async () => {
    const seen = vi.fn();
    const off = onSessionExpired(seen);
    renderWith(problem(401, 'UNAUTHENTICATED', { nextAction: 'LOGIN' }));
    const alert = await screen.findByRole('alert');
    off();
    expect(alert.getAttribute('data-error')).toBe('unauthenticated');
    expect(alert.textContent).toContain(MSG.sessionExpired);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('500 → 문서 문구 + 요청 참조 + 새로고침(재조회)', async () => {
    const calls = renderWith(problem(500, 'INTERNAL_ERROR', { detail: '내부 정보 없음' }));
    const alert = await screen.findByRole('alert');
    expect(alert.getAttribute('data-error')).toBe('server');
    expect(alert.textContent).toContain('요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.');
    expect(alert.textContent).toContain(TRACE);
    within(alert).getByRole('button', { name: '새로고침' }).click();
    await vi.waitFor(() => expect(calls.length).toBe(2));
  });

  it('409(알 수 없는 코드) → 서버 문구 + 요청 참조', async () => {
    renderWith(problem(409, 'FUTURE_RULE', { detail: '새 규칙입니다.' }));
    const alert = await screen.findByRole('alert');
    expect(alert.getAttribute('data-error-code')).toBe('FUTURE_RULE');
    expect(alert.textContent).toContain('새 규칙입니다.');
    expect(alert.textContent).toContain(TRACE);
  });

  it('412 → 동시 수정 문구 + 최신 내용 불러오기', async () => {
    renderWith(problem(412, 'VERSION_CONFLICT', { nextAction: 'RELOAD', currentVersion: 3 }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('다른 사용자가 먼저 수정했습니다.');
    expect(within(alert).getByRole('button', { name: '최신 내용 불러오기' })).toBeTruthy();
  });

  it('네트워크 오류 → 연결 안내 + 다시 시도', async () => {
    renderWith(new TypeError('Failed to fetch'));
    const alert = await screen.findByRole('alert');
    expect(alert.getAttribute('data-error-code')).toBe('network');
    expect(within(alert).getByRole('button', { name: '다시 시도' })).toBeTruthy();
  });
});
