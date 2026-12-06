/**
 * 레코드 상세의 `열린 Task` 관련 패널 묶음 (V4, 고객사·Lead·영업기회 상세) — 기존 관련 패널 틀(`RelatedSection`)·`TaskRow`를 쓴다.
 *   건수   `relatedCounts.openTasks`가 있으면 그 값, 없으면(null) 조회한 열린 Task 수(total)
 *   목록   기한 순 최대 5건(`GET /tasks?status=OPEN&<연결 키>=<id>&sort=dueAt`) — 제목, 기한, 지남·오늘은 서버 값(isOverdue·dueBucket). 제목 = Task 서랍
 *   전체 보기  Task 목록으로, 그 레코드의 연결 필터가 걸린 URL(`/tasks?opportunity=<id>` 등)
 *   ＋ Task    그 레코드가 연결로 미리 채워진 등록 폼. 단건 응답 `availableActions`의 `add-task`로만 판단한다 — 항목이 없으면(권한 없음) 버튼 없음,
 *              `enabled:false`면 비활성 + 사유(ACCOUNT_ARCHIVED·TASK_TARGET_CLOSED), 가능이면 활성. 화면이 레코드 상태로 판단하지 않는다.
 *              이미 있는 Task의 완료·취소는 대상이 종결돼도 서랍에서 할 수 있다
 * 담당자 상세에는 Task 연결이 계약에 없어 이 묶음이 없다. 상태 영역: `record-open-tasks`.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { describeReason } from '../api/errorCatalog';
import { listQuery } from '../api/query';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { PERM, canAny } from '../auth/user';
import { findAction, type ServerAction } from '../activity/api';
import { RelatedSection, TaskRow } from '../detail/parts';
import { useApi } from '../customer/api';
import { useModalFlow } from '../forms';
import type { ListPage } from '../list/useListQuery';
import { EmptyContent, ErrorContent, LoadingBox, stateAttrs } from '../ui/states';
import { useToast } from '../ui/toast';
import { TaskDrawer } from './TaskDrawer';
import { TaskFormModal } from './TaskForm';
import { CLOSED_TARGET_LABEL, RECORD_FILTERS, TASK_REFRESH_KEYS, TASK_RESOURCE, TASK_LIST_PATH, formatDue, type Task, type TaskLink } from './tasks';

export const PANEL_REGION = 'record-open-tasks';
export const PANEL_SIZE = 5;

export const PANEL_TEXT = {
  title: '열린 Task',
  loading: 'Task를 불러오는 중입니다.',
  empty: '예정된 Task가 없습니다.',
  error: 'Task를 불러오지 못했습니다.',
  all: '전체 보기',
  add: '＋ Task',
  closedTarget: '종결된 대상에는 새 Task를 만들 수 없습니다.',
} as const;

export interface OpenTasksTarget {
  kind: TaskLink['kind'];
  id: string;
  /** 등록 폼의 연결 표시(고객사 이름·Lead 회사명·기회명) */
  label: string;
  /** Lead·영업기회 상태 — 비활성 사유 뒤에 붙이는 설명용(판단에는 쓰지 않는다) */
  status?: string;
  /** 이 레코드의 **단건** 응답 `availableActions` */
  availableActions?: readonly ServerAction[];
  /** `relatedCounts.openTasks` */
  openTasks?: number | null;
}

/** `add-task`가 비활성일 때 버튼 옆 사유(없으면 null) — 서버 reasonCode 기준. 종결 사유는 버튼 맥락에 맞게 짧게, 대상 상태를 덧붙인다 */
export function addTaskReason(action: ServerAction | undefined, status?: string): string | null {
  if (!action || action.enabled) return null;
  if (action.reasonCode === 'TASK_TARGET_CLOSED') return `${PANEL_TEXT.closedTarget}${status && CLOSED_TARGET_LABEL[status] ? ` (${CLOSED_TARGET_LABEL[status]})` : ''}`;
  return describeReason(action.reasonCode);
}

/** `전체 보기` 주소 — 그 레코드의 연결 필터. 전체 범위를 볼 수 있으면(`task.reassign`) 범위도 전체로 */
export function allTasksHref(t: Pick<OpenTasksTarget, 'kind' | 'id'>, canAll: boolean): string {
  const key = RECORD_FILTERS.find((r) => r.key === t.kind)!.key;
  const sp = new URLSearchParams();
  if (canAll) sp.set('scope', 'all');
  sp.set(key, t.id);
  return `${TASK_LIST_PATH}?${sp.toString()}`;
}

export function OpenTasksPanel({ target }: { target: OpenTasksTarget }) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const user = useCurrentUser();
  const tz = useCompanySettings()?.timezone;
  const flow = useModalFlow<'create'>();
  const [openId, setOpenId] = useState<string | null>(null);
  const param = RECORD_FILTERS.find((r) => r.key === target.kind)!.param;
  const q = useQuery({
    ...listQuery<ListPage<Task>>(api, TASK_RESOURCE, { page: 1, pageSize: PANEL_SIZE, sort: 'dueAt', filters: { status: 'OPEN', [param]: target.id } }),
  });
  const addAction = findAction(target.availableActions, 'add-task');
  const canCreate = !!addAction;
  const canAll = canAny(user, [PERM.taskReassign]);
  const blocked = addTaskReason(addAction, target.status);
  const items = useMemo(() => q.data?.data.items ?? [], [q.data]);
  const total = q.data?.data.total;
  const count = target.openTasks ?? total;
  const kind = q.isPending ? 'loading' : q.isError && !q.data ? 'error' : items.length === 0 ? 'empty' : undefined;
  const refresh = () => Promise.all(TASK_REFRESH_KEYS.map((k) => qc.invalidateQueries({ queryKey: [...k] })));

  // 서랍에서 완료·취소해 항목이 패널에서 사라지면: 초점은 다음 항목, 없으면 `＋ Task`(있으면) — 서랍을 연 때의 순서로 다음을 정하고,
  // 서랍이 닫혔고 목록이 갱신된 첫 커밋에서 한 번만 옮긴다(닫힘·재조회 순서에 기대지 않는다, 시간 지연 없음)
  const order = useRef<string[]>([]);
  const settle = useRef<{ id: string; nextId: string | null } | null>(null);
  const openTask = (id: string) => {
    order.current = items.map((t) => t.id);
    setOpenId(id);
  };
  const closeDrawer = () => {
    if (openId) {
      const i = order.current.indexOf(openId);
      settle.current = { id: openId, nextId: order.current[i + 1] ?? null };
    }
    setOpenId(null);
  };
  useLayoutEffect(() => {
    const s = settle.current;
    if (!s || openId) return;
    if (items.some((t) => t.id === s.id)) {
      if (!q.isFetching) settle.current = null; // 그대로 남아 있다 — 서랍의 복귀(연 항목)가 맞다
      return;
    }
    settle.current = null;
    const key = s.nextId ? `open-task-${s.nextId}` : 'act-add-task';
    const el = [...document.querySelectorAll<HTMLElement>('[data-focus-key]')].find((n) => n.getAttribute('data-focus-key') === key && n.getAttribute('aria-disabled') !== 'true');
    (el ?? document.querySelector<HTMLElement>('[data-slot="open-tasks"] a[data-action="all-tasks"]'))?.focus();
  }, [openId, items, q.isFetching]);

  const add = canCreate && (
    <button
      className="p-link"
      type="button"
      data-action="add-task"
      data-focus-key="act-add-task"
      aria-disabled={blocked ? true : undefined}
      aria-describedby={blocked ? 'open-tasks-reason' : undefined}
      title={blocked ?? undefined}
      onClick={() => {
        if (!blocked) flow.open('create');
      }}
    >
      {PANEL_TEXT.add}
    </button>
  );

  return (
    <>
      <RelatedSection id="r-tasks" title={PANEL_TEXT.title} count={count} action={add || undefined}>
        <div {...stateAttrs(kind, PANEL_REGION)} data-slot="open-tasks">
          {blocked && canCreate && (
            <p className="p-hint" id="open-tasks-reason" data-slot="add-blocked">
              {blocked}
            </p>
          )}
          {kind === 'loading' ? (
            <LoadingBox text={PANEL_TEXT.loading} />
          ) : kind === 'error' ? (
            <ErrorContent error={q.error} title={PANEL_TEXT.error} onRetry={() => void q.refetch()} />
          ) : kind === 'empty' ? (
            <EmptyContent title={PANEL_TEXT.empty} icon={false} />
          ) : (
            items.map((t) => (
              <TaskRow key={t.id} title={t.title} due={formatDue(t, tz)} late={t.isOverdue || t.dueBucket === 'OVERDUE'} today={t.dueBucket === 'TODAY'} onOpen={() => openTask(t.id)} focusKey={`open-task-${t.id}`} />
            ))
          )}
          {kind !== 'loading' && kind !== 'error' && (
            <Link className="p-link" to={allTasksHref(target, canAll)} data-action="all-tasks">
              {PANEL_TEXT.all}
            </Link>
          )}
        </div>
      </RelatedSection>
      {openId && <TaskDrawer key={openId} id={openId} onClose={closeDrawer} onOpenTask={(id) => setOpenId(id)} />}
      {flow.key === 'create' && (
        <TaskFormModal
          mode="create"
          prefill={{ link: { kind: target.kind, id: target.id, label: target.label } }}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onSaved={(saved) => {
            flow.close();
            void refresh();
            toast(`'${saved.title}' Task를 등록했습니다.`);
          }}
        />
      )}
    </>
  );
}
