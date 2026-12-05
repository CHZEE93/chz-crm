/**
 * 담당자 상세 (`/contacts/:id`, V1-FE) — 고객사 상세와 같은 틀.
 *
 *   헤더   이름 · 활성/비활성 칩 · 액션(보조 `수정`) — `availableActions`(`update`)가 정한다. 소속 고객이 보관이면 비활성 + `보관된 고객입니다.`
 *   본문   기본 정보(고객사 링크·직책·업무 이메일·업무 전화·소유자). 탭은 두지 않는다(활동 탭은 활동 단위에서 추가)
 *   패널   고객사
 *   요약   `accessLevel: SUMMARY` — 이름·업무 이메일·업무 전화만, 편집 없음, 칩 `요약 보기` + `편집은 소유자만 할 수 있습니다.`
 * 상태 영역: `contact-detail`. 소유자 이관은 소유자 후보 API가 없어 이번 단위에서 그리지 않는다.
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { useCompanySettings } from '../auth/UserContext';
import { detailQuery } from '../api/query';
import { HeaderActions, resolveActions, type ActionSpec, type ResolvedAction } from '../detail/actions';
import { OpenLink, RecordColumns, RelatedPanel, RelatedSection } from '../detail/parts';
import { useModalFlow } from '../forms';
import { useRecordNav } from '../list/useRecordNav';
import { RecordHeader } from '../shell/RecordHeader';
import { ContactFormModal } from './ContactForm';
import { accountPath, useApi, type ContactDetail, type ContactSummary, type ContactView } from './api';
import { Defs, DetailLoadFrame, SummaryNotice } from './detailParts';
import { DASH, SummaryChip, contactList, dayIn } from './lists';

export const CONTACT_SPECS: readonly ActionSpec[] = [{ action: 'update', label: '수정', placement: 'secondary' }];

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
  const crumbs = [{ label: '담당자', to: r.listTo }, { label: d ? d.name : id }];
  const recordNav = { noun: '담당자', state: r.nav, notice: r.notice };
  if (!d) return <DetailLoadFrame q={q} region="contact-detail" noun="담당자" crumbs={crumbs} recordNav={recordNav} listTo={r.listTo} />;
  if (d.accessLevel === 'SUMMARY') return <SummaryView d={d} crumbs={crumbs} recordNav={recordNav} />;
  return <FullView d={d} crumbs={crumbs} recordNav={recordNav} />;
}

type HeaderProps = { crumbs: { label: string; to?: string }[]; recordNav: React.ComponentProps<typeof RecordHeader>['recordNav'] };

function SummaryView({ d, crumbs, recordNav }: HeaderProps & { d: ContactSummary }) {
  return (
    <div className="c-page" data-access-level="SUMMARY">
      <RecordHeader
        crumbs={crumbs}
        recordNav={recordNav}
        title={d.name}
        titleId="rec-name"
        status={<SummaryChip />}
        actions={<SummaryNotice />}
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

function FullView({ d, crumbs, recordNav }: HeaderProps & { d: ContactDetail }) {
  const tz = useCompanySettings()?.timezone;
  const flow = useModalFlow<'edit'>();
  const actions = resolveActions(CONTACT_SPECS, d.availableActions);
  const onAction = (a: ResolvedAction) => {
    if (a.action === 'update') flow.open('edit');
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
    </div>
  );
}
