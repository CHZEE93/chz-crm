/** 견적 상태 전이 (V6-FE-b) — 사용법: frontend/docs/v6-fe-b-quotation-flow.md */
export { ACTION_LABEL, STATUS_LABEL, actionSpecs, buildQuotationActions, reasonText, type ActionContext, type QuotationActionName, type QuotationActions } from './actions';
export { ApprovalInboxPage, APPROVAL_LIST_PATH } from './ApprovalInboxPage';
export { prepareQuotationAction, prepareRevise, quotationHref, type QuotationVerb } from './api';
export { ApprovalConfirmDialog, QuotationReasonDialog, ReviseDialog, SendRecordDialog, TotalsBox, FLOW_TEXT } from './dialogs';
export { ActionNotice, QuotationHeaderActions, useQuotationActions, type ChangeResult, type QuotationActionsProps } from './QuotationActions';
export { RevisionHistory, StatusChip } from './RevisionHistory';
export { mapWithdrawField, useAskWithdraw, withdrawBody, WithdrawReasonField } from './WithdrawOnLose';
