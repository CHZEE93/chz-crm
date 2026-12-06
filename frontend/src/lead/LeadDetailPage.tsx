/**
 * Lead 상세 (`/leads/:id`, screen-spec §3, V2-FE) — FE-03d 레코드 상세 틀.
 *
 *   헤더   회사명 · 상태 칩 · 액션 — 보일지·누를 수 있을지는 서버 `availableActions`만이 정한다
 *            주 버튼 `▶ 전환`(적격일 때만 활성, 그 전에는 비활성 + `적격 상태에서 전환할 수 있습니다.`) · 보조 `수정`·`재개`(부적격, 영업 관리자) · `⋯`에 `소유자 이관`
 *            `부적격 처리`는 진행 바 오른쪽 끝(위험 행위, 사유 필수)
 *   진행 바  신규 → 접촉중 → 적격 → 전환. 다음 단계를 누르면 확인 `'<단계>' 단계로 이동합니다.` 후 `start-contact`·`qualify` 호출.
 *            건너뛰기(신규 → 적격)·이전 단계는 누를 수 없다(`aria-disabled` + 사유: LEAD_STEP_SKIPPED 문구 · 권한 없음). `전환` 단계는 이동하지 않고 전환 화면(모달)을 연다.
 *            업무 전이라 `되돌리기`는 없다. 전환·부적격 Lead는 종결 표시(`✓ 전환` · `✕ 부적격`)
 *   탭     `개요`(기본 정보 · 부적격 사유 · 전환 결과). 활동 탭은 활동 단위에서 추가한다(빈 탭을 미리 두지 않는다)
 *   읽기 전용  전환·부적격 Lead는 수정·이관·진행 액션이 없다(부적격은 `재개`만). 전환 결과: 고객사·담당자 링크(권한 범위 밖이면 `null` → 안내), 영업기회는 상세(`/opportunities/:id`) 링크(`null`이면 안내)
 * 상태 영역: `lead-detail`(불러오는 중·오류·없음), `lead-conversion`(전환 결과).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { describeReason } from '../api/errorCatalog';
import { detailQuery } from '../api/query';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { PERM, canAny } from '../auth/user';
import { ActivityTab } from '../activity/ActivityTab';
import { OpenTasksPanel } from '../task/OpenTasksPanel';
import { DASH, dayIn } from '../customer/lists';
import { TransferDialog } from '../customer/TransferDialog';
import { Defs, DetailLoadFrame } from '../customer/detailParts';
import { focusableIn } from '../ui/focus';
import { accountPath, contactPath } from '../customer/api';
import { HeaderActions, PathActions, resolveActions, type ActionSpec, type ResolvedAction } from '../detail/actions';
import { HeaderError, RecordColumns, RelatedPanel } from '../detail/parts';
import { StageBar, type StageDef, type StageMoveRequest } from '../detail/StageBar';
import { StageMoveDialogs } from '../detail/StageMoveDialogs';
import { TabPanel, Tabs, useTabIds, useTabParam, type TabDef } from '../detail/Tabs';
import { useModalFlow } from '../forms';
import { useRecordNav } from '../list/useRecordNav';
import { RecordHeader } from '../shell/RecordHeader';
import { useToast } from '../ui/toast';
import { ConvertDialog } from './ConvertDialog';
import { OpportunityResult } from './ConvertOpportunity';
import { DisqualifyDialog, ReopenDialog } from './LeadActionDialogs';
import { LeadFormModal } from './LeadForm';
import { MOVE_VERB, prepareMove, useApi, type LeadDetail, type LeadStatus } from './api';
import { STATUS_LABEL, StatusChip, leadList } from './lists';

/** 이 화면이 낼 수 있는 행위(서버 이름 = `availableActions[].action`) */
export const LEAD_SPECS: readonly ActionSpec[] = [
  { action: 'update', label: '수정', placement: 'secondary' },
  { action: 'reopen', label: '재개', placement: 'secondary' },
  { action: 'convert', label: '▶ 전환', placement: 'primary' },
  { action: 'transfer', label: '소유자 이관', placement: 'more' },
  { action: 'disqualify', label: '부적격 처리', placement: 'path', danger: true },
];

const TABS: readonly TabDef[] = [{ id: 'overview', label: '개요' }];

export const STAGES: readonly StageDef[] = [
  { id: 'NEW', label: STATUS_LABEL.NEW, category: 'OPEN', order: 1 },
  { id: 'CONTACTING', label: STATUS_LABEL.CONTACTING, category: 'OPEN', order: 2 },
  { id: 'QUALIFIED', label: STATUS_LABEL.QUALIFIED, category: 'OPEN', order: 3 },
  { id: 'CONVERTED', label: STATUS_LABEL.CONVERTED, category: 'WON', order: 4 },
];

export const LEAD_TEXT = {
  noPermission: '권한이 없습니다.',
  convertBeforeQualified: '적격 상태에서 전환할 수 있습니다.',
  moved: (name: string, to: string) => `${name} Lead를 '${to}' 단계로 옮겼습니다.`,
  hiddenResult: '확인할 수 있는 권한이 없습니다.',
} as const;

/**
 * 행위가 끝나 연 버튼이 사라지면(전환·부적격 처리 — 읽기 전용이 되거나 액션이 바뀐다) 초점이 body로 풀리지 않게
 * 같은 헤더 액션 영역의 첫 요소 → 진행 바의 종결 표시(진행 바의 tabIndex 0 요소) → 레코드 이름 순으로 돌린다. 창을 닫는 초점 복귀(ui/focus)가 먼저 일하고, 놓친 경우만 잇는다.
 */
function settleFocus() {
  const fix = () => {
    const a = document.activeElement;
    if (a && a !== document.body) return;
    const actions = document.querySelector<HTMLElement>('[data-slot="record-actions"]');
    const first = actions ? focusableIn(actions)[0] : undefined;
    if (first) return first.focus();
    const closed = document.querySelector<HTMLElement>('[data-slot="stage-bar"] [data-closed]');
    if (closed) return closed.focus();
    const h = document.getElementById('rec-name');
    h?.setAttribute('tabindex', '-1');
    h?.focus();
  };
  setTimeout(fix, 0);
  setTimeout(fix, 80);
}

const OPEN: readonly LeadStatus[] = ['NEW', 'CONTACTING', 'QUALIFIED'];

type Layer = 'edit' | 'disqualify' | 'reopen' | 'transfer' | 'convert';

export function LeadDetailPage() {
  const { id = '' } = useParams();
  const api = useApi();
  const q = useQuery(detailQuery<LeadDetail>(api, 'leads', id));
  const r = useRecordNav(leadList, api, id);
  const d = q.data?.data;
  const crumbs = [{ label: 'Lead', to: r.listTo }, { label: d ? d.companyName : id }];
  const recordNav = { noun: 'Lead', state: r.nav, notice: r.notice };
  if (!d) return <DetailLoadFrame q={q} region="lead-detail" noun="Lead" crumbs={crumbs} recordNav={recordNav} listTo={r.listTo} />;
  return <LeadView d={d} crumbs={crumbs} recordNav={recordNav} />;
}

function LeadView({ d, crumbs, recordNav }: { d: LeadDetail; crumbs: { label: string; to?: string }[]; recordNav: React.ComponentProps<typeof RecordHeader>['recordNav'] }) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const tz = useCompanySettings()?.timezone;
  const idPrefix = useTabIds();
  const me = useCurrentUser();
  const tabs: TabDef[] = [...TABS, ...(canAny(me, [PERM.activityRead]) ? [{ id: 'activity', label: '활동', count: d.relatedCounts.activities }] : [])];
  const [tab, selectTab] = useTabParam(tabs);
  const flow = useModalFlow<Layer>();
  const [err, setErr] = useState<unknown>(null);
  const [move, setMove] = useState<StageMoveRequest | null>(null);
  const [moving, setMoving] = useState(false);
  const open = OPEN.includes(d.status);
  const find = (name: string) => d.availableActions.find((a) => a.action === name);

  // 전환·부적격 Lead는 읽기 전용: 수정·이관·진행·부적격 처리 액션을 그리지 않는다(부적격은 재개만)
  const specs = LEAD_SPECS.filter((s) => {
    if (open) return s.action !== 'reopen';
    if (d.status === 'DISQUALIFIED') return s.action === 'reopen';
    return false;
  });
  const resolved = resolveActions(specs, d.availableActions);
  // 전환 전(신규·접촉중)의 비활성 사유는 화면 문구로 — 서버 사유 코드(INVALID_STATE_TRANSITION)는 "다른 변경으로 상태가 바뀌어…"라 맞지 않는다
  if (resolved.primary && !resolved.primary.enabled && open) resolved.primary = { ...resolved.primary, reason: LEAD_TEXT.convertBeforeQualified };

  const onAction = (a: ResolvedAction) => {
    if (a.action === 'update') flow.open('edit');
    else if (a.action === 'convert') flow.open('convert');
    else if (a.action === 'disqualify') flow.open('disqualify');
    else if (a.action === 'reopen') flow.open('reopen');
    else if (a.action === 'transfer') flow.open('transfer');
  };

  // ---- 진행 바
  const curIndex = STAGES.findIndex((s) => s.id === d.status);
  const blocked: Record<string, string> = {};
  for (const s of STAGES.filter((x) => x.category === 'OPEN')) {
    const idx = STAGES.indexOf(s);
    if (idx <= curIndex) continue; // 현재·이전(완료) 단계는 StageBar가 `backward="none"`으로 막는다
    const a = find(MOVE_VERB[s.id as LeadStatus] ?? '');
    if (!a) blocked[s.id] = LEAD_TEXT.noPermission;
    else if (!a.enabled) blocked[s.id] = describeReason(a.reasonCode);
    else if (idx !== curIndex + 1) blocked[s.id] = describeReason('LEAD_STEP_SKIPPED');
  }
  const convertAction = find('convert');
  const endDisabled = !convertAction ? LEAD_TEXT.noPermission : !convertAction.enabled ? LEAD_TEXT.convertBeforeQualified : null;

  const confirmMove = async (req: StageMoveRequest) => {
    setMoving(true);
    try {
      await prepareMove(api, d, req.to.id as 'CONTACTING' | 'QUALIFIED').send();
      await qc.invalidateQueries({ queryKey: ['leads'] });
      toast(LEAD_TEXT.moved(d.companyName, req.to.label));
      setMove(null);
      setErr(null);
    } catch (e) {
      setMove(null);
      setErr(e); // 409(상태가 바뀜)·412 등 — 헤더 아래 한 줄 + `최신 내용 불러오기`
    } finally {
      setMoving(false);
    }
  };

  const closed =
    d.status === 'CONVERTED'
      ? { outcome: 'WON' as const, closedAt: d.conversion ? dayIn(d.conversion.convertedAt, tz) : null }
      : d.status === 'DISQUALIFIED'
        ? { outcome: 'LOST' as const, steps: 'plain' as const, reason: d.disqualifyReason?.label ?? null }
        : null;

  const path = (
    <StageBar
      stages={STAGES}
      currentId={d.status}
      closed={closed}
      onRequestMove={setMove}
      busy={moving}
      backward="none"
      blocked={blocked}
      endAction={{ onPress: () => flow.open('convert'), disabledReason: endDisabled }}
      closedNames={{ won: STATUS_LABEL.CONVERTED, lost: STATUS_LABEL.DISQUALIFIED }}
      wonNote="적격 후"
      trailing={<PathActions actions={resolved.path} onAction={onAction} />}
    />
  );

  const conv = d.conversion;
  const account = conv?.account ?? null;
  const contact = conv?.contact ?? null;

  return (
    <div className="c-page" data-status={d.status} data-readonly={!open || undefined}>
      <RecordHeader
        crumbs={crumbs}
        recordNav={recordNav}
        title={d.companyName}
        titleId="rec-name"
        status={<StatusChip status={d.status} />}
        actions={<HeaderActions actions={resolved} onAction={onAction} />}
        fields={[
          { label: '담당자 이름', value: d.contactName ?? DASH },
          { label: '출처', value: d.source?.label ?? DASH },
          { label: '소유자', value: d.owner.name ?? DASH },
          { label: '연락 수단', value: [d.phone, d.email].filter(Boolean).join(' · ') || DASH, hideSm: true },
          ...(conv
            ? [
                { label: '고객사', value: account ? <Link className="p-link" to={accountPath(account.id)}>{account.name}</Link> : DASH },
                { label: '영업기회', value: <OpportunityResult opportunity={conv.opportunity} /> },
              ]
            : []),
        ]}
        error={err ? <HeaderError error={err} region="lead-detail" onDismiss={() => setErr(null)} onAction={() => { setErr(null); void qc.invalidateQueries({ queryKey: ['leads'] }); }} /> : undefined}
        path={path}
      >
        <RecordColumns
          mainLabel="Lead 내용"
          main={
            <>
              <Tabs tabs={tabs} selectedId={tab} onSelect={selectTab} label="Lead 내용" idPrefix={idPrefix} />
              <TabPanel idPrefix={idPrefix} id="overview" selected={tab === 'overview'}>
                {conv && (
                  <section className="p-card" aria-labelledby="h-conv" data-state-region="lead-conversion" data-state="success">
                    <div className="p-card-h">
                      <h2 id="h-conv">전환 결과</h2>
                    </div>
                    <Defs
                      items={[
                        { label: '전환일', value: dayIn(conv.convertedAt, tz) },
                        { label: '고객사', value: account ? <Link className="p-link" to={accountPath(account.id)}>{account.name} {account.accountNumber}</Link> : LEAD_TEXT.hiddenResult },
                        { label: '담당자', value: contact ? <Link className="p-link" to={contactPath(contact.id)}>{contact.name}</Link> : LEAD_TEXT.hiddenResult },
                        { label: '영업기회', value: <OpportunityResult opportunity={conv.opportunity} /> },
                      ]}
                    />
                  </section>
                )}
                {d.status === 'DISQUALIFIED' && (
                  <section className="p-card" aria-labelledby="h-dq" data-slot="disqualified-info">
                    <div className="p-card-h">
                      <h2 id="h-dq">부적격 사유</h2>
                    </div>
                    <Defs
                      items={[
                        { label: '사유', value: d.disqualifyReason?.label },
                        { label: '비고', value: d.disqualifyNote },
                      ]}
                    />
                  </section>
                )}
                <section className="p-card" aria-labelledby="h-info">
                  <div className="p-card-h">
                    <h2 id="h-info">기본 정보</h2>
                  </div>
                  <Defs
                    items={[
                      { label: '회사', value: d.companyName },
                      { label: '담당자 이름', value: d.contactName },
                      { label: '전화', value: d.phone },
                      { label: '이메일', value: d.email },
                      { label: '출처', value: d.source?.label },
                      { label: '소유자', value: d.owner.name },
                      { label: '상태', value: STATUS_LABEL[d.status] },
                      { label: '등록일', value: dayIn(d.createdAt, tz) },
                      { label: '수정일', value: dayIn(d.updatedAt, tz) },
                    ]}
                  />
                </section>
              </TabPanel>
              <TabPanel idPrefix={idPrefix} id="activity" selected={tab === 'activity'}>
                <ActivityTab target={{ kind: 'lead', id: d.id, label: d.companyName, availableActions: d.availableActions }} />
              </TabPanel>
            </>
          }
          related={
            canAny(me, [PERM.taskRead]) ? (
              <RelatedPanel>
                <OpenTasksPanel target={{ kind: 'lead', id: d.id, label: d.companyName, status: d.status, availableActions: d.availableActions, openTasks: d.relatedCounts.openTasks }} />
              </RelatedPanel>
            ) : null
          }
        />
      </RecordHeader>

      <StageMoveDialogs request={move} busy={moving} onConfirm={(req) => void confirmMove(req)} onCancel={() => setMove(null)} />
      {flow.key === 'edit' && <LeadFormModal lead={d} returnFocus={flow.returnFocus} onClose={flow.close} onSaved={flow.close} />}
      {flow.key === 'disqualify' && (
        <DisqualifyDialog
          lead={d}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onDone={() => {
            flow.close();
            settleFocus();
          }}
        />
      )}
      {flow.key === 'reopen' && (
        <ReopenDialog
          lead={d}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onDone={() => {
            flow.close();
            settleFocus();
          }}
        />
      )}
      {flow.key === 'transfer' && (
        <TransferDialog
          target={{ kind: 'lead', detail: { id: d.id, version: d.version, name: d.companyName, owner: d.owner } }}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onDone={flow.close}
        />
      )}
      {flow.key === 'convert' && (
        <ConvertDialog
          lead={d}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onDone={() => {
            flow.close();
            settleFocus();
          }}
        />
      )}
    </div>
  );
}
