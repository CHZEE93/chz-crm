import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { createQueryClient } from './api/query';
import { buildRoutes } from './app/routes';
import { api } from './api';
import { AuthProvider } from './auth/AuthProvider';
import { startThemeSync } from './theme/theme';
import './styles/app.css';

const container = document.getElementById('root');
if (!container) throw new Error('#root 요소가 없습니다.');

// 테마: OS 설정 변경(시스템 선택일 때)·다른 탭의 변경을 따라간다. 첫 그리기 전 적용은 public/theme-init.js(FE-05)
startThemeSync();

// 라우터는 React 트리 밖에서 한 번만 만든다(React Router 문서 권고).
const router = createBrowserRouter(buildRoutes());
const queryClient = createQueryClient();

// 개발 전용(운영 빌드에서는 상수로 접혀 빠진다 — check-dev-only): 브라우저 확인 스크립트(login-check)가 세션 만료(401)를 일으키는 데 쓴다
if (import.meta.env.DEV || import.meta.env.MODE === 'devtools') (window as unknown as { __chzDevApi?: typeof api }).__chzDevApi = api;

createRoot(container).render(
  <StrictMode>
    {/* 사용자·권한은 AuthProvider가 /auth/me로 받아 RequireAuth(셸 경로)가 공급한다. 가짜 사용자는 개발 전용(AvatarMenu DevUserSwitch) */}
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
