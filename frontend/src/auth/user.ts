/**
 * 로그인 사용자 정보 — 메뉴·화면 노출용 (api-conventions §9 `/auth/me`의 일부).
 * FE-04: 실제 값은 `/auth/me` 응답(`sessionFromMe`, me.ts)이 채운다. 가짜 사용자(fakeUsers.ts)는 개발 모드 전용이다.
 * 노출은 화면 편의일 뿐이고 최종 판단은 서버(403/404)다.
 *
 * 권한 문자열 형식은 architecture.md §6.2 `<resource>.<action>`. 전체 목록은 api-conventions §3.2가 단일 원천이고
 * `permissionCatalog.ts`가 사본을 들고 있다 — tests/permissions.test.ts가 문서 표와 어긋나면 실패한다.
 */
export type RoleKey = 'SALES_REP' | 'SALES_MANAGER' | 'ADMIN' | 'INTEGRATION_OPERATOR';

export const ROLE_LABEL: Record<RoleKey, string> = {
  SALES_REP: '영업 담당자',
  SALES_MANAGER: '영업 관리자',
  ADMIN: '운영 관리자',
  INTEGRATION_OPERATOR: '연동 운영자',
};

export type Permission = string;

/** `/auth/me` permissions[] 한 행. 영업 담당자의 "O + S"는 두 행(OWN·FULL + COMPANY·SUMMARY) */
export interface PermissionGrant {
  permission: Permission;
  scope: 'OWN' | 'COMPANY';
  accessLevel: 'FULL' | 'SUMMARY';
}

export interface CurrentUser {
  id: string;
  name: string;
  /** 아바타 글자 */
  initials: string;
  email?: string;
  companyName: string;
  /** 서버 역할 키(`SALES_REP` …). 모르는 키도 그대로 둔다 */
  roles: readonly string[];
  /**
   * 메뉴·화면을 여는 권한 문자열 — `accessLevel`이 FULL인 행만. 요약(SUMMARY)만 가진 권한(예: 연동 운영자의 고객 조회)은
   * 목록 메뉴·화면을 열지 않는다(ui-sitemap §2.3). 전체 행은 `grants`.
   */
  permissions: readonly Permission[];
  /** `/auth/me`의 권한 행 전체(범위·접근 수준). 가짜 사용자는 없다 */
  grants?: readonly PermissionGrant[];
}

export function roleLabel(role: string): string {
  return (ROLE_LABEL as Record<string, string>)[role] ?? role;
}

/** 이 권한의 접근 수준: FULL이 하나라도 있으면 FULL, SUMMARY뿐이면 SUMMARY, 없으면 null */
export function accessLevelOf(user: Pick<CurrentUser, 'grants' | 'permissions'>, permission: Permission): 'FULL' | 'SUMMARY' | null {
  const rows = user.grants?.filter((g) => g.permission === permission) ?? [];
  if (rows.some((g) => g.accessLevel === 'FULL')) return 'FULL';
  if (rows.length) return 'SUMMARY';
  return user.permissions.includes(permission) ? 'FULL' : null;
}

/** 회사 설정 요약(`/auth/me` companySettings) */
export interface CompanySettings {
  baseCurrency: string;
  currencyMinorUnit: number | null;
  timezone: string;
  locale: string;
}

/** 파이프라인 단계(`/auth/me` stages) */
export interface Stage {
  stageKey: string;
  label: string;
  category: string;
  allowsQuoteSend: boolean;
  sortOrder: number;
}

/** 메뉴·경로가 요구하는 권한 — 문자열은 api-conventions §3.2 목록(permissionCatalog.ts)에 있어야 한다(tests/permissions.test.ts) */
export const PERM = {
  homeRead: 'task.read',
  dashboardRead: 'report.read',
  leadRead: 'lead.read',
  leadCreate: 'lead.create',
  opportunityRead: 'opportunity.read',
  opportunityCreate: 'opportunity.create',
  opportunityChangeStage: 'opportunity.change_stage',
  opportunityLose: 'opportunity.lose',
  accountRead: 'account.read',
  accountCreate: 'account.create',
  contactRead: 'contact.read',
  contactCreate: 'contact.create',
  taskRead: 'task.read',
  taskCreate: 'task.create',
  taskComplete: 'task.complete',
  taskReassign: 'task.reassign',
  activityRead: 'activity.read',
  activityCreate: 'activity.create',
  quotationRead: 'quotation.read',
  quotationCreate: 'quotation.create',
  quotationApprove: 'quotation.approve',
  catalogRead: 'catalog.read',
  catalogManage: 'catalog.manage',
  adminUserManage: 'admin.user.manage',
  adminRoleManage: 'admin.role.manage',
  adminCompanyManage: 'admin.company.manage',
  adminCodeManage: 'admin.code.manage',
  adminPipelineManage: 'admin.pipeline.manage',
  integrationRead: 'integration.read',
  integrationMappingManage: 'integration.mapping.manage',
  auditRead: 'audit.read',
} as const;

/** required 중 하나라도 있으면 허용. required가 비어 있으면 로그인 사용자 누구나. */
export function canAny(user: Pick<CurrentUser, 'permissions'>, required: readonly Permission[] | undefined): boolean {
  if (!required || required.length === 0) return true;
  return required.some((p) => user.permissions.includes(p));
}
