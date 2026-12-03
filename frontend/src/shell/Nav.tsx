/**
 * 내비 160 (스킬 patterns §1): 기업명 자리 → 주 메뉴(하위 메뉴 ⌄ 펼침) → 하단 버전 문구·`메뉴 접기`·`환경설정`·`로그아웃`.
 * 1280 이하(스킬 pallet.css)와 `메뉴 접기` 상태(1281 이상)에서는 56(아이콘만) — crm-ext.css. 720 이하는 상단 가로 메뉴. 이름은 aria-label·title로 남는다.
 * 키보드: 모든 항목이 링크·버튼이라 Tab/Shift+Tab으로 이동하고 Enter(링크)·Enter/Space(버튼)로 연다.
 * 활성 항목: aria-current="page" (스킬 .p-nav a[aria-current="page"] 모양).
 */
import { useId, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useAuthOptional } from '../auth/AuthProvider';
import { useCurrentUser } from '../auth/UserContext';
import { activeMenuKey, visibleMenu, type MenuGroup, type MenuLeaf } from '../app/menu';
import { Icon } from './icons';

function NavItem({ item, active }: { item: MenuLeaf; active: boolean }) {
  return (
    <Link to={item.to} aria-current={active ? 'page' : undefined} aria-label={item.label} title={item.label}>
      <Icon name={item.icon} />
      <span>{item.label}</span>
    </Link>
  );
}

function NavGroupItem({ group, activeKey }: { group: MenuGroup; activeKey?: string }) {
  const subId = useId();
  const containsActive = group.children.some((c) => c.key === activeKey);
  // 사용자가 직접 접거나 펼치기 전에는 활성 항목이 든 묶음만 펼친다
  const [userOpen, setUserOpen] = useState<boolean | undefined>(undefined);
  const open = userOpen ?? containsActive;
  const toggleRef = useRef<HTMLButtonElement>(null);
  // 하위 항목에서 Esc → 묶음을 접고 초점을 펼침 버튼으로 돌린다
  const onSubKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    setUserOpen(false);
    toggleRef.current?.focus();
  };
  return (
    <div className="c-nav-group">
      <button
        ref={toggleRef}
        className="c-nav-btn"
        type="button"
        aria-expanded={open}
        aria-controls={subId}
        aria-label={group.label}
        title={group.label}
        onClick={() => setUserOpen(!open)}
      >
        <Icon name={group.icon} />
        <span>{group.label}</span>
        <Icon name="chevron" className="c-chev" />
      </button>
      <div className="c-nav-sub" id={subId} hidden={!open} onKeyDown={onSubKeyDown}>
        {group.children.map((c) => (
          <NavItem key={c.key} item={c} active={c.key === activeKey} />
        ))}
      </div>
    </div>
  );
}

export function Nav({ collapsed, onToggleCollapsed }: { collapsed: boolean; onToggleCollapsed: () => void }) {
  const user = useCurrentUser();
  const auth = useAuthOptional();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const menu = visibleMenu(user);
  const activeKey = activeMenuKey(pathname, menu);
  const navRef = useRef<HTMLElement>(null);
  const tipId = useId();
  const [tip, setTip] = useState<{ text: string; top: number; left: number } | null>(null);

  // 접힌 내비(56, 아이콘만)에서 마우스 올림·키보드 포커스 때 메뉴 이름을 오른쪽에 띄운다.
  // 펼친 내비(이름이 보임)와 720 이하 가로 메뉴에서는 띄우지 않는다. Esc·벗어남·초점 이동으로 사라진다.
  const showTip = (target: EventTarget) => {
    const nav = navRef.current;
    const item = target instanceof Element ? target.closest<HTMLElement>('a[aria-label], button[aria-label]') : null;
    if (!nav || !item || !nav.contains(item)) return setTip(null);
    const collapsed = nav.getBoundingClientRect().width < 100 && getComputedStyle(nav).flexDirection === 'column';
    if (!collapsed) return setTip(null);
    const r = item.getBoundingClientRect();
    setTip({ text: item.getAttribute('aria-label') ?? '', top: r.top + r.height / 2, left: r.right + 8 });
  };
  const handlers = {
    onMouseOver: (e: MouseEvent) => showTip(e.target),
    onMouseLeave: () => setTip(null),
    onFocus: (e: FocusEvent) => showTip(e.target),
    onBlur: () => setTip(null),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTip(null);
    },
  };
  return (
    <nav className="p-nav" aria-label="주 메뉴" ref={navRef} {...handlers}>
      {/* 이름은 각 항목의 aria-label이 보조 기술에 전한다 — 툴팁은 눈으로 보는 용도라 aria-hidden */}
      <div className="c-nav-tip" aria-hidden="true" id={tipId} hidden={!tip} style={tip ? { top: tip.top, left: tip.left } : undefined} data-testid="nav-tip">
        {tip?.text}
      </div>
      {/* 기관 전환기 자리: 단일 기업이라 기업명만(ui-sitemap §2.1). 멀티 테넌트 때 전환기로 쓴다 */}
      <div className="p-org" title={user.companyName}>
        <i aria-hidden="true" />
        <span>{user.companyName}</span>
      </div>
      {menu.map((e) =>
        e.kind === 'leaf' ? (
          <NavItem key={e.key} item={e} active={e.key === activeKey} />
        ) : (
          <NavGroupItem key={`${user.id}:${e.key}`} group={e} activeKey={activeKey} />
        ),
      )}
      <div className="c-nav-bottom">
        <div className="p-nav-foot">CHZ CRM · 가상 데이터</div>
        <button
          className="c-nav-btn c-nav-collapse"
          type="button"
          aria-pressed={collapsed}
          aria-label={collapsed ? '메뉴 펼치기' : '메뉴 접기'}
          title={collapsed ? '메뉴 펼치기' : '메뉴 접기'}
          onClick={onToggleCollapsed}
        >
          <Icon name="collapse" />
          <span>{collapsed ? '메뉴 펼치기' : '메뉴 접기'}</span>
        </button>
        <Link to="/settings" aria-current={pathname === '/settings' ? 'page' : undefined} aria-label="환경설정" title="환경설정">
          <Icon name="settings" />
          <span>환경설정</span>
        </Link>
        <button className="c-nav-btn" type="button" aria-label="로그아웃" title="로그아웃" data-action="logout" disabled={!auth} onClick={() => void auth?.logout().then(() => navigate('/login', { replace: true }))}>
          <Icon name="logout" />
          <span>로그아웃</span>
        </button>
      </div>
    </nav>
  );
}
