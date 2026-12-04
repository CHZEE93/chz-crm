// @vitest-environment jsdom
// FE-05: 개인 환경설정(/settings)의 화면 테마 세그먼트, 아바타 메뉴와의 공유, ≤720 진입점(상단바 톱니 + 가로 메뉴 끝 항목).
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildRoutes } from '../src/app/routes';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '../src/api/client';
import { createQueryClient } from '../src/api/query';
import { ApiProvider } from '../src/customer/api';
import { UserProvider } from '../src/auth/UserContext';
import { FAKE_USERS } from '../src/auth/fakeUsers';
import { PERM, type CurrentUser } from '../src/auth/user';
import { THEME_STORAGE_KEY, resetThemeState } from '../src/theme/theme';

const ALL: CurrentUser = { ...FAKE_USERS.SALES_MANAGER, id: 'all', permissions: Object.values(PERM) };

// 고객사 목록(V1-FE)이 실제 화면이라 조회 환경이 필요하다 — 응답이 오지 않는 API
const PENDING_API = createApiClient({ fetch: () => new Promise<Response>(() => {}) });

function renderAt(path: string) {
  const router = createMemoryRouter(buildRoutes([], undefined, { auth: false }), { initialEntries: [path] });
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <ApiProvider value={PENDING_API}>
        <UserProvider initialUser={ALL}>
          <RouterProvider router={router} />
        </UserProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.localStorage.clear();
  resetThemeState();
  document.documentElement.removeAttribute('data-theme');
});
afterEach(() => cleanup());

describe('개인 환경설정(/settings) — 화면 테마', () => {
  it('제목과 3선택지 라디오 그룹(시스템 설정 따름·라이트·다크)만 둔다', () => {
    renderAt('/settings');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('개인 환경설정');
    const group = screen.getAllByRole('radiogroup', { name: /테마/ })[0]!;
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['시스템 설정 따름', '라이트', '다크']);
    expect(within(group).getByRole('radio', { name: '시스템 설정 따름' }).getAttribute('aria-checked')).toBe('true');
  });

  it('고르면 저장되고 data-theme이 바뀌며, 화살표 키로도 바꾼다', () => {
    renderAt('/settings');
    const group = screen.getAllByRole('radiogroup', { name: /테마/ })[0]!;
    fireEvent.click(within(group).getByRole('radio', { name: '다크' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    expect(within(group).getByRole('radio', { name: '라이트' }).getAttribute('aria-checked')).toBe('true');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('아바타 메뉴 세그먼트와 같은 선택을 공유한다', () => {
    renderAt('/settings');
    fireEvent.click(screen.getByRole('button', { name: /사용자 메뉴/ }));
    const menu = screen.getByRole('dialog', { name: '사용자 메뉴' });
    fireEvent.click(within(menu).getByRole('radio', { name: '다크' }));
    const page = screen.getAllByRole('radiogroup', { name: /테마/ }).find((g) => !menu.contains(g))!;
    expect(within(page).getByRole('radio', { name: '다크' }).getAttribute('aria-checked')).toBe('true');
  });
});

describe('≤720 진입점', () => {
  it('상단바에 환경설정 링크(톱니)가 있고 /settings 로 간다 — CSS가 720 이하에서만 보인다', () => {
    renderAt('/accounts');
    const link = screen.getByRole('link', { name: '개인 환경설정 (화면 테마)' });
    expect(link.getAttribute('href')).toBe('/settings');
    expect(link.className).toContain('c-settings-link');
  });

  it('상단 가로 메뉴(내비) 끝의 `환경설정` 항목도 있다', () => {
    renderAt('/accounts');
    const nav = screen.getByRole('navigation', { name: '주 메뉴' });
    expect(within(nav).getByRole('link', { name: '환경설정' }).getAttribute('href')).toBe('/settings');
  });
});
