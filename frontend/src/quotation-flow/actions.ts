/**
 * 견적 헤더 액션 목록 — screen-spec §7.2 "상태별 잠금과 버튼"을 그대로 옮긴 순수 함수 (V6-FE-b).
 *
 * 입력은 개정 단건(`QuotationRevisionDetail`)의 `status`·`effectiveStatus`·`isLatest`·`availableActions`와
 * 발송이 가능한 영업기회 단계의 표시명뿐이다. 무엇이 보이는지는 서버가 정한다:
 *   - `availableActions`에 **없는** 행위(권한 없음)는 그리지 않는다.
 *   - `enabled: false`는 비활성 + 사유 문구(아래 `reasonText`).
 * 화면에서 유효기간·권한·자기 제출 여부를 다시 계산하지 않는다 — 서버의 effectiveStatus·reasonCode만 쓴다.
 *
 * | 저장 상태     | 주 버튼        | 보조(왼쪽)                    | ⋯                |
 * | 작성중        | ▶ 승인 요청    | 철회                          | —                |
 * | 승인대기      | 승인           | 반려                          | 철회             |
 * | 승인됨        | ▶ 발송 기록    | 철회                          | —                |
 * | 발송됨        | ▶ 고객 수락 기록 | 거절 기록 · 개정 작성       | 철회             |
 * | 반려·거절·철회·만료 | 개정 작성 | —                           | —                |
 * | 수락됨 · 이전 개정 | 없음      | —                             | —                |
 * 유효기간이 지난 승인대기·승인됨·발송됨(effectiveStatus = EXPIRED): `개정 작성`이 주 버튼이 되고, 그 상태의 행위는 서버 사유와 함께 비활성으로 남는다.
 */
import { message, describeReason } from '../api/errorCatalog';
import { resolveActions, type ActionSpec, type ResolvedAction, type ResolvedActions } from '../detail/actions';
import type { QuotationRevisionDetail, QuotationStatus } from './api';

/** 표시명 — screen-spec §7.2·user-flows 흐름 3 */
export const STATUS_LABEL: Readonly<Record<QuotationStatus, string>> = {
  DRAFT: '작성중',
  PENDING_APPROVAL: '승인대기',
  APPROVED: '승인됨',
  REJECTED: '반려됨',
  SENT: '발송됨',
  ACCEPTED: '수락됨',
  DECLINED: '거절됨',
  WITHDRAWN: '철회됨',
  EXPIRED: '만료됨',
};

/** 버튼 이름 — screen-spec §7.2 */
export const ACTION_LABEL = {
  submit: '▶ 승인 요청',
  approve: '승인',
  reject: '반려',
  send: '▶ 발송 기록',
  accept: '▶ 고객 수락 기록',
  decline: '거절 기록',
  withdraw: '철회',
  revise: '개정 작성',
} as const;
export type QuotationActionName = keyof typeof ACTION_LABEL;

/** 서버 `availableActions[].action` 값 → 이 단위가 다루는 행위인가(`update` 등은 다른 단위) */
export function isFlowAction(a: string): a is QuotationActionName {
  return a in ACTION_LABEL;
}

const A = (action: QuotationActionName, placement: ActionSpec['placement'], danger = false): ActionSpec => ({ action, label: ACTION_LABEL[action], placement, ...(danger ? { danger: true } : {}) });

const ENDED: readonly QuotationStatus[] = ['REJECTED', 'DECLINED', 'WITHDRAWN', 'EXPIRED'];

/** 저장 상태 + 유효 상태 → 행위 정의(자리·이름·위험 표기). 이전 개정·수락됨은 비어 있다 */
export function actionSpecs(status: QuotationStatus, effectiveStatus: QuotationStatus, isLatest: boolean): ActionSpec[] {
  if (!isLatest) return [];
  const expired = effectiveStatus === 'EXPIRED' && status !== 'EXPIRED';
  const revise = (placement: ActionSpec['placement']) => A('revise', placement);
  let specs: ActionSpec[];
  switch (status) {
    case 'DRAFT':
      specs = [A('withdraw', 'secondary', true), A('submit', 'primary')];
      break;
    case 'PENDING_APPROVAL':
      specs = [A('reject', 'secondary', true), A('withdraw', 'more', true), A('approve', 'primary')];
      break;
    case 'APPROVED':
      specs = [A('withdraw', 'secondary', true), A('send', 'primary')];
      break;
    case 'SENT':
      specs = [A('decline', 'secondary'), revise('secondary'), A('withdraw', 'more', true), A('accept', 'primary')];
      break;
    default:
      specs = ENDED.includes(status) ? [revise('primary')] : [];
  }
  if (!expired) return specs;
  // 만료: 개정 작성이 주 버튼. 원래 주 버튼은 보조로 내려 비활성(서버 사유)으로 남긴다
  return [...specs.filter((s) => s.action !== 'revise').map((s): ActionSpec => (s.placement === 'primary' ? { ...s, placement: 'secondary' } : s)), revise('primary')];
}

export interface ActionContext {
  revision: Pick<QuotationRevisionDetail, 'status' | 'effectiveStatus' | 'isLatest' | 'availableActions'> & Partial<Pick<QuotationRevisionDetail, 'lines'>>;
  /** `GET /pipeline-stages`에서 `allowsQuoteSend`가 true인 단계의 표시명(순서대로). 이름을 코드에 고정하지 않는다 */
  sendStageLabels?: readonly string[];
}

/** 비활성 사유 문구 — 서버 `reasonCode` → screen-spec §7.1·§7.2·§10. 단계 안내는 서버가 준 단계 표시명으로 만든다 */
export function reasonText(code: string | null | undefined, ctx: ActionContext): string {
  switch (code) {
    case 'STAGE_NOT_ALLOWED':
      return ctx.sendStageLabels?.length ? `영업기회를 ${ctx.sendStageLabels.join(' 또는 ')} 단계로 옮겨주세요.` : '영업기회를 발송할 수 있는 단계로 옮겨주세요.';
    case 'VALID_UNTIL_PASSED':
      return message('error.validUntilPassed');
    case 'INACTIVE_PRODUCT':
      return message('error.inactiveProduct');
    case 'QUOTATION_INCOMPLETE':
      return message('error.quotationIncomplete');
    default:
      return describeReason(code);
  }
}

export interface QuotationActions extends ResolvedActions {
  /** 주 버튼이 비활성이면 그 사유를 헤더 아래에 한 줄로 보인다(화면이 놓는 자리) — `기회 열기` 링크가 붙는 사유인지 */
  notice: { action: QuotationActionName; text: string; openOpportunity: boolean } | null;
}

/** 개정 + 서버 availableActions → 헤더에 그릴 것 */
export function buildQuotationActions(ctx: ActionContext): QuotationActions {
  const { revision } = ctx;
  const specs = actionSpecs(revision.status, revision.effectiveStatus, revision.isLatest);
  const resolved = resolveActions(specs, revision.availableActions);
  const fix = (a: ResolvedAction): ResolvedAction => (a.enabled ? a : { ...a, reason: reasonText(a.source?.reasonCode, ctx) });
  const out: ResolvedActions = { primary: resolved.primary ? fix(resolved.primary) : null, secondary: resolved.secondary.map(fix), more: resolved.more.map(fix), path: [] };
  const blocked = out.primary && !out.primary.enabled ? out.primary : null;
  return {
    ...out,
    notice: blocked ? { action: blocked.action as QuotationActionName, text: blocked.reason ?? '', openOpportunity: blocked.source?.reasonCode === 'STAGE_NOT_ALLOWED' } : null,
  };
}

/** 저장되지 않은 변경이 있으면 `승인 요청`은 먼저 저장을 요구한다(명세에 규정이 없어 서버 기준(저장된 내용)과 화면 내용이 어긋나지 않게) */
export const UNSAVED_SUBMIT_REASON = '저장되지 않은 변경이 있습니다. 먼저 임시 저장해주세요.';
export function blockSubmitWhileUnsaved(actions: QuotationActions, unsaved: number): QuotationActions {
  const p = actions.primary;
  if (unsaved <= 0 || !p || p.action !== 'submit') return actions; // 서버 사유가 이미 비활성(예: 저장된 품목 0건)이어도 저장하지 않은 입력이 있으면 먼저 저장하라는 안내가 맞다
  return { ...actions, primary: { ...p, enabled: false, reason: UNSAVED_SUBMIT_REASON }, notice: { action: 'submit', text: UNSAVED_SUBMIT_REASON, openOpportunity: false } };
}
