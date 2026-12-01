/**
 * 앱 셸 — 스킬 .p-app(내비 160 + .p-main(상단바 56 + .p-body 여백 12))을 그대로 쓴다.
 * 내비와 상단바는 화면이 바뀌어도 다시 만들지 않는다. 화면 본문은 <Outlet/>.
 * 성공 토스트(화면 상태 5종의 success)의 라이브 영역은 셸에 하나 둔다(FE-03c, src/ui/toast.tsx — useToast()).
 */
import { useState } from 'react';
import { Outlet } from 'react-router';
import { ToastProvider } from '../ui/toast';
import { Nav } from './Nav';
import { TopBar } from './TopBar';

export function AppShell() {
  // `메뉴 접기`(1281 이상에서만 의미 있음 — 1280 이하는 스킬 CSS가 늘 접는다). 저장은 하지 않는다.
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div className={collapsed ? 'p-app c-nav-collapsed' : 'p-app'} data-testid="app-shell">
      <Nav collapsed={collapsed} onToggleCollapsed={() => setCollapsed((c) => !c)} />
      <ToastProvider>
        <div className="p-main">
          <TopBar />
          <main className="p-body" id="main">
            <Outlet />
          </main>
        </div>
      </ToastProvider>
    </div>
  );
}
