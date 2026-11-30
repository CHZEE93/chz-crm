/**
 * 주 메뉴 — docs/ux/ui-sitemap.md §2.2 순서, §2.3 역할별 노출. 권한이 없는 메뉴는 숨긴다(screen-spec §10).
 * 메뉴의 권한은 해당 화면(screens.ts)의 권한을 그대로 쓴다 — 메뉴와 경로 가드가 어긋나지 않게.
 */
import { canAny, type CurrentUser, type Permission } from '../auth/user';
import type { IconName } from '../shell/icons';
import { SCREENS } from './screens';

export interface MenuLeaf {
  kind: 'leaf';
  key: string;
  label: string;
  to: string;
  icon: IconName;
  perm?: readonly Permission[];
}

export interface MenuGroup {
  kind: 'group';
  key: string;
  label: string;
  icon: IconName;
  children: readonly MenuLeaf[];
}

export type MenuEntry = MenuLeaf | MenuGroup;

function leaf(to: string, label: string, icon: IconName): MenuLeaf {
  const screen = SCREENS.find((s) => `/${s.path}` === to);
  if (!screen) throw new Error(`메뉴 ${label}의 경로 ${to}가 screens.ts에 없습니다.`);
  return { kind: 'leaf', key: to, label, to, icon, perm: screen.perm };
}

export const MENU: readonly MenuEntry[] = [
  leaf('/', '홈', 'home'),
  leaf('/dashboard', '대시보드', 'dashboard'),
  leaf('/leads', 'Lead', 'lead'),
  leaf('/opportunities', '영업기회', 'opportunity'),
  {
    kind: 'group',
    key: 'customers',
    label: '고객',
    icon: 'customer',
    children: [leaf('/accounts', '고객사', 'account'), leaf('/contacts', '담당자', 'contact')],
  },
  {
    kind: 'group',
    key: 'activities',
    label: '활동',
    icon: 'activity',
    children: [leaf('/tasks', 'Task', 'task'), leaf('/activities', '활동 기록', 'log')],
  },
  {
    kind: 'group',
    key: 'quotes',
    label: '견적',
    icon: 'quote',
    children: [leaf('/quotes', '견적 목록', 'quote'), leaf('/quotes/approvals', '승인함', 'approval')],
  },
  leaf('/products', '상품', 'product'),
  {
    kind: 'group',
    key: 'admin',
    label: '관리',
    icon: 'admin',
    children: [
      leaf('/admin/users', '사용자', 'users'),
      leaf('/admin/roles', '역할·권한', 'role'),
      leaf('/admin/company', '기업 설정', 'company'),
      leaf('/admin/codes', '공통 코드', 'code'),
      leaf('/admin/pipeline', '파이프라인 단계', 'pipeline'),
      leaf('/admin/integrations', 'ERP 연동 요청', 'sync'),
      leaf('/admin/erp-mapping', 'ERP 매핑 점검', 'mapping'),
      leaf('/admin/audit-log', 'Audit Log', 'audit'),
    ],
  },
];

/** 권한으로 거른 메뉴. 보이는 하위 항목이 없는 묶음은 통째로 숨긴다. */
export function visibleMenu(user: Pick<CurrentUser, 'permissions'>, menu: readonly MenuEntry[] = MENU): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const e of menu) {
    if (e.kind === 'leaf') {
      if (canAny(user, e.perm)) out.push(e);
    } else {
      const children = e.children.filter((c) => canAny(user, c.perm));
      if (children.length) out.push({ ...e, children });
    }
  }
  return out;
}

export function flattenMenu(menu: readonly MenuEntry[]): MenuLeaf[] {
  return menu.flatMap((e) => (e.kind === 'leaf' ? [e] : e.children));
}

/**
 * 현재 경로에 해당하는 메뉴 항목: 경로 앞부분이 가장 길게 맞는 항목 하나.
 * 예: /quotes/approvals → 승인함, /quotes/Q-1 → 견적 목록, / → 홈(정확히 / 일 때만).
 */
export function activeMenuKey(pathname: string, menu: readonly MenuEntry[]): string | undefined {
  let best: MenuLeaf | undefined;
  for (const l of flattenMenu(menu)) {
    const hit = l.to === '/' ? pathname === '/' : pathname === l.to || pathname.startsWith(`${l.to}/`);
    if (hit && (!best || l.to.length > best.to.length)) best = l;
  }
  return best?.key;
}
