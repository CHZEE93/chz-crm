/**
 * 상단바 아바타 메뉴 (ui-sitemap §2.1, FE-01 목업 userMenu): 사용자 → 화면 테마 → 개인 환경설정 → 로그아웃.
 *
 * 화면 테마: FE-02의 최소 전환 장치를 옮긴 것이다. 지금은 src/theme/theme.ts의 applyTheme 한 경로로만 바꾸고
 * 저장(localStorage)·OS 설정 변경 감지·로그인 화면/환경설정의 같은 세그먼트는 FE-05가 이 컴포넌트의
 * ThemeChoice와 theme.ts·public/theme-init.js를 함께 고쳐 완성한다(design-system-mapping §10.3).
 *
 * 개발 전용: 가짜 사용자 전환(역할 4종). 운영 빌드에는 들어가지 않는다.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useAuthOptional } from '../auth/AuthProvider';
import { useUserContext } from '../auth/UserContext';
import { FAKE_USERS } from '../auth/fakeUsers';
import { ROLE_LABEL, roleLabel, type RoleKey } from '../auth/user';
import { applyTheme, resolveTheme, type ThemePreference } from '../theme/theme';

const THEME_CHOICES: readonly (readonly [ThemePreference, string])[] = [
  ['system', '시스템 설정 따름'],
  ['light', '라이트'],
  ['dark', '다크'],
];

/** 3선택지 라디오 그룹. 화살표 키로 바꾼다(§10.3 접근성). */
export function ThemeChoice({ value, onChange, labelId }: { value: ThemePreference; onChange: (p: ThemePreference) => void; labelId: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const i = THEME_CHOICES.findIndex(([v]) => v === value);
    const next = (i + delta + THEME_CHOICES.length) % THEME_CHOICES.length;
    onChange(THEME_CHOICES[next]![0]);
    refs.current[next]?.focus();
  };
  return (
    <div className="p-seg" role="radiogroup" aria-labelledby={labelId} onKeyDown={onKeyDown} data-testid="theme-choice">
      {THEME_CHOICES.map(([v, label], i) => (
        <button
          key={v}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={value === v}
          tabIndex={value === v ? 0 : -1}
          onClick={() => onChange(v)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

const SHOW_DEV_TOOLS = import.meta.env.DEV || import.meta.env.MODE === 'devtools';

function DevUserSwitch() {
  const { user, setUser } = useUserContext();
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
  const { user } = useUserContext();
  const auth = useAuthOptional();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number }>({ top: 0, right: 0 });
  const [theme, setTheme] = useState<ThemePreference>('system');
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const popId = useId();
  const themeLabelId = useId();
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

  const chooseTheme = (p: ThemePreference) => {
    setTheme(p);
    applyTheme(resolveTheme(p));
  };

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
        <div className="c-menu-h" id={themeLabelId}>
          화면 테마
        </div>
        <div className="c-theme">
          <ThemeChoice value={theme} onChange={chooseTheme} labelId={themeLabelId} />
        </div>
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
            <DevUserSwitch />
          </>
        )}
      </div>
    </>
  );
}
