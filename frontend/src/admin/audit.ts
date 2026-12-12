/**
 * 감사 기록 도메인 (V9-FE) — 계약: `GET /api/v1/audit-logs`(cursor: limit·cursor → nextCursor, 정렬 -occurredAt). 읽기 전용.
 *
 * 민감 정보(screen-spec §9.6: 민감 증빙 본문·연락처는 표시하지 않는다):
 *   서버가 조회에서 연락처·민감 키 값을 `***`로 가려 준다(api §3.3). 화면은 한 번 더 막는다 — 키 이름이 민감 항목이면
 *   값이 무엇이든 `***`로 내보내고(`isSensitiveKey`), 가려지지 않은 값을 화면에 풀어 보여 주지 않는다.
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

const SENSITIVE_KEY = /(password|passwd|secret|token|credential|api_?key|evidence|email|phone|mobile|tel|fax|contact)/i;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

function show(v: unknown): string {
  if (v === null || v === undefined) return '비어 있음';
  if (typeof v === 'string') return v.length > 40 ? `${v.slice(0, 40)}…` : v === '' ? '비어 있음' : v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '(복합 값)';
}

/** `{ field: [이전, 이후] }` → `field: 이전 → 이후`. 민감 키는 값을 `***`로. 최대 `max`개 + `외 n개` */
export function summarizeChanges(changes: Record<string, unknown> | null | undefined, max = 3): { text: string; masked: number } {
  const entries = Object.entries(changes ?? {});
  if (entries.length === 0) return { text: '—', masked: 0 };
  let masked = 0;
  const parts = entries.slice(0, max).map(([k, v]) => {
    if (isSensitiveKey(k)) {
      masked += 1;
      return `${k}: ${MASK}`;
    }
    if (Array.isArray(v) && v.length === 2) return `${k}: ${show(v[0])} → ${show(v[1])}`;
    return `${k}: ${show(v)}`;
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
