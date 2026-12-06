/**
 * 활동 기록·수정 모달 (screen-spec §5.1, V4-FE-a) — FE-03e 모달 폼.
 *
 *   기록   유형*(세그먼트 통화|이메일|방문|미팅|메모) · 제목(메모 외 필수) · 내용(메모에서 필수) · 발생 시각(비우면 지금) · 연결(레코드 상세에서 열면 그 레코드로 고정)
 *          유형을 바꾸면 필수 표시(`*`)가 바뀌고 주 버튼 옆 사유 줄이 그에 따른다. 고객사에서 열면 담당자를 고를 수 있다(그 고객의 활성 담당자만)
 *   수정   제목·내용·발생 시각만(PATCH, 바뀐 필드만 — 지운 칸은 null). 유형·연결은 읽기 전용(계약). 412는 입력을 둔 채 `최신 내용 불러오기`
 *   422    `accountId`·`contactId`(연결 없음 REQUIRED 등) → 연결 영역, `subject`·`body`·`occurredAt` → 그 칸
 *   409    `CONTACT_NOT_IN_ACCOUNT`·`ACCOUNT_ARCHIVED` — 공통 배너(요청 참조 포함). 저장 뒤 `활동을 기록했습니다.`/`활동을 수정했습니다.` 토스트
 * 발생 시각은 기업 시간대의 `datetime-local` 값 ↔ UTC ISO(`time.ts`). 비우면 요청에 넣지 않는다(서버 현재 시각).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useWatch } from 'react-hook-form';
import { detailQuery, listQuery } from '../api/query';
import { useCompanySettings } from '../auth/UserContext';
import { DateField, FieldShell, ModalForm, SegmentField, TextAreaField, TextField, toFormPath, useAppForm, useField, useFormScope } from '../forms';
import { LookupSelect } from '../lookups';
import type { ListPage } from '../list/useListQuery';
import type { ContactRow } from '../customer/api';
import type { FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import {
  ACTIVITY_RESOURCE,
  LINK_KEY,
  LINK_NOUN,
  TYPE_LABEL,
  TYPE_OPTIONS,
  prepareCreateActivity,
  prepareUpdateActivity,
  useApi,
  type ActivityCreateIn,
  type ActivityDetail,
  type ActivityItem,
  type ActivityPatchIn,
  type ActivityTarget,
  type ActivityType,
} from './api';
import { isoToLocalInput, localInputToIso } from './time';

export interface ActivityValues {
  activityType: ActivityType;
  subject: string;
  body: string;
  /** `datetime-local` 값(`''` = 비움 = 지금) */
  occurredAt: string;
  /** 고객사에서 연 기록의 담당자 선택(`''` = 선택 안 함) */
  contactId: string;
  /** 연결 영역 오류를 붙이는 자리(값은 쓰지 않는다) */
  link: string;
}

const t = (s: string | null | undefined) => (s ?? '').trim();

export function activityValuesOf(a: ActivityItem | null, timezone?: string): ActivityValues {
  return {
    activityType: a?.activityType ?? 'CALL',
    subject: a?.subject ?? '',
    body: a?.body ?? '',
    occurredAt: a ? isoToLocalInput(a.occurredAt, timezone) : '',
    contactId: '',
    link: '',
  };
}

/** 기록 본문: 값이 있는 칸만. 연결 = 상세의 레코드(+ 고객사에서 고른 담당자) */
export function buildActivityCreate(v: ActivityValues, target: ActivityTarget, timezone?: string): ActivityCreateIn {
  const body: ActivityCreateIn = { activityType: v.activityType };
  body[LINK_KEY[target.kind]] = target.id;
  if (t(v.subject)) body.subject = t(v.subject);
  if (t(v.body)) body.body = t(v.body);
  if (v.occurredAt) {
    const iso = localInputToIso(v.occurredAt, timezone);
    if (iso) body.occurredAt = iso;
  }
  if (target.kind === 'account' && v.contactId) body.contactId = v.contactId;
  return body;
}

/** 수정 본문: 바뀐 필드만(제목은 메모만 지울 수 있고, 지운 칸은 null) */
export function buildActivityPatch(initial: ActivityValues, v: ActivityValues, timezone?: string): ActivityPatchIn {
  const body: ActivityPatchIn = {};
  if (t(v.subject) !== t(initial.subject)) body.subject = t(v.subject) || null;
  if (t(v.body) !== t(initial.body)) body.body = t(v.body) || null;
  if (v.occurredAt !== initial.occurredAt) {
    const iso = v.occurredAt ? localInputToIso(v.occurredAt, timezone) : null;
    if (iso) body.occurredAt = iso;
  }
  return body;
}

/** 서버 필드 경로 → 폼 칸. 연결 키는 연결 영역(담당자 선택이 있으면 담당자 칸)으로 */
export function mapActivityField(path: string, hasContactSelect = false): string | null {
  const key = path.split(/[.[]/)[0];
  if (key === 'contactId') return hasContactSelect ? 'contactId' : 'link';
  if (key === 'accountId' || key === 'leadId' || key === 'opportunityId') return 'link';
  return toFormPath(path);
}

export interface ActivityFormModalProps {
  /** 있으면 수정 */
  activity?: ActivityDetail;
  /** 기록할 때 붙일 레코드(상세 화면이 넘긴다) */
  target?: ActivityTarget;
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  onSaved?: (a: ActivityDetail) => void;
}

/** 저장 뒤 다시 조회할 화면(타임라인·건수·고객 상세의 관련 건수) */
export const REFRESH_KEYS = [[ACTIVITY_RESOURCE], ['accounts'], ['contacts'], ['leads'], ['opportunities']] as const;

export function ActivityFormModal({ activity, target, onClose, returnFocus, onSaved }: ActivityFormModalProps) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const tz = useCompanySettings()?.timezone;
  const editing = !!activity;
  const [initial] = useState<ActivityValues>(() => activityValuesOf(activity ?? null, tz));
  const [version, setVersion] = useState(activity?.version ?? 0);
  const [latestNote, setLatestNote] = useState<string[]>([]);
  const contactSelect = !editing && target?.kind === 'account';

  const form = useAppForm<ActivityValues, ActivityDetail>({
    defaultValues: initial,
    prepare: (v) => (editing ? prepareUpdateActivity(api, { id: activity.id, version }, buildActivityPatch(initial, v, tz)) : prepareCreateActivity(api, buildActivityCreate(v, target!, tz))),
    onSuccess: async (res) => {
      await Promise.all(REFRESH_KEYS.map((k) => qc.invalidateQueries({ queryKey: [...k] })));
      toast(editing ? '활동을 수정했습니다.' : '활동을 기록했습니다.');
      onSaved?.(res.data);
    },
    mapField: (p) => mapActivityField(p, contactSelect),
    onReload: async () => {
      if (!activity) return;
      const latest = (await qc.fetchQuery({ ...detailQuery<ActivityDetail>(api, ACTIVITY_RESOURCE, activity.id), staleTime: 0 })).data;
      setVersion(latest.version);
      const now = activityValuesOf(latest, tz);
      const notes: string[] = [];
      if (now.subject !== initial.subject) notes.push(`제목 「${now.subject || '없음'}」`);
      if (now.body !== initial.body) notes.push('내용');
      if (now.occurredAt !== initial.occurredAt) notes.push(`발생 시각 「${now.occurredAt.replace('T', ' ')}」`);
      setLatestNote(notes);
    },
  });

  const watched = useWatch({ control: form.methods.control }) as ActivityValues;
  const type = (editing ? activity.activityType : watched.activityType) as ActivityType;
  const isNote = type === 'NOTE';
  const noChange = editing && Object.keys(buildActivityPatch(initial, watched, tz)).length === 0;

  return (
    <ModalForm
      form={form}
      title={editing ? '활동을 수정합니다.' : '활동을 기록합니다.'}
      submitLabel={editing ? '저장' : '기록'}
      pendingLabel={editing ? '저장 중…' : '기록 중…'}
      blockedReason={noChange ? '변경한 내용이 없습니다.' : null}
      onClose={onClose}
      returnFocus={returnFocus}
    >
      {latestNote.length > 0 && (
        <p className="p-hint c-latest-note" data-slot="latest-values" role="status">
          다른 사용자가 바꾼 최신 값: {latestNote.join(', ')}. 입력한 내용은 그대로 남아 있습니다.
        </p>
      )}
      {editing ? (
        <div className="p-field" data-slot="type-fixed">
          <span className="c-field-label">유형</span>
          <span className="c-static-value">{TYPE_LABEL[activity.activityType]}</span>
          <span className="p-hint">유형과 연결은 수정에서 바꿀 수 없습니다.</span>
        </div>
      ) : (
        <SegmentField name="activityType" label="유형" required options={TYPE_OPTIONS} autoFocus />
      )}
      <TextField
        name="subject"
        label="제목"
        required={!isNote}
        maxLength={200}
        hint={isNote ? '메모는 제목 없이 내용만 적어도 됩니다.' : undefined}
        autoFocus={editing}
      />
      <TextAreaField name="body" label="내용" required={isNote} maxLength={4000} hint={isNote ? '메모는 내용이 필수입니다.' : undefined} />
      <DateField
        name="occurredAt"
        label="발생 시각"
        kind="datetime"
        hint={editing ? undefined : '비워 두면 기록하는 지금 시각으로 저장됩니다.'}
      />
      <LinkArea>
        {editing ? <LinkedRefs a={activity} /> : <span data-slot="link-fixed">{LINK_NOUN[target!.kind]} {target!.label}</span>}
      </LinkArea>
      {contactSelect && <AccountContactSelect accountId={target!.id} />}
    </ModalForm>
  );
}

/** 연결 영역 — 값이 아니라 고정 표시. 서버의 연결 오류(422 REQUIRED 등)가 여기 붙는다 */
function LinkArea({ children }: { children: React.ReactNode }) {
  const f = useField({ name: 'link', label: '연결' });
  return (
    <FieldShell id={f.id} label="연결" hintId={f.hintId} error={f.error} errId={f.errId} name="link" group>
      <div className="c-static-value" tabIndex={-1} aria-invalid={f.invalid || undefined} aria-describedby={f.describedBy} aria-labelledby={`${f.id}-label`} data-slot="link">
        {children}
      </div>
    </FieldShell>
  );
}

function LinkedRefs({ a }: { a: ActivityDetail }) {
  const parts = [
    a.account && `${LINK_NOUN.account} ${a.account.name}`,
    a.contact && `${LINK_NOUN.contact} ${a.contact.name}`,
    a.lead && `${LINK_NOUN.lead} ${a.lead.companyName}`,
    a.opportunity && `${LINK_NOUN.opportunity} ${a.opportunity.name}`,
  ].filter(Boolean);
  return <span data-slot="link-fixed">{parts.join(' · ') || '—'}</span>;
}

/** 고객사에서 기록할 때: 그 고객의 활성 담당자만(선택 사항) */
function AccountContactSelect({ accountId }: { accountId: string }) {
  const api = useApi();
  const { methods } = useFormScope();
  const prev = useRef(accountId); // 이전 값과 비교(StrictMode 이중 실행에 안전)
  useEffect(() => {
    if (prev.current === accountId) return;
    prev.current = accountId;
    methods.setValue('contactId', '', { shouldDirty: true });
  }, [accountId, methods]);
  const query = useQuery({
    ...listQuery<ListPage<ContactRow>>(api, 'contacts', { page: 1, pageSize: 100, sort: 'name', filters: { accountId, status: 'ACTIVE' } }),
    select: (r) => r.data.items,
  });
  return (
    <LookupSelect
      name="contactId"
      label="담당자"
      region="activity-contact-select"
      noun="담당자 목록"
      query={query}
      toOption={(c) => ({ value: c.id, label: c.accessLevel === 'FULL' && c.jobTitle ? `${c.name} · ${c.jobTitle}` : c.name })}
      placeholder="선택 안 함"
      hint="이 고객사의 담당자만 고를 수 있습니다."
      emptyText="이 고객사에 활성 담당자가 없습니다."
    />
  );
}
