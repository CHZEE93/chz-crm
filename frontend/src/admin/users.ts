/**
 * 사용자·역할 도메인 (V9-FE) — 계약: backend/openapi/openapi.json `/api/v1/admin/users`·`/admin/roles`.
 *
 * - 목록은 page/pageSize/total(PM 확정). 조회는 목록 정의(`userList`) 한 곳 — 방식이 바뀌면 이 정의와 `useListQuery`만 본다.
 * - 변경은 모두 If-Match(단건 version). 상태는 PATCH로 바꾸지 않는다: 이름 수정(PATCH) · 역할 배정(PUT 전체 교체) · 비활성/재활성(행위 POST).
 * - 비밀번호는 `prepareCreateUser`의 본문에만 들어간다. 이 모듈은 어디에도 기록·로그하지 않는다.
 */
import type { ApiClient, ApiResponse, Submission as PostSubmission } from '../api/client';
import type { AdminUserItem, AdminUserOut, RoleCode } from '../api/generated';
import type { ListParams } from '../api/list';
import type { Submission } from '../forms/core';
import type { ListDefinition } from '../list/listDef';
import { baseListParams, type ListStateDef } from '../list/listState';

export type AdminUser = AdminUserItem;
export type AdminUserDetail = AdminUserOut;

export const USER_RESOURCE = 'admin/users';
export const USER_LIST_PATH = '/admin/users';
export const ROLES_RESOURCE = 'admin/roles';
/** 초기 비밀번호 최소 길이(api §3.3) */
export const MIN_PASSWORD_LENGTH = 12;

export const STATUS_LABEL: Record<AdminUser['status'], string> = { ACTIVE: '활성', INACTIVE: '비활성' };
/** 역할 이름의 대비값(서버 이름을 못 받았을 때) */
export const ROLE_LABEL_FALLBACK: Record<RoleCode, string> = {
  ADMIN: '운영 관리자',
  SALES_MANAGER: '영업 관리자',
  SALES_REP: '영업 담당자',
  INTEGRATION_OPERATOR: '연동 운영자',
};

// ---------------------------------------------------------------- 목록 정의

export type UserFilter = 'status' | 'role';

export const STATUS_OPTIONS = [
  { value: '', label: '전체' },
  { value: 'ACTIVE', label: '활성' },
  { value: 'INACTIVE', label: '비활성' },
] as const;

const ROLE_CODES: readonly RoleCode[] = ['ADMIN', 'SALES_MANAGER', 'SALES_REP', 'INTEGRATION_OPERATOR'];
export const ROLE_FILTER_OPTIONS = [{ value: '', label: '전체' }, ...ROLE_CODES.map((c) => ({ value: c, label: ROLE_LABEL_FALLBACK[c] }))] as const;

export const userListState: ListStateDef<UserFilter> = {
  filters: {
    status: { values: STATUS_OPTIONS.map((o) => o.value), default: '' },
    role: { values: ROLE_FILTER_OPTIONS.map((o) => o.value), default: '' },
  },
  // 계약 정렬 키: displayName | email | createdAt
  sort: { default: 'displayName', keys: ['displayName', 'email', 'createdAt'] },
};

export const userList: ListDefinition<AdminUser, UserFilter> = {
  path: USER_LIST_PATH,
  resource: USER_RESOURCE,
  noun: '사용자',
  state: userListState,
  toParams: (s): ListParams => ({
    ...baseListParams(userListState, s),
    filters: { ...(s.filters.status ? { status: s.filters.status } : {}), ...(s.filters.role ? { role: s.filters.role } : {}) },
  }),
  getId: (u) => u.id,
  getLabel: (u) => u.displayName,
  // 서랍은 목록 조건 옆의 ?user=<id>(Task 목록과 같은 방식)
  detailPath: (id) => `${USER_LIST_PATH}?user=${encodeURIComponent(id)}`,
};

// ---------------------------------------------------------------- 호출

export interface RoleChoice {
  code: RoleCode;
  name: string;
}

export async function listRoles(api: ApiClient, signal?: AbortSignal): Promise<RoleChoice[]> {
  const res = await api.get<{ items: RoleChoice[] }>(`/${ROLES_RESOURCE}`, { signal });
  return res.data.items;
}

const userPath = (id: string) => `/${USER_RESOURCE}/${encodeURIComponent(id)}`;

export interface UserCreateBody {
  email: string;
  displayName: string;
  password: string;
  roles: RoleCode[];
}

export function prepareCreateUser(api: ApiClient, body: UserCreateBody): PostSubmission<AdminUserDetail> {
  return api.prepareCreate<AdminUserDetail>(`/${USER_RESOURCE}`, body);
}

/** PATCH·PUT는 멱등 키가 없는 요청 — 같은 키 재전송 없음(`canResend` false). 이미 반영됐으면 서버가 412로 알려 준다 */
function once<T>(send: () => Promise<ApiResponse<T>>): Submission<T> {
  return { send, resend: send, canResend: false };
}

export function prepareRenameUser(api: ApiClient, target: Pick<AdminUser, 'id' | 'version'>, displayName: string): Submission<AdminUserDetail> {
  return once(() => api.patch<AdminUserDetail>(userPath(target.id), target, { displayName }));
}

/** 역할 전체 교체. 성공하면 대상 사용자의 세션이 모두 폐기된다 */
export function prepareAssignRoles(api: ApiClient, target: Pick<AdminUser, 'id' | 'version'>, roles: RoleCode[]): Submission<AdminUserDetail> {
  return once(() => api.put<AdminUserDetail>(`${userPath(target.id)}/roles`, target, { roles }));
}

export function prepareSetUserActive(api: ApiClient, target: Pick<AdminUser, 'id' | 'version'>, active: boolean): PostSubmission<AdminUserDetail> {
  return api.prepareAction<AdminUserDetail>(`${userPath(target.id)}/actions/${active ? 'reactivate' : 'deactivate'}`, target);
}

/** 역할 이름: 서버가 준 선택지 → 없으면 대비값 */
export function roleName(code: RoleCode, choices: readonly RoleChoice[] | undefined): string {
  return choices?.find((c) => c.code === code)?.name ?? ROLE_LABEL_FALLBACK[code];
}
