/**
 * Task 행위 창 4종 (V4-FE-b, screen-spec §8) — 목록의 완료 체크와 서랍의 푸터가 같은 창을 쓴다.
 *
 *   완료    확인 창(`완료 후에는 다시 열 수 없습니다.`) + `☐ 후속 Task 만들기`(켜면 완료 뒤 같은 연결로 등록 폼). `POST …/actions/complete`(본문 없음). 계약에 결과 메모 필드가 없어 메모 칸은 없다.
 *   취소    사유* 확인 창 → `POST …/actions/cancel` `{ reason }`. 422 `REASON_REQUIRED`는 사유 칸 아래.
 *   기한 변경  `날짜만 | 날짜와 시각` 폼 → `POST …/actions/change-due` `{ dueDate | dueAt }`(정확히 하나)
 *   재배정  새 담당* — 구성원 조회(`assignable-members`), 현재 담당은 선택지에서 뺀다 → `POST …/actions/reassign` `{ ownerUserId }`. 409 `INACTIVE_ASSIGNEE`는 담당 칸 아래 + 배너
 * 모두 If-Match = 대상의 version(목록 항목이면 목록의 version). 412는 `최신 내용 불러오기` — 상세를 다시 읽어 다음 제출부터 새 버전으로.
 * 완료·취소는 종결이라 `되돌리기`는 없다. 실패하면 아무것도 바뀌지 않고(원위치) 창 안에 오류가 남는다.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { describeError } from '../api/errorCatalog';
import { detailQuery } from '../api/query';
import { useCompanySettings } from '../auth/UserContext';
import { ConfirmDialog, ModalForm, useAppForm, useFormScope } from '../forms';
import { LookupSelect, memberLabel, useAssignableMembers } from '../lookups';
import type { FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import { useApi } from '../customer/api';
import { DueFields, dueBody, dueValuesOf, type DueValues } from './DueFields';
import { TASK_RESOURCE, formatDue, isoToZonedLocal, prepareTaskAction, type Task, type TaskDetail } from './tasks';

export interface ActionTarget {
  id: string;
  title: string;
  version: number;
}

interface DialogProps {
  target: ActionTarget;
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  /** 성공 — 호출부가 창을 내리고 목록·상세를 갱신한다 */
  onDone: (saved: TaskDetail) => void;
  /** 409 `TASK_CLOSED`(이미 종결) — 호출부가 창을 내리고 오류 + 다음 조치 `후속 Task 만들기`를 보인다(폼 창에서 배너의 그 버튼을 누르면 `followUp: true`). 없으면 창 안 배너 */
  onTaskClosed?: (error: unknown, opts?: { followUp: boolean }) => void;
}

const isClosed = (e: unknown) => describeError(e).code === 'TASK_CLOSED';

/** 412 뒤 최신 버전을 읽어 두는 자리 */
function useLatestVersion(target: ActionTarget) {
  const api = useApi();
  const qc = useQueryClient();
  const [version, setVersion] = useState(target.version);
  const reload = async () => {
    const fresh = (await qc.fetchQuery({ ...detailQuery<TaskDetail>(api, TASK_RESOURCE, target.id), staleTime: 0 })).data;
    setVersion(fresh.version);
  };
  return { version, reload };
}

// ---------------------------------------------------------------- 완료

export const COMPLETE_TEXT = {
  title: (title: string) => `'${title}' Task를 완료 처리합니다.`,
  body: '완료 후에는 다시 열 수 없습니다.',
  followUp: '후속 Task 만들기',
  confirm: '완료 처리',
  pending: '처리 중…',
  done: (title: string) => `'${title}' Task를 완료 처리했습니다.`,
} as const;

export function CompleteTaskDialog({ target, onClose, returnFocus, onDone, onTaskClosed, offerFollowUp }: Omit<DialogProps, 'onDone'> & { /** 후속 Task 체크를 보인다(켜고 완료하면 `followUp: true`) */ offerFollowUp?: boolean; onDone: (saved: TaskDetail, opts: { followUp: boolean }) => void }) {
  const api = useApi();
  const toast = useToast();
  const { version, reload } = useLatestVersion(target);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [follow, setFollow] = useState(false);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await prepareTaskAction(api, { id: target.id, version }, 'complete').send();
      toast(COMPLETE_TEXT.done(target.title));
      onDone(res.data, { followUp: follow });
    } catch (e) {
      if (onTaskClosed && isClosed(e)) onTaskClosed(e);
      else setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog
      title={COMPLETE_TEXT.title(target.title)}
      body={
        <>
          <p>{COMPLETE_TEXT.body}</p>
          {offerFollowUp && (
            <label className="c-check-row">
              <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} data-field="follow-up" /> {COMPLETE_TEXT.followUp}
            </label>
          )}
        </>
      }
      confirmLabel={COMPLETE_TEXT.confirm}
      pendingLabel={COMPLETE_TEXT.pending}
      busy={busy}
      error={error}
      onReload={() => void reload().then(() => setError(null))}
      onConfirm={() => void confirm()}
      onCancel={onClose}
      returnFocus={returnFocus}
      actions={{ confirm: 'complete-confirm', cancel: 'complete-cancel' }}
    />
  );
}

// ---------------------------------------------------------------- 취소

export const CANCEL_TEXT = {
  title: (title: string) => `'${title}' Task를 취소합니다.`,
  reason: '취소 사유',
  hint: '취소는 종결입니다. 다시 열 수 없고, 다시 해야 하면 후속 Task를 만듭니다.',
  confirm: 'Task 취소',
  pending: '처리 중…',
  done: (title: string) => `'${title}' Task를 취소했습니다.`,
} as const;

export function CancelTaskDialog({ target, onClose, returnFocus, onDone, onTaskClosed }: DialogProps) {
  const api = useApi();
  const toast = useToast();
  const { version, reload } = useLatestVersion(target);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const confirm = async ({ reason }: { reason?: string }) => {
    setBusy(true);
    setError(null);
    try {
      const res = await prepareTaskAction(api, { id: target.id, version }, 'cancel', { reason: reason ?? '' }).send();
      toast(CANCEL_TEXT.done(target.title));
      onDone(res.data);
    } catch (e) {
      if (onTaskClosed && isClosed(e)) onTaskClosed(e);
      else setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog
      title={CANCEL_TEXT.title(target.title)}
      icon
      reason={{ label: CANCEL_TEXT.reason, required: true, multiline: true, maxLength: 500, hint: CANCEL_TEXT.hint }}
      confirmLabel={CANCEL_TEXT.confirm}
      pendingLabel={CANCEL_TEXT.pending}
      busy={busy}
      error={error}
      onReload={() => void reload().then(() => setError(null))}
      onConfirm={(i) => void confirm(i)}
      onCancel={onClose}
      returnFocus={returnFocus}
      actions={{ confirm: 'cancel-confirm', cancel: 'cancel-dismiss' }}
    />
  );
}

// ---------------------------------------------------------------- 기한 변경

export const DUE_TEXT = {
  title: (title: string) => `'${title}'의 기한을 변경합니다.`,
  submit: '변경',
  pending: '변경 중…',
  done: (title: string) => `'${title}'의 기한을 변경했습니다.`,
} as const;

export function ChangeDueDialog({ target, task, onClose, returnFocus, onDone, onTaskClosed }: DialogProps & { task: Pick<Task, 'dueAt' | 'dueDate' | 'dueDateOnly'> }) {
  const api = useApi();
  const toast = useToast();
  const timezone = useCompanySettings()?.timezone;
  const { version, reload } = useLatestVersion(target);
  const [initial] = useState<DueValues>(() => dueValuesOf(task, isoToZonedLocal(task.dueAt, timezone)));

  const form = useAppForm<DueValues, TaskDetail>({
    defaultValues: initial,
    prepare: (v) => prepareTaskAction(api, { id: target.id, version }, 'change-due', dueBody(v, timezone)),
    onSuccess: (res) => {
      toast(DUE_TEXT.done(target.title));
      onDone(res.data);
    },
    onReload: reload,
    onNextAction: (a, e) => a.effect === 'createFollowUp' && onTaskClosed?.(e, { followUp: true }),
  });

  return (
    <ModalForm form={form} title={DUE_TEXT.title(target.title)} submitLabel={DUE_TEXT.submit} pendingLabel={DUE_TEXT.pending} onClose={onClose} returnFocus={returnFocus} intro={<span className="p-hint">현재 기한: {formatDue(task, timezone)}</span>}>
      <DueFields label="새 기한" autoFocus />
    </ModalForm>
  );
}

// ---------------------------------------------------------------- 재배정

export const REASSIGN_TEXT = {
  title: (title: string) => `'${title}' Task를 재배정합니다.`,
  label: '새 담당',
  submit: '재배정',
  pending: '재배정 중…',
  done: (title: string, owner: string) => `'${title}' Task를 ${owner}에게 재배정했습니다.`,
  loading: '담당자 목록을 불러온 뒤 재배정할 수 있습니다.',
  none: '재배정할 수 있는 다른 구성원이 없습니다.',
} as const;

export function ReassignTaskDialog({ target, owner, onClose, returnFocus, onDone, onTaskClosed }: DialogProps & { owner: { id: string; name: string | null } }) {
  const api = useApi();
  const toast = useToast();
  const members = useAssignableMembers(api);
  const { version, reload } = useLatestVersion(target);

  const form = useAppForm<{ ownerUserId: string }, TaskDetail>({
    defaultValues: { ownerUserId: '' },
    prepare: (v) => prepareTaskAction(api, { id: target.id, version }, 'reassign', { ownerUserId: v.ownerUserId }),
    onSuccess: (res) => {
      toast(REASSIGN_TEXT.done(target.title, res.data.owner.name ?? ''));
      onDone(res.data);
    },
    onReload: reload,
    onNextAction: (a, e) => a.effect === 'createFollowUp' && onTaskClosed?.(e, { followUp: true }),
  });
  const others = members.data?.filter((m) => m.userId !== owner.id) ?? [];
  const blockedReason = members.isPending || members.isError ? REASSIGN_TEXT.loading : others.length === 0 ? REASSIGN_TEXT.none : null;

  return (
    <ModalForm
      form={form}
      title={REASSIGN_TEXT.title(target.title)}
      submitLabel={REASSIGN_TEXT.submit}
      pendingLabel={REASSIGN_TEXT.pending}
      blockedReason={blockedReason}
      onClose={onClose}
      returnFocus={returnFocus}
      intro={
        <p className="c-transfer-current" data-slot="current-owner">
          현재 담당: <b>{owner.name ?? '—'}</b>
        </p>
      }
    >
      <InactiveAssigneeHint />
      <LookupSelect name="ownerUserId" label={REASSIGN_TEXT.label} region="owner-select" noun="담당자 목록" required query={members} toOption={(m) => ({ value: m.userId, label: memberLabel(m) })} exclude={owner.id} placeholder="구성원 선택" autoFocus />
    </ModalForm>
  );
}

/** 409 `INACTIVE_ASSIGNEE`를 담당 칸 아래에도 표시(배너는 그대로) */
function InactiveAssigneeHint() {
  const form = useFormScope();
  const problem = form.problem;
  const { setError } = form.methods;
  const last = useRef<unknown>(null);
  useEffect(() => {
    if (!problem || last.current === problem.error) return;
    last.current = problem.error;
    if (problem.display.code === 'INACTIVE_ASSIGNEE') setError('ownerUserId', { type: 'server', message: problem.display.message });
  }, [problem, setError]);
  return null;
}
