import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { createQueryClient } from './api/query';
import { buildRoutes } from './app/routes';
import { UserProvider } from './auth/UserContext';
import { DEFAULT_FAKE_ROLE, FAKE_USERS } from './auth/fakeUsers';
import './styles/app.css';

const container = document.getElementById('root');
if (!container) throw new Error('#root 요소가 없습니다.');

// 라우터는 React 트리 밖에서 한 번만 만든다(React Router 문서 권고).
const router = createBrowserRouter(buildRoutes());
const queryClient = createQueryClient();

createRoot(container).render(
  <StrictMode>
    {/* FE-04 전까지 고정 가짜 사용자. FE-04가 /auth/me 결과로 바꾼다 */}
    <UserProvider initialUser={FAKE_USERS[DEFAULT_FAKE_ROLE]}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </UserProvider>
  </StrictMode>,
);
