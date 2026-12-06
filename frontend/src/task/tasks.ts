/**
 * Task 도메인 (V4-FE-b) — 계약: backend/openapi/openapi.json `/api/v1/tasks` (Backend 계약 커밋 de45e33).
 *
 * - 목록(offset: page·pageSize → total)·단건(ETag)·생성·수정(PATCH, If-Match — 제목·설명만)·행위 4종(complete · cancel · change-due · reassign, If-Match 필수).
 * - 목록 항목 `TaskItem`에는 availableActions가 없고, 단건·POST·PATCH·행위 응답 `TaskDetail`에는 있다.
 * - 기한은 `dueDate`(날짜만) 또는 `dueAt`(시각 포함) **정확히 하나**. 지연·오늘은 서버의 `isOverdue`·`dueBucket`을 그대로 쓴다 — 화면에서 다시 계산하지 않는다.
 * - 새 활동·Task를 붙일 수 있는 연결 대상의 조건은 `canLinkTask` 한 곳에 모은다(전환 완료·부적격 Lead·종료된 영업기회 허용 여부는 PM 확인 중 — 지금은 서버 동작(허용)을 따른다).
 */
import type { ApiClient, ApiResponse, Submission as PostSubmission } from '../api/client';
import type { ListParams } from '../api/list';
import type { TaskCancelIn, TaskChangeDueIn, TaskCreateIn, TaskDetail as TaskDetailOut, TaskItem, TaskPatchIn, TaskReassignIn } from '../api/generated';
import type { Submission } from '../forms/core';
import type { ListDefinition } from '../list/listDef';
import { baseListParams, type ListStateDef } from '../list/listState';

/** 목록 항목(availableActions 없음). 단건·생성·수정·행위 응답은 `TaskDetail`(availableActions 포함). */
export type Task = TaskItem;
export type TaskDetail = TaskDetailOut;
export type TaskStatus = Task['status'];
export type TaskVerb = 'complete' | 'cancel' | 'change-due' | 'reassign';

export const TASK_RESOURCE = 'tasks';
export const TASK_LIST_PATH = '/tasks';

export const STATUS_LABEL: Record<TaskStatus, string> = { OPEN: '열림', DONE: '완료', CANCELLED: '취소' };
export const DASH = '—';

// ---------------------------------------------------------------- 목록 정의

export type TaskFilter = 'scope' | 'status' | 'due' | 'opportunity' | 'lead' | 'account';

/** 레코드 상세의 `전체 보기`가 거는 연결 대상 필터(URL 키 = 서버 필터 `opportunityId` 등의 앞부분). 값은 레코드 id */
export const RECORD_FILTERS = [
  { key: 'opportunity', param: 'opportunityId', noun: '영업기회' },
  { key: 'lead', param: 'leadId', noun: 'Lead' },
  { key: 'account', param: 'accountId', noun: '고객사' },
] as const;

export const SCOPE_OPTIONS = [
  { value: 'mine', label: '내 할 일' },
  { value: 'all', label: '전체' },
] as const;
export const STATUS_OPTIONS = [
  { value: 'open', label: '열림' },
  { value: 'done', label: '완료' },
  { value: 'cancelled', label: '취소' },
] as const;
/** 기한 묶음 — 값은 URL용, 서버 값은 `bucket`. 열린 Task에서만 쓴다 */
export const DUE_OPTIONS = [
  { value: '', label: '전체', bucket: undefined },
  { value: 'overdue', label: '지연', bucket: 'OVERDUE' },
  { value: 'today', label: '오늘', bucket: 'TODAY' },
  { value: 'week', label: '이번 주', bucket: 'THIS_WEEK' },
  { value: 'later', label: '이후', bucket: 'LATER' },
] as const;

const API_STATUS = { open: 'OPEN', done: 'DONE', cancelled: 'CANCELLED' } as const;

export const taskListState: ListStateDef<TaskFilter> = {
  filters: {
    scope: { values: SCOPE_OPTIONS.map((o) => o.value), default: 'mine' },
    status: { values: STATUS_OPTIONS.map((o) => o.value), default: 'open' },
    due: { values: DUE_OPTIONS.map((o) => o.value), default: '' },
    opportunity: { values: null, default: '' },
    lead: { values: null, default: '' },
    account: { values: null, default: '' },
  },
  // 계약 정렬 키: createdAt · dueAt · title (마지막 기준은 서버가 id를 붙인다). 기본 기한 오름차순
  sort: { default: 'dueAt', keys: ['dueAt', 'title', 'createdAt'] },
};

export type TaskListDef = ListDefinition<Task, TaskFilter>;

/**
 * 목록 정의. `canAll` = `전체` 범위를 볼 수 있는가(아니면 URL이 `scope=all`이어도 내 것만 조회한다).
 * 기한 묶음은 열린 Task에서만 보낸다(서버: dueBucket은 status=OPEN만).
 */
export function makeTaskList(meId: string, canAll: boolean): TaskListDef {
  return {
    path: TASK_LIST_PATH,
    resource: TASK_RESOURCE,
    noun: 'Task',
    state: taskListState,
    toParams: (s): ListParams => {
      const open = s.filters.status === 'open';
      const bucket = open ? DUE_OPTIONS.find((o) => o.value === s.filters.due)?.bucket : undefined;
      const mine = !(s.filters.scope === 'all' && canAll);
      return {
        ...baseListParams(taskListState, s),
        filters: {
          status: API_STATUS[s.filters.status as keyof typeof API_STATUS],
          ...(mine ? { ownerUserId: meId } : {}),
          ...(bucket ? { dueBucket: bucket } : {}),
          ...Object.fromEntries(RECORD_FILTERS.filter((r) => s.filters[r.key]).map((r) => [r.param, s.filters[r.key]])),
        },
      };
    },
    getId: (t) => t.id,
    getLabel: (t) => t.title,
    detailPath: (id) => `${TASK_LIST_PATH}?task=${encodeURIComponent(id)}`,
    describe: (s) => STATUS_OPTIONS.find((o) => o.value === s.filters.status)?.label ?? '',
  };
}

// ---------------------------------------------------------------- 기한 표시

/** 시각을 기업 시간대의 `YYYY-MM-DD`로 */
export function dayIn(iso: string, timezone = 'Asia/Seoul'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function timeIn(iso: string, timezone = 'Asia/Seoul'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
}

/** 날짜만이면 날짜, 시각이 있으면 `날짜 시:분`(기업 시간대). 서버 값을 그대로 보여 주는 표기 — 지연 판단은 하지 않는다 */
export function formatDue(t: Pick<Task, 'dueAt' | 'dueDate' | 'dueDateOnly'>, timezone?: string): string {
  if (t.dueDateOnly && t.dueDate) return t.dueDate;
  return `${dayIn(t.dueAt, timezone)} ${timeIn(t.dueAt, timezone)}`;
}

/** 기업 시간대의 `YYYY-MM-DDTHH:mm`(입력 칸 값) → 그 시각의 ISO(UTC) */
export function zonedLocalToIso(local: string, timezone = 'Asia/Seoul'): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return local;
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  const offsetAt = (ms: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
        .formatToParts(new Date(ms))
        .map((x) => [x.type, x.value]),
    );
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) - ms;
  };
  let ms = wall - offsetAt(wall);
  ms = wall - offsetAt(ms); // 서머타임 경계 보정
  return new Date(ms).toISOString();
}

/** ISO → 기업 시간대의 `YYYY-MM-DDTHH:mm`(입력 칸 초기값) */
export function isoToZonedLocal(iso: string, timezone?: string): string {
  return `${dayIn(iso, timezone)}T${timeIn(iso, timezone)}`;
}

// ---------------------------------------------------------------- 연결·행위 조건

export interface TaskLink {
  kind: 'opportunity' | 'lead' | 'account';
  id: string;
  label: string;
  to: string;
}

/** 연결 대상 → 링크 목록(영업기회 · Lead · 고객사 순) */
export function taskLinks(t: Pick<Task, 'opportunity' | 'lead' | 'account'>): TaskLink[] {
  const out: TaskLink[] = [];
  if (t.opportunity) out.push({ kind: 'opportunity', id: t.opportunity.id, label: t.opportunity.name, to: `/opportunities/${encodeURIComponent(t.opportunity.id)}` });
  if (t.lead) out.push({ kind: 'lead', id: t.lead.id, label: t.lead.companyName, to: `/leads/${encodeURIComponent(t.lead.id)}` });
  if (t.account) out.push({ kind: 'account', id: t.account.id, label: t.account.name, to: `/accounts/${encodeURIComponent(t.account.id)}` });
  return out;
}

export const LINK_KIND_LABEL: Record<TaskLink['kind'], string> = { opportunity: '영업기회', lead: 'Lead', account: '고객사' };

/**
 * 새 Task를 붙일 수 있는 연결 대상인가(계약 32cf45b, Domain Expert 판정): 전환 완료·부적격 Lead와 성공·실패 영업기회는 거부(409 TASK_TARGET_CLOSED).
 * 고객은 종결 상태가 없고 보관 고객만 서버가 409 ACCOUNT_ARCHIVED로 막는다(검색이 활성 고객만 준다). 막는 조건은 이 함수 한 곳이다.
 */
export function canLinkTask(target: { kind: TaskLink['kind']; status?: string }): boolean {
  if (target.kind === 'opportunity') return target.status !== 'WON' && target.status !== 'LOST';
  if (target.kind === 'lead') return target.status !== 'CONVERTED' && target.status !== 'DISQUALIFIED';
  return true;
}

/** 종결 대상의 표시 사유(연결 검색 후보의 보조 글자) */
export const CLOSED_TARGET_LABEL: Record<string, string> = { WON: '성공', LOST: '실패', CONVERTED: '전환 완료', DISQUALIFIED: '부적격' };

// ---------------------------------------------------------------- 호출

/** Task가 바뀐 뒤 다시 조회할 것: Task 목록·패널 + 레코드 상세(탭·관련 패널의 `relatedCounts.openTasks`) */
export const TASK_REFRESH_KEYS = [[TASK_RESOURCE], ['accounts'], ['leads'], ['opportunities']] as const;

const taskPath = (id: string) => `/${TASK_RESOURCE}/${encodeURIComponent(id)}`;

export function getTask(api: ApiClient, id: string, signal?: AbortSignal): Promise<ApiResponse<TaskDetail>> {
  return api.get<TaskDetail>(taskPath(id), { signal });
}

export function prepareCreateTask(api: ApiClient, body: TaskCreateIn): PostSubmission<TaskDetail> {
  return api.prepareCreate<TaskDetail>(`/${TASK_RESOURCE}`, body);
}

/** 제목·설명만(PATCH). If-Match = 대상의 version */
export function patchTask(api: ApiClient, target: { id: string; version: number }, body: TaskPatchIn): Promise<ApiResponse<TaskDetail>> {
  return api.patch<TaskDetail>(taskPath(target.id), target, body);
}

/** PATCH를 폼의 `prepare`에 맞춘다 — 멱등 키가 없는 요청이라 같은 키 재전송은 없다 */
export function preparePatchTask(api: ApiClient, target: { id: string; version: number }, body: TaskPatchIn): Submission<TaskDetail> {
  const send = () => patchTask(api, target, body);
  return { send, resend: send, canResend: false };
}

type VerbBody = { complete: undefined; cancel: TaskCancelIn; 'change-due': TaskChangeDueIn; reassign: TaskReassignIn };

export function prepareTaskAction<V extends TaskVerb>(api: ApiClient, target: { id: string; version: number }, verb: V, body?: VerbBody[V]): PostSubmission<TaskDetail> {
  return api.prepareAction<TaskDetail>(`${taskPath(target.id)}/actions/${verb}`, target, body);
}

export type { TaskCancelIn, TaskChangeDueIn, TaskCreateIn, TaskPatchIn, TaskReassignIn };
