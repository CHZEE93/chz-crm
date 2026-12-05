/**
 * 단계 이동 확인 창·사유 입력 (FE-03d 최소 구현 → FE-03e 공통 컴포넌트로 교체).
 *
 * 경계(frontend/docs/fe-03d-record-detail.md §6): `StageBar`는 `StageMoveRequest`(`to`·`from`·`direction`)만 낸다.
 * 이 파일은 그 요청을 받아 창을 띄우고 `onConfirm(request, { reason? })`를 부를 뿐이다 — 서버 호출·토스트는 호출부.
 * props는 FE-03d와 같다(`error`는 선택 추가 — 서버가 사유를 422로 거부하면 사유 칸 아래에 표시한다).
 * 창 자체는 `forms/ConfirmDialog`(폭 360, 초점 가둠·Esc·딤 규칙·초점 복귀는 `ui/Layer`).
 *
 * 문구(crm-layout-principles §8 결정 8, screen-spec §5):
 *   - 다음 단계: 제목 `'협상' 단계로 이동합니다.`(서술문), 본문 없음, 버튼 `취소` `이동` — 입력이 없으므로 딤 클릭으로도 닫힌다
 *   - 이전 단계: 제목 `이전 단계로 되돌립니다.` + `역행 사유`(필수) → `이동` — 입력이 있으므로 딤 클릭으로는 닫히지 않는다
 */
import { ConfirmDialog } from '../forms/modal';
import type { FocusTarget } from '../ui/focus';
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
  /** 서버 오류(422 사유 거부 등) — 창이 열려 있는 동안 창 안에 표시 */
  error?: unknown;
  /** 확인 — 이전 단계면 `reason`이 있다 */
  onConfirm: (req: StageMoveRequest, input: { reason?: string }) => void;
  onCancel: () => void;
  /** 닫은 뒤 초점을 돌려줄 곳(기본: 창이 열리기 직전의 초점) — 드래그로 열린 창처럼 열기 직전 초점이 의미 없을 때 */
  returnFocus?: FocusTarget | null;
}

export function StageMoveDialogs({ request, busy, error, onConfirm, onCancel, returnFocus }: StageMoveDialogsProps) {
  if (!request) return null;
  const actions = { confirm: 'move-confirm', cancel: 'move-cancel' };
  if (request.direction === 'forward') {
    return (
      <ConfirmDialog
        key={request.to.id}
        title={MOVE_TEXT.forwardTitle(request.to.label)}
        confirmLabel={MOVE_TEXT.confirm}
        cancelLabel={MOVE_TEXT.cancel}
        busy={busy}
        error={error}
        actions={actions}
        returnFocus={returnFocus}
        onConfirm={() => onConfirm(request, {})}
        onCancel={onCancel}
      />
    );
  }
  return (
    <ConfirmDialog
      key={request.to.id}
      title={MOVE_TEXT.backwardTitle}
      body={MOVE_TEXT.forwardTitle(request.to.label)}
      reason={{ label: MOVE_TEXT.reasonLabel, required: true, multiline: true, errorField: 'reason' }}
      confirmLabel={MOVE_TEXT.confirm}
      cancelLabel={MOVE_TEXT.cancel}
      busy={busy}
      error={error}
      actions={actions}
      returnFocus={returnFocus}
      onConfirm={(i) => onConfirm(request, { reason: i.reason })}
      onCancel={onCancel}
    />
  );
}
