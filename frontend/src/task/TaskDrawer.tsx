/**
 * Task 상세 서랍 (V4-FE-b, screen-spec §8) — 목록에서 행을 누르면 오른쪽 480 서랍. 영역 이름 `task-detail`.
 * 머리: 제목 · 상태 칩(`열림|완료|취소`, 열린 Task가 기한을 넘기면 `⚠ 지남`, 오늘이면 `오늘`) · ✕.
 * 본문: 기한 · 담당 · 연결(링크, 권한 범위 안) · 완료 시각/취소 사유 · 후속이면 원본 Task · 메모.
 * 푸터: 서버 `availableActions`로 그린다 — `완료 처리`(주) · `기한 변경` · `Task 취소` · `⋯`(`수정`·`재배정`). 종결된 Task는 모두 비활성 + 사유(TASK_CLOSED) +
 * 안내 줄의 `후속 Task 만들기`(원본의 연결을 그대로 붙인 등록 폼).
 * 실패(409 TASK_CLOSED·412·403 등)는 서랍을 그대로 두고 창 안 배너(412는 `최신 내용 불러오기`)나 서랍 안 오류 줄로 알린다.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { describeError } from '../api/errorCatalog';
import { isApiErrorOf } from '../api/problem';
import { detailQuery } from '../api/query';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { PERM, canAny } from '../auth/user';
import { HeaderActions, resolveActions, type ActionSpec } from '../detail/actions';
import { Drawer } from '../detail/Drawer';
import { HeaderError, InfoBanner } from '../detail/parts';
import { useApi } from '../customer/api';
import { useModalFlow } from '../forms';
import { focusableIn } from '../ui/focus';
import { useSettleFocus } from '../ui/useSettleFocus';
import { ErrorContent, LoadingBox } from '../ui/states';
import { useToast } from '../ui/toast';
import { CancelTaskDialog, ChangeDueDialog, CompleteTaskDialog, ReassignTaskDialog } from './TaskDialogs';
import { TaskFormModal, type FollowUp } from './TaskForm';
import { DASH, LINK_KIND_LABEL, TASK_REFRESH_KEYS, TASK_RESOURCE, dayIn, formatDue, taskLinks, type TaskDetail } from './tasks';
import { DueChip, StatusChip } from './chips';
import { ForbiddenState } from '../pages/states';

const SPECS: readonly ActionSpec[] = [
  { action: 'change-due', label: '기한 변경', placement: 'secondary' },
  { action: 'cancel', label: 'Task 취소', placement: 'secondary', danger: true },
  { action: 'update', label: '수정', placement: 'more' },
  { action: 'reassign', label: '재배정', placement: 'more' },
  { action: 'complete', label: '완료 처리', placement: 'primary' },
];

type Flow = 'edit' | 'complete' | 'cancel' | 'due' | 'reassign' | 'follow';

export function followUpOf(t: Pick<TaskDetail, 'id' | 'title' | 'opportunity' | 'lead' | 'account'>): FollowUp {
  return { taskId: t.id, title: t.title, opportunity: t.opportunity && { id: t.opportunity.id, name: t.opportunity.name }, lead: t.lead && { id: t.lead.id, companyName: t.lead.companyName }, account: t.account && { id: t.account.id, name: t.account.name } };
}

export function TaskDrawer({ id, onClose, onOpenTask }: { id: string; onClose: () => void; /** 원본 Task 등 다른 Task를 연다 */ onOpenTask: (id: string) => void }) {
  const api = useApi();
  const q = useQuery({ ...detailQuery<TaskDetail>(api, TASK_RESOURCE, id) });
  const t = q.data?.data;
  if (!t) {
    if (isApiErrorOf(q.error, 'forbidden')) {
      return (
        <Drawer title="Task" onClose={onClose} region="task-detail">
          <ForbiddenState traceId={describeError(q.error).traceId ?? undefined} />
        </Drawer>
      );
    }
    const notFound = isApiErrorOf(q.error, 'notFound');
    return (
      <Drawer title="Task" onClose={onClose} region="task-detail">
        {q.isError ? (
          notFound ? (
            <div className="p-empty" data-state="error" role="alert">
              <b>Task를 찾을 수 없습니다.</b>
              <span>삭제되었거나 접근할 수 없습니다.{describeError(q.error).traceId ? ` (요청 참조 ${describeError(q.error).traceId})` : ''}</span>
            </div>
          ) : (
            <ErrorContent error={q.error} title="Task를 불러오지 못했습니다." onRetry={() => void q.refetch()} />
          )
        ) : (
          <LoadingBox text="Task를 불러오고 있습니다…" />
        )}
      </Drawer>
    );
  }
  return <Loaded t={t} onClose={onClose} onOpenTask={onOpenTask} />;
}

/**
 * 완료·`Task 취소`가 성공하면 서랍의 행위 버튼이 모두 비활성이 된다 — 초점은 다음에 할 수 있는 행위로(남은 활성 행위, 없으면 `후속 Task 만들기`), 그것도 없으면 서랍 제목.
 * 초점을 받을 수 없는 요소(비활성 버튼·종결 칩)에는 두지 않는다. 공통 경로 `ui/useSettleFocus` + `useModalFlow().closeSettled`.
 */
export function drawerNextTarget(): HTMLElement | null {
  // 종결된 Task(안내 줄에 `후속 Task 만들기`가 있다)는 푸터에 할 수 있는 행위가 없다 — `⋯`는 비활성 항목뿐이라 초점 대상이 아니다
  const follow = document.querySelector<HTMLElement>('.c-drawer [data-action="follow-up"]');
  if (follow) return follow;
  const footer = document.querySelector<HTMLElement>('.c-drawer-f');
  const action = footer ? focusableIn(footer).find((el) => el.getAttribute('aria-disabled') !== 'true') : undefined;
  if (action) return action;
  const title = document.querySelector<HTMLElement>('.c-drawer-h h2');
  title?.setAttribute('tabindex', '-1');
  return title;
}

function Loaded({ t, onClose, onOpenTask }: { t: TaskDetail; onClose: () => void; onOpenTask: (id: string) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const user = useCurrentUser();
  const timezone = useCompanySettings()?.timezone;
  const flow = useModalFlow<Flow>();
  const settle = useSettleFocus({ open: flow.key !== null, version: t.version, find: drawerNextTarget });
  const [headerError, setHeaderError] = useState<unknown>(null);

  const refresh = () => Promise.all(TASK_REFRESH_KEYS.map((k) => qc.invalidateQueries({ queryKey: [...k] })));
  const actions = resolveActions(SPECS, t.availableActions);
  const closed = t.status !== 'OPEN';
  const links = taskLinks(t);
  const linkOk = { opportunity: canAny(user, [PERM.opportunityRead]), lead: canAny(user, [PERM.leadRead]), account: canAny(user, [PERM.accountRead]) };
  const target = { id: t.id, title: t.title, version: t.version };
  const done = () => {
    flow.close();
    setHeaderError(null);
    void refresh();
  };
  /** 완료·`Task 취소` 성공 — 버튼이 비활성이 되므로 초점은 공통 경로가 정한다 */
  const doneSettled = () => {
    settle();
    flow.closeSettled();
    setHeaderError(null);
    void refresh();
  };
  /** 409 TASK_CLOSED: 창을 내리고 서랍에 오류 + `후속 Task 만들기` */
  const closedConflict = (e: unknown, opts?: { followUp: boolean }) => {
    void refresh();
    if (opts?.followUp) {
      setHeaderError(null);
      flow.replace('follow');
      return;
    }
    flow.close();
    setHeaderError(e);
  };
  const followUp = () => {
    setHeaderError(null);
    flow.open('follow');
  };

  return (
    <>
      <Drawer
        title={t.title}
        region="task-detail"
        onClose={onClose}
        status={
          <span className="c-task-chips">
            <StatusChip status={t.status} />
            <DueChip t={t} />
          </span>
        }
        footer={
          <HeaderActions
            actions={actions}
            moreLabel="더보기"
            onAction={(a) => {
              setHeaderError(null);
              flow.open(a.action === 'update' ? 'edit' : a.action === 'complete' ? 'complete' : a.action === 'cancel' ? 'cancel' : a.action === 'change-due' ? 'due' : 'reassign');
            }}
          />
        }
      >
        {headerError !== null && (
          <HeaderError
            error={headerError}
            region="task-detail"
            onAction={() => {
              if (describeError(headerError).action?.effect === 'createFollowUp') followUp();
              else setHeaderError(null);
            }}
            onDismiss={() => setHeaderError(null)}
          />
        )}
        <dl className="c-kv c-narrow">
          <dt>기한</dt>
          <dd data-slot="due">{formatDue(t, timezone)}</dd>
          <dt>담당</dt>
          <dd data-slot="owner">{t.owner.name ?? DASH}</dd>
          <dt>연결</dt>
          <dd data-slot="links">
            {links.length === 0
              ? DASH
              : links.map((l, i) => (
                  <span key={l.kind} className="c-link-item">
                    {i > 0 && ' · '}
                    <span className="c-sub">{LINK_KIND_LABEL[l.kind]} </span>
                    {linkOk[l.kind] ? (
                      <Link className="p-link" to={l.to}>
                        {l.label}
                      </Link>
                    ) : (
                      l.label
                    )}
                  </span>
                ))}
          </dd>
          {t.status === 'DONE' && t.completedAt && (
            <>
              <dt>완료 시각</dt>
              <dd data-slot="completed-at">{formatDue({ dueAt: t.completedAt, dueDate: null, dueDateOnly: false }, timezone)}</dd>
            </>
          )}
          {t.status === 'CANCELLED' && (
            <>
              <dt>취소 사유</dt>
              <dd data-slot="cancel-reason">{t.cancelReason ?? DASH}</dd>
            </>
          )}
          {t.reopenedFromTaskId && (
            <>
              <dt>원본 Task</dt>
              <dd>
                <button className="p-link" type="button" onClick={() => onOpenTask(t.reopenedFromTaskId!)} data-action="open-origin">
                  후속 Task의 원본 열기
                </button>
              </dd>
            </>
          )}
          <dt>등록일</dt>
          <dd>{dayIn(t.createdAt, timezone)}</dd>
        </dl>
        <section aria-label="Task 내용">
          <h3 className="c-sec-h">Task 내용</h3>
          <p className="c-memo" data-slot="description">
            {t.description?.trim() ? t.description : '메모가 없습니다.'}
          </p>
        </section>
        {closed && (
          <InfoBanner>
            <span>{t.status === 'DONE' ? '완료된' : '취소된'} Task는 수정하거나 다시 열 수 없습니다. 다시 해야 하면 후속 Task를 만들어주세요.</span>{' '}
            <button className="p-btn outline" type="button" onClick={followUp} data-action="follow-up" data-focus-key="follow-up">
              후속 Task 만들기
            </button>
          </InfoBanner>
        )}
      </Drawer>

      {flow.key === 'complete' && <CompleteTaskDialog target={target} returnFocus={flow.returnFocus} onClose={flow.close} onTaskClosed={closedConflict} offerFollowUp onDone={(_saved, { followUp: next }) => { if (next) { void refresh(); setHeaderError(null); flow.replace('follow'); } else doneSettled(); }} />}
      {flow.key === 'cancel' && <CancelTaskDialog target={target} returnFocus={flow.returnFocus} onClose={flow.close} onDone={doneSettled} onTaskClosed={closedConflict} />}
      {flow.key === 'due' && <ChangeDueDialog target={target} task={t} returnFocus={flow.returnFocus} onClose={flow.close} onDone={done} onTaskClosed={closedConflict} />}
      {flow.key === 'reassign' && <ReassignTaskDialog target={target} owner={t.owner} returnFocus={flow.returnFocus} onClose={flow.close} onDone={done} onTaskClosed={closedConflict} />}
      {flow.key === 'edit' && (
        <TaskFormModal
          mode="edit"
          task={t}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onSaved={(saved) => {
            done();
            toast(`'${saved.title}' Task를 수정했습니다.`);
          }}
        />
      )}
      {flow.key === 'follow' && (
        <TaskFormModal
          mode="create"
          prefill={{ followUpOf: followUpOf(t) }}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onSaved={() => {
            done();
            toast('후속 Task를 등록했습니다.');
          }}
        />
      )}
    </>
  );
}
