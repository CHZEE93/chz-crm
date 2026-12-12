/**
 * 연동 요청의 운영 행위 다이얼로그 (V7-FE, screen-spec §9.3) — 둘 다 운영 행위라 ⚠ 표기.
 *
 *   RetryDialog     수동 재개(`재시도`): 사유* + 안내, 확인 창(`ConfirmDialog`). 같은 제출의 재전송은 같은 멱등 키, 입력·버전이 바뀌면 새 키.
 *   MappingDialog   매핑 등록·정정: 고객 한 줄(대상 고객 ID*) 또는 품목 한 행(대상 Item*, 동등 단위*). 저장은 공통 매핑 — `이 매핑은 이후 다른 요청에도 적용됩니다.`
 *
 * 모두 If-Match = 요청 version. 오류: 422는 칸 아래(서버 문구 — `EXTERNAL_ID_ALREADY_LINKED` 포함), 412 `최신 내용 불러오기`(입력 유지), 409 INTEGRATION_NOT_RETRYABLE·그 밖은 창 안 배너 + 요청 참조.
 */
import { useRef, useState } from 'react';
import type { ApiResponse, Submission as PostSubmission } from '../api/client';
import { ConfirmDialog, ModalForm, TextField, useAppForm } from '../forms';
import type { FocusTarget } from '../ui/focus';
import { INTEGRATION_TEXT, requestLabel, prepareMappings, prepareRetry, useApi, type IntegrationRequestDetail } from './api';

type Line = IntegrationRequestDetail['lines'][number];

interface DialogBase {
  detail: IntegrationRequestDetail;
  onClose: () => void;
  onDone: (result: IntegrationRequestDetail) => void;
  /** 412 `최신 내용 불러오기` — 부모가 단건을 다시 읽어 `detail`(새 version)을 내려 준다 */
  onReload: () => void;
  returnFocus?: FocusTarget | null;
}

// ---------------------------------------------------------------- 재개

/**
 * 확인 창의 보내기 한 번. 응답을 못 받았으면(`canResend`) 같은 키·같은 본문으로만 다시 보내고, 입력·버전이 바뀌었으면 새 `Submission`(새 키).
 * 동기 가드로 두 번째 보내기는 나가지 않는다(StrictMode·더블 클릭 안전).
 */
function useRetryRunner(prepare: (reason: string) => PostSubmission<IntegrationRequestDetail>, onSuccess: (res: ApiResponse<IntegrationRequestDetail>) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const last = useRef<PostSubmission<IntegrationRequestDetail> | null>(null);
  const guard = useRef(false);
  const run = async (reason: string) => {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    setError(null);
    try {
      const fresh = prepare(reason);
      const prev = last.current;
      const s = prev && prev.canResend && prev.path === fresh.path && prev.body === fresh.body && prev.ifMatch === fresh.ifMatch ? prev : fresh;
      last.current = s;
      onSuccess(s.canResend ? await s.resend() : await s.send());
    } catch (e) {
      setError(e);
    } finally {
      guard.current = false;
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export function RetryDialog({ detail, onClose, onDone, onReload, returnFocus }: DialogBase) {
  const api = useApi();
  const r = useRetryRunner(
    (reason) => prepareRetry(api, detail, { reason }),
    (res) => onDone(res.data),
  );
  return (
    <ConfirmDialog
      title={`${requestLabel(detail.quotation)}의 ERP 수주 요청을 다시 시도합니다.`}
      icon
      body={<p className="p-hint">{INTEGRATION_TEXT.retryNote}</p>}
      reason={{
        label: '재시도 사유',
        required: true,
        multiline: true,
        maxLength: 500,
        hint: INTEGRATION_TEXT.retryHint,
      }}
      confirmLabel="재시도"
      pendingLabel="요청 중…"
      busy={r.busy}
      error={r.error}
      onReload={onReload}
      onConfirm={(input) => void r.run(input.reason ?? '')}
      onCancel={onClose}
      returnFocus={returnFocus}
      actions={{ confirm: 'confirm-retry', cancel: 'cancel' }}
    />
  );
}

// ---------------------------------------------------------------- 매핑 등록·정정

export type MappingTarget = { kind: 'customer' } | { kind: 'line'; line: Line };

interface MappingValues {
  erpCustomerId: string;
  erpItemId: string;
  erpUom: string;
}

/** 서버 필드 경로 → 폼 칸. 이 창은 대상 하나(고객 또는 품목 한 행)만 보내므로 `lines[0]`뿐이다 */
function mapMappingField(path: string): string | null {
  if (path === 'customer.erpCustomerId') return 'erpCustomerId';
  const m = /^lines\[0\]\.(erpItemId|erpUom)$/.exec(path);
  return m ? m[1]! : null;
}

export function MappingDialog({ detail, target, onClose, onDone, onReload, returnFocus }: DialogBase & { target: MappingTarget }) {
  const api = useApi();
  const customer = target.kind === 'customer';
  const line = target.kind === 'line' ? target.line : null;
  const current = customer ? (detail.customerMapping.erpCustomerId ?? '') : (line?.mapping.erpItemId ?? '');
  const currentUom = line?.mapping.erpUom ?? '';
  const registered = customer ? !!detail.customerMapping.erpCustomerId : !!line?.mapping.erpItemId;
  const form = useAppForm<MappingValues, IntegrationRequestDetail>({
    defaultValues: {
      erpCustomerId: current,
      erpItemId: current,
      erpUom: currentUom,
    },
    prepare: (v) =>
      prepareMappings(
        api,
        detail,
        customer
          ? { customer: { erpCustomerId: v.erpCustomerId.trim() } }
          : {
              lines: [
                {
                  lineNo: line!.lineNo,
                  erpItemId: v.erpItemId.trim(),
                  erpUom: v.erpUom.trim(),
                },
              ],
            },
      ),
    onSuccess: (res) => onDone(res.data),
    onReload: async () => onReload(),
    mapField: mapMappingField,
  });
  const v = form.methods.watch();
  const unchanged = customer ? v.erpCustomerId.trim() === current : v.erpItemId.trim() === current && v.erpUom.trim() === currentUom;
  const verb = registered ? '정정' : '등록';
  const title = customer ? `고객 매핑을 ${verb}합니다.` : `'${line!.productCode} ${line!.productName}' 품목 매핑을 ${verb}합니다.`;
  return (
    <ModalForm
      form={form}
      title={title}
      icon
      submitLabel={`매핑 ${verb}`}
      pendingLabel="저장 중…"
      blockedReason={unchanged ? '변경한 값이 없습니다.' : null}
      onClose={onClose}
      returnFocus={returnFocus}
      intro={
        <>
          <p className="p-hint" data-slot="mapping-note">
            {INTEGRATION_TEXT.mappingNote}
          </p>
          <p className="p-hint">{INTEGRATION_TEXT.mappingKept}</p>
          {line && <p className="p-hint">계약 단위 {line.uomCode}</p>}
        </>
      }
    >
      {customer ? (
        <TextField name="erpCustomerId" label="대상 고객 ID" required maxLength={100} autoFocus />
      ) : (
        <>
          <TextField name="erpItemId" label="대상 Item" required maxLength={100} autoFocus />
          <TextField name="erpUom" label="동등 단위" required maxLength={20} hint={INTEGRATION_TEXT.uomNote} />
        </>
      )}
    </ModalForm>
  );
}
