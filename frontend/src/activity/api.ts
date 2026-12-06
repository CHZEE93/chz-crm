/**
 * 활동 도메인 API 함수 (V4-FE-a). 계약 원천: backend/openapi/openapi.json → src/api/generated (계약 커밋 de45e33).
 *
 * FE-03b 클라이언트로만 보낸다 — 변경은 버전(If-Match)·`Submission`(멱등 키)을 거치고, 오류는 `ApiError`다.
 *   GET   /activities            **cursor 목록**(limit·cursor → nextCursor). 무한 조회(`useActivityFeed`) + `더 보기` 버튼
 *   POST  /activities            201 + ETag. 멱등 키 선택(새 키를 보낸다)
 *   GET   /activities/{id}       ETag, availableActions [update]
 *   PATCH /activities/{id}       If-Match 필수. 제목·내용·발생 시각만(연결·유형은 바꿀 수 없다)
 * 연결 키: accountId · contactId · leadId · opportunityId 중 하나 이상(서버가 없으면 422 REQUIRED, field accountId).
 */
import { useInfiniteQuery } from '@tanstack/react-query';
import type { ApiClient, Submission, Versioned } from '../api/client';
import { buildListParams, type ListParams } from '../api/list';
import { describeReason } from '../api/errorCatalog';
import { queryKeys } from '../api/query';
import type { ActivityCreateIn, ActivityDetail, ActivityItem, ActivityPatchIn, CursorPageActivityItem } from '../api/generated';
import { prepareUpdate } from '../customer/api';

export type { ActivityCreateIn, ActivityDetail, ActivityItem, ActivityPatchIn };
export { useApi } from '../customer/api';

export type ActivityType = ActivityItem['activityType'];

export const ACTIVITY_RESOURCE = 'activities';
export const activityPath = (id: string) => `/${ACTIVITY_RESOURCE}/${encodeURIComponent(id)}`;

/** 유형 표시명 — screen-spec §5.1 `통화|이메일|방문|미팅` + 메모(NOTE) */
export const TYPE_LABEL: Record<ActivityType, string> = { CALL: '통화', EMAIL: '이메일', VISIT: '방문', MEETING: '미팅', NOTE: '메모' };
/** 유형 글자 앞 모양(색만으로 구분하지 않는다 — 글자와 함께 쓴다) */
export const TYPE_GLYPH: Record<ActivityType, string> = { CALL: '☎', EMAIL: '✉', VISIT: '⌂', MEETING: '◎', NOTE: '✎' };
export const ACTIVITY_TYPES: readonly ActivityType[] = ['CALL', 'EMAIL', 'VISIT', 'MEETING', 'NOTE'];

/** 기록 폼의 유형 선택(통화·이메일·방문·미팅·메모) */
export const TYPE_OPTIONS = ACTIVITY_TYPES.map((v) => ({ value: v, label: TYPE_LABEL[v] }));

// ---------------------------------------------------------------- 연결 대상

export type LinkKind = 'account' | 'contact' | 'lead' | 'opportunity';
export const LINK_KEY: Record<LinkKind, 'accountId' | 'contactId' | 'leadId' | 'opportunityId'> = {
  account: 'accountId',
  contact: 'contactId',
  lead: 'leadId',
  opportunity: 'opportunityId',
};
export const LINK_NOUN: Record<LinkKind, string> = { account: '고객사', contact: '담당자', lead: 'Lead', opportunity: '영업기회' };

/** 단건 응답의 `availableActions` 한 항목 */
export interface ServerAction {
  action: string;
  enabled: boolean;
  reasonCode: string | null;
}

/** 활동을 붙이는 레코드(상세 화면이 넘긴다) */
export interface ActivityTarget {
  kind: LinkKind;
  id: string;
  /** 연결 영역에 보일 이름(고객사 이름·담당자 이름·회사명·기회명) */
  label: string;
  /** 이 레코드의 **단건** 응답 `availableActions` — `log-activity`로 버튼을 그릴지·활성인지 정한다(화면이 레코드 상태로 판단하지 않는다) */
  availableActions?: readonly ServerAction[];
  /** 고객사 상세에서만 — 담당자를 고를 수 있다(그 고객의 담당자만) */
  accountId?: string;
}

/** 서버가 준 행위 항목(없으면 undefined = 권한 없음 → 버튼을 그리지 않는다) */
export const findAction = (list: readonly ServerAction[] | undefined, name: string): ServerAction | undefined => list?.find((a) => a.action === name);

/** `log-activity`가 비활성일 때 버튼 옆 사유 — 서버 reasonCode를 공용 매핑표 문구로, 버튼 맥락에 어색한 코드만 화면 문구를 둔다 */
const LOG_ACTIVITY_REASON: Record<string, string> = { CONTACT_NOT_IN_ACCOUNT: '비활성 담당자에게는 활동을 기록할 수 없습니다.' };
export function logActivityReason(a: ServerAction | undefined): string | null {
  if (!a || a.enabled) return null;
  return (a.reasonCode && LOG_ACTIVITY_REASON[a.reasonCode]) || describeReason(a.reasonCode);
}

// ---------------------------------------------------------------- 목록(cursor 무한 조회)

export const FEED_PAGE = 20;

export interface ActivityQuery {
  /** 상세 화면 필터 키(accountId·contactId·leadId·opportunityId) */
  link?: { kind: LinkKind; id: string };
  type?: ActivityType | '';
  ownerUserId?: string;
  /** 기간 — 기업 시간대의 ISO(이상·미만) */
  from?: string;
  to?: string;
  q?: string;
  enabled?: boolean;
}

export function activityParams(p: ActivityQuery): ListParams {
  const filters: Record<string, string> = {};
  if (p.link) filters[LINK_KEY[p.link.kind]] = p.link.id;
  if (p.type) filters.activityType = p.type;
  if (p.ownerUserId) filters.ownerUserId = p.ownerUserId;
  if (p.from) filters['occurredAt[gte]'] = p.from;
  if (p.to) filters['occurredAt[lt]'] = p.to;
  return { limit: FEED_PAGE, sort: '-occurredAt', q: p.q, filters };
}

/** 최신순 이어 불러오기. 키 `['activities','list',…]`는 저장 뒤 무효화 대상 */
export function useActivityFeed(api: ApiClient, p: ActivityQuery) {
  const params = activityParams(p);
  return useInfiniteQuery({
    queryKey: queryKeys.list(ACTIVITY_RESOURCE, params),
    enabled: p.enabled ?? true,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => api.get<CursorPageActivityItem>(`/${ACTIVITY_RESOURCE}`, { signal, query: buildListParams({ ...params, cursor: pageParam }) }),
    getNextPageParam: (last) => last.data.nextCursor ?? undefined,
  });
}

// ---------------------------------------------------------------- 변경

/** 기록 — If-Match 없음, 새 멱등 키. 201 + ETag */
export function prepareCreateActivity(api: ApiClient, body: ActivityCreateIn): Submission<ActivityDetail> {
  return api.prepareCreate<ActivityDetail>(`/${ACTIVITY_RESOURCE}`, body);
}

/** 수정(보낸 필드만, `null` = 지우기). If-Match = `target.version`, 멱등 키는 보내지 않는다 */
export function prepareUpdateActivity(api: ApiClient, target: Versioned & { id: string }, body: ActivityPatchIn): Submission<ActivityDetail> {
  return prepareUpdate<ActivityDetail>(api, activityPath(target.id), target, body);
}
