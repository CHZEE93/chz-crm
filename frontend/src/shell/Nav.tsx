/**
 * 내비 160 (스킬 patterns §1): 기업명 자리 → 주 메뉴(하위 메뉴 ⌄ 펼침) → 하단 버전 문구·`메뉴 접기`·`환경설정`·`로그아웃`.
 * 1281–1439와 `메뉴 접기` 상태에서는 56(아이콘만) — crm-ext.css. 이름은 aria-label·title로 남는다.
 * 키보드: 모든 항목이 링크·버튼이라 Tab/Shift+Tab으로 이동하고 Enter(링크)·Enter/Space(버튼)로 연다.
 * 활성 항목: aria-current="page" (스킬 .p-nav a[aria-current="page"] 모양).
 */
import { useId, useState } from 'react';
import { Link, useLocation } from 'react-router';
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
  return (
    <div className="c-nav-group">
      <button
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
      <div className="c-nav-sub" id={subId} hidden={!open}>
        {group.children.map((c) => (
          <NavItem key={c.key} item={c} active={c.key === activeKey} />
        ))}
      </div>
    </div>
  );
}

export function Nav({ collapsed, onToggleCollapsed }: { collapsed: boolean; onToggleCollapsed: () => void }) {
  const user = useCurrentUser();
  const { pathname } = useLocation();
  const menu = visibleMenu(user);
  const activeKey = activeMenuKey(pathname, menu);
  return (
    <nav className="p-nav" aria-label="주 메뉴">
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
        {/* 로그아웃은 FE-04(세션)에서 연결 */}
        <button className="c-nav-btn" type="button" disabled aria-label="로그아웃" title="로그아웃 (FE-04에서 연결)">
          <Icon name="logout" />
          <span>로그아웃</span>
        </button>
      </div>
    </nav>
  );
}
