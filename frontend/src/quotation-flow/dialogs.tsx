/**
 * 견적 전이 다이얼로그 (V6-FE-b, screen-spec §7.2·§7.4, user-flows 흐름 3 행동 5·7·8·9).
 *
 *   승인 요청·승인 확인   확인 창 + 상단 박스에 공급가액·세액·합계(서버 저장값)
 *   반려·거절 기록·철회   기존 `ConfirmDialog`(사유*) — 새 사유 창을 만들지 않는다
 *   발송 기록            `ModalForm`: 발송 일시(선택)·방법 메모(선택, 30자). 시스템이 메일을 보내지 않는다는 안내 한 줄
 *   개정 작성            `ConfirmDialog`(사유*) — SENT는 철회 + 새 초안을 한 번에, 그 밖은 내용을 복사한 새 초안
 *
 * 모두 If-Match = 개정 version(개정 작성만 계보 version). 오류: 422 사유 칸 아래, 412 `최신 내용 불러오기`(입력 유지), 그 밖은 창 안 배너 + 요청 참조.
 * 409 QUOTATION_EXPIRED는 창을 닫고 개정 작성 안내로 넘어간다(호출부 `onExpired`). 업무 전이라 `되돌리기`는 없다.
 */
import { useRef, useState } from 'react';
import { formatMoney } from '../api/decimal';
import { isApiError } from '../api/problem';
import { ConfirmDialog, ModalForm, TextField, DateField, useAppForm } from '../forms';
import type { ApiResponse, Submission } from '../api/client';
import { useCompanySettings } from '../auth/UserContext';
import { zonedLocalToIso } from '../task/tasks';
import type { FocusTarget } from '../ui/focus';
import { lineageRef, prepareQuotationAction, prepareRevise, useApi, type QuotationDetail, type QuotationRevisionDetail, type QuotationVerb } from './api';
import { ACTION_LABEL } from './actions';

export const FLOW_TEXT = {
  toast: {
    submit: '승인을 요청했습니다.',
    approve: '견적을 승인했습니다.',
    reject: '견적을 반려했습니다.',
    send: '발송을 기록했습니다.',
    decline: '거절을 기록했습니다.',
    withdraw: '견적을 철회했습니다.',
  } as const satisfies Record<QuotationVerb, string>,
  revised: (n: number) => `개정 ${n}를 작성했습니다.`,
  reasonHint: '변경 이력에 남습니다.',
  submitTitle: (name: string) => `'${name}' 견적의 승인을 요청합니다.`,
  submitHint: '승인을 요청하면 승인 결과가 나올 때까지 내용을 수정할 수 없습니다.',
  approveTitle: (name: string) => `'${name}' 견적을 승인합니다.`,
  rejectTitle: (name: string) => `'${name}' 견적을 반려합니다.`,
  declineTitle: (name: string) => `'${name}' 견적의 고객 거절을 기록합니다.`,
  withdrawTitle: (name: string) => `'${name}' 견적을 철회합니다.`,
  withdrawHint: "철회하면 이 개정은 '철회됨'으로 남습니다. 개정 작성으로 새 초안을 만들 수 있습니다.",
  sendTitle: (name: string) => `'${name}' 견적의 발송을 기록합니다.`,
  sendHint: '시스템이 메일을 보내지 않습니다. 고객에게 외부로 발송한 사실을 기록합니다.',
  sentAt: '발송 일시',
  sentAtHint: '비워 두면 기록하는 시각으로 남습니다. 승인 시각 이후, 현재 이전이어야 합니다.',
  channel: '방법 메모',
  channelHint: '예: 이메일. 30자까지.',
  reviseTitle: (n: number) => `개정 ${n}를 작성합니다.`,
  reviseSent: (n: number) => `개정 ${n - 1}은 '철회됨'으로 보존됩니다. 새 개정은 내용을 복사해 '작성중'으로 열립니다.`,
  reviseOther: (n: number) => `개정 ${n - 1}의 내용을 복사한 새 초안을 만듭니다. 새 개정은 다시 승인을 받아야 합니다.`,
  reviseExpired: '유효기한이 지난 견적입니다. 개정을 작성해주세요.',
  reviseReasonSent: '철회 사유',
  reviseReason: '개정 사유',
} as const;

/** 견적번호 + 개정 번호 — 다이얼로그 제목 */
export const revisionName = (r: Pick<QuotationRevisionDetail, 'quoteNumber' | 'revisionNo'>) => `${r.quoteNumber} 개정 ${r.revisionNo}`;

/** 금액 + 단위(KRW는 `원`, 그 밖은 통화 코드) */
export function amountText(amount: string, currency: string): string {
  return `${formatMoney(amount, currency)}${currency === 'KRW' ? '원' : ` ${currency}`}`;
}

/** 상단 회색 박스: 공급가액 · 세액 · 합계 (서버 저장값 — 화면에서 계산하지 않는다) */
export function TotalsBox({ revision }: { revision: Pick<QuotationRevisionDetail, 'subtotal' | 'taxTotal' | 'grandTotal' | 'currency'> }) {
  return (
    <div className="p-box" data-slot="totals">
      공급가액 {amountText(revision.subtotal, revision.currency)} · 세액 {amountText(revision.taxTotal, revision.currency)} · 합계 {amountText(revision.grandTotal, revision.currency)}
    </div>
  );
}

// ---------------------------------------------------------------- 보내기 실행(확인 창 공통)

/**
 * 확인 창의 보내기 한 번을 돌린다. 응답을 못 받았으면(`canResend`) 같은 키·같은 본문으로만 다시 보내고,
 * 입력(본문)이나 버전이 바뀌었으면 새 `Submission`(새 키)이다. 동기 가드로 두 번째 보내기는 나가지 않는다(StrictMode·더블 클릭 안전).
 */
function useRunner<T, A = void>(prepare: (arg: A) => Submission<T>, onSuccess: (res: ApiResponse<T>) => void, onExpired?: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const last = useRef<Submission<T> | null>(null);
  const guard = useRef(false);
  const run = async (arg: A) => {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    setError(null);
    try {
      const fresh = prepare(arg);
      const prev = last.current;
      const s = prev && prev.canResend && prev.path === fresh.path && prev.body === fresh.body && prev.ifMatch === fresh.ifMatch ? prev : fresh;
      last.current = s;
      const res = s.canResend ? await s.resend() : await s.send();
      onSuccess(res);
    } catch (e) {
      if (isApiError(e) && e.code === 'QUOTATION_EXPIRED' && onExpired) onExpired();
      else setError(e);
    } finally {
      guard.current = false;
      setBusy(false);
    }
  };
  return { busy, error, run };
}

interface DialogBase {
  revision: QuotationRevisionDetail;
  onClose: () => void;
  onDone: (result: QuotationRevisionDetail) => void;
  /** 412 `최신 내용 불러오기` — 부모가 개정을 다시 읽어 `revision`(새 version)을 내려 준다 */
  onReload: () => void;
  /** 409 QUOTATION_EXPIRED → 개정 작성 안내로 */
  onExpired?: () => void;
  returnFocus?: FocusTarget | null;
}

// ---------------------------------------------------------------- 승인 요청 · 승인 확인

export function ApprovalConfirmDialog({ verb, revision, onClose, onDone, onReload, onExpired, returnFocus }: DialogBase & { verb: 'submit' | 'approve' }) {
  const api = useApi();
  const name = revisionName(revision);
  const r = useRunner(
    () => (verb === 'submit' ? prepareQuotationAction(api, revision, 'submit') : prepareQuotationAction(api, revision, 'approve')),
    (res) => onDone(res.data),
    onExpired,
  );
  return (
    <ConfirmDialog
      title={verb === 'submit' ? FLOW_TEXT.submitTitle(name) : FLOW_TEXT.approveTitle(name)}
      body={
        <>
          <TotalsBox revision={revision} />
          {verb === 'submit' && <p className="p-hint">{FLOW_TEXT.submitHint}</p>}
        </>
      }
      confirmLabel={verb === 'submit' ? '승인 요청' : '승인'}
      pendingLabel="처리 중…"
      busy={r.busy}
      error={r.error}
      onReload={onReload}
      onConfirm={() => void r.run()}
      onCancel={onClose}
      returnFocus={returnFocus}
      actions={{ confirm: `confirm-${verb}`, cancel: 'cancel' }}
    />
  );
}

// ---------------------------------------------------------------- 사유 다이얼로그(반려·거절 기록·철회)

const REASON_DIALOG = {
  reject: { title: FLOW_TEXT.rejectTitle, label: '반려 사유', confirm: ACTION_LABEL.reject, icon: true },
  decline: { title: FLOW_TEXT.declineTitle, label: '거절 사유', confirm: ACTION_LABEL.decline, icon: false },
  withdraw: { title: FLOW_TEXT.withdrawTitle, label: '철회 사유', confirm: ACTION_LABEL.withdraw, icon: true },
} as const;

export function QuotationReasonDialog({ verb, revision, onClose, onDone, onReload, onExpired, returnFocus }: DialogBase & { verb: 'reject' | 'decline' | 'withdraw' }) {
  const api = useApi();
  const cfg = REASON_DIALOG[verb];
  const r = useRunner<QuotationRevisionDetail, string>(
    (reason) => prepareQuotationAction(api, revision, verb, { reason }),
    (res) => onDone(res.data),
    onExpired,
  );
  return (
    <ConfirmDialog
      title={cfg.title(revisionName(revision))}
      icon={cfg.icon}
      body={verb === 'withdraw' ? <p className="p-hint">{FLOW_TEXT.withdrawHint}</p> : undefined}
      reason={{ label: cfg.label, required: true, multiline: true, maxLength: 500, hint: FLOW_TEXT.reasonHint }}
      confirmLabel={cfg.confirm}
      pendingLabel="처리 중…"
      busy={r.busy}
      error={r.error}
      onReload={onReload}
      onConfirm={(input) => void r.run(input.reason ?? '')}
      onCancel={onClose}
      returnFocus={returnFocus}
      actions={{ confirm: `confirm-${verb}`, cancel: 'cancel' }}
    />
  );
}

// ---------------------------------------------------------------- 발송 기록

interface SendValues {
  sentAt: string;
  channel: string;
}

export function SendRecordDialog({ revision, onClose, onDone, onReload, returnFocus }: DialogBase) {
  const api = useApi();
  const tz = useCompanySettings()?.timezone;
  const form = useAppForm<SendValues, QuotationRevisionDetail>({
    defaultValues: { sentAt: '', channel: '' },
    prepare: (v) =>
      prepareQuotationAction(api, revision, 'send', {
        ...(v.sentAt ? { sentAt: zonedLocalToIso(v.sentAt, tz) } : {}),
        ...(v.channel.trim() ? { channel: v.channel.trim() } : {}),
      }),
    onSuccess: (res) => onDone(res.data),
    onReload: async () => onReload(),
  });
  return (
    <ModalForm form={form} title={FLOW_TEXT.sendTitle(revisionName(revision))} submitLabel="발송 기록" pendingLabel="기록 중…" onClose={onClose} returnFocus={returnFocus} intro={<p className="p-hint">{FLOW_TEXT.sendHint}</p>}>
      <DateField name="sentAt" label={FLOW_TEXT.sentAt} kind="datetime" hint={FLOW_TEXT.sentAtHint} autoFocus />
      <TextField name="channel" label={FLOW_TEXT.channel} maxLength={30} hint={FLOW_TEXT.channelHint} />
    </ModalForm>
  );
}

// ---------------------------------------------------------------- 개정 작성

export function ReviseDialog({
  revision,
  lineage,
  expiredNotice,
  onClose,
  onDone,
  onReload,
  returnFocus,
}: {
  revision: QuotationRevisionDetail;
  /** If-Match = 계보 version */
  lineage: { id: string; version: number };
  /** 다른 전이가 409 QUOTATION_EXPIRED로 막혀 넘어왔다 */
  expiredNotice?: boolean;
  onClose: () => void;
  onDone: (detail: QuotationDetail) => void;
  onReload: () => void;
  returnFocus?: FocusTarget | null;
}) {
  const api = useApi();
  const next = revision.revisionNo + 1;
  const sent = revision.status === 'SENT';
  const r = useRunner<QuotationDetail, string>(
    (reason) => prepareRevise(api, lineageRef(lineage), { fromRevisionNo: revision.revisionNo, reason }),
    (res) => onDone(res.data),
  );
  return (
    <ConfirmDialog
      title={FLOW_TEXT.reviseTitle(next)}
      body={
        <>
          {expiredNotice && (
            <p className="p-hint" data-slot="expired-notice">
              {FLOW_TEXT.reviseExpired}
            </p>
          )}
          <p className="p-hint">{sent ? FLOW_TEXT.reviseSent(next) : FLOW_TEXT.reviseOther(next)}</p>
        </>
      }
      reason={{ label: sent ? FLOW_TEXT.reviseReasonSent : FLOW_TEXT.reviseReason, required: true, multiline: true, maxLength: 500, hint: FLOW_TEXT.reasonHint }}
      confirmLabel={ACTION_LABEL.revise}
      pendingLabel="작성 중…"
      busy={r.busy}
      error={r.error}
      onReload={onReload}
      onConfirm={(input) => void r.run(input.reason ?? '')}
      onCancel={onClose}
      returnFocus={returnFocus}
      actions={{ confirm: 'confirm-revise', cancel: 'cancel' }}
    />
  );
}

export type { DialogBase };
