/**
 * 오류 코드 → 화면 표시 매핑 (api-conventions §6.1·§6.2·§6.3, screen-spec §10, user-flows 예외 표).
 *
 * - `RESPONSE_CODES`: 응답 최상위 `code`. `FIELD_CODES`: 422(및 400 목록 오류·calculate 200)의 `errors[].code`.
 * - `messageKey`가 있으면 `MESSAGES_KO`의 문서 문구를 쓰고, null이면 **서버 문구**(`detail` / `errors[].message`)를 그대로 쓴다.
 *   문구가 문서에 없는 코드 목록은 frontend/docs/fe-03b-api-client.md §4.
 * - 버튼은 서버 `nextAction`으로 정한다(`NEXT_ACTIONS`). 코드별로 문서 버튼 이름이 다르면 `actionLabelKey`로 덮는다.
 * - 알 수 없는 코드·nextAction이 와도 깨지지 않는다: 상태 코드 기본 표시 + 서버 문구 + 요청 참조.
 * - 코드 목록이 백엔드·문서와 어긋나면 tests/error-catalog.test.ts가 실패한다.
 */
import { isApiError, type ApiProblem, type FieldError, type RelatedRef } from './problem';

/** field = 해당 필드 아래, banner = 작업면·모달 상단 배너, dialog = 다이얼로그, toast = 토스트, page = 화면 본문 전체(404·403) */
export type Display = 'field' | 'banner' | 'dialog' | 'toast' | 'page';

/** 화면 문구(문서에서 가져온 것만). 출처는 오른쪽 주석 */
export const MESSAGES_KO = {
  'error.notFound': '찾을 수 없습니다. 삭제되었거나 접근할 수 없습니다.', // screen-spec §10
  'error.forbiddenAction': '권한이 없습니다.', // screen-spec §10 권한 없는 행위
  'error.forbiddenPage': '이 화면을 볼 권한이 없습니다.', // FE-03a states.tsx (screen-spec §10)
  'error.versionConflict': '다른 사용자가 먼저 수정했습니다.', // screen-spec §10 동시 수정
  'error.validationSummary': '{n}개 항목을 확인해주세요.', // screen-spec §10 입력 오류
  'error.idempotencyInProgress': '처리 중입니다. 잠시 후 결과를 확인해주세요.', // screen-spec §10 중복 요청
  'error.internal': '요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.', // screen-spec §10 서버 내부 오류
  'error.rateLimited': '요청이 많습니다. 잠시 후 다시 시도하세요.', // screen-spec §10 로그인 실패(IP)
  'error.duplicateAccount': '같은 등록번호의 고객이 있습니다.', // user-flows 흐름 1 예외
  'error.duplicateRequiresAdmin': '확인이 필요한 유사 고객이 있을 수 있습니다. 운영 관리자에게 확인을 요청하세요.', // user-flows 흐름 1, screen-spec §2
  'error.alreadyConverted': '이미 전환된 Lead입니다.', // user-flows 흐름 1
  'error.alreadyAccepted': '이미 수락된 견적입니다.', // user-flows 흐름 3 "이미 수락된(철회된) 견적입니다."
  'error.accountArchived': '보관된 고객입니다.', // screen-spec §6
  'error.contactNotInAccount': '선택한 고객의 담당자가 아닙니다.', // user-flows 흐름 1
  'error.quotationNotEditable': '작성중 상태에서만 수정할 수 있습니다.', // screen-spec §7.2, user-flows 흐름 3
  'error.selfDecision': '본인이 제출한 견적은 승인·반려할 수 없습니다.', // user-flows 흐름 3, screen-spec §9
  'error.stageNotAllowed': '영업기회를 제안 또는 협상 단계로 옮겨주세요.', // screen-spec §7.2
  'error.inactiveAssignee': '비활성 사용자에게 배정할 수 없습니다.', // user-flows 흐름 4
  'error.lineCountExceeded': '한 견적에 품목은 200개까지 넣을 수 있습니다.', // screen-spec §7.1
  'error.inactiveProduct': '대체하거나 제거해주세요.', // screen-spec §7.1, user-flows 흐름 3
  'error.quotationIncomplete': '품목을 1개 이상 추가해주세요.', // screen-spec §7.1 검증 — availableActions 사유 전용 QUOTATION_INCOMPLETE(api-conventions v1.0.13)
  'error.validUntilPassed': '유효기한을 오늘 이후로 고쳐주세요.', // screen-spec §7.2
  // 409 업무 규칙 9개 — screen-spec §10 "409 업무 규칙 문구" 표(PM 결정 2026-12-01, FE-03c에서 문서에 추가). 뒤에 요청 참조를 붙인다
  'error.invalidStateTransition': '다른 변경으로 상태가 바뀌어 이 작업을 할 수 없습니다. 최신 내용을 불러와 확인해주세요.',
  'error.accountHasOpenWork': '진행 중인 영업기회나 견적이 있어 보관할 수 없습니다. 아래 거래를 먼저 정리해주세요.',
  'error.openQuotationExists': '진행 중인 견적이 있습니다. 견적 철회 사유를 함께 입력해 실패 처리해주세요.',
  'error.secondQuotationLineage': '이 영업기회에는 이미 견적이 있습니다. 기존 견적에서 개정을 작성해주세요.',
  'error.quotationExpired': '유효기한이 지난 견적입니다. 개정을 작성해주세요.',
  'error.notLatestRevision': '최신 개정이 아닙니다. 최신 개정에서 진행해주세요.',
  'error.leadStepSkipped': '접촉을 시작한 뒤에 적격 처리할 수 있습니다.',
  'error.taskClosed': '이미 완료되었거나 취소된 Task입니다. 다시 해야 하면 후속 Task를 만들어주세요.',
  // V4-FE-b: 종결 대상(전환 완료·부적격 Lead, 성공·실패 영업기회)에 새 Task를 붙이려 함 — 원인 + 다음 조치. screen-spec §10 표에는 아직 없다(문서 반영은 Architect 묶음)
  'error.taskTargetClosed': '종결된 대상에는 새 Task를 만들 수 없습니다. 진행 중인 대상을 선택해주세요.',
  'error.integrationNotRetryable': '지금은 재시도할 수 없는 요청입니다. 최신 상태를 확인해주세요.',
  // V9-FE 시스템 관리 409 6개(PM 승인 2026-12-12) — screen-spec §10 표에는 아직 없다(문서 반영은 Architect 묶음). 원인 + 다음 조치. 이름이 바뀌면 이 블록과 아래 RESPONSE_CODES 한 곳만 고친다
  'error.lastAdminRequired': '마지막 운영 관리자라 비활성화하거나 관리자 역할을 뺄 수 없습니다. 다른 사용자에게 관리자 역할을 먼저 부여해주세요.',
  'error.selfChangeForbidden': '자기 자신의 역할과 상태는 바꿀 수 없습니다. 다른 운영 관리자에게 요청해주세요.',
  'error.systemCodeProtected': '시스템 코드는 삭제하거나 코드·메모 필수 설정을 바꿀 수 없습니다. 표시명과 순서는 바꿀 수 있습니다.',
  'error.codeInUse': '사용 중인 코드는 삭제할 수 없습니다. 대신 사용 안 함으로 바꿔주세요.',
  'error.baseCurrencyLocked': '영업기회나 견적이 있어 기준 통화를 바꿀 수 없습니다.',
  'error.emailAlreadyRegistered': '이미 등록된 이메일입니다. 다른 이메일을 입력해주세요.',
  // 버튼
  'action.reload': '최신 내용 불러오기', // screen-spec §10 동시 수정
  'action.refresh': '새로고침', // screen-spec §10 중복 요청
  'action.selectExisting': '기존 고객 연결', // screen-spec §10 업무 규칙 충돌 예
  'action.selectExistingSwitch': '기존 고객 연결로 바꾸기', // user-flows 흐름 1
  'action.openConversion': '전환 결과 보기', // user-flows 흐름 1
  'action.openQuotation': '견적 열기', // screen-spec §10 예
  'action.openExistingQuotation': '기존 견적 열기', // screen-spec §10 409 업무 규칙 문구(SECOND_QUOTATION_LINEAGE)
  'action.openLatest': '최신 개정 열기', // screen-spec §10 예
  'action.revise': '개정 작성', // user-flows 흐름 3
  'action.openOpportunity': '기회 열기', // screen-spec §7.2
  'action.createFollowUp': '후속 Task 만들기', // user-flows 흐름 4
  'action.retry': '다시 시도', // screen-spec §10 네트워크 오류(조회)
} as const;

/** 문서에 문구가 없어 FE가 정한 기본 문구(서버 문구도 없을 때만 쓴다) — 보고 대상 */
export const FE_DEFAULT_MESSAGES_KO = {
  'fallback.network': '서버에 연결하지 못했습니다. 연결을 확인하고 다시 시도해주세요.',
  'fallback.nonProblem': '요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.',
  'fallback.unknown': '요청을 처리하지 못했습니다.',
  'fallback.sessionExpired': '로그인이 필요합니다. 다시 로그인해주세요.',
} as const;

export type MessageKey = keyof typeof MESSAGES_KO | keyof typeof FE_DEFAULT_MESSAGES_KO;

export function message(key: MessageKey, vars: Record<string, string | number> = {}): string {
  const raw: string = (MESSAGES_KO as Record<string, string>)[key] ?? (FE_DEFAULT_MESSAGES_KO as Record<string, string>)[key] ?? key;
  return raw.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`));
}

/** 다음 조치 버튼이 하는 일. 실제 동작 연결은 화면(FE-03c~e) 몫 */
export type ActionEffect =
  | 'reload' // 해당 리소스 재조회(412 흐름과 같음)
  | 'openRelated' // related[]의 리소스로 이동
  | 'revise' // 개정 작성 흐름
  | 'selectExisting' // 기존 고객 연결로 전환
  | 'createFollowUp'
  | 'retryLater' // 잠시 뒤 새로고침
  | 'fixFields' // 필드 수정(버튼 없음)
  | 'login' // 재로그인(FE-04)
  | 'none'; // 문구로만 안내(버튼 없음)

export interface NextActionDef {
  effect: ActionEffect;
  /** null = 버튼 없음(문서에 버튼 이름이 없거나 버튼이 필요 없음) */
  labelKey: keyof typeof MESSAGES_KO | null;
}

/** 서버 `nextAction` 값 → 버튼 (api §6.2 표 + 백엔드가 내는 값) */
export const NEXT_ACTIONS: Readonly<Record<string, NextActionDef>> = {
  RELOAD: { effect: 'reload', labelKey: 'action.reload' },
  SELECT_EXISTING: { effect: 'selectExisting', labelKey: 'action.selectExisting' },
  CONTACT_ADMIN: { effect: 'none', labelKey: null },
  OPEN_RESULT: { effect: 'openRelated', labelKey: null }, // 코드별 이름(전환 결과 보기 등)
  RESOLVE_OPEN_WORK: { effect: 'openRelated', labelKey: null }, // related[] 각 항목을 링크로
  CHOOSE_ACTIVE_ACCOUNT: { effect: 'fixFields', labelKey: null },
  CHOOSE_CONTACT: { effect: 'fixFields', labelKey: null },
  WITHDRAW_QUOTATION: { effect: 'openRelated', labelKey: 'action.openQuotation' },
  OPEN_EXISTING: { effect: 'openRelated', labelKey: 'action.openQuotation' },
  REVISE: { effect: 'revise', labelKey: 'action.revise' },
  RETRY_LATER: { effect: 'retryLater', labelKey: 'action.refresh' },
  OPEN_LATEST: { effect: 'openRelated', labelKey: 'action.openLatest' },
  CHANGE_STAGE: { effect: 'openRelated', labelKey: 'action.openOpportunity' },
  START_CONTACT: { effect: 'none', labelKey: null }, // 문서에 버튼 이름 없음
  CREATE_FOLLOW_UP: { effect: 'createFollowUp', labelKey: 'action.createFollowUp' },
  CHOOSE_ASSIGNEE: { effect: 'fixFields', labelKey: null },
  CHOOSE_OPEN_TARGET: { effect: 'fixFields', labelKey: null }, // 연결 칸 안내 + related[]의 진행 중 영업기회로 바꾸기(Task 폼)
  FIX_FIELDS: { effect: 'fixFields', labelKey: null }, // 422 (백엔드 errors.py)
  LOGIN: { effect: 'login', labelKey: null }, // 401 (백엔드 command.py, 문서 §6에는 없음)
};

export interface CodeDef {
  /** 이 코드가 오는 HTTP 상태 */
  status: number;
  display: Display;
  /** null = 서버 문구 그대로 */
  messageKey: keyof typeof MESSAGES_KO | null;
  /** nextAction 버튼 이름을 코드에 맞게 덮어쓸 때. null = 이 코드에서는 버튼 없음(문구로 안내) */
  actionLabelKey?: keyof typeof MESSAGES_KO | null;
  /** 클라이언트 구현 오류로만 생기는 코드(화면 문구보다 로그·요청 참조가 중요) */
  clientBug?: true;
}

/** 응답 최상위 `code` (api §6.1 표, §6.2 409 표, §6.3 최상위 표 + 백엔드 errors.py `_HTTP_CODES`) */
export const RESPONSE_CODES: Readonly<Record<string, CodeDef>> = {
  // 400
  BAD_REQUEST: { status: 400, display: 'banner', messageKey: null, clientBug: true },
  INVALID_FILTER: { status: 400, display: 'banner', messageKey: null, clientBug: true },
  INVALID_SORT: { status: 400, display: 'banner', messageKey: null, clientBug: true },
  PAGE_SIZE_EXCEEDED: { status: 400, display: 'banner', messageKey: null, clientBug: true },
  IDEMPOTENCY_KEY_REQUIRED: { status: 400, display: 'banner', messageKey: null, clientBug: true },
  // 401 — 로그인 모달(FE-04). 화면은 세션 만료 신호만 받는다
  UNAUTHENTICATED: { status: 401, display: 'dialog', messageKey: null },
  SESSION_EXPIRED: { status: 401, display: 'dialog', messageKey: null },
  // 403
  FORBIDDEN: { status: 403, display: 'banner', messageKey: 'error.forbiddenAction' },
  CSRF_FAILED: { status: 403, display: 'banner', messageKey: null },
  // 404
  NOT_FOUND: { status: 404, display: 'page', messageKey: 'error.notFound' },
  // 405·406·413·415 (프레임워크 수준)
  METHOD_NOT_ALLOWED: { status: 405, display: 'banner', messageKey: null, clientBug: true },
  NOT_ACCEPTABLE: { status: 406, display: 'banner', messageKey: null, clientBug: true },
  PAYLOAD_TOO_LARGE: { status: 413, display: 'banner', messageKey: null },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, display: 'banner', messageKey: null, clientBug: true },
  // 409 업무 규칙 (§6.2)
  INVALID_STATE_TRANSITION: { status: 409, display: 'banner', messageKey: 'error.invalidStateTransition' }, // 버튼: RELOAD → 최신 내용 불러오기
  DUPLICATE_ACCOUNT: { status: 409, display: 'field', messageKey: 'error.duplicateAccount', actionLabelKey: 'action.selectExistingSwitch' },
  DUPLICATE_REQUIRES_ADMIN: { status: 409, display: 'banner', messageKey: 'error.duplicateRequiresAdmin' },
  ALREADY_CONVERTED: { status: 409, display: 'banner', messageKey: 'error.alreadyConverted', actionLabelKey: 'action.openConversion' },
  ALREADY_ACCEPTED: { status: 409, display: 'banner', messageKey: 'error.alreadyAccepted', actionLabelKey: 'action.reload' },
  ACCOUNT_HAS_OPEN_WORK: { status: 409, display: 'dialog', messageKey: 'error.accountHasOpenWork' }, // related[] 거래 링크 목록
  ACCOUNT_ARCHIVED: { status: 409, display: 'field', messageKey: 'error.accountArchived' },
  CONTACT_NOT_IN_ACCOUNT: { status: 409, display: 'field', messageKey: 'error.contactNotInAccount' },
  OPEN_QUOTATION_EXISTS: { status: 409, display: 'dialog', messageKey: 'error.openQuotationExists', actionLabelKey: null }, // PM 문구에 버튼 없음 — 철회 사유는 실패 처리 다이얼로그 안(FE-03e)
  SECOND_QUOTATION_LINEAGE: { status: 409, display: 'banner', messageKey: 'error.secondQuotationLineage', actionLabelKey: 'action.openExistingQuotation' },
  QUOTATION_NOT_EDITABLE: { status: 409, display: 'banner', messageKey: 'error.quotationNotEditable' },
  QUOTATION_EXPIRED: { status: 409, display: 'banner', messageKey: 'error.quotationExpired' }, // 버튼: REVISE → 개정 작성
  IDEMPOTENCY_IN_PROGRESS: { status: 409, display: 'banner', messageKey: 'error.idempotencyInProgress' },
  NOT_LATEST_REVISION: { status: 409, display: 'banner', messageKey: 'error.notLatestRevision' }, // 버튼: OPEN_LATEST → 최신 개정 열기
  SELF_DECISION_FORBIDDEN: { status: 409, display: 'banner', messageKey: 'error.selfDecision' },
  QUOTATION_INCOMPLETE: { status: 409, display: 'banner', messageKey: 'error.quotationIncomplete' }, // 승인 요청 비활성 사유 전용(실제 제출은 422 errors[])
  STAGE_NOT_ALLOWED: { status: 409, display: 'banner', messageKey: 'error.stageNotAllowed' },
  LEAD_STEP_SKIPPED: { status: 409, display: 'banner', messageKey: 'error.leadStepSkipped' },
  TASK_CLOSED: { status: 409, display: 'banner', messageKey: 'error.taskClosed' }, // 버튼: CREATE_FOLLOW_UP → 후속 Task 만들기
  TASK_TARGET_CLOSED: { status: 409, display: 'field', messageKey: 'error.taskTargetClosed' }, // 연결 칸. 버튼: CHOOSE_OPEN_TARGET → related[]의 진행 중 영업기회로 연결 바꾸기(Task 폼)
  INACTIVE_ASSIGNEE: { status: 409, display: 'field', messageKey: 'error.inactiveAssignee' },
  INTEGRATION_NOT_RETRYABLE: { status: 409, display: 'banner', messageKey: 'error.integrationNotRetryable', actionLabelKey: 'action.refresh' },
  // V9-FE 시스템 관리(전부 409). 이메일 중복은 등록 모달에서 이메일 칸 아래(forms `fieldForCode`), 나머지는 배너·확인창
  LAST_ADMIN_REQUIRED: { status: 409, display: 'banner', messageKey: 'error.lastAdminRequired' },
  SELF_CHANGE_FORBIDDEN: { status: 409, display: 'banner', messageKey: 'error.selfChangeForbidden' },
  SYSTEM_CODE_PROTECTED: { status: 409, display: 'banner', messageKey: 'error.systemCodeProtected' },
  CODE_IN_USE: { status: 409, display: 'banner', messageKey: 'error.codeInUse' },
  BASE_CURRENCY_LOCKED: { status: 409, display: 'banner', messageKey: 'error.baseCurrencyLocked' },
  EMAIL_ALREADY_REGISTERED: { status: 409, display: 'field', messageKey: 'error.emailAlreadyRegistered' },
  // 412·428
  VERSION_CONFLICT: { status: 412, display: 'banner', messageKey: 'error.versionConflict' },
  PRECONDITION_REQUIRED: { status: 428, display: 'banner', messageKey: null, clientBug: true },
  // 422
  VALIDATION_ERROR: { status: 422, display: 'field', messageKey: 'error.validationSummary' },
  IDEMPOTENCY_KEY_REUSED: { status: 422, display: 'banner', messageKey: null, clientBug: true },
  // 429·5xx
  ACCOUNT_LOCKED: { status: 429, display: 'banner', messageKey: 'error.rateLimited' }, // 로그인 화면은 별도 문구(auth/loginForm)
  RATE_LIMITED: { status: 429, display: 'banner', messageKey: 'error.rateLimited' },
  INTERNAL_ERROR: { status: 500, display: 'banner', messageKey: 'error.internal' },
  SERVICE_UNAVAILABLE: { status: 503, display: 'banner', messageKey: null },
  /** 백엔드 errors.py: `_HTTP_CODES`에 없는 상태의 기본 코드(문서 §6.1에는 없음) */
  HTTP_ERROR: { status: 0, display: 'banner', messageKey: null },
};

export interface FieldCodeDef {
  /** field = 입력 필드 아래 / banner = 사용자 입력이 아닌 목록 파라미터·본문 형식 오류(클라이언트 버그) */
  display: 'field' | 'banner';
  messageKey: keyof typeof MESSAGES_KO | null;
}

/** `errors[].code` (api §6.3 필드 표 + §6.2 422 업무 세부 코드 = 백엔드 error_codes.py FIELD_CODES) */
export const FIELD_CODES: Readonly<Record<string, FieldCodeDef>> = {
  // §6.3 일반 입력 검증
  REQUIRED: { display: 'field', messageKey: null },
  UNKNOWN_FIELD: { display: 'field', messageKey: null },
  INVALID_TYPE: { display: 'field', messageKey: null },
  INVALID_FORMAT: { display: 'field', messageKey: null },
  INVALID_CHOICE: { display: 'field', messageKey: null },
  TOO_SHORT: { display: 'field', messageKey: null },
  TOO_LONG: { display: 'field', messageKey: null },
  OUT_OF_RANGE: { display: 'field', messageKey: null },
  INVALID_VALUE: { display: 'field', messageKey: null },
  DECIMAL_STRING_REQUIRED: { display: 'field', messageKey: null },
  INVALID_DECIMAL: { display: 'field', messageKey: null },
  DECIMAL_SCALE_EXCEEDED: { display: 'field', messageKey: null },
  DECIMAL_PRECISION_EXCEEDED: { display: 'field', messageKey: null },
  CURRENCY_NOT_SUPPORTED: { display: 'field', messageKey: null },
  // §6.3 400 목록·본문 형식
  MALFORMED_JSON: { display: 'banner', messageKey: null },
  FILTER_NOT_ALLOWED: { display: 'banner', messageKey: null },
  INVALID_FILTER_VALUE: { display: 'banner', messageKey: null },
  DUPLICATE_PARAMETER: { display: 'banner', messageKey: null },
  SORT_NOT_ALLOWED: { display: 'banner', messageKey: null },
  PAGE_SIZE_EXCEEDED: { display: 'banner', messageKey: null },
  INVALID_PAGINATION: { display: 'banner', messageKey: null },
  INVALID_CURSOR: { display: 'banner', messageKey: null },
  // §6.2 422 업무 세부 코드
  AMOUNT_LIMIT_EXCEEDED: { display: 'field', messageKey: null },
  LINE_COUNT_EXCEEDED: { display: 'field', messageKey: 'error.lineCountExceeded' },
  QUANTITY_LIMIT_EXCEEDED: { display: 'field', messageKey: null },
  PRICE_LIMIT_EXCEEDED: { display: 'field', messageKey: null },
  INACTIVE_PRODUCT: { display: 'field', messageKey: 'error.inactiveProduct' },
  VALID_UNTIL_PASSED: { display: 'field', messageKey: 'error.validUntilPassed' },
  TAX_RATE_READ_ONLY: { display: 'field', messageKey: null },
  REASON_REQUIRED: { display: 'field', messageKey: null },
  NOTE_REQUIRED: { display: 'field', messageKey: null },
  REGISTRATION_NO_INVALID_CHAR: { display: 'field', messageKey: null },
  ACCEPTED_AT_OUT_OF_RANGE: { display: 'field', messageKey: null },
  EVIDENCE_REF_REQUIRED: { display: 'field', messageKey: null },
  EXTERNAL_ID_ALREADY_LINKED: { display: 'field', messageKey: null }, // V7: 매핑 정정 — 이미 다른 고객·품목에 연결된 ERP ID(서버 문구)
};

/** 상태 코드별 기본 표시(알 수 없는 코드) */
function displayForStatus(status: number | null): Display {
  if (status === 404) return 'page';
  if (status === 401) return 'dialog';
  if (status === 422) return 'field';
  return 'banner';
}

export interface ErrorAction {
  nextAction: string;
  effect: ActionEffect;
  label: string | null;
}

export interface FieldMessage {
  field: string;
  code: string;
  message: string;
  display: 'field' | 'banner';
  /** 문서 문구인지(false = 서버 문구) */
  fromDocs: boolean;
}

export interface ErrorDisplay {
  kind: ApiProblem['kind'] | 'unknown';
  status: number | null;
  code: string | null;
  display: Display;
  message: string;
  /** 다음 조치(서버 nextAction). 버튼 이름이 없으면 label null */
  action: ErrorAction | null;
  related: RelatedRef[];
  fieldMessages: FieldMessage[];
  /** 요청 참조 — 화면에 그대로 + 복사 */
  traceId: string | null;
  /** 매핑표에 있는 코드인지 */
  known: boolean;
  clientBug: boolean;
}

export function describeFieldError(e: FieldError): FieldMessage {
  const def = FIELD_CODES[e.code];
  const fromDocs = !!def?.messageKey;
  return {
    field: e.field,
    code: e.code,
    message: def?.messageKey ? message(def.messageKey) : e.message || FE_DEFAULT_MESSAGES_KO['fallback.unknown'],
    display: def?.display ?? 'field',
    fromDocs,
  };
}

/**
 * 어떤 오류든 화면 표시 정보로. ApiError가 아니면(렌더링 오류 등) kind 'unknown'.
 */
export function describeError(error: unknown): ErrorDisplay {
  if (!isApiError(error)) {
    return {
      kind: 'unknown',
      status: null,
      code: null,
      display: 'banner',
      message: FE_DEFAULT_MESSAGES_KO['fallback.unknown'],
      action: null,
      related: [],
      fieldMessages: [],
      traceId: null,
      known: false,
      clientBug: false,
    };
  }
  const p = error.problem;
  const def = p.code ? RESPONSE_CODES[p.code] : undefined;
  const fieldMessages = p.errors.map(describeFieldError);

  let msg: string;
  if (def?.messageKey) msg = message(def.messageKey, { n: p.errors.length });
  else if (p.detail) msg = p.detail;
  else if (p.kind === 'network') msg = FE_DEFAULT_MESSAGES_KO['fallback.network'];
  else if (p.kind === 'nonProblem') msg = FE_DEFAULT_MESSAGES_KO['fallback.nonProblem'];
  else if (p.kind === 'server') msg = MESSAGES_KO['error.internal'];
  else msg = FE_DEFAULT_MESSAGES_KO['fallback.unknown'];

  let action: ErrorAction | null = null;
  if (p.nextAction) {
    const na = NEXT_ACTIONS[p.nextAction];
    const labelKey = def && def.actionLabelKey !== undefined ? def.actionLabelKey : (na?.labelKey ?? null);
    action = { nextAction: p.nextAction, effect: na?.effect ?? 'none', label: labelKey ? MESSAGES_KO[labelKey] : null };
  } else if (p.kind === 'network' && error.request.method === 'GET') {
    action = { nextAction: 'RETRY', effect: 'reload', label: MESSAGES_KO['action.retry'] };
  }

  return {
    kind: p.kind,
    status: p.status,
    code: p.code,
    display: def?.display ?? displayForStatus(p.status),
    message: msg,
    action,
    related: p.related,
    fieldMessages,
    traceId: p.traceId,
    known: !!def,
    clientBug: !!def?.clientBug,
  };
}

/** 문서 문구가 없어 서버 문구를 쓰는 코드 목록(보고·문서용) */
export function codesUsingServerMessage(): { response: string[]; field: string[] } {
  return {
    response: Object.entries(RESPONSE_CODES).filter(([, d]) => !d.messageKey).map(([c]) => c),
    field: Object.entries(FIELD_CODES).filter(([, d]) => !d.messageKey).map(([c]) => c),
  };
}

/** `availableActions`의 비활성 사유 문구 기본값(코드가 매핑표에 없거나 문서 문구가 없을 때) — FE 기본 문구 */
export const REASON_FALLBACK_KO = '지금은 사용할 수 없습니다.';

/**
 * `availableActions[].reasonCode` → 비활성 사유 문구 (api-conventions §3.1: reasonCode는 §6.2의 409/403 코드와 같은 값).
 * 매핑표의 문서 문구(`messageKey`)를 쓴다. 코드가 없거나 문서 문구가 없는 코드는 기본 문구.
 * 서버 문구(`detail`)는 이 자리에 없다 — 사유를 보여 줄 때 오류 응답을 받은 적이 없다.
 */
export function describeReason(reasonCode: string | null | undefined): string {
  const def = reasonCode ? RESPONSE_CODES[reasonCode] : undefined;
  return def?.messageKey ? message(def.messageKey) : REASON_FALLBACK_KO;
}
