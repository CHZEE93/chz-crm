/**
 * 감사 기록 도메인 (V9-FE) — 계약: `GET /api/v1/audit-logs`(cursor: limit·cursor → nextCursor, 정렬 -occurredAt). 읽기 전용.
 *
 * 민감 정보(screen-spec §9.6: 민감 증빙 본문·연락처는 표시하지 않는다):
 *   서버가 조회에서 연락처(email·phone·mobile)·민감 키(password·token 등) 값을 `***`로 가려 준다(api §3.3).
 *   실서버 대조(V9-FE 결합)에서 증빙 참조(`acceptance_evidence_ref`)·입력 해시(`acceptance_input_hash`)는 가려지지 않고 오는 것을 확인했다 —
 *   화면은 키 이름이 민감 항목이면 값이 무엇이든 `***`로 내보낸다(`isSensitiveKey`).
 */
import type { ApiClient } from '../api/client';
import type { AuditLogItem, CursorPageAuditLogItem } from '../api/generated';
import { PERM, canAny, type CurrentUser } from '../auth/user';
import { zonedDayStartIso } from './format';

export type AuditEntry = AuditLogItem;

export const AUDIT_RESOURCE = 'audit-logs';
export const AUDIT_PAGE_SIZE = 50;
export const MASK = '***';

export interface AuditFilters {
  /** `YYYY-MM-DD`(기업 시간대 기준 날짜) */
  from: string;
  to: string;
  actor: string;
  entityType: string;
}

export const EMPTY_FILTERS: AuditFilters = { from: '', to: '', actor: '', entityType: '' };

/** 감사 기록의 `entityType`(= 테이블 이름) 한글 이름. 목록에 없는 값은 원문 그대로 보인다 */
export const ENTITY_LABEL: Readonly<Record<string, string>> = {
  account: '고객사',
  contact: '담당자',
  lead: 'Lead',
  opportunity: '영업기회',
  quotation: '견적',
  quotation_revision: '견적 개정',
  task: 'Task',
  activity: '활동',
  product: '상품',
  code_value: '공통 코드',
  company: '기업 설정',
  company_membership: '사용자',
  integration_request: 'ERP 연동 요청',
};

export const ENTITY_FILTER_OPTIONS = [{ value: '', label: '전체' }, ...Object.entries(ENTITY_LABEL).map(([value, label]) => ({ value, label }))];

export function entityLabel(type: string): string {
  return ENTITY_LABEL[type] ?? type;
}

/** 조회 한 번 — 조건 → 쿼리 문자열. 목록 조회는 이 함수 하나(커서 방식이 바뀌어도 여기만) */
export function fetchAuditPage(api: ApiClient, f: AuditFilters, timezone: string | undefined, cursor: string | null, signal?: AbortSignal) {
  const from = f.from ? zonedDayStartIso(f.from, timezone) : null;
  // 끝 날짜는 포함 — 다음 날 0시 미만
  const to = f.to ? zonedDayStartIso(f.to, timezone, 1) : null;
  return api.get<CursorPageAuditLogItem>(`/${AUDIT_RESOURCE}`, {
    signal,
    query: {
      limit: AUDIT_PAGE_SIZE,
      sort: '-occurredAt',
      ...(cursor ? { cursor } : {}),
      ...(from ? { 'occurredAt[gte]': from } : {}),
      ...(to ? { 'occurredAt[lt]': to } : {}),
      ...(f.actor ? { actorUserId: f.actor } : {}),
      ...(f.entityType ? { entityType: f.entityType } : {}),
    },
  });
}

// ---------------------------------------------------------------- 변경 요약
// 실서버 모양(V9-FE 대조): changes = { 필드: [이전, 이후] }. 필드 이름은 대부분 snake_case(base_currency), 사용자(membership)만 camelCase(displayName).
// 값은 문자열·숫자·불리언·null, 역할은 코드 배열([['SALES_REP'], ['SALES_REP', 'SALES_MANAGER']]). 생성은 이전이 null, 삭제는 이후가 null.

/** 민감 키: 연락처·자격 증명·증빙·해시 */
const SENSITIVE_KEY = /(password|passwd|secret|token|credential|api_?key|hash|evidence|email|phone|mobile|tel|fax)/i;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

const norm = (k: string) => k.replace(/_/g, '').toLowerCase();

/** 필드 이름 → 화면 이름(모르는 필드는 원문 그대로) */
const FIELD_LABEL: Readonly<Record<string, string>> = {
  name: '이름',
  businessemail: '업무 이메일',
  businessphone: '업무 전화',
  displayname: '표시명',
  status: '상태',
  roles: '역할',
  basecurrency: '기준 통화',
  timezone: '시간대',
  code: '코드',
  label: '표시명',
  isactive: '사용 여부',
  sortorder: '순서',
  requiresnote: '메모 필수',
  classificationcode: '분류',
  owneruserid: '담당자',
  companyname: '회사명',
  contactname: '담당자명',
  stageid: '단계',
  type: '유형',
  baseprice: '기준가',
  issellable: '판매 가능',
};

/** 행위 코드 → 화면 이름(모르는 행위는 원문 그대로) */
export const ACTION_LABEL: Readonly<Record<string, string>> = {
  'membership.create': '사용자 등록',
  'membership.update': '이름 수정',
  'membership.assign_roles': '역할 변경',
  'membership.deactivate': '사용자 비활성',
  'membership.reactivate': '사용자 재활성',
  'company.update': '기업 설정 수정',
  'code_value.create': '코드 추가',
  'code_value.update': '코드 수정',
  'code_value.activate': '코드 사용',
  'code_value.deactivate': '코드 사용 안 함',
  'code_value.delete': '코드 삭제',
};

export function actionLabel(action: string): string {
  return ACTION_LABEL[action] ?? action;
}

const VALUE_LABEL: Readonly<Record<string, string>> = { ACTIVE: '활성', INACTIVE: '비활성' };

export interface SummaryOptions {
  /** 역할 코드 → 이름(서버 `/admin/roles`) */
  roleNames?: Readonly<Record<string, string>>;
  /** 보일 필드 수(나머지는 `외 n개`) */
  max?: number;
}

function show(v: unknown, roleNames?: Readonly<Record<string, string>>): string {
  if (v === null || v === undefined) return '없음';
  if (typeof v === 'string') {
    if (v === '') return '없음';
    if (v === MASK) return MASK;
    const t = roleNames?.[v] ?? VALUE_LABEL[v] ?? v;
    return t.length > 40 ? `${t.slice(0, 40)}…` : t;
  }
  if (typeof v === 'boolean') return v ? '예' : '아니오';
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.length ? v.map((x) => show(x, roleNames)).join(', ') : '없음';
  return '(복합 값)';
}

/** 값이 참조 id인 필드(`*_id`, 값이 uuid인 `*_code` 포함): uuid를 풀어 쓰지 않고 지정·해제·변경으로 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isRefId(key: string, ...values: unknown[]): boolean {
  return /_id$/i.test(key) || values.some((v) => typeof v === 'string' && UUID.test(v));
}

/** `{ field: [이전, 이후] }` → `이름: 가 → 나`. 민감 키는 값을 `***`로. 최대 max개 + `외 n개` */
export function summarizeChanges(changes: Record<string, unknown> | null | undefined, opts: SummaryOptions = {}): { text: string; masked: number } {
  const max = opts.max ?? 3;
  const entries = Object.entries(changes ?? {});
  if (entries.length === 0) return { text: '—', masked: 0 };
  let masked = 0;
  const parts = entries.slice(0, max).map(([k, v]) => {
    const label = FIELD_LABEL[norm(k)] ?? k;
    if (isSensitiveKey(k)) {
      masked += 1;
      return `${label}: ${MASK}`;
    }
    if (Array.isArray(v) && v.length === 2) {
      const [before, after] = v as [unknown, unknown];
      if (isRefId(k, before, after)) return `${label}: ${before == null ? '지정' : after == null ? '해제' : '변경됨'}`;
      return `${label}: ${show(before, opts.roleNames)} → ${show(after, opts.roleNames)}`;
    }
    return `${label}: ${isRefId(k, v) ? '지정' : show(v, opts.roleNames)}`;
  });
  const rest = entries.length - parts.length;
  return { text: parts.join(', ') + (rest > 0 ? ` 외 ${rest}개` : ''), masked };
}

// ---------------------------------------------------------------- 대상 링크

/** 대상 상세 링크 — 해당 화면을 볼 권한이 있을 때만. 없거나 이동할 곳이 없으면 null */
export function entityLink(user: Pick<CurrentUser, 'permissions'>, type: string, id: string): string | null {
  const e = encodeURIComponent(id);
  switch (type) {
    case 'account':
      return canAny(user, [PERM.accountRead]) ? `/accounts/${e}` : null;
    case 'contact':
      return canAny(user, [PERM.contactRead]) ? `/contacts/${e}` : null;
    case 'lead':
      return canAny(user, [PERM.leadRead]) ? `/leads/${e}` : null;
    case 'opportunity':
      return canAny(user, [PERM.opportunityRead]) ? `/opportunities/${e}` : null;
    case 'product':
      return canAny(user, [PERM.catalogRead]) ? `/products/${e}` : null;
    case 'task':
      return canAny(user, [PERM.taskRead]) ? `/tasks?task=${e}` : null;
    default:
      return null;
  }
}
