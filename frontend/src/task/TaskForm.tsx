/**
 * Task 등록·수정 모달 (V4-FE-b, screen-spec §8). 한 컴포넌트가 두 모드를 낸다.
 *
 *   create  POST(새 멱등 키). 제목*, 기한*(`날짜만 | 날짜와 시각` — 정확히 하나만 보낸다), 담당(기본 나), 연결(영업기회 · Lead · 고객사 중 하나 — 검색 선택, 권한이 있는 종류만), 메모.
 *           담당 칸: `task.reassign`(영업 관리자)이 있으면 활성 구성원 중에서 고르고, 없으면 본인으로 고정한다(screen-spec §8 [DE FE-6] — 영업 담당자는 본인 배정만).
 *           후속 Task(`prefill.followUpOf`): 원본의 연결 대상을 그대로 붙이고(읽기 전용 표시, 원본의 영업기회·Lead·고객사 id 모두) `reopenedFromTaskId`를 보낸다.
 *   edit    PATCH(If-Match = 상세 version) — 제목·메모만(계약 `TaskPatchIn`). 기한은 `기한 변경`, 담당은 `재배정`으로 따로 바꾼다.
 *
 * 오류: 422 필드 경로 → 해당 칸(제목·기한·담당·연결), 409 `INACTIVE_ASSIGNEE` → 담당 칸, 409 `ACCOUNT_ARCHIVED` → 연결 칸(배너도 함께 남는다), 403(타인 배정) → 담당 칸, 412 → 최신 내용 불러오기.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useWatch } from 'react-hook-form';
import { detailQuery } from '../api/query';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { PERM, canAny } from '../auth/user';
import { ComboboxField, ModalForm, SegmentField, TextAreaField, TextField, useAppForm, useFormScope, type ComboOption, type Option } from '../forms';
import { LookupSelect, memberLabel, useAssignableMembers } from '../lookups';
import type { FocusTarget } from '../ui/focus';
import { useApi } from '../customer/api';
import { DueFields, dueBody, emptyDue, type DueValues } from './DueFields';
import { CLOSED_TARGET_LABEL, LINK_KIND_LABEL, canLinkTask, formatDue, preparePatchTask, prepareCreateTask, TASK_RESOURCE, type Task, type TaskCreateIn, type TaskDetail, type TaskLink } from './tasks';

type LinkKind = TaskLink['kind'];
type LinkChoice = 'none' | LinkKind;

interface Values extends DueValues {
  title: string;
  description: string;
  ownerUserId: string;
  linkKind: LinkChoice;
  link: ComboOption | null;
}

/** 후속 Task: 원본 Task의 연결 대상(표시용 이름 포함)과 원본 id */
export interface FollowUp {
  taskId: string;
  title: string;
  opportunity: { id: string; name: string } | null;
  lead: { id: string; companyName: string } | null;
  account: { id: string; name: string } | null;
}

/** 등록 때 연결 대상을 미리 정한다(레코드 상세의 `＋ Task` 등 — 후속 단위) */
export interface TaskPrefill {
  link?: { kind: LinkKind; id: string; label: string };
  followUpOf?: FollowUp;
}

export type TaskFormModalProps = {
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  /** 저장 성공 — 호출부가 토스트·재조회·모달 닫기를 한다 */
  onSaved: (saved: TaskDetail) => void;
} & ({ mode: 'edit'; task: Task | TaskDetail } | { mode: 'create'; prefill?: TaskPrefill });

const t = (s: string) => s.trim();

export function TaskFormModal(props: TaskFormModalProps) {
  const { onClose, returnFocus, onSaved } = props;
  const api = useApi();
  const qc = useQueryClient();
  const user = useCurrentUser();
  const timezone = useCompanySettings()?.timezone;
  const edit = props.mode === 'edit';
  const task = props.mode === 'edit' ? props.task : null;
  const prefill = props.mode === 'create' ? props.prefill : undefined;
  const followUp = prefill?.followUpOf;
  const canAssign = canAny(user, [PERM.taskReassign]);
  const members = useAssignableMembers(api);
  const latest = useRef<{ id: string; version: number } | null>(task ? { id: task.id, version: task.version } : null);
  const [initial] = useState<Values>(() => ({
    title: task?.title ?? '',
    description: task?.description ?? '',
    ownerUserId: user.id,
    ...emptyDue(),
    linkKind: prefill?.link?.kind ?? 'none',
    link: prefill?.link ? { value: prefill.link.id, label: prefill.link.label } : null,
  }));
  const [latestNote, setLatestNote] = useState<string | null>(null);
  /** 후속 Task의 원본 연결이 종결이라 서버가 거부하면(409 TASK_TARGET_CLOSED) 연결을 직접 고르게 푼다 */
  const [freeLinks, setFreeLinks] = useState(false);
  /** 거부 뒤 로 연결을 바꾼 횟수 — 종류 전환 때 선택을 비우는 규칙이 이 바꿈은 건너뛰게 한다 */
  const [swap, setSwap] = useState(0);
  const fixedLinks = !!followUp && !freeLinks;

  const form = useAppForm<Values, TaskDetail>({
    defaultValues: initial,
    prepare: (v) => {
      if (edit) {
        const cur = latest.current!;
        const body: { title?: string; description?: string | null } = {};
        if (t(v.title) !== t(initial.title)) body.title = t(v.title);
        if (t(v.description) !== t(initial.description)) body.description = t(v.description) || null;
        return preparePatchTask(api, cur, body);
      }
      const body: TaskCreateIn = { title: t(v.title), ...dueBody(v, timezone) };
      if (t(v.description)) body.description = t(v.description);
      if (v.ownerUserId && v.ownerUserId !== user.id) body.ownerUserId = v.ownerUserId;
      if (followUp) body.reopenedFromTaskId = followUp.taskId;
      if (fixedLinks) {
        if (followUp.opportunity) body.opportunityId = followUp.opportunity.id;
        if (followUp.lead) body.leadId = followUp.lead.id;
        if (followUp.account) body.accountId = followUp.account.id;
      } else if (v.linkKind !== 'none' && v.link) {
        if (v.linkKind === 'opportunity') body.opportunityId = v.link.value;
        else if (v.linkKind === 'lead') body.leadId = v.link.value;
        else body.accountId = v.link.value;
      }
      return prepareCreateTask(api, body);
    },
    onSuccess: (res) => onSaved(res.data),
    mapField: (p) => {
      const key = p.split(/[.[]/)[0];
      if (key === 'accountId' || key === 'leadId' || key === 'opportunityId') return 'link';
      return key ?? null;
    },
    // 412: 입력은 두고 최신 상세를 읽어 다음 제출부터 새 버전으로. 바뀐 값은 알린다
    onReload: async () => {
      if (!task) return;
      const fresh = (await qc.fetchQuery({ ...detailQuery<TaskDetail>(api, TASK_RESOURCE, task.id), staleTime: 0 })).data;
      latest.current = { id: fresh.id, version: fresh.version };
      const notes: string[] = [];
      if (fresh.title !== initial.title) notes.push(`제목 「${fresh.title}」`);
      if ((fresh.description ?? '') !== initial.description) notes.push(`메모 「${fresh.description ?? '없음'}」`);
      setLatestNote(notes.length ? `다른 사용자가 바꾼 최신 값: ${notes.join(', ')}. 입력한 내용은 그대로 남아 있습니다.` : null);
    },
  });

  const watched = useWatch({ control: form.methods.control }) as Values;
  const noChange = edit && t(watched.title) === t(initial.title) && t(watched.description) === t(initial.description);
  const noMembers = !edit && canAssign && members.isSuccess && members.data.length === 0;

  return (
    <ModalForm
      form={form}
      title={edit ? 'Task를 수정합니다.' : followUp ? '후속 Task를 등록합니다.' : 'Task를 등록합니다.'}
      submitLabel={edit ? '저장' : '등록'}
      pendingLabel={edit ? '저장 중…' : '등록 중…'}
      onClose={onClose}
      returnFocus={returnFocus}
      blockedReason={noChange ? '변경한 내용이 없습니다.' : noMembers ? '배정할 수 있는 구성원이 없어 등록할 수 없습니다.' : null}
      intro={
        edit && task ? (
          <span className="p-hint">기한은 {formatDue(task, timezone)}입니다. 기한은 `기한 변경`, 담당은 `재배정`에서 바꿉니다.</span>
        ) : followUp ? (
          <span className="p-hint" data-slot="follow-up-of">
            「{followUp.title}」의 후속 Task입니다. 원본 Task 참조가 남습니다.
          </span>
        ) : undefined
      }
    >
      {latestNote && (
        <p className="p-hint c-latest-note" data-slot="latest-values" role="status">
          {latestNote}
        </p>
      )}
      <ServerHints me={user.id} onTargetClosed={() => followUp && setFreeLinks(true)} />
      <TextField name="title" label="제목" required maxLength={200} autoFocus />
      {!edit && <DueFields />}
      {!edit &&
        (canAssign ? (
          <LookupSelect
            name="ownerUserId"
            label="담당"
            region="owner-select"
            noun="담당자 목록"
            required
            query={members}
            toOption={(m) => ({ value: m.userId, label: memberLabel(m) })}
            currentLabel={user.name}
            hint="기본값은 나입니다. 활성 구성원만 고를 수 있습니다."
          />
        ) : (
          <div className="p-field" data-slot="owner-fixed">
            <span className="c-field-label">담당</span>
            <span className="c-static-value">{user.name}</span>
            <span className="p-hint">영업 담당자는 본인에게만 배정할 수 있습니다.</span>
          </div>
        ))}
      {!edit && (fixedLinks ? <FixedLinks followUp={followUp} /> : <LinkFields lockedKind={prefill?.link?.kind} swap={swap} />)}
      {!edit && <ClosedTargetHint onSwap={() => setSwap((n) => n + 1)} />}
      <TextAreaField name="description" label="메모" maxLength={2000} />
    </ModalForm>
  );
}

/** 서버가 필드 없이 준 거부를 해당 칸 아래에도 표시(배너는 그대로 남는다) */
function ServerHints({ me, onTargetClosed }: { me: string; onTargetClosed: () => void }) {
  const form = useFormScope();
  const problem = form.problem;
  const { setError, getValues } = form.methods;
  useEffect(() => {
    if (!problem) return;
    const code = problem.display.code;
    const message = problem.display.message;
    if (code === 'INACTIVE_ASSIGNEE') setError('ownerUserId', { type: 'server', message });
    else if (code === 'ACCOUNT_ARCHIVED') setError('link', { type: 'server', message });
    else if (code === 'TASK_TARGET_CLOSED') {
      onTargetClosed();
      setError('link', { type: 'server', message });
    }
    else if (code === 'FORBIDDEN' && problem.display.status === 403 && (getValues('ownerUserId') as string) !== me) setError('ownerUserId', { type: 'server', message });
    // onTargetClosed는 상태 갱신자만 부른다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problem, setError, getValues, me]);
  return null;
}

function FixedLinks({ followUp }: { followUp: FollowUp }) {
  const items = [
    followUp.opportunity ? `${LINK_KIND_LABEL.opportunity} ${followUp.opportunity.name}` : null,
    followUp.lead ? `${LINK_KIND_LABEL.lead} ${followUp.lead.companyName}` : null,
    followUp.account ? `${LINK_KIND_LABEL.account} ${followUp.account.name}` : null,
  ].filter(Boolean);
  return (
    <div className="p-field" data-slot="links-fixed">
      <span className="c-field-label">연결</span>
      <span className="c-static-value">{items.length ? items.join(' · ') : '연결 없음'}</span>
      <span className="p-hint">원본 Task와 같은 연결입니다.</span>
    </div>
  );
}

// ---------------------------------------------------------------- 연결

const KIND_OPTIONS: readonly (Option & { perm: typeof PERM.opportunityRead | typeof PERM.leadRead | typeof PERM.accountRead | null })[] = [
  { value: 'none', label: '연결 없음', perm: null },
  { value: 'opportunity', label: LINK_KIND_LABEL.opportunity, perm: PERM.opportunityRead },
  { value: 'lead', label: LINK_KIND_LABEL.lead, perm: PERM.leadRead },
  { value: 'account', label: LINK_KIND_LABEL.account, perm: PERM.accountRead },
];

function LinkFields({ lockedKind, swap }: { lockedKind?: LinkKind; swap: number }) {
  const api = useApi();
  const user = useCurrentUser();
  const { methods } = useFormScope();
  const kind = useWatch({ control: methods.control, name: 'linkKind' }) as LinkChoice;
  // 이전 값과 비교한다(`첫 실행 건너뛰기` 플래그는 개발 모드 StrictMode의 이중 실행에서 미리 채운 연결을 지운다 — 실서버 대조에서 발견)
  const prev = useRef({ kind, swap });
  useEffect(() => {
    const p = prev.current;
    if (p.kind === kind && p.swap === swap) return;
    prev.current = { kind, swap };
    if (p.swap !== swap) return; // `연결 바꾸기`로 종류와 대상을 함께 바꾼 경우는 비우지 않는다
    methods.setValue('link', null, { shouldDirty: true }); // 종류를 바꾸면 고른 대상을 비운다
  }, [kind, swap, methods]);
  const options = KIND_OPTIONS.filter((o) => (lockedKind ? o.value === lockedKind : !o.perm || canAny(user, [o.perm])));

  const search = async (q: string, signal: AbortSignal): Promise<readonly ComboOption[]> => {
    const query = { q: q.trim() || undefined, pageSize: 20 };
    if (kind === 'opportunity') {
      const r = await api.get<{ items: { id: string; name: string; opportunityNumber: string; status?: string }[] }>('/opportunities', { query: { ...query, sort: 'name' }, signal });
      // 성공·실패(종결) 영업기회는 새 Task를 붙일 수 없다(서버 409 TASK_TARGET_CLOSED) — 종결 표시와 함께 선택을 막는다
      return r.data.items.map((o) => {
        const closed = !canLinkTask({ kind: 'opportunity', status: o.status });
        return { value: o.id, label: o.name, detail: closed ? `${o.opportunityNumber} · 종결(${CLOSED_TARGET_LABEL[o.status ?? ''] ?? ''})` : o.opportunityNumber, disabled: closed };
      });
    }
    if (kind === 'lead') {
      const r = await api.get<{ items: { id: string; companyName: string; contactName: string | null; status?: string }[] }>('/leads', { query, signal });
      // 전환 완료·부적격 Lead도 마찬가지
      return r.data.items.map((l) => {
        const closed = !canLinkTask({ kind: 'lead', status: l.status });
        return { value: l.id, label: l.companyName, detail: closed ? `종결(${CLOSED_TARGET_LABEL[l.status ?? ''] ?? ''})` : (l.contactName ?? undefined), disabled: closed };
      });
    }
    const r = await api.get<{ items: { id: string; name: string; accountNumber: string }[] }>('/accounts', { query: { ...query, status: 'ACTIVE', sort: 'name' }, signal });
    return r.data.items.map((a) => ({ value: a.id, label: a.name, detail: a.accountNumber }));
  };

  return (
    <>
      {options.length > 1 && <SegmentField name="linkKind" label="연결 대상 종류" options={options} />}
      {kind !== 'none' && (
        <ComboboxField
          key={kind}
          name="link"
          label={`연결할 ${LINK_KIND_LABEL[kind]}`}
          search={search}
          placeholder={kind === 'account' ? '고객사 이름 또는 고객 코드' : kind === 'opportunity' ? '기회명 또는 기회 번호' : '회사명'}
          hint={kind === 'account' ? '활성 고객만 고를 수 있습니다.' : undefined}
        />
      )}
    </>
  );
}

/**
 * 409 `TASK_TARGET_CLOSED`(종결된 대상에 새 Task) — 연결 칸 아래 안내. `related[]`에 진행 중 영업기회가 있으면(전환 완료 Lead의 연결 기회)
 * `'<이름>'(으)로 연결 바꾸기` 버튼 한 번으로 연결 종류·대상을 그 영업기회로 바꾼다(다시 저장은 `등록`). 없으면 `진행 중인 대상을 선택하세요.` 안내만.
 */
function ClosedTargetHint({ onSwap }: { onSwap: () => void }) {
  const form = useFormScope();
  const problem = form.problem;
  const [swapped, setSwapped] = useState<string | null>(null);
  const { setValue, clearErrors } = form.methods;
  if (!problem || problem.display.code !== 'TASK_TARGET_CLOSED') {
    return swapped ? (
      <p className="p-hint" role="status" data-slot="link-swapped">
        연결을 「{swapped}」(으)로 바꿨습니다. 등록을 눌러 저장하세요.
      </p>
    ) : null;
  }
  const open = problem.display.related.filter((r) => r.type === 'opportunity');
  return (
    <div className="c-closed-target" data-slot="closed-target">
      {open.length === 0 ? (
        <p className="p-hint">진행 중인 대상을 선택하세요.</p>
      ) : (
        open.map((r) => (
          <button
            key={r.id}
            type="button"
            className="p-btn outline"
            data-action="swap-link"
            onClick={() => {
              onSwap();
              setValue('linkKind', 'opportunity', { shouldDirty: true });
              setValue('link', { value: r.id, label: r.label }, { shouldDirty: true });
              clearErrors('link');
              form.dismissProblem();
              setSwapped(r.label);
            }}
          >
            {`'${r.label}'(으)로 연결 바꾸기`}
          </button>
        ))
      )}
    </div>
  );
}
