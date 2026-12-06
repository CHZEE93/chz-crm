/**
 * 가짜 사용자 4명(역할 4종) — 가상 데이터. **개발 모드 전용**(FE-04): 운영 앱은 `/auth/me` 응답만 쓴다.
 * 이 파일은 개발 전용 코드(아바타 메뉴의 개발용 전환 장치 `DevUserSwitch`, /dev 예시)와 테스트만 가져온다.
 * 운영 번들에 남지 않는지는 scripts/check-dev-only.mjs가 빌드 결과에서 검사한다.
 * 권한 묶음은 ui-sitemap §2.3 역할별 메뉴 표와 architecture §6.2 기본 역할 표를 따랐다.
 */
import { PERM, type CurrentUser, type RoleKey } from './user';

const COMPANY = '데모 기업(가상)';

const SALES_COMMON = [
  PERM.homeRead,
  PERM.dashboardRead,
  PERM.leadRead,
  PERM.leadCreate,
  PERM.opportunityRead,
  PERM.opportunityCreate,
  PERM.opportunityChangeStage,
  PERM.opportunityLose,
  PERM.accountRead,
  PERM.accountCreate,
  PERM.contactRead,
  PERM.contactCreate,
  PERM.activityRead,
  PERM.activityCreate,
  PERM.taskCreate,
  PERM.taskComplete,
  PERM.quotationRead,
  PERM.quotationCreate,
  PERM.catalogRead,
];

export const FAKE_USERS: Record<RoleKey, CurrentUser> = {
  SALES_REP: {
    id: 'fake-sales-rep',
    name: '지은솔',
    initials: '은솔',
    companyName: COMPANY,
    roles: ['SALES_REP'],
    permissions: SALES_COMMON,
  },
  SALES_MANAGER: {
    id: 'fake-sales-manager',
    name: '한도윤',
    initials: '도윤',
    companyName: COMPANY,
    roles: ['SALES_MANAGER'],
    permissions: [...SALES_COMMON, PERM.quotationApprove, PERM.taskReassign],
  },
  ADMIN: {
    id: 'fake-admin',
    name: '서하린',
    initials: '하린',
    companyName: COMPANY,
    roles: ['ADMIN'],
    // 고객 관리(보관 고객 재활성화·후보 확인), 상품 관리, 관리 메뉴, 감사 조회. 영업 행(홈·Lead·기회·활동·견적)은 없음
    permissions: [
      PERM.accountRead,
      PERM.accountCreate,
      PERM.contactRead,
      PERM.contactCreate,
      PERM.catalogRead,
      PERM.catalogManage,
      PERM.adminUserManage,
      PERM.adminRoleManage,
      PERM.adminCompanyManage,
      PERM.adminCodeManage,
      PERM.adminPipelineManage,
      PERM.auditRead,
    ],
  },
  INTEGRATION_OPERATOR: {
    id: 'fake-integration-operator',
    name: '문재희',
    initials: '재희',
    companyName: COMPANY,
    roles: ['INTEGRATION_OPERATOR'],
    // 상품(catalog.read)은 모든 역할에 읽기 전용 — api-conventions §3.2, PM 결정. 고객·담당자 조회는 요약(SUMMARY)뿐이라 목록 메뉴를 열지 않는다
    permissions: [PERM.integrationRead, PERM.integrationMappingManage, PERM.catalogRead],
  },
};

/** 개발 전용 기본 가짜 사용자(테스트·/dev 예시) */
export const DEFAULT_FAKE_ROLE: RoleKey = 'SALES_REP';
