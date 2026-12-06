/**
 * 견적 헤더의 상태 전이 행위 (V6-FE-b, screen-spec §7.2) — 버튼 목록 + 다이얼로그 + 실행.
 *
 * 견적 문서 화면(헤더)에는 이 컴포넌트 하나만 붙인다 (연결 방법: frontend/docs/v6-fe-b-quotation-flow.md):
 *
 * ```tsx
 * <QuotationHeaderActions
 *   revision={revision}                 // GET …/revisions/{revNo} 단건(availableActions·version 포함)
 *   lineage={{ id: detail.id, version: detail.version }}   // 개정 작성(If-Match = 계보 version)
 *   opportunityId={detail.opportunity.id}                   // 발송 비활성 사유의 `기회 열기`
 *   onChanged={(r) => …}                // 성공 뒤: 전이는 최신 개정, 개정 작성은 새 계보 상세
 * />
 * ```
 * 성공하면 견적·영업기회 조회 캐시(`['quotations']`·`['opportunities']`)를 무효화한다 — 화면의 개정·계보 조회가 같은 키 아래면 저절로 다시 읽는다.
 * 초점: 성공으로 버튼이 바뀌면 헤더의 다음 행위로(`useSettleFocus`), 취소·실패는 누른 버튼으로.
 * 저장 전 편집이 있을 때(`임시 저장` 등)는 화면 몫이다 — 이 컴포넌트는 `임시 저장`·`저장되지 않은 변경 n건`을 그리지 않는다.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { HeaderActions, type ResolvedAction } from '../detail/actions';
import { useModalFlow } from '../forms';
import { openStages, usePipelineStages } from '../opportunity/api';
import { nextActionTarget, useSettleFocus } from '../ui/useSettleFocus';
import { useToast } from '../ui/toast';
import { blockSubmitWhileUnsaved, buildQuotationActions, isFlowAction, type QuotationActionName, type QuotationActions } from './actions';
import { AcceptModal } from '../quotation-accept/AcceptModal';
import { ApprovalConfirmDialog, FLOW_TEXT, QuotationReasonDialog, ReviseDialog, SendRecordDialog } from './dialogs';
import { QUOTATION_REFRESH_KEYS, useApi, type QuotationDetail, type QuotationRevisionDetail, type QuotationVerb } from './api';

export type ChangeResult = { verb: Exclude<QuotationActionName, 'revise'>; revision: QuotationRevisionDetail } | { verb: 'revise'; detail: QuotationDetail };

export interface QuotationActionsProps {
  revision: QuotationRevisionDetail;
  lineage: { id: string; version: number };
  opportunityId?: string;
  /** 견적의 고객 — `▶ 고객 수락 기록` 모달의 담당자 선택지·안내 문구 */
  account: { id: string; name: string };
  /** 수락 모달 409 `최신 개정 열기`(OPEN_LATEST) — 화면이 최신 개정으로 이동한다 */
  onOpenLatest?: () => void;
  /** 저장되지 않은 변경 수 — 있으면 `승인 요청`은 먼저 저장을 요구한다 */
  unsavedChanges?: number;
  /** 발송이 가능한 영업기회 단계의 표시명. 없으면 `GET /pipeline-stages`의 `allowsQuoteSend` 단계를 읽는다 */
  sendStageLabels?: readonly string[];
  onChanged?: (result: ChangeResult) => void;
}

/** 갱신된 헤더의 다음 행위: 주 버튼이 있으면 주 버튼(왼쪽의 위험 행위 `철회`로 가지 않게), 없으면 첫 초점 요소 */
function primaryOrFirst(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-slot="record-actions"] .p-btn.primary') ?? nextActionTarget();
}

export function useQuotationActions({ revision, lineage, opportunityId, account, sendStageLabels, onChanged, onOpenLatest, unsavedChanges = 0 }: QuotationActionsProps) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const stages = usePipelineStages(api);
  const labels = useMemo(
    () => sendStageLabels ?? openStages(stages.data ?? []).filter((s) => s.isActive && s.allowsQuoteSend).map((s) => s.label),
    [sendStageLabels, stages.data],
  );
  const actions: QuotationActions = useMemo(() => blockSubmitWhileUnsaved(buildQuotationActions({ revision, sendStageLabels: labels }), unsavedChanges), [revision, labels, unsavedChanges]);

  const flow = useModalFlow<QuotationActionName>();
  const [expired, setExpired] = useState(false);
  // 성공으로 연 버튼이 바뀐다(승인 요청 → 승인대기 …) — 초점은 갱신된 헤더의 다음 행위로, 닫힘·재조회 순서와 무관하게 한 곳에서
  const settle = useSettleFocus({ open: flow.key !== null, version: revision.version, find: primaryOrFirst });

  const refresh = () => Promise.all(QUOTATION_REFRESH_KEYS.map((k) => qc.invalidateQueries({ queryKey: [...k] })));
  const reload = () => void refresh();

  const onAction = (a: ResolvedAction) => {
    if (!isFlowAction(a.action)) return;
    setExpired(false);
    flow.open(a.action);
  };

  const done = (verb: QuotationVerb) => (result: QuotationRevisionDetail) => {
    toast(FLOW_TEXT.toast[verb]);
    void refresh();
    settle();
    flow.closeSettled();
    onChanged?.({ verb, revision: result });
  };
  const base = { revision, onClose: flow.close, onReload: reload, returnFocus: flow.returnFocus, onExpired: () => {
    // 409 QUOTATION_EXPIRED — 상태를 다시 읽고 개정 작성 안내로(원인 + 다음 조치)
    void refresh();
    setExpired(true);
    flow.replace('revise');
  } };

  const key = flow.key;
  const dialogs = (
    <>
      {(key === 'submit' || key === 'approve') && <ApprovalConfirmDialog {...base} verb={key} onDone={done(key)} />}
      {(key === 'reject' || key === 'decline' || key === 'withdraw') && <QuotationReasonDialog {...base} verb={key} onDone={done(key)} />}
      {key === 'send' && <SendRecordDialog {...base} onDone={done('send')} />}
      {key === 'accept' && (
        <AcceptModal
          quotationId={lineage.id}
          account={account}
          revision={revision}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onDone={(accepted) => {
            // 모달이 토스트·캐시 무효화를 했다. 수락됨은 주 버튼이 없으므로 초점은 갱신된 헤더의 첫 요소로
            settle();
            flow.closeSettled();
            onChanged?.({ verb: 'accept', revision: accepted });
          }}
          onNextAction={(a) => {
            if (a.nextAction === 'REVISE') {
              setExpired(true);
              flow.replace('revise');
            } else if (a.nextAction === 'OPEN_LATEST') {
              flow.close();
              onOpenLatest?.();
            }
          }}
        />
      )}
      {key === 'revise' && (
        <ReviseDialog
          revision={revision}
          lineage={lineage}
          expiredNotice={expired}
          onClose={flow.close}
          onReload={reload}
          returnFocus={flow.returnFocus}
          onDone={(detail) => {
            toast(FLOW_TEXT.revised(detail.latestRevisionNo));
            void refresh();
            flow.close();
            onChanged?.({ verb: 'revise', detail });
          }}
        />
      )}
    </>
  );
  return { actions, onAction, dialogs, opportunityId, flow };
}

/** 주 버튼이 비활성일 때 그 사유 한 줄(+ `기회 열기`). 화면이 헤더 아래에 놓는다 */
export function ActionNotice({ actions, opportunityId }: { actions: QuotationActions; opportunityId?: string }) {
  const n = actions.notice;
  if (!n || !n.text) return null;
  return (
    <p className="p-hint" data-slot="action-notice" data-action={n.action}>
      {n.text}
      {n.openOpportunity && opportunityId && (
        <>
          {' '}
          <Link className="p-link" to={`/opportunities/${encodeURIComponent(opportunityId)}`}>
            기회 열기
          </Link>
        </>
      )}
    </p>
  );
}

/** 헤더 오른쪽 액션 영역 + 다이얼로그 + 비활성 사유 줄(`notice=false`면 줄은 화면이 따로 놓는다) */
export function QuotationHeaderActions(props: QuotationActionsProps & { notice?: boolean }) {
  const { actions, onAction, dialogs, opportunityId } = useQuotationActions(props);
  return (
    <>
      <HeaderActions actions={actions} onAction={onAction} />
      {props.notice !== false && <ActionNotice actions={actions} opportunityId={opportunityId} />}
      {dialogs}
    </>
  );
}
