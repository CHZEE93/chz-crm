/**
 * 로그인 사용자 정보 — 메뉴·화면 노출용 (api-conventions §9 `/auth/me`의 일부만).
 * FE-03a는 구조만 만든다. 실제 `/auth/me` 연동·세션은 FE-04가 이 형태를 채운다.
 * 노출은 화면 편의일 뿐이고 최종 판단은 서버(403/404)다.
 *
 * 권한 문자열 형식은 architecture.md §6.2 `<resource>.<action>`. 메뉴에 쓰는 문자열 목록(PERM)은
 * 문서에 전체 목록이 없어 [가정]이다 — 백엔드 권한 시드(F-04)가 정해지면 맞춘다.
 */
export type RoleKey = 'SALES_REP' | 'SALES_MANAGER' | 'ADMIN' | 'INTEGRATION_OPERATOR';

export const ROLE_LABEL: Record<RoleKey, string> = {
  SALES_REP: '영업 담당자',
  SALES_MANAGER: '영업 관리자',
  ADMIN: '운영 관리자',
  INTEGRATION_OPERATOR: '연동 운영자',
};

export type Permission = string;

export interface CurrentUser {
  id: string;
  name: string;
  /** 아바타 글자 */
  initials: string;
  companyName: string;
  roles: readonly RoleKey[];
  permissions: readonly Permission[];
}

/** 메뉴·경로가 요구하는 권한 [가정: architecture §6.2 형식으로 지은 이름] */
export const PERM = {
  homeRead: 'task.read',
  dashboardRead: 'report.read',
  leadRead: 'lead.read',
  leadCreate: 'lead.create',
  opportunityRead: 'opportunity.read',
  accountRead: 'account.read',
  accountCreate: 'account.create',
  contactRead: 'contact.read',
  taskRead: 'task.read',
  activityRead: 'activity.read',
  quotationRead: 'quotation.read',
  quotationCreate: 'quotation.create',
  quotationApprove: 'quotation.approve',
  catalogRead: 'catalog.read',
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
