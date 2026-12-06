/**
 * 영업기회 실패 처리의 견적 철회 선택 (V6-FE-b, screen-spec §10 `OPEN_QUOTATION_EXISTS`).
 *
 * 실패 처리(`POST …/actions/lose`)는 유효한 미결 견적(승인대기·승인됨·발송됨)이 있으면 409 `OPEN_QUOTATION_EXISTS`로 막힌다.
 * 그때 다이얼로그 안에 `견적 철회 사유`(필수) 칸을 보이고, 사유를 넣어 다시 보내면 `withdrawQuotation: { reason }`이 함께 가서
 * 서버가 견적 철회 + 실패 처리를 한 트랜잭션으로 한다. 작성중(DRAFT)·만료 견적은 서버가 알아서 처리하므로 묻지 않는다.
 * 미리 칸을 보이지 않는 이유: 목록·단건에 "미결 견적이 있는가"를 알려 주는 필드가 계약에 없다 — 서버 응답(409)이 원천이다.
 *
 * LoseDialog에는 세 줄만 붙는다: `useAskWithdraw(form.problem)` · `<WithdrawReasonField />` · `withdrawBody(ask, value)`.
 */
import { useState } from 'react';
import { TextAreaField } from '../forms';

export const WITHDRAW_TEXT = {
  label: '견적 철회 사유',
  hint: '진행 중인 견적을 함께 철회합니다. 견적 변경 이력에 남습니다.',
  field: 'withdrawReason',
} as const;

/** 서버 `OPEN_QUOTATION_EXISTS`를 한 번이라도 받았으면 칸을 계속 보인다(다시 시도해도 사라지지 않게) */
export function useAskWithdraw(problem: { display: { code: string | null } } | null | undefined): boolean {
  const [ask, setAsk] = useState(false);
  if (!ask && problem?.display.code === 'OPEN_QUOTATION_EXISTS') setAsk(true);
  return ask;
}

export function WithdrawReasonField() {
  return <TextAreaField name={WITHDRAW_TEXT.field} label={WITHDRAW_TEXT.label} required maxLength={500} hint={WITHDRAW_TEXT.hint} autoFocus />;
}

/** `lose` 본문에 더할 부분 — 칸을 보인 경우에만 */
export function withdrawBody(ask: boolean, reason: string): { withdrawQuotation?: { reason: string } } {
  return ask && reason.trim() ? { withdrawQuotation: { reason: reason.trim() } } : {};
}

/** 서버 422 필드 경로(`withdrawQuotation.reason`) → 폼 필드 이름 */
export function mapWithdrawField(serverPath: string): string | undefined {
  return serverPath === 'withdrawQuotation.reason' || serverPath === 'withdrawQuotation' ? WITHDRAW_TEXT.field : undefined;
}
