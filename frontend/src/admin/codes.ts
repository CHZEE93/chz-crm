/**
 * 공통 코드 도메인 (V9-FE) — 계약: `/api/v1/admin/code-sets` 와 그 아래 `values`.
 * 목록 항목(`AdminCodeValueItem`)에는 availableActions가 없고 단건(`AdminCodeValueOut`)에만 있다 — 편집 창이 단건을 열어 행위 버튼을 그린다.
 * 409 SYSTEM_CODE_PROTECTED(시스템 코드값 삭제·코드/메모 필수 변경) · CODE_IN_USE(사용 중 삭제)는 오류 매핑표 문구로.
 */
import type { ApiClient, ApiResponse, Submission as PostSubmission } from '../api/client';
import type { AdminCodeSetList, AdminCodeSetOut, AdminCodeValueItem, AdminCodeValueList, AdminCodeValueOut, CodeValueCreateIn, CodeValuePatchIn } from '../api/generated';
import type { Submission } from '../forms/core';

export type CodeSet = AdminCodeSetOut;
export type CodeValue = AdminCodeValueItem;
export type CodeValueDetail = AdminCodeValueOut;

export const CODES_RESOURCE = 'admin/code-sets';

export const setsQuery = (api: ApiClient) => ({
  queryKey: [CODES_RESOURCE, 'sets'] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) => api.get<AdminCodeSetList>(`/${CODES_RESOURCE}`, { signal }),
});

const valuesPath = (setId: string) => `/${CODES_RESOURCE}/${encodeURIComponent(setId)}/values`;
const valuePath = (setId: string, id: string) => `${valuesPath(setId)}/${encodeURIComponent(id)}`;

export const valuesQuery = (api: ApiClient, setId: string) => ({
  queryKey: [CODES_RESOURCE, 'values', setId] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) => api.get<AdminCodeValueList>(valuesPath(setId), { signal }),
});

export const valueQuery = (api: ApiClient, setId: string, id: string) => ({
  queryKey: [CODES_RESOURCE, 'value', setId, id] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) => api.get<CodeValueDetail>(valuePath(setId, id), { signal }),
});

export function prepareCreateValue(api: ApiClient, setId: string, body: CodeValueCreateIn): PostSubmission<CodeValueDetail> {
  return api.prepareCreate<CodeValueDetail>(valuesPath(setId), body);
}

/** PATCH는 멱등 키가 없는 요청 — 같은 키 재전송 없음 */
export function preparePatchValue(api: ApiClient, target: Pick<CodeValue, 'id' | 'codeSetId' | 'version'>, body: CodeValuePatchIn): Submission<CodeValueDetail> {
  const send = (): Promise<ApiResponse<CodeValueDetail>> => api.patch<CodeValueDetail>(valuePath(target.codeSetId, target.id), target, body);
  return { send, resend: send, canResend: false };
}

export function prepareSetValueActive(api: ApiClient, target: Pick<CodeValue, 'id' | 'codeSetId' | 'version'>, active: boolean): PostSubmission<CodeValueDetail> {
  return api.prepareAction<CodeValueDetail>(`${valuePath(target.codeSetId, target.id)}/actions/${active ? 'activate' : 'deactivate'}`, target);
}

export function deleteValue(api: ApiClient, target: Pick<CodeValue, 'id' | 'codeSetId' | 'version'>): Promise<ApiResponse<null>> {
  return api.delete(valuePath(target.codeSetId, target.id), target);
}
