/**
 * 담당자 상세 (`/contacts/:id`, V1-FE) — 고객사 상세와 같은 틀.
 *
 *   헤더   이름 · 활성/비활성 칩 · 액션(보조 `수정`, `⋯`에 `소유자 이관`·`비활성화`·`재활성`) — 보일지·누를 수 있을지는 `availableActions`가 정한다.
 *          소속 고객이 보관이면 수정 비활성 + `보관된 고객입니다.`, 비활성 담당자면 회색 `비활성` 칩 + 수정 비활성 + `비활성 담당자는 수정할 수 없습니다.`
 *          상태에 맞지 않는 행위(활성 담당자의 `재활성`, 비활성 담당자의 `비활성화`)는 목록에 있어도 그리지 않는다(V1-FE 규칙 유지)
 *   본문   기본 정보(고객사 링크·직책·업무 이메일·업무 전화·소유자). 탭은 두지 않는다(활동 탭은 활동 단위에서 추가)
 *   패널   고객사
 *   요약   `accessLevel: SUMMARY` — 이름·업무 이메일·업무 전화만, 편집 없음, 칩 `요약 보기` + `편집은 소유자만 할 수 있습니다.`
 * 상태 영역: `contact-detail`, 이관 창의 `owner-select`.
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { PERM, canAny } from '../auth/user';
import { ActivityTab } from '../activity/ActivityTab';
import { TabPanel, Tabs, useTabIds, useTabParam, type TabDef } from '../detail/Tabs';
import { detailQuery } from '../api/query';
import { HeaderActions, resolveActions, type ActionSpec, type ResolvedAction } from '../detail/actions';
import { OpenLink, RecordColumns, RelatedPanel, RelatedSection } from '../detail/parts';
import { useModalFlow } from '../forms';
import { useRecordNav } from '../list/useRecordNav';
import { RecordHeader } from '../shell/RecordHeader';
import { ContactActionDialog } from './ContactActionDialog';
import { ContactFormModal } from './ContactForm';
import { TransferDialog } from './TransferDialog';
import { accountPath, useApi, type ContactDetail, type ContactSummary, type ContactView } from './api';
import { useSettleFocus } from '../ui/useSettleFocus';
import { Defs, DetailLoadFrame, SummaryNotice, TransferredNotice, useTransferredFocus } from './detailParts';
import { useState } from 'react';
import { DASH, SummaryChip, contactList, dayIn } from './lists';

export const CONTACT_SPECS: readonly ActionSpec[] = [
  { action: 'update', label: '수정', placement: 'secondary' },
  { action: 'transfer', label: '소유자 이관', placement: 'more' },
  { action: 'deactivate', label: '비활성화', placement: 'more', danger: true },
  { action: 'reactivate', label: '재활성', placement: 'more' },
];

export const INACTIVE_EDIT_REASON = '비활성 담당자는 수정할 수 없습니다.';

const CONTACT_STATUS_CHIP = {
  ACTIVE: <span className="p-st doing">활성</span>,
  INACTIVE: <span className="p-chip gray">비활성</span>,
};

export function ContactDetailPage() {
  const { id = '' } = useParams();
  const api = useApi();
  const q = useQuery(detailQuery<ContactView>(api, 'contacts', id));
  const r = useRecordNav(contactList, api, id);
  const d = q.data?.data;
  const [transferred, setTransferred] = useState(false);
  const crumbs = [{ label: '담당자', to: r.listTo }, { label: d ? d.name : id }];
  const recordNav = { noun: '담당자', state: r.nav, notice: r.notice };
  if (!d) return <DetailLoadFrame q={q} region="contact-detail" noun="담당자" crumbs={crumbs} recordNav={recordNav} listTo={r.listTo} />;
  if (d.accessLevel === 'SUMMARY') return <SummaryView d={d} crumbs={crumbs} recordNav={recordNav} transferred={transferred} />;
  return <FullView d={d} crumbs={crumbs} recordNav={recordNav} onTransferred={() => setTransferred(true)} />;
}

type HeaderProps = { crumbs: { label: string; to?: string }[]; recordNav: React.ComponentProps<typeof RecordHeader>['recordNav'] };

function SummaryView({ d, crumbs, recordNav, transferred }: HeaderProps & { d: ContactSummary; transferred: boolean }) {
  useTransferredFocus(transferred);
  return (
    <div className="c-page" data-access-level="SUMMARY">
      <RecordHeader
        crumbs={crumbs}
        recordNav={recordNav}
        title={d.name}
        titleId="rec-name"
        status={<SummaryChip />}
        actions={<SummaryNotice />}
        error={transferred ? <TransferredNotice /> : undefined}
        fields={[
          { label: '업무 전화', value: d.businessPhone ?? DASH },
          { label: '업무 이메일', value: d.businessEmail ?? DASH },
        ]}
      >
        <RecordColumns
          mainLabel="담당자 내용"
          main={
            <section className="p-card" aria-labelledby="h-info">
              <div className="p-card-h">
                <h2 id="h-info">기본 정보</h2>
              </div>
              <Defs
                items={[
                  { label: '이름', value: d.name },
                  { label: '업무 전화', value: d.businessPhone },
                  { label: '업무 이메일', value: d.businessEmail },
                ]}
              />
            </section>
          }
          related={null}
        />
      </RecordHeader>
    </div>
  );
}

function FullView({ d, crumbs, recordNav, onTransferred }: HeaderProps & { d: ContactDetail; onTransferred: () => void }) {
  const tz = useCompanySettings()?.timezone;
  const idPrefix = useTabIds();
  const tabs: TabDef[] = [{ id: 'overview', label: '개요' }, ...(canAny(useCurrentUser(), [PERM.activityRead]) ? [{ id: 'activity', label: '활동', count: d.relatedCounts.activities }] : [])];
  const [tab, selectTab] = useTabParam(tabs);
  const flow = useModalFlow<'edit' | 'transfer' | 'deactivate' | 'reactivate'>();
  const settle = useSettleFocus({ open: flow.key !== null, version: d.version });
  const inactive = d.status === 'INACTIVE';
  const specs = CONTACT_SPECS.filter((s) => (s.action === 'deactivate' ? !inactive : s.action === 'reactivate' ? inactive : true));
  const actions = resolveActions(specs, d.availableActions);
  // 비활성 담당자의 수정 불가 사유: 서버 코드(INVALID_STATE_TRANSITION)의 일반 문구 대신 화면 문구
  const fixReason = (a: ResolvedAction): ResolvedAction => (a.action === 'update' && !a.enabled && inactive && a.source?.reasonCode !== 'ACCOUNT_ARCHIVED' ? { ...a, reason: INACTIVE_EDIT_REASON } : a);
  actions.secondary = actions.secondary.map(fixReason);
  const onAction = (a: ResolvedAction) => {
    if (a.action === 'update') flow.open('edit');
    else if (a.action === 'transfer') flow.open('transfer');
    else if (a.action === 'deactivate') flow.open('deactivate');
    else if (a.action === 'reactivate') flow.open('reactivate');
  };
  return (
    <div className="c-page" data-access-level="FULL">
      <RecordHeader
        crumbs={crumbs}
        recordNav={recordNav}
        title={d.name}
        titleId="rec-name"
        status={CONTACT_STATUS_CHIP[d.status]}
        actions={<HeaderActions actions={actions} onAction={onAction} />}
        fields={[
          { label: '고객사', value: <Link to={accountPath(d.account.id)}>{d.account.name}</Link> },
          { label: '직책', value: d.jobTitle ?? DASH },
          { label: '업무 전화', value: d.businessPhone ?? DASH },
          { label: '업무 이메일', value: d.businessEmail ?? DASH, hideSm: true },
        ]}
      >
        <RecordColumns
          mainLabel="담당자 내용"
          main={
            <>
            {tabs.length > 1 && <Tabs tabs={tabs} selectedId={tab} onSelect={selectTab} label="담당자 내용" idPrefix={idPrefix} />}
            <TabPanel idPrefix={idPrefix} id="overview" selected={tab === 'overview'}>
            <section className="p-card" aria-labelledby="h-info">
              <div className="p-card-h">
                <h2 id="h-info">기본 정보</h2>
              </div>
              <Defs
                items={[
                  { label: '이름', value: d.name },
                  { label: '고객사', value: <Link className="p-link" to={accountPath(d.account.id)}>{d.account.name}</Link> },
                  { label: '직책', value: d.jobTitle },
                  { label: '업무 이메일', value: d.businessEmail },
                  { label: '업무 전화', value: d.businessPhone },
                  { label: '소유자', value: d.owner.name },
                  { label: '등록일', value: dayIn(d.createdAt, tz) },
                  { label: '수정일', value: dayIn(d.updatedAt, tz) },
                ]}
              />
            </section>
            </TabPanel>
            <TabPanel idPrefix={idPrefix} id="activity" selected={tab === 'activity'}>
              <ActivityTab target={{ kind: 'contact', id: d.id, label: d.name, availableActions: d.availableActions }} />
            </TabPanel>
            </>
          }
          related={
            <RelatedPanel>
              <RelatedSection id="r-account" title="고객사" action={<OpenLink to={accountPath(d.account.id)} label={`고객사 ${d.account.name} 열기`} />}>
                <Link className="p-link" to={accountPath(d.account.id)}>
                  {d.account.accountNumber} {d.account.name}
                </Link>
              </RelatedSection>
            </RelatedPanel>
          }
        />
      </RecordHeader>
      {flow.key === 'edit' && <ContactFormModal contact={d} returnFocus={flow.returnFocus} onClose={flow.close} onSaved={flow.close} />}
      {flow.key === 'transfer' && <TransferDialog target={{ kind: 'contact', detail: d }} returnFocus={flow.returnFocus} onClose={flow.close} onDone={() => { onTransferred(); flow.close(); }} />}
      {(flow.key === 'deactivate' || flow.key === 'reactivate') && <ContactActionDialog contact={d} verb={flow.key} returnFocus={flow.returnFocus} onClose={flow.close} onDone={() => { settle(); flow.closeSettled(); }} />}
    </div>
  );
}
