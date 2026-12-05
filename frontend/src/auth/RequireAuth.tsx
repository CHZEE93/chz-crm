/**
 * 인증 게이트 (FE-04): 셸 경로 전체를 감싼다.
 *  - 세션 확인 중 → 로딩, 확인 실패(서버·네트워크) → 오류 + 다시 시도, 미인증 → `/login`(원래 경로를 state.from으로 넘김)
 *  - 인증됨 → `/auth/me` 값을 UserProvider로 공급하고 셸(Outlet)과 세션 만료 모달을 그린다
 * 이 게이트는 화면 편의다. 최종 판단은 서버(401/403/404)이며 그 처리는 ScreenErrorBoundary가 한다.
 */
import { Navigate, Outlet, useLocation } from 'react-router';
import { describeError } from '../api';
import { LoadingBox } from '../ui/states';
import { useAuth } from './AuthProvider';
import { SessionExpiredModal } from './SessionExpiredModal';
import { UserProvider } from './UserContext';

export function RequireAuth() {
  const auth = useAuth();
  const location = useLocation();

  if (auth.status === 'loading') {
    return (
      <main className="p-body" id="main">
        <LoadingBox text="세션을 확인하는 중입니다." />
      </main>
    );
  }
  if (auth.status === 'error') {
    const d = describeError(auth.error);
    return (
      <main className="p-body" id="main">
        <section className="p-card c-page-state" data-state="error" data-state-region="session" role="alert">
          <div className="p-empty">
            <b>서버에 연결하지 못했습니다.</b>
            <span>{d.message}</span>
            <button className="p-btn" type="button" onClick={auth.retry}>
              다시 시도
            </button>
          </div>
        </section>
      </main>
    );
  }
  if (auth.status === 'unauthenticated' || !auth.session) {
    return <Navigate to="/login" replace state={auth.loggedOut ? undefined : { from: `${location.pathname}${location.search}${location.hash}` }} />;
  }
  const { user, settings, stages, offline } = auth.session;
  return (
    <UserProvider initialUser={user} settings={settings} stages={stages} allowSwitch={offline === true}>
      <Outlet />
      <SessionExpiredModal />
    </UserProvider>
  );
}
