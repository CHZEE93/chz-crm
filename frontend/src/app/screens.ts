/**
 * 화면 경로 정의 — 단일 원천. 라우터 등록(routes.tsx), 상단바 제목·아웃라인 버튼, 경로 가드가 여기서 읽는다.
 * 경로는 docs/ux/ui-sitemap.md §4 그대로다. 목록 상태(필터·정렬·뷰·선택 행)는 검색 파라미터에 둔다(§1-5) —
 * 실제 필터는 FE-03c가 useSearchParams로 만든다. 예: /opportunities?view=table|kanban, /quotes/:lineageId?rev=n.
 */
import { PERM, type Permission } from '../auth/user';

export interface ScreenDef {
  /** 라우터 경로(앞의 / 없이, 셸 아래 상대 경로). index는 '' */
  path: string;
  title: string;
  /** 하나라도 있으면 볼 수 있다. 없으면 로그인 사용자 누구나 */
  perm?: readonly Permission[];
  /** 상단바 아웃라인 버튼 자리(ui-sitemap §2.1). 권한이 없으면 숨긴다 */
  action?: { label: string; perm: readonly Permission[] };
  /** 권한이 없을 때 '권한 없음' 대신 볼 수 있는 첫 메뉴로 보낸다(홈 = 진입점) */
  redirectIfForbidden?: boolean;
  /** 상세 화면이면 '목록으로'가 가리킬 목록 경로 */
  listPath?: string;
}

const newLead = { label: '신규 Lead', perm: [PERM.leadCreate] };
const newAccount = { label: '신규 고객사', perm: [PERM.accountCreate] };
const newQuote = { label: '신규 견적', perm: [PERM.quotationCreate] };

export const SCREENS: readonly ScreenDef[] = [
  { path: '', title: '홈', perm: [PERM.homeRead], action: newLead, redirectIfForbidden: true },
  { path: 'dashboard', title: '대시보드', perm: [PERM.dashboardRead] },
  { path: 'leads', title: 'Lead', perm: [PERM.leadRead], action: newLead },
  { path: 'leads/:id', title: 'Lead', perm: [PERM.leadRead], action: newLead, listPath: '/leads' },
  { path: 'opportunities', title: '영업기회', perm: [PERM.opportunityRead] },
  { path: 'opportunities/:id', title: '영업기회', perm: [PERM.opportunityRead], listPath: '/opportunities' },
  { path: 'accounts', title: '고객사', perm: [PERM.accountRead], action: newAccount },
  { path: 'accounts/:id', title: '고객사', perm: [PERM.accountRead], action: newAccount, listPath: '/accounts' },
  { path: 'contacts', title: '담당자', perm: [PERM.contactRead] },
  { path: 'contacts/:id', title: '담당자', perm: [PERM.contactRead], listPath: '/contacts' },
  { path: 'tasks', title: 'Task', perm: [PERM.taskRead] },
  { path: 'activities', title: '활동 기록', perm: [PERM.activityRead] },
  { path: 'quotes', title: '견적', perm: [PERM.quotationRead], action: newQuote },
  { path: 'quotes/approvals', title: '견적 승인함', perm: [PERM.quotationApprove] },
  { path: 'quotes/:lineageId', title: '견적', perm: [PERM.quotationRead], action: newQuote, listPath: '/quotes' },
  { path: 'products', title: '상품', perm: [PERM.catalogRead] },
  { path: 'admin/users', title: '사용자', perm: [PERM.adminUserManage] },
  { path: 'admin/roles', title: '역할·권한', perm: [PERM.adminRoleManage] },
  { path: 'admin/company', title: '기업 설정', perm: [PERM.adminCompanyManage] },
  { path: 'admin/codes', title: '공통 코드', perm: [PERM.adminCodeManage] },
  { path: 'admin/pipeline', title: '파이프라인 단계', perm: [PERM.adminPipelineManage] },
  { path: 'admin/integrations', title: 'ERP 연동 요청', perm: [PERM.integrationRead] },
  { path: 'admin/erp-mapping', title: 'ERP 매핑 점검', perm: [PERM.integrationMappingManage] },
  { path: 'admin/audit-log', title: 'Audit Log', perm: [PERM.auditRead] },
  { path: 'settings', title: '개인 환경설정' },
];

export const NOT_FOUND_TITLE = '찾을 수 없음';

/** '목록으로'가 갈 곳: 상세면 그 목록, 아니면 경로 첫 단계가 목록 화면이면 그 목록, 그 밖은 홈 */
export function listPathFor(pathname: string, screen?: ScreenDef): string {
  if (screen?.listPath) return screen.listPath;
  const first = pathname.split('/').filter(Boolean)[0];
  if (first && SCREENS.some((s) => s.path === first)) return `/${first}`;
  return '/';
}
