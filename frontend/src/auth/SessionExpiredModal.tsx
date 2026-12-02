/**
 * 세션 만료 로그인 모달 (FE-04, screen-spec §10 "세션 만료": 현재 화면 위에 로그인 모달, 입력 유지).
 *
 * 화면은 그대로 두고 그 위에 모달만 띄운다(입력 중이던 폼·스크롤·서랍이 살아 있다). 다시 로그인하면 모달을 내리고 초점은 모달을 연
 * 요소(만료 신호가 왔을 때 초점이 있던 곳)로 돌아간다. 실패한 원 요청은 **자동으로 다시 보내지 않는다** — 사용자가 다시 실행한다.
 * 다른 사용자로 로그인하면 이전 사용자의 데이터가 남지 않도록 캐시를 비우고 홈으로 이동한다(AuthProvider.login의 userChanged).
 * 닫기(Esc·바깥 클릭)는 없다 — 나가려면 `로그인 화면으로`.
 */
import { useId } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { MSG } from '../pages/states';
import { Layer } from '../ui/Layer';
import { useAuth } from './AuthProvider';
import { LoginFields, LoginNoticeBanner, useLoginForm } from './loginForm';

const noop = () => {};

function ExpiredDialog() {
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const titleId = useId();
  const reasonId = useId();
  const form = useLoginForm({
    defaultEmail: auth.session?.user.email ?? '',
    login: auth.login,
    onSuccess: ({ userChanged }) => {
      if (userChanged) navigate('/', { replace: true });
    },
  });
  const goLogin = () => navigate('/login', { replace: true, state: { from: `${location.pathname}${location.search}${location.hash}` } });
  return (
    <Layer kind="modal" labelledBy={titleId} onClose={noop} busy={form.busy} dismissOnBackdrop={false}>
      <form className="c-modal-form" id={form.formId} onSubmit={form.onSubmit} noValidate aria-busy={form.busy || undefined} data-slot="session-expired-form">
        <fieldset className="c-fieldset" disabled={form.busy}>
          <div className="p-modal-h">
            <h2 id={titleId}>{MSG.sessionExpired}</h2>
          </div>
          <div className="p-modal-b">
            <p className="p-hint">작업 중이던 화면과 입력한 내용은 그대로 두었습니다. 실패한 요청은 자동으로 다시 보내지 않으니, 로그인한 뒤 다시 실행해주세요.</p>
            <LoginNoticeBanner form={form} />
            <LoginFields form={form} autoFocus={auth.session?.user.email ? 'password' : 'email'} />
          </div>
          <div className="p-modal-f">
            <span className="p-hint c-f-hint" id={reasonId} data-slot="submit-reason">
              {form.reason}
            </span>
            <span className="p-spacer" />
            <button className="p-btn ghost" type="button" onClick={goLogin} data-action="to-login">
              로그인 화면으로
            </button>
            <button className="p-btn strong" type="submit" disabled={!form.canSubmit} aria-describedby={form.reason ? reasonId : undefined} data-action="submit">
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
    </Layer>
  );
}

export function SessionExpiredModal() {
  const { expired } = useAuth();
  return expired ? <ExpiredDialog /> : null;
}
