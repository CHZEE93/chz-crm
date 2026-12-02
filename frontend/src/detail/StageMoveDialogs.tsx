/**
 * 단계 이동 확인 창·사유 입력 — **최소 구현** (FE-03d). FE-03e의 폼·모달 공통이 교체한다.
 *
 * 경계(frontend/docs/fe-03d-record-detail.md §6): `StageBar`는 `StageMoveRequest`(`to`·`from`·`direction`)만 낸다.
 * 이 파일은 그 요청을 받아 창을 띄우고 `onConfirm(request, { reason? })`를 부를 뿐이다 — 서버 호출·토스트·오류 표시는 호출부.
 * FE-03e는 `StageMoveDialogs`를 같은 props로 대체하면 된다(문구·버튼 이름·초점 규칙은 아래 상수와 테스트가 기준).
 *
 * 문구(crm-layout-principles §8 결정 8, screen-spec §5):
 *   - 다음 단계: 제목 `'협상' 단계로 이동합니다.`(서술문), 본문 없음, 버튼 `취소` `이동`
 *   - 이전 단계: 제목 `이전 단계로 되돌립니다.` + `역행 사유`(필수) → `이동`
 */
import { useId, useState } from 'react';
import { Layer } from '../ui/Layer';
import type { StageMoveRequest } from './StageBar';

export const MOVE_TEXT = {
  forwardTitle: (label: string) => `'${label}' 단계로 이동합니다.`,
  backwardTitle: '이전 단계로 되돌립니다.',
  reasonLabel: '역행 사유',
  cancel: '취소',
  confirm: '이동',
} as const;

export interface StageMoveDialogsProps {
  request: StageMoveRequest | null;
  /** 이동 중(서버 처리 중)이면 버튼을 잠근다 */
  busy?: boolean;
  /** 확인 — 이전 단계면 `reason`이 있다 */
  onConfirm: (req: StageMoveRequest, input: { reason?: string }) => void;
  onCancel: () => void;
}

export function StageMoveDialogs({ request, busy, onConfirm, onCancel }: StageMoveDialogsProps) {
  if (!request) return null;
  return request.direction === 'forward' ? (
    <ForwardConfirm key={request.to.id} request={request} busy={busy} onConfirm={onConfirm} onCancel={onCancel} />
  ) : (
    <BackwardReason key={request.to.id} request={request} busy={busy} onConfirm={onConfirm} onCancel={onCancel} />
  );
}

type Inner = Omit<StageMoveDialogsProps, 'request'> & { request: StageMoveRequest };

function ForwardConfirm({ request, busy, onConfirm, onCancel }: Inner) {
  const titleId = useId();
  return (
    <Layer kind="confirm" labelledBy={titleId} onClose={onCancel} busy={busy}>
      <div className="p-modal-h">
        <h2 id={titleId}>{MOVE_TEXT.forwardTitle(request.to.label)}</h2>
      </div>
      <div className="p-modal-f">
        <span className="p-spacer" />
        <button className="p-btn ghost" type="button" onClick={onCancel} disabled={busy} data-action="move-cancel">
          {MOVE_TEXT.cancel}
        </button>
        <button className="p-btn strong" type="button" onClick={() => onConfirm(request, {})} disabled={busy} data-action="move-confirm">
          {MOVE_TEXT.confirm}
        </button>
      </div>
    </Layer>
  );
}

function BackwardReason({ request, busy, onConfirm, onCancel }: Inner) {
  const titleId = useId();
  const fieldId = useId();
  const [reason, setReason] = useState('');
  const ok = reason.trim().length > 0;
  return (
    <Layer kind="modal" labelledBy={titleId} onClose={onCancel} busy={busy}>
      <div className="p-modal-h">
        <h2 id={titleId}>{MOVE_TEXT.backwardTitle}</h2>
      </div>
      <div className="p-modal-b">
        <span>{MOVE_TEXT.forwardTitle(request.to.label)}</span>
        <div className="p-field">
          <label className="p-req" htmlFor={fieldId}>
            {MOVE_TEXT.reasonLabel}
          </label>
          <textarea id={fieldId} className="p-input c-textarea" value={reason} onChange={(e) => setReason(e.target.value)} data-autofocus="" />
        </div>
      </div>
      <div className="p-modal-f">
        <span className="p-spacer" />
        <button className="p-btn ghost" type="button" onClick={onCancel} disabled={busy} data-action="move-cancel">
          {MOVE_TEXT.cancel}
        </button>
        <button className="p-btn strong" type="button" onClick={() => ok && onConfirm(request, { reason: reason.trim() })} disabled={!ok || busy} data-action="move-confirm">
          {MOVE_TEXT.confirm}
        </button>
      </div>
    </Layer>
  );
}
