/**
 * 로그인 화면 `/login` (FE-04) — 이메일·비밀번호, 실패·잠금·429 안내, 로그인 뒤 원래 가려던 경로로 복귀.
 * 셸(.p-app 내비·상단바) 밖의 화면이다. 루트에 `.p-app c-login-app`을 달아 .p-app 범위의 대비 보정(링크·오류 글자색 등)을 그대로 받는다
 * (`c-login-app`이 .p-app의 내비+본문 그리드 배치만 풀어 준다 — crm-ext.css).
 * 화면 테마 3선택지(FE-05, design-system-mapping §10.3 ③): 카드 아래쪽에 ThemeSetting을 둔다 — 로그인 전에도 바꿀 수 있다. 저장·OS 변경 감지는 main.tsx의 startThemeSync.
 * 세션 만료 로그인 모달(SessionExpiredModal)에는 두지 않는다.
 */
import { useEffect, useId, useRef } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { describeError } from '../api';
import { ThemeSetting } from '../theme/ThemeChoice';
import { LoadingBox } from '../ui/states';
import { useAuth } from './AuthProvider';
import { LoginFields, LoginNoticeBanner, useLoginForm } from './loginForm';

/** 로그인 뒤 돌아갈 경로: 앱 안 경로만(같은 출처 `/…`), 로그인 화면 자신·`//` 시작은 홈으로 */
export function safeReturnPath(from: unknown): string {
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//') || from.startsWith('/\\')) return '/';
  if (from === '/login' || from.startsWith('/login?') || from.startsWith('/login/') || from.startsWith('/login#')) return '/';
  return from;
}

/** 로그인 화면이 열리면 이메일 칸에 초점(키보드만으로 바로 입력) */
function FocusEmail() {
  const marker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    marker.current?.closest('form')?.querySelector<HTMLInputElement>('input[type="email"]')?.focus();
  }, []);
  return <span ref={marker} hidden />;
}

export function LoginPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = safeReturnPath((location.state as { from?: unknown } | null)?.from);
  const titleId = useId();

  useEffect(() => {
    document.title = '로그인 · CHZ CRM';
  }, []);

  const form = useLoginForm({
    login: auth.login,
    // 같은 사용자의 만료 뒤 재로그인이면 원래 경로, 다른 사용자면 홈(이전 사용자의 화면·캐시를 잇지 않는다)
    onSuccess: ({ userChanged }) => navigate(userChanged ? '/' : from, { replace: true }),
  });

  // 이미 로그인한 채 /login을 열었다(만료 상태가 아님) → 원래 경로나 홈으로. 방금 이 화면에서 로그인하는 중(form.busy)에는 onSuccess가 이동한다.
  if (auth.status === 'authenticated' && !auth.expired && !form.busy) return <Navigate to={from} replace />;

  if (auth.status === 'loading') {
    return (
      <div className="p-app c-login-app">
        <main className="c-login" id="main">
          <LoadingBox text="세션을 확인하는 중입니다." />
        </main>
      </div>
    );
  }

  if (auth.status === 'error') {
    const d = describeError(auth.error);
    return (
      <div className="p-app c-login-app">
        <main className="c-login" id="main">
          <section className="p-card c-login-card" data-state="error" data-state-region="login" role="alert">
            <div className="p-empty">
              <b>서버에 연결하지 못했습니다.</b>
              <span>{d.message}</span>
              <button className="p-btn" type="button" onClick={auth.retry}>
                다시 시도
              </button>
            </div>
          </section>
        </main>
      </div>
    );
  }

  return (
    <div className="p-app c-login-app">
      <main className="c-login" id="main">
        <section className="p-card c-login-card" aria-labelledby={titleId}>
          <form className="c-login-form" id={form.formId} onSubmit={form.onSubmit} noValidate aria-busy={form.busy || undefined} data-slot="login-form">
            <fieldset className="c-fieldset" disabled={form.busy}>
              <FocusEmail />
              <div className="c-login-brand">CHZ CRM</div>
              <h1 id={titleId} className="c-login-title">
                로그인
              </h1>
              <LoginNoticeBanner form={form} />
              <LoginFields form={form} autoFocus="email" />
              <div className="c-login-actions">
                <span className="p-hint c-f-hint" data-slot="submit-reason">
                  {form.reason}
                </span>
                <button className="p-btn strong" type="submit" disabled={!form.canSubmit} data-action="submit">
                  {form.busy ? (
                    <>
                      <span className="c-spin" aria-hidden="true" /> 로그인 중…
                    </>
                  ) : (
                    '로그인'
                  )}
                </button>
              </div>
            </fieldset>
          </form>
          <div className="c-login-theme" data-slot="login-theme">
            <ThemeSetting />
          </div>
        </section>
      </main>
    </div>
  );
}
