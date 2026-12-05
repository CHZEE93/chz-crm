/**
 * 고객사·담당자 도메인 API 함수 (V1-FE). 계약 원천: backend/openapi/openapi.json → src/api/generated.
 *
 * FE-03b 클라이언트로만 보낸다 — 변경은 버전(If-Match)·`Submission`(멱등 키)을 거치고, 오류는 `ApiError`다.
 * 응답은 `accessLevel`로 갈린다: FULL(`AccountItem`/`AccountDetail`, `ContactItem`/`ContactDetail`) · SUMMARY(`AccountSummary`/`ContactSummary`).
 * 목록 조회 파라미터는 목록 정의(`accountList`·`contactList`)가 만들고 `useListView`가 부른다(FE-03b `listQuery`).
 */
import { createContext, useContext } from 'react';
import { api as globalApi } from '../api';
import { Submission, type ApiClient, type ApiResponse, type Versioned } from '../api/client';
import type {
  AccountCreateIn,
  AccountDetail,
  AccountDuplicateCheckOut,
  AccountItem,
  AccountPatchIn,
  AccountSummary,
  ContactCreateIn,
  ContactDetail,
  ContactDuplicateCheckOut,
  ContactItem,
  ContactPatchIn,
  ContactSummary,
  ReasonIn,
  TransferIn,
} from '../api/generated';

export type {
  AccountCreateIn,
  AccountDetail,
  AccountDuplicateCheckOut,
  AccountItem,
  AccountPatchIn,
  AccountSummary,
  ContactCreateIn,
  ContactDetail,
  ContactDuplicateCheckOut,
  ContactItem,
  ContactPatchIn,
  ContactSummary,
};
export type { AddressIn, AddressOut, DuplicateCandidate } from '../api/generated';

/** 목록 행 — 접근 수준으로 가른다 */
export type AccountRow = AccountItem | AccountSummary;
export type ContactRow = ContactItem | ContactSummary;
/** 단건 */
export type AccountView = AccountDetail | AccountSummary;
export type ContactView = ContactDetail | ContactSummary;

export const isAccountFull = <T extends { accessLevel: 'FULL' | 'SUMMARY' }>(a: T): a is Extract<T, { accessLevel: 'FULL' }> => a.accessLevel === 'FULL';

// ---------------------------------------------------------------- API 클라이언트 주입

const ApiContext = createContext<ApiClient | null>(null);
/** 테스트·개발 예시가 가짜 응답 계층을 넣는 자리. 없으면 앱 전역 클라이언트 */
export const ApiProvider = ApiContext.Provider;
export function useApi(): ApiClient {
  return useContext(ApiContext) ?? globalApi;
}

// ---------------------------------------------------------------- 고객사

export type AccountVerb = 'archive' | 'reactivate' | 'transfer';

export const accountPath = (id: string) => `/accounts/${encodeURIComponent(id)}`;
export const contactPath = (id: string) => `/contacts/${encodeURIComponent(id)}`;

/** 등록 전 중복 후보 확인(저장 없음). 값이 하나도 없으면 부르지 않는다(호출부) */
export function fetchAccountDuplicates(
  api: ApiClient,
  q: { name?: string; jurisdiction?: 'KR'; registrationType?: 'BRN'; registrationNo?: string; websiteDomain?: string; phone?: string; excludeAccountId?: string },
  signal?: AbortSignal,
): Promise<ApiResponse<AccountDuplicateCheckOut>> {
  return api.get<AccountDuplicateCheckOut>('/accounts/duplicate-candidates', { query: q, signal });
}

/** 고객 생성 — 새 멱등 키. 201 + `Location` + `ETag` */
export function prepareCreateAccount(api: ApiClient, body: AccountCreateIn): Submission<AccountDetail> {
  return api.prepareCreate<AccountDetail>('/accounts', body);
}

/**
 * PATCH를 폼의 `Submission`으로 — 멱등 키는 보내지 않는다(받지 않는 요청에 보내면 400, FE-03b). If-Match = `target.version`.
 * 응답을 못 받았을 때 같은 요청을 다시 보내는 경우 서버가 412로 알려 준다(이미 반영됐으면 버전이 올라가 있다).
 */
export function prepareUpdate<T>(api: ApiClient, path: string, target: Versioned, body: unknown): Submission<T> {
  return new Submission<T>({ key: '', path, body: JSON.stringify(body), ifMatch: `"${target.version}"` }, (_s, signal) => api.patch<T>(path, target, body, { signal }));
}

/** 고객 수정(보낸 필드만). `target`은 지금 보고 있는 상세(version → If-Match) */
export function prepareUpdateAccount(api: ApiClient, target: Versioned & { id: string }, body: AccountPatchIn): Submission<AccountDetail> {
  return prepareUpdate<AccountDetail>(api, accountPath(target.id), target, body);
}

/** 보관·재활성화(본문 없음)·소유자 이관(`{ ownerUserId }`) */
export function prepareAccountAction(api: ApiClient, target: Versioned & { id: string }, verb: AccountVerb, body?: TransferIn): Submission<AccountDetail> {
  return api.prepareAction<AccountDetail>(`${accountPath(target.id)}/actions/${verb}`, target, body);
}

// ---------------------------------------------------------------- 담당자

export function fetchContactDuplicates(
  api: ApiClient,
  q: { accountId: string; businessEmail: string; excludeContactId?: string },
  signal?: AbortSignal,
): Promise<ApiResponse<ContactDuplicateCheckOut>> {
  return api.get<ContactDuplicateCheckOut>('/contacts/duplicate-candidates', { query: q, signal });
}

export function prepareCreateContact(api: ApiClient, body: ContactCreateIn): Submission<ContactDetail> {
  return api.prepareCreate<ContactDetail>('/contacts', body);
}

export function prepareUpdateContact(api: ApiClient, target: Versioned & { id: string }, body: ContactPatchIn): Submission<ContactDetail> {
  return prepareUpdate<ContactDetail>(api, contactPath(target.id), target, body);
}

/** 담당자 비활성화·재활성 — 사유 필수(`ReasonIn`), If-Match 필수, 새 멱등 키. 응답은 최신 `ContactDetail` */
export type ContactVerb = 'deactivate' | 'reactivate';
export function prepareContactReasonAction(api: ApiClient, target: Versioned & { id: string }, verb: ContactVerb, body: ReasonIn): Submission<ContactDetail> {
  return api.prepareAction<ContactDetail>(`${contactPath(target.id)}/actions/${verb}`, target, body);
}

export function prepareContactTransfer(api: ApiClient, target: Versioned & { id: string }, body: TransferIn): Submission<ContactDetail> {
  return api.prepareAction<ContactDetail>(`${contactPath(target.id)}/actions/transfer`, target, body);
}
