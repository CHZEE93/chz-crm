/**
 * 영업기회 실패 처리·재개 다이얼로그 (screen-spec §5 "실패 처리"·"종결된 기회", V3-FE).
 *
 *   실패 처리  실패 사유*(코드셋 `LOSS_REASON`의 활성 코드값 — 보내는 값은 코드값 `id`) + 메모(`requiresNote`인 사유면 필수)
 *             → `POST …/actions/lose` `{ lossReasonCode, note? }` + If-Match + 새 멱등 키. `withdrawQuotation`은 서버가 409 OPEN_QUOTATION_EXISTS를 준 뒤 `견적 철회 사유` 칸으로만 보낸다(quotation-flow/WithdrawOnLose)
 *   재개      재개 사유* (+ 돌아갈 단계 — 직전 진행 단계를 쓸 수 있으면 그 단계로만 돌아가므로 안내만, 쓸 수 없으면(없음·비활성) 활성 진행 단계를 고른다)
 *             → `POST …/actions/reopen` `{ reason, targetStageId? }`
 * 오류: 422 필드(사유·메모·단계)는 칸 아래, 412는 입력을 둔 채 `최신 내용 불러오기`, 409 `INVALID_STATE_TRANSITION` 등은 창 안 배너(공통).
 * 업무 전이라 `되돌리기`는 없다(재개는 별도 행위 — 영업 관리자).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useWatch } from 'react-hook-form';
import { detailQuery } from '../api/query';
import { ModalForm, SelectField, TextAreaField, toFormPath, useAppForm } from '../forms';
import { LookupSelect, useCodeValues } from '../lookups';
import { mapWithdrawField, useAskWithdraw, withdrawBody, WithdrawReasonField } from '../quotation-flow/WithdrawOnLose';
import type { FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import { LOSS_REASON, openStages, prepareOpportunityAction, usePipelineStages, useApi, type OpportunityDetail } from './api';

export const LOSE_TEXT = {
  title: (name: string) => `'${name}' 영업기회를 실패 처리합니다.`,
  reason: '실패 사유',
  note: '메모',
  noteHint: '선택한 사유가 메모를 요구하면 필수입니다. 변경 이력에 남습니다.',
  submit: '실패 처리',
  pending: '처리 중…',
  done: (name: string) => `'${name}' 영업기회를 실패 처리했습니다.`,
  intro: '실패 처리하면 영업기회는 읽기 전용이 되고, 영업 관리자만 재개할 수 있습니다.',
} as const;

export const REOPEN_TEXT = {
  title: (name: string) => `'${name}' 영업기회를 재개합니다.`,
  reason: '재개 사유',
  stage: '재개할 단계',
  back: (label: string) => `직전 진행 단계 '${label}'(으)로 돌아갑니다.`,
  submit: '재개',
  pending: '재개 중…',
  done: (name: string) => `'${name}' 영업기회를 재개했습니다.`,
  loading: '단계 목록을 불러온 뒤 재개할 수 있습니다.',
} as const;

interface BaseProps {
  opportunity: OpportunityDetail;
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  onDone?: (o: OpportunityDetail) => void;
}

/** 412 뒤 최신 상세를 읽어 다음 제출부터 새 버전으로 */
function useLatestVersion(opportunity: OpportunityDetail) {
  const api = useApi();
  const qc = useQueryClient();
  const [version, setVersion] = useState(opportunity.version);
  const reload = async () => {
    const latest = (await qc.fetchQuery({ ...detailQuery<OpportunityDetail>(api, 'opportunities', opportunity.id), staleTime: 0 })).data;
    setVersion(latest.version);
  };
  return { version, reload };
}

// ---------------------------------------------------------------- 실패 처리

interface LoseValues {
  lossReasonCode: string;
  note: string;
  /** 견적 철회 사유 — 서버가 OPEN_QUOTATION_EXISTS를 준 뒤에만 칸이 보인다(V6-FE-b) */
  withdrawReason: string;
}

export function LoseDialog({ opportunity, onClose, returnFocus, onDone }: BaseProps) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const reasons = useCodeValues(api, LOSS_REASON);
  const { version, reload } = useLatestVersion(opportunity);

  const form = useAppForm<LoseValues, OpportunityDetail>({
    defaultValues: { lossReasonCode: '', note: '', withdrawReason: '' },
    prepare: (v) => prepareOpportunityAction(api, { id: opportunity.id, version }, 'lose', { lossReasonCode: v.lossReasonCode, ...(v.note.trim() ? { note: v.note.trim() } : {}), ...withdrawBody(true, v.withdrawReason) }),
    onSuccess: async (res) => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['opportunities'] }), qc.invalidateQueries({ queryKey: ['accounts'] })]);
      toast(LOSE_TEXT.done(opportunity.name));
      onDone?.(res.data);
    },
    onReload: reload,
    mapField: (path) => mapWithdrawField(path) ?? toFormPath(path),
  });
  const askWithdraw = useAskWithdraw(form.problem);
  const code = useWatch({ control: form.methods.control, name: 'lossReasonCode' }) as string;
  const needsNote = !!reasons.data?.find((c) => c.id === code)?.requiresNote;

  return (
    <ModalForm
      form={form}
      title={LOSE_TEXT.title(opportunity.name)}
      icon
      danger
      submitLabel={LOSE_TEXT.submit}
      pendingLabel={LOSE_TEXT.pending}
      blockedReason={reasons.isPending || reasons.isError ? '실패 사유 목록을 불러온 뒤 처리할 수 있습니다.' : null}
      onClose={onClose}
      returnFocus={returnFocus}
      intro={<p className="p-hint">{LOSE_TEXT.intro}</p>}
    >
      <LookupSelect
        name="lossReasonCode"
        label={LOSE_TEXT.reason}
        region="loss-reason-select"
        noun="실패 사유 목록"
        required
        query={reasons}
        toOption={(c) => ({ value: c.id, label: c.label })}
        placeholder="사유 선택"
        autoFocus
      />
      <TextAreaField name="note" label={LOSE_TEXT.note} required={needsNote} maxLength={1000} hint={LOSE_TEXT.noteHint} />
      {askWithdraw && <WithdrawReasonField />}
    </ModalForm>
  );
}

// ---------------------------------------------------------------- 재개

interface ReopenValues {
  reason: string;
  targetStageId: string;
}

export function ReopenDialog({ opportunity, onClose, returnFocus, onDone }: BaseProps) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const stages = usePipelineStages(api);
  const { version, reload } = useLatestVersion(opportunity);
  const open = openStages(stages.data ?? []);
  const last = opportunity.lastOpenStage;
  // 직전 진행 단계가 있고 아직 쓸 수 있으면 그 단계로만 돌아간다(서버 전이표) — 아니면 활성 진행 단계를 고른다
  const lastUsable = !!last && open.some((s) => s.id === last.id && s.isActive);
  const choices = open.filter((s) => s.isActive);

  const form = useAppForm<ReopenValues, OpportunityDetail>({
    defaultValues: { reason: '', targetStageId: '' },
    prepare: (v) => prepareOpportunityAction(api, { id: opportunity.id, version }, 'reopen', { reason: v.reason.trim(), ...(!lastUsable && v.targetStageId ? { targetStageId: v.targetStageId } : {}) }),
    onSuccess: async (res) => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['opportunities'] }), qc.invalidateQueries({ queryKey: ['accounts'] })]);
      toast(REOPEN_TEXT.done(opportunity.name));
      onDone?.(res.data);
    },
    onReload: reload,
  });

  return (
    <ModalForm
      form={form}
      title={REOPEN_TEXT.title(opportunity.name)}
      submitLabel={REOPEN_TEXT.submit}
      pendingLabel={REOPEN_TEXT.pending}
      blockedReason={stages.isPending || stages.isError ? REOPEN_TEXT.loading : null}
      onClose={onClose}
      returnFocus={returnFocus}
      intro={lastUsable && last ? <p className="p-hint" data-slot="reopen-target">{REOPEN_TEXT.back(last.label)}</p> : undefined}
    >
      <TextAreaField name="reason" label={REOPEN_TEXT.reason} required maxLength={500} autoFocus hint="변경 이력에 남습니다." />
      {!lastUsable && !stages.isPending && !stages.isError && <SelectField name="targetStageId" label={REOPEN_TEXT.stage} required options={choices.map((s) => ({ value: s.id, label: s.label }))} placeholder="단계 선택" hint="직전 진행 단계를 쓸 수 없어 돌아갈 단계를 고릅니다." />}
    </ModalForm>
  );
}
