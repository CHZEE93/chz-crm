/**
 * 상단바 아바타 메뉴 (ui-sitemap §2.1, FE-01 목업 userMenu): 사용자 → 화면 테마 → 개인 환경설정 → 로그아웃.
 *
 * 화면 테마: src/theme/ThemeChoice.tsx의 ThemeSetting(저장·OS 변경 감지는 src/theme/theme.ts, FE-05).
 *
 * 개발 전용: 가짜 사용자 전환(역할 4종). 운영 빌드에는 들어가지 않는다. 실제 세션(`/auth/me`) 아래에서는 화면만 다른 사용자로 바꾸는 수단이
 * 없다(서버 권한과 어긋나 403이 되므로) — UserContext.setUser가 null이라 전환을 그리지 않고, 개발 빌드에서는 안내 한 줄만 보인다.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useAuthOptional } from '../auth/AuthProvider';
import { useUserContext } from '../auth/UserContext';
import { FAKE_USERS } from '../auth/fakeUsers';
import { ROLE_LABEL, roleLabel, type CurrentUser, type RoleKey } from '../auth/user';
import { ThemeSetting } from '../theme/ThemeChoice';

const SHOW_DEV_TOOLS = import.meta.env.DEV || import.meta.env.MODE === 'devtools';

function DevUserSwitch({ setUser }: { setUser: (u: CurrentUser) => void }) {
  const { user } = useUserContext();
  const id = useId();
  const current = (Object.keys(FAKE_USERS) as RoleKey[]).find((k) => FAKE_USERS[k].id === user.id) ?? 'SALES_REP';
  return (
    <div className="c-dev" data-dev-only="fake-user">
      <label className="p-label" htmlFor={id}>
        개발용 · 가짜 사용자
      </label>
      <select className="p-select" id={id} value={current} onChange={(e) => setUser(FAKE_USERS[e.target.value as RoleKey])}>
        {(Object.keys(FAKE_USERS) as RoleKey[]).map((k) => (
          <option key={k} value={k}>
            {ROLE_LABEL[k]} — {FAKE_USERS[k].name}
          </option>
        ))}
      </select>
    </div>
  );
}

export function AvatarMenu() {
  const { user, setUser } = useUserContext();
  const auth = useAuthOptional();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number }>({ top: 0, right: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const popId = useId();
  const { pathname } = useLocation();

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) btnRef.current?.focus();
  };

  // 화면을 옮기면 닫는다
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    if (open) setOpen(false);
  }

  useLayoutEffect(() => {
    if (!open || !btnRef.current) return;
    const r = btnRef.current.getBoundingClientRect();
    setPos({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
      // 바깥의 포커스 받지 않는 곳을 눌렀으면 초점을 연 버튼으로 돌린다(다른 컨트롤을 눌렀으면 그쪽에 둔다).
      // 브라우저가 mousedown 기본 동작으로 초점을 body로 옮긴 뒤에 돌려야 하므로 다음 틱에 한다.
      const el = t instanceof Element ? t : null;
      if (!el?.closest('a[href], button, input, select, textarea, [tabindex]')) setTimeout(() => btnRef.current?.focus(), 0);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    popRef.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus();
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const roles = user.roles.map(roleLabel).join(', ');
  return (
    <>
      <button
        ref={btnRef}
        className="c-avatar-btn"
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={popId}
        aria-label={`사용자 메뉴: ${user.name} (화면 테마)`}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="p-avatar">{user.initials}</span>
      </button>
      <div
        ref={popRef}
        id={popId}
        className="p-pop c-user-menu"
        role="dialog"
        aria-label="사용자 메뉴"
        hidden={!open}
        style={{ top: pos.top, right: pos.right }}
      >
        <div className="c-who">
          <b>{user.name}</b>
          <span className="p-hint">
            {roles} · {user.companyName}
          </span>
        </div>
        <hr className="c-menu-sep" />
        <ThemeSetting />
        <hr className="c-menu-sep" />
        <Link className="p-menu-item" to="/settings" onClick={() => close(true)}>
          개인 환경설정
        </Link>
        <button className="p-menu-item" type="button" data-action="logout" disabled={!auth} onClick={() => void auth?.logout().then(() => navigate('/login', { replace: true }))}>
          로그아웃
        </button>
        {SHOW_DEV_TOOLS && (
          <>
            <hr className="c-menu-sep" />
            {setUser ? (
              <DevUserSwitch setUser={setUser} />
            ) : (
              <p className="p-hint" data-dev-only="session-note">
                다른 역할로 보려면 로그아웃 후 해당 계정으로 로그인하세요.
              </p>
            )}
          </>
        )}
      </div>
    </>
  );
}
