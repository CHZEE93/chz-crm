/**
 * Lead 등록·수정 모달 (screen-spec §3.1, V2-FE).
 *
 *   필수      회사*(`companyName`). 계약상 담당자 이름(`contactName`)은 선택이다 — screen-spec의 `이름*`과 다르다(계약을 따른다).
 *   선택      담당자 이름, 연락 수단(전화·이메일 두 칸), 출처(코드셋 `LEAD_SOURCE`, 보내는 값은 코드값 `id`), 소유자(등록만 — 기본 로그인 사용자.
 *             구성원 조회로 고르고 본인이면 `ownerUserId`를 생략해 서버가 요청자로 정한다)
 *   수정      PATCH — 바뀐 필드만(지운 칸은 null, 회사는 지울 수 없다). 열린 Lead만(서버 `availableActions.update`). 412는 입력을 둔 채 `최신 내용 불러오기`
 *   푸터      `취소` │ `등록완료`(등록) / `저장`(수정). `등록 후 전환`은 없다(전환은 적격 상태에서만)
 *
 * 계약에 없어 두지 않은 것: 관심 내용 칸(screen-spec §3 기본 정보 예시에 있으나 `LeadCreateIn`·`LeadPatchIn`에 필드가 없다).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useWatch } from 'react-hook-form';
import { useCurrentUser } from '../auth/UserContext';
import { ModalForm, TextField, useAppForm } from '../forms';
import { LookupSelect, memberLabel, useAssignableMembers, useCodeValues } from '../lookups';
import type { FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import { LEAD_SOURCE, prepareCreateLead, prepareUpdateLead, useApi, type LeadCreateIn, type LeadDetail, type LeadPatchIn } from './api';

export interface LeadValues {
  companyName: string;
  contactName: string;
  phone: string;
  email: string;
  /** 출처 코드값 id(`''` = 선택 안 함) */
  sourceId: string;
  /** 등록 때 소유자(수정에서는 쓰지 않는다 — 이관은 따로) */
  ownerUserId: string;
}

const t = (s: string | null | undefined) => (s ?? '').trim();

export function leadValues(l: LeadDetail | null, ownerUserId = ''): LeadValues {
  return {
    companyName: l?.companyName ?? '',
    contactName: l?.contactName ?? '',
    phone: l?.phone ?? '',
    email: l?.email ?? '',
    sourceId: l?.source?.id ?? '',
    ownerUserId,
  };
}

/** 등록 본문: 값이 있는 칸만 */
export function buildLeadCreate(v: LeadValues, me?: string): LeadCreateIn {
  const body: LeadCreateIn = { companyName: t(v.companyName) };
  if (t(v.contactName)) body.contactName = t(v.contactName);
  if (t(v.phone)) body.phone = t(v.phone);
  if (t(v.email)) body.email = t(v.email);
  if (v.sourceId) body.sourceCode = v.sourceId;
  if (v.ownerUserId && v.ownerUserId !== me) body.ownerUserId = v.ownerUserId;
  return body;
}

/** 수정 본문: 바뀐 필드만(지운 칸은 null) */
export function buildLeadPatch(initial: LeadValues, v: LeadValues): LeadPatchIn {
  const body: LeadPatchIn = {};
  if (t(v.companyName) !== t(initial.companyName)) body.companyName = t(v.companyName);
  if (t(v.contactName) !== t(initial.contactName)) body.contactName = t(v.contactName) || null;
  if (t(v.phone) !== t(initial.phone)) body.phone = t(v.phone) || null;
  if (t(v.email) !== t(initial.email)) body.email = t(v.email) || null;
  if (v.sourceId !== initial.sourceId) body.sourceCode = v.sourceId || null;
  return body;
}

export interface LeadFormModalProps {
  /** 있으면 수정, 없으면 등록 */
  lead?: LeadDetail;
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  onSaved?: (lead: LeadDetail) => void;
}

export function LeadFormModal({ lead, onClose, returnFocus, onSaved }: LeadFormModalProps) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const user = useCurrentUser();
  const editing = !!lead;
  const [initial] = useState(() => leadValues(lead ?? null, user.id));
  const [version, setVersion] = useState(lead?.version ?? 0);
  const [latestNote, setLatestNote] = useState<string[]>([]);
  const members = useAssignableMembers(api);
  const sources = useCodeValues(api, LEAD_SOURCE);

  const form = useAppForm<LeadValues, LeadDetail>({
    defaultValues: initial,
    prepare: (v) => (editing ? prepareUpdateLead(api, { id: lead.id, version }, buildLeadPatch(initial, v)) : prepareCreateLead(api, buildLeadCreate(v, user.id))),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: ['leads'] });
      toast(editing ? `${res.data.companyName} Lead를 수정했습니다.` : `${res.data.companyName} Lead를 등록했습니다.`);
      onSaved?.(res.data);
    },
    // 412: 입력은 그대로 두고 최신 상세를 불러와 다음 제출부터 새 버전으로 보낸다. 바뀐 값은 나란히 알린다
    onReload: async () => {
      if (!lead) return;
      await qc.refetchQueries({ queryKey: ['leads', 'detail', lead.id], exact: true });
      const latest = qc.getQueryData<{ data: LeadDetail }>(['leads', 'detail', lead.id])?.data;
      if (!latest) return;
      setVersion(latest.version);
      const now = leadValues(latest);
      const notes: string[] = [];
      if (now.companyName !== initial.companyName) notes.push(`회사 「${now.companyName}」`);
      if (now.contactName !== initial.contactName) notes.push(`담당자 이름 「${now.contactName || '없음'}」`);
      if (now.phone !== initial.phone) notes.push(`전화 「${now.phone || '없음'}」`);
      if (now.email !== initial.email) notes.push(`이메일 「${now.email || '없음'}」`);
      if (now.sourceId !== initial.sourceId) notes.push(`출처 「${latest.source?.label ?? '없음'}」`);
      setLatestNote(notes);
    },
  });

  const watched = useWatch({ control: form.methods.control }) as LeadValues;
  const noChange = editing && Object.keys(buildLeadPatch(initial, watched)).length === 0;

  return (
    <ModalForm
      form={form}
      title={editing ? 'Lead를 수정합니다.' : 'Lead를 등록합니다.'}
      submitLabel={editing ? '저장' : '등록완료'}
      pendingLabel={editing ? '저장 중…' : '등록 중…'}
      blockedReason={noChange ? '변경한 내용이 없습니다.' : null}
      onClose={onClose}
      returnFocus={returnFocus}
    >
      {latestNote.length > 0 && (
        <p className="p-hint c-latest-note" data-slot="latest-values" role="status">
          다른 사용자가 바꾼 최신 값: {latestNote.join(', ')}. 입력한 내용은 그대로 남아 있습니다.
        </p>
      )}
      <TextField name="companyName" label="회사" required maxLength={200} autoFocus />
      <TextField name="contactName" label="담당자 이름" maxLength={100} />
      <div className="c-form-row">
        <TextField name="phone" label="전화" maxLength={40} inputMode="tel" autoComplete="off" />
        <TextField name="email" label="이메일" maxLength={200} inputMode="email" autoComplete="off" />
      </div>
      <LookupSelect
        name="sourceId"
        label="출처"
        region="source-select"
        noun="출처 목록"
        query={sources}
        toOption={(c) => ({ value: c.id, label: c.label })}
        currentLabel={lead?.source?.label}
        placeholder="선택 안 함"
      />
      {!editing && (
        <LookupSelect
          name="ownerUserId"
          label="소유자"
          region="owner-select"
          noun="소유자 목록"
          required
          query={members}
          toOption={(m) => ({ value: m.userId, label: memberLabel(m) })}
          currentLabel={user.name}
          hint="기본값은 등록하는 나입니다. 등록 뒤에는 소유자 이관으로 바꿉니다."
        />
      )}
    </ModalForm>
  );
}
