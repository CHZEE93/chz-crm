/**
 * Lead 부적격 처리·재개 모달 (screen-spec §3, V2-FE). 업무 전이라 `되돌리기`는 없다.
 *
 *   부적격 처리  `사유*`(코드셋 `DISQUALIFY_REASON`, 보내는 값은 코드값 `id`) + `비고`. 고른 코드값의 `requiresNote`가 참이면 비고도 필수
 *                (조건부 필수 — 비고 칸의 `required`가 선택에 따라 바뀐다). `POST …/actions/disqualify` `{ reasonCode, note? }`
 *   재개         `사유*`(자유 입력) → `POST …/actions/reopen` `{ reason }`. 영업 관리자만(`availableActions`의 `reopen`) — 상태는 접촉중으로 돌아간다
 * 둘 다 If-Match(지금 보는 상세의 version)·새 멱등 키. 412는 입력을 둔 채 `최신 내용 불러오기`, 409 `INVALID_STATE_TRANSITION`·422는 FE-03e 공통 배너·필드 아래.
 * 상태 영역: `disqualify-reason-select`(사유 코드값 조회: loading·error·ready).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useWatch } from 'react-hook-form';
import { ModalForm, TextAreaField, useAppForm } from '../forms';
import { LookupSelect, useCodeValues } from '../lookups';
import type { FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import { DISQUALIFY_REASON, prepareDisqualify, prepareReopen, useApi, type LeadDetail } from './api';

interface CommonProps {
  lead: LeadDetail;
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  /** 성공 — 호출부가 모달을 내린다 */
  onDone?: (lead: LeadDetail) => void;
}

/** 412: 최신 상세를 다시 읽고 다음 제출부터 새 버전으로(입력은 그대로) */
function useLatestVersion(lead: LeadDetail) {
  const qc = useQueryClient();
  const [version, setVersion] = useState(lead.version);
  const reload = async () => {
    await qc.refetchQueries({ queryKey: ['leads', 'detail', lead.id], exact: true });
    const latest = qc.getQueryData<{ data: LeadDetail }>(['leads', 'detail', lead.id])?.data;
    if (latest) setVersion(latest.version);
  };
  return { version, reload };
}

export const DISQUALIFY_TEXT = {
  title: (name: string) => `'${name}' Lead를 부적격 처리합니다.`,
  submit: '부적격 처리',
  pending: '처리 중…',
  reason: '사유',
  note: '비고',
  noteHint: '이 사유는 비고를 함께 적어야 합니다.',
  done: (name: string) => `${name} Lead를 부적격 처리했습니다.`,
} as const;

interface DisqualifyValues {
  reasonId: string;
  note: string;
}

export function DisqualifyDialog({ lead, onClose, returnFocus, onDone }: CommonProps) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const reasons = useCodeValues(api, DISQUALIFY_REASON);
  const { version, reload } = useLatestVersion(lead);
  const form = useAppForm<DisqualifyValues, LeadDetail>({
    defaultValues: { reasonId: '', note: '' },
    prepare: (v) => prepareDisqualify(api, { id: lead.id, version }, { reasonCode: v.reasonId, ...(v.note.trim() ? { note: v.note.trim() } : {}) }),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: ['leads'] });
      toast(DISQUALIFY_TEXT.done(lead.companyName));
      onDone?.(res.data);
    },
    onReload: reload,
  });
  const reasonId = useWatch({ control: form.methods.control, name: 'reasonId' });
  const needsNote = !!reasons.data?.find((r) => r.id === reasonId)?.requiresNote;

  return (
    <ModalForm
      form={form}
      title={DISQUALIFY_TEXT.title(lead.companyName)}
      submitLabel={DISQUALIFY_TEXT.submit}
      pendingLabel={DISQUALIFY_TEXT.pending}
      blockedReason={reasons.isPending || reasons.isError ? '사유 목록을 불러온 뒤 처리할 수 있습니다.' : null}
      onClose={onClose}
      returnFocus={returnFocus}
    >
      <LookupSelect
        name="reasonId"
        label={DISQUALIFY_TEXT.reason}
        region="disqualify-reason-select"
        noun="사유 목록"
        required
        query={reasons}
        toOption={(r) => ({ value: r.id, label: r.label })}
        placeholder="사유 선택"
        autoFocus
      />
      <TextAreaField name="note" label={DISQUALIFY_TEXT.note} required={needsNote} maxLength={1000} hint={needsNote ? DISQUALIFY_TEXT.noteHint : undefined} />
    </ModalForm>
  );
}

export const REOPEN_TEXT = {
  title: (name: string) => `'${name}' Lead를 재개합니다.`,
  label: '재개 사유',
  hint: '재개하면 접촉중 상태로 돌아갑니다.',
  submit: '재개',
  pending: '재개 중…',
  done: (name: string) => `${name} Lead를 재개했습니다.`,
} as const;

export function ReopenDialog({ lead, onClose, returnFocus, onDone }: CommonProps) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const { version, reload } = useLatestVersion(lead);
  const form = useAppForm<{ reason: string }, LeadDetail>({
    defaultValues: { reason: '' },
    prepare: (v) => prepareReopen(api, { id: lead.id, version }, { reason: v.reason.trim() }),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: ['leads'] });
      toast(REOPEN_TEXT.done(lead.companyName));
      onDone?.(res.data);
    },
    onReload: reload,
  });
  return (
    <ModalForm form={form} title={REOPEN_TEXT.title(lead.companyName)} submitLabel={REOPEN_TEXT.submit} pendingLabel={REOPEN_TEXT.pending} onClose={onClose} returnFocus={returnFocus}>
      <TextAreaField name="reason" label={REOPEN_TEXT.label} required maxLength={1000} hint={REOPEN_TEXT.hint} autoFocus />
    </ModalForm>
  );
}
