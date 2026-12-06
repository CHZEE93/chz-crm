/**
 * 영업기회 상세 (`/opportunities/:id`, screen-spec §5, V3-FE) — FE-03d 레코드 상세 틀. 승인 목업 `opportunity-detail.html`·개발 예시와 같은 구성.
 *
 *   헤더   이름 · 상태 칩(진행 중 = 단계, 성공, 실패) · 액션(보조 `수정`·`재개`, `⋯`에 `소유자 이관`) · 핵심 필드(고객사 링크·담당·예상 공급가액·예상 수주일(지남)·고객 담당자·번호)
 *          액션은 서버 `availableActions`로만 — 목록에 없으면 그리지 않고, `enabled:false`는 비활성 + 사유. 상태에 안 맞는 행위(종결 기회의 `수정`·`실패 처리`, 진행 중 기회의 `재개`)는 그리지 않는다
 *   단계 진행 바   진행 단계(표시명·순서 = `/pipeline-stages`). 다음 단계 = 확인 창(`'<단계>' 단계로 이동합니다.`) 뒤 change-stage, 이전 단계 = 역행 사유* 뒤 change-stage(reason).
 *          성공(Won)은 결과로만 표시하고 누를 수 없다(`견적 수락 시`) — **성공 처리 버튼은 없다**(win 행위 없음, 견적 수락의 결과). 오른쪽 끝 `실패 처리`(위험 표기)
 *   종결   성공 = 청록 칩 + 수락 공급가액·종료일 / 실패 = 연분홍 칩 + 실패 사유, 읽기 전용 + (영업 관리자) `재개`
 *   탭     `개요`(기본 정보) · `단계 이력`. 견적·활동 탭은 해당 단위에서 추가한다(빈 탭을 미리 두지 않는다)
 *   패널   고객사 · 담당자
 * 상태 영역: `opportunity-detail`(불러오는 중·오류·없음), `opportunity-stage-history`. 오류: 전이 거부는 헤더 아래 빨강 한 줄(원인 + 조치 + 요청 참조).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import type { ApiClient } from '../api/client';
import { detailQuery } from '../api/query';
import { describeError } from '../api/errorCatalog';
import { isApiErrorOf } from '../api/problem';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { PERM, canAny } from '../auth/user';
import { ActivityTab } from '../activity/ActivityTab';
import { OpenTasksPanel } from '../task/OpenTasksPanel';
import { HeaderActions, PathActions, resolveActions, type ActionSpec, type ResolvedAction } from '../detail/actions';
import { HeaderError, OpenLink, RecordColumns, RelatedPanel, RelatedSection } from '../detail/parts';
import { StageBar, type StageDef, type StageMoveRequest } from '../detail/StageBar';
import { StageMoveDialogs } from '../detail/StageMoveDialogs';
import { TabPanel, Tabs, useTabIds, useTabParam, type TabDef } from '../detail/Tabs';
import { useModalFlow } from '../forms';
import { listReturnHref, readListContext } from '../list/listContext';
import { useRecordNav, type RecordNavResult } from '../list/useRecordNav';
import { RecordHeader } from '../shell/RecordHeader';
import { useToast } from '../ui/toast';
import { accountPath, contactPath } from '../customer/api';
import { Defs, DetailLoadFrame } from '../customer/detailParts';
import { useSettleFocus } from '../ui/useSettleFocus';
import { CreateQuotationDialog } from '../quotation/QuotationDialogs';
import { OpportunityQuotationPanel, OpportunityQuotationTab } from '../quotation/OpportunityQuotations';
import { quotationHref } from '../quotation/api';
import { TransferDialog } from '../customer/TransferDialog';
import { AcceptFromOpportunity } from '../quotation-flow/AcceptFromOpportunity';
import { LoseDialog, ReopenDialog } from './ActionDialogs';
import { OpportunityFormModal } from './OpportunityForm';
import { StageHistoryTab } from './StageHistory';
import { dayIn, DASH, isLate, LateChip, moneyText, todayIn, useOpportunityList, type OpportunityListDef } from './lists';
import { prepareOpportunityAction, usePipelineStages, useApi, type OpportunityDetail } from './api';

/** 이 화면이 낼 수 있는 행위(서버 이름 = `availableActions[].action`) */
export const OPPORTUNITY_SPECS: readonly ActionSpec[] = [
  { action: 'update', label: '수정', placement: 'secondary' },
  { action: 'acceptLatestQuotation', label: '고객 수락 기록', placement: 'primary' },
  { action: 'reopen', label: '재개', placement: 'secondary' },
  { action: 'create-quotation', label: '＋ 견적 작성', placement: 'more' },
  { action: 'transfer', label: '소유자 이관', placement: 'more' },
  { action: 'lose', label: '실패 처리', placement: 'path', danger: true },
];

const TABS: readonly TabDef[] = [
  { id: 'overview', label: '개요' },
  { id: 'history', label: '단계 이력' },
];

/** 상태에 맞지 않는 행위는 그리지 않는다(서버 `INVALID_STATE_TRANSITION` 사유는 사용자에게 의미가 없다) */
export function specsFor(status: OpportunityDetail['status']): ActionSpec[] {
  return OPPORTUNITY_SPECS.filter((s) => (s.action === 'reopen' ? status === 'LOST' : s.action === 'transfer' ? true : status === 'OPEN'));
}

export const MOVE_ERROR_REGION = 'opportunity-detail';

export function OpportunityDetailPage() {
  const { id = '' } = useParams();
  const api = useApi();
  const def = useOpportunityList();
  const q = useQuery(detailQuery<OpportunityDetail>(api, 'opportunities', id));
  return (
    <WithNav def={def} api={api} id={id}>
      {(r) => {
        const d = q.data?.data;
        const crumbs = [{ label: '영업기회', to: r.listTo }, { label: d ? d.opportunityNumber : id }];
        const recordNav = { noun: '영업기회', state: r.nav, notice: r.notice };
        if (!d) return <DetailLoadFrame q={q} region="opportunity-detail" noun="영업기회" crumbs={crumbs} recordNav={recordNav} listTo={r.listTo} />;
        return <Loaded d={d} api={api} crumbs={crumbs} recordNav={recordNav} />;
      }}
    </WithNav>
  );
}

/**
 * 목록 맥락: 테이블에서 열었으면 `useRecordNav`(이전·다음, 복귀 링크). **Kanban에서 열었으면**(`chzBoard`) 복귀 링크가 Kanban(조건 유지, `#r=<id>`)으로 돌아가고
 * 이전·다음은 두지 않는다 — 보드에는 한 줄 순서가 없어 단계별 호출 결과로는 순번을 알 수 없다(screen-spec §4.2의 예상 수주일 순서는 후속).
 */
function WithNav({ def, api, id, children }: { def: OpportunityListDef; api: ApiClient; id: string; children: (r: RecordNavResult) => ReactNode }) {
  const location = useLocation();
  if ((location.state as { chzBoard?: boolean } | null)?.chzBoard) {
    const ctx = readListContext(location.state, def.path);
    return <>{children({ listTo: listReturnHref(ctx, id, def.path), hasContext: !!ctx })}</>;
  }
  return <Tracked def={def} api={api} id={id} children={children} />;
}

function Tracked({ def, api, id, children }: { def: OpportunityListDef; api: ApiClient; id: string; children: (r: RecordNavResult) => ReactNode }) {
  const r = useRecordNav(def, api, id);
  return <>{children(r)}</>;
}

type Layer = 'edit' | 'lose' | 'reopen' | 'transfer' | 'create-quotation' | 'accept';

function Loaded({ d, api, crumbs, recordNav }: { d: OpportunityDetail; api: ApiClient; crumbs: { label: string; to?: string }[]; recordNav: React.ComponentProps<typeof RecordHeader>['recordNav'] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const tz = useCompanySettings()?.timezone;
  const idPrefix = useTabIds();
  const me = useCurrentUser();
  // 견적 탭·패널은 견적 읽기 권한이 있고 서버가 견적 건수를 줄 때만(null = 견적 모듈 전) — screen-spec §5
  const quoteCount = canAny(me, [PERM.quotationRead]) ? d.relatedCounts.quotations : null;
  const tabs: readonly TabDef[] = [
    TABS[0]!,
    ...(canAny(me, [PERM.activityRead]) ? [{ id: 'activity', label: '활동', count: d.relatedCounts.activities }] : []),
    ...(quoteCount !== null ? [{ id: 'quotation', label: '견적', count: quoteCount }] : []),
    ...TABS.slice(1),
  ];
  const [tab, selectTab] = useTabParam(tabs);
  const flow = useModalFlow<Layer>();
  const settle = useSettleFocus({ open: flow.key !== null, version: d.version });
  const stagesQ = usePipelineStages(api);
  const [move, setMove] = useState<StageMoveRequest | null>(null);
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<unknown>(null);
  const [moveDialogError, setMoveDialogError] = useState<unknown>(null);
  // 신규 견적이 409(이미 계보가 있음)일 때 `기존 견적 열기` — 창을 먼저 내린 뒤 이동한다(<Navigate>는 창이 사라진 커밋의 효과로 이동)
  const [existingQuotation, setExistingQuotation] = useState<string | null>(null);

  const actions = resolveActions(specsFor(d.status), d.availableActions);
  const changeStage = d.availableActions.find((a) => a.action === 'change-stage');
  const canMove = d.status === 'OPEN' && !!changeStage?.enabled;
  const onAction = (a: ResolvedAction) => {
    if (a.action === 'update') flow.open('edit');
    else if (a.action === 'lose') flow.open('lose');
    else if (a.action === 'reopen') flow.open('reopen');
    else if (a.action === 'transfer') flow.open('transfer');
    else if (a.action === 'create-quotation') flow.open('create-quotation');
    else if (a.action === 'acceptLatestQuotation') flow.open('accept');
  };

  // 바에 그릴 단계: 활성 진행 단계 + 현재 단계(비활성이어도) + 성공. 실패 단계는 바에 그리지 않는다
  const stages: StageDef[] = (stagesQ.data ?? [])
    .filter((s) => (s.category === 'OPEN' ? s.isActive || s.id === d.stage.id : s.category === 'WON'))
    .map((s) => ({ id: s.id, label: s.label, category: s.category, order: s.sortOrder }));
  const closed = d.status === 'OPEN' ? null : { outcome: d.status, closedAt: d.closedAt ? dayIn(d.closedAt, tz) : null, reason: d.lossReason?.label ?? null };
  const lateChip = isLate(d, todayIn(tz));

  const confirmMove = async (req: StageMoveRequest, input: { reason?: string }) => {
    setMoving(true);
    setMoveError(null);
    setMoveDialogError(null);
    try {
      // If-Match = 지금 보고 있는 상세의 version, 멱등 키는 새로(FE-03b prepareAction)
      await prepareOpportunityAction(api, d, 'change-stage', { stageId: req.to.id, ...(input.reason ? { reason: input.reason } : {}) }).send();
      await qc.invalidateQueries({ queryKey: ['opportunities'] });
      setMove(null);
      toast(`'${req.to.label}' 단계로 이동했습니다.`);
    } catch (e) {
      if (isApiErrorOf(e, 'validation')) {
        setMoveDialogError(e); // 사유 거부(422) — 창을 열어 둔 채 사유 칸 아래에 표시
      } else {
        setMove(null);
        setMoveError(e);
      }
    } finally {
      setMoving(false);
    }
  };

  const status =
    d.status === 'WON' ? <span className="p-chip success">성공</span> : d.status === 'LOST' ? <span className="p-chip fail">실패</span> : <span className="p-st doing">{d.stage.label}</span>;
  const lead =
    d.status === 'WON' ? (
      <span className="p-hint" data-slot="closed-summary">
        수락 공급가액 {moneyText(d.wonAmount)} · 종료 {d.closedAt ? dayIn(d.closedAt, tz) : DASH}
      </span>
    ) : d.status === 'LOST' ? (
      <span className="p-hint c-lostnote" data-slot="closed-summary">
        실패 사유 {d.lossReason?.label ?? DASH}
        {actions.secondary.some((a) => a.action === 'reopen') ? '' : ' · 재개는 영업 관리자만 할 수 있습니다.'}
      </span>
    ) : undefined;

  const path =
    stagesQ.isError ? (
      <div className="c-pathrow" data-slot="stage-bar-error">
        <span className="p-hint err">단계 목록을 불러오지 못했습니다. {describeError(stagesQ.error).message}</span>
        <button className="p-link" type="button" onClick={() => void stagesQ.refetch()} data-action="retry-stages">
          다시 시도
        </button>
      </div>
    ) : stagesQ.isPending ? undefined : (
      <StageBar stages={stages} currentId={d.stage.id} closed={closed} busy={moving} locked={!canMove && d.status === 'OPEN'} onRequestMove={setMove} trailing={<PathActions actions={actions.path} onAction={onAction} />} />
    );

  return (
    <div className="c-page" data-status={d.status}>
      <RecordHeader
        crumbs={crumbs}
        recordNav={recordNav}
        title={d.name}
        titleId="rec-name"
        status={status}
        actions={<HeaderActions actions={actions} onAction={onAction} lead={lead} />}
        fields={[
          { label: '고객사', value: <Link className="p-link" to={accountPath(d.account.id)}>{d.account.name}</Link> },
          { label: '담당', value: d.owner.name ?? DASH },
          { label: '예상 공급가액', value: moneyText(d.expectedAmount) },
          {
            label: '예상 수주일',
            value: (
              <>
                {d.expectedCloseDate ?? DASH}
                {lateChip && (
                  <>
                    {' '}
                    <LateChip />
                  </>
                )}
              </>
            ),
          },
          { label: '고객 담당자', value: d.primaryContact ? <Link className="p-link" to={contactPath(d.primaryContact.id)}>{d.primaryContact.name}</Link> : DASH },
          { label: '번호', value: d.opportunityNumber, hideSm: true },
        ]}
        error={moveError ? <HeaderError error={moveError} region={MOVE_ERROR_REGION} onAction={() => { setMoveError(null); void qc.invalidateQueries({ queryKey: ['opportunities'] }); }} onDismiss={() => setMoveError(null)} /> : undefined}
        path={path}
      >
        <RecordColumns
          mainLabel="영업기회 내용"
          main={
            <>
              <Tabs tabs={tabs} selectedId={tab} onSelect={selectTab} label="영업기회 내용" idPrefix={idPrefix} />
              <TabPanel idPrefix={idPrefix} id="overview" selected={tab === 'overview'}>
                <Overview d={d} tz={tz} />
              </TabPanel>
              <TabPanel idPrefix={idPrefix} id="activity" selected={tab === 'activity'}>
                <ActivityTab target={{ kind: 'opportunity', id: d.id, label: d.name, availableActions: d.availableActions }} />
              </TabPanel>
              <TabPanel idPrefix={idPrefix} id="quotation" selected={tab === 'quotation'}>
                {tab === 'quotation' && <OpportunityQuotationTab opportunityId={d.id} actions={d.availableActions} onCreate={() => flow.open('create-quotation')} />}
              </TabPanel>
              <TabPanel idPrefix={idPrefix} id="history" selected={tab === 'history'}>
                {tab === 'history' && <StageHistoryTab id={d.id} />}
              </TabPanel>
            </>
          }
          related={
            <RelatedPanel>
              <RelatedSection id="r-account" title="고객사" action={<OpenLink to={accountPath(d.account.id)} label={`${d.account.name} 열기`} />}>
                <Link className="p-link" to={accountPath(d.account.id)} data-slot="related-account">
                  {d.account.name}
                </Link>{' '}
                <span className="p-hint">{d.account.accountNumber}</span>
              </RelatedSection>
              <RelatedSection id="r-contact" title="담당자" action={d.primaryContact ? <OpenLink to={contactPath(d.primaryContact.id)} label={`${d.primaryContact.name} 열기`} /> : undefined}>
                {d.primaryContact ? (
                  <Link className="p-link" to={contactPath(d.primaryContact.id)} data-slot="related-contact">
                    {d.primaryContact.name}
                  </Link>
                ) : (
                  <p className="p-hint" data-slot="related-contact-empty">
                    지정된 담당자가 없습니다.
                  </p>
                )}
              </RelatedSection>
              {quoteCount !== null && <OpportunityQuotationPanel opportunityId={d.id} count={quoteCount} actions={d.availableActions} onCreate={() => flow.open('create-quotation')} integration={d.integration} />}
              {canAny(me, [PERM.taskRead]) && <OpenTasksPanel target={{ kind: 'opportunity', id: d.id, label: d.name, status: d.status, availableActions: d.availableActions, openTasks: d.relatedCounts.openTasks }} />}
            </RelatedPanel>
          }
        />
      </RecordHeader>

      <StageMoveDialogs request={move} busy={moving} error={moveDialogError} onConfirm={(req, input) => void confirmMove(req, input)} onCancel={() => { setMove(null); setMoveDialogError(null); }} />
      {flow.key === 'edit' && <OpportunityFormModal opportunity={d} returnFocus={flow.returnFocus} onClose={flow.close} onSaved={flow.close} />}
      {flow.key === 'lose' && (
        <LoseDialog
          opportunity={d}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onDone={() => {
            settle(); // 실패 처리 버튼이 사라진다 — 초점은 헤더의 다음 행위(재개)로, 갱신·닫힘 순서와 무관하게 한 곳에서
            flow.closeSettled();
          }}
        />
      )}
      {flow.key === 'reopen' && (
        <ReopenDialog
          opportunity={d}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onDone={() => {
            settle();
            flow.closeSettled();
          }}
        />
      )}
      {flow.key === 'accept' && (
        <AcceptFromOpportunity
          opportunity={d}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onDone={() => {
            settle(); // 수락으로 영업기회가 성공이 된다 — 주 버튼이 사라지므로 초점은 헤더의 다음 요소로
            flow.closeSettled();
          }}
        />
      )}
      {flow.key === 'create-quotation' && (
        <CreateQuotationDialog
          opportunity={d}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onOpenExisting={(id) => {
            setExistingQuotation(id);
            flow.close();
          }}
        />
      )}
      {existingQuotation && flow.key === null && <Navigate to={quotationHref(existingQuotation)} />}
      {flow.key === 'transfer' && <TransferDialog target={{ kind: 'opportunity', detail: d }} returnFocus={flow.returnFocus} onClose={flow.close} onDone={flow.close} />}
    </div>
  );
}

function Overview({ d, tz }: { d: OpportunityDetail; tz?: string }) {
  const closed = d.status !== 'OPEN';
  return (
    <section className="p-card" aria-labelledby="h-info">
      <div className="p-card-h">
        <h2 id="h-info">기본 정보</h2>
      </div>
      <Defs
        items={[
          { label: '기회명', value: d.name },
          { label: '번호', value: d.opportunityNumber },
          { label: '고객사', value: d.account.name },
          { label: '고객 담당자', value: d.primaryContact?.name },
          { label: '예상 공급가액', value: moneyText(d.expectedAmount) },
          { label: '예상 수주일', value: d.expectedCloseDate },
          { label: '소유자', value: d.owner.name },
          { label: '단계', value: d.status === 'OPEN' ? d.stage.label : d.status === 'WON' ? '성공' : '실패' },
          ...(d.status === 'WON' ? [{ label: '수락 공급가액', value: moneyText(d.wonAmount) }] : []),
          ...(d.status === 'LOST' ? [{ label: '실패 사유', value: d.lossReason?.label }, { label: '메모', value: d.closeNote }] : []),
          ...(closed ? [{ label: '종료일', value: d.closedAt ? dayIn(d.closedAt, tz) : null }, { label: '종료 당시 소유자', value: d.closedOwner?.name }] : []),
          { label: '등록일', value: dayIn(d.createdAt, tz) },
          { label: '수정일', value: dayIn(d.updatedAt, tz) },
        ]}
      />
    </section>
  );
}
