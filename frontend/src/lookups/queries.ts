/**
 * 조회(lookup) API — 선택지 목록 (V1-FE-b). 계약: `GET /lookups/assignable-members`, `GET /lookups/code-sets/{codeSet}/values` (권한 `lookup.read`, 응답 `{ items }`, 검색·페이지 없음).
 *
 * 선택지는 자주 바뀌지 않는다 → 5분 동안 신선하게 두고(화면마다 다시 부르지 않는다) 창 초점 복귀 재조회도 끈다.
 * 캐시 키는 `['lookups', …]` — 업무 데이터(`accounts` 등)의 무효화에 휩쓸리지 않는다.
 * 다른 단위(상품의 단위·세율 등)도 같은 모양으로 이 파일에 더한다(이번에는 구성원·코드값만).
 * `api`는 호출부가 넘긴다(화면은 `useApi()`) — 이 폴더는 특정 도메인을 알지 못한다.
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { ApiClient } from '../api/client';
import type { AssignableMemberList, AssignableMemberOut, CodeValueList, CodeValueOut } from '../api/generated';

export type { AssignableMemberOut, CodeValueOut };

export const LOOKUP_STALE_MS = 5 * 60_000;

/** 고객 분류 코드셋 이름(계약 설명 예시 `ACCOUNT_CLASS`) */
export const ACCOUNT_CLASS = 'ACCOUNT_CLASS';

export const lookupKeys = {
  members: ['lookups', 'assignable-members'] as const,
  codeValues: (codeSet: string) => ['lookups', 'code-sets', codeSet, 'values'] as const,
};

export function assignableMembersQuery(api: ApiClient) {
  return {
    queryKey: lookupKeys.members,
    staleTime: LOOKUP_STALE_MS,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<AssignableMemberOut[]> => (await api.get<AssignableMemberList>('/lookups/assignable-members', { signal })).data.items,
  };
}

export function codeValuesQuery(api: ApiClient, codeSet: string) {
  return {
    queryKey: lookupKeys.codeValues(codeSet),
    staleTime: LOOKUP_STALE_MS,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<CodeValueOut[]> =>
      (await api.get<CodeValueList>(`/lookups/code-sets/${encodeURIComponent(codeSet)}/values`, { signal })).data.items,
  };
}

/** 같은 기업의 활성 구성원(소유자 지정·이관 후보, 표시 이름 순) */
export function useAssignableMembers(api: ApiClient): UseQueryResult<AssignableMemberOut[]> {
  return useQuery(assignableMembersQuery(api));
}

/** 코드셋의 활성 코드값(정렬 순서 순). 없는 코드셋은 404 → 오류 상태 */
export function useCodeValues(api: ApiClient, codeSet: string): UseQueryResult<CodeValueOut[]> {
  return useQuery(codeValuesQuery(api, codeSet));
}

/** 구성원 → 선택지 라벨 `이름 · 역할, 역할` */
export function memberLabel(m: AssignableMemberOut): string {
  const roles = m.roles.map((r) => r.name).join(', ');
  return roles ? `${m.displayName} · ${roles}` : m.displayName;
}
