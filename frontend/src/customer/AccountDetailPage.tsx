/**
 * 고객사 상세 (`/accounts/:id`, screen-spec §6, V1-FE) — FE-03d 레코드 상세 틀.
 *
 *   헤더   표시명 · 분류 칩 · 활성/보관 칩 · 액션(주 버튼 없음, 보조 `수정`, `⋯`에 `＋ 담당자 추가`·`소유자 이관`·`보관`·`재활성화`) — 보일지·누를 수 있을지는 서버 `availableActions`가 정한다
 *   탭     `개요`(기본 정보·주소) · `담당자`(이 고객의 담당자 + 추가). 영업기회·견적·활동·변경 이력 탭은 해당 단위에서 추가한다(빈 탭을 미리 두지 않는다)
 *   패널   주요 담당자
 *   요약   `accessLevel: SUMMARY` — 코드·표시명·활성 + 담당자 이름·업무 이메일·업무 전화만, 편집 액션 없음, 칩 `요약 보기` + `편집은 소유자만 할 수 있습니다.`
 *   보관   회색 `보관` 칩, 수정·담당자 추가는 비활성 + 사유 `보관된 고객입니다.`, 조회 가능, 재활성화는 권한자(`availableActions`에 `reactivate`)만
 * 상태 영역: `account-detail`(불러오는 중·오류·없음), `account-contacts`, `account-addresses`.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { detailQuery, listQuery } from '../api/query';
import { HeaderActions, resolveActions, type ActionSpec, type ResolvedAction } from '../detail/actions';
import { HeaderError, OpenLink, RecordColumns, RelatedPanel, RelatedSection } from '../detail/parts';
import { TabPanel, Tabs, useTabIds, useTabParam, type TabDef } from '../detail/Tabs';
import { useModalFlow } from '../forms';
import { useRecordNav } from '../list/useRecordNav';
import type { ListPage } from '../list/useListQuery';
import { RecordHeader } from '../shell/RecordHeader';
import { EmptyContent, ErrorContent, LoadingBox, StateRegion } from '../ui/states';
import { useToast } from '../ui/toast';
import { AccountActionDialog } from './ActionDialogs';
import { AccountFormModal } from './AccountForm';
import { TransferDialog } from './TransferDialog';
import { ContactFormModal } from './ContactForm';
import { contactPath, prepareUpdateAccount, useApi, type AccountDetail, type AccountSummary, type AccountView, type ContactRow } from './api';
import { Defs, DetailLoadFrame, SummaryNotice, TransferredNotice, useTransferredFocus } from './detailParts';
import { DASH, SummaryChip, accountList, dayIn } from './lists';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { PERM, canAny } from '../auth/user';
import { ActivityTab } from '../activity/ActivityTab';
import { OpenTasksPanel } from '../task/OpenTasksPanel';

/** 이 화면이 낼 수 있는 행위(서버 이름 = `availableActions[].action`) */
export const ACCOUNT_SPECS: readonly ActionSpec[] = [
  { action: 'update', label: '수정', placement: 'secondary' },
  { action: 'add-contact', label: '＋ 담당자 추가', placement: 'more' },
  { action: 'transfer', label: '소유자 이관', placement: 'more' },
  { action: 'archive', label: '보관', placement: 'more', danger: true },
  { action: 'reactivate', label: '재활성화', placement: 'more' },
];

const TABS_BASE: readonly TabDef[] = [
  { id: 'overview', label: '개요' },
  { id: 'contacts', label: '담당자' },
];

export const STATUS_CHIP = {
  ACTIVE: <span className="p-st doing">활성</span>,
  ARCHIVED: <span className="p-chip gray">보관</span>,
};

export function AccountDetailPage() {
  const { id = '' } = useParams();
  const api = useApi();
  const q = useQuery(detailQuery<AccountView>(api, 'accounts', id));
  const r = useRecordNav(accountList, api, id);
  const d = q.data?.data;
  const label = d ? `${d.accountNumber} ${d.name}` : id;
  /** 이 화면에서 소유자를 이관했다 — 이관 뒤 요약 보기로 바뀌면 그 사실을 알리고 초점을 제목으로 */
  const [transferred, setTransferred] = useState(false);
  const crumbs = [{ label: '고객사', to: r.listTo }, { label }];
  const recordNav = { noun: '고객사', state: r.nav, notice: r.notice };
  if (!d) return <DetailLoadFrame q={q} region="account-detail" noun="고객사" crumbs={crumbs} recordNav={recordNav} listTo={r.listTo} />;
  if (d.accessLevel === 'SUMMARY') return <SummaryView d={d} crumbs={crumbs} recordNav={recordNav} transferred={transferred} />;
  return <FullView d={d} crumbs={crumbs} recordNav={recordNav} onTransferred={() => setTransferred(true)} />;
}

type HeaderProps = { crumbs: { label: string; to?: string }[]; recordNav: React.ComponentProps<typeof RecordHeader>['recordNav'] };

// ---------------------------------------------------------------- 요약 보기

function SummaryView({ d, crumbs, recordNav, transferred }: HeaderProps & { d: AccountSummary; transferred: boolean }) {
  useTransferredFocus(transferred);
  return (
    <div className="c-page" data-access-level="SUMMARY">
      <RecordHeader
        crumbs={crumbs}
        recordNav={recordNav}
        title={d.name}
        titleId="rec-name"
        status={
          <>
            {STATUS_CHIP[d.status]} <SummaryChip />
          </>
        }
        actions={<SummaryNotice />}
        fields={[{ label: '고객 코드', value: d.accountNumber }]}
        error={transferred ? <TransferredNotice /> : undefined}
      >
        <RecordColumns
          mainLabel="고객사 내용"
          main={<ContactsSection accountId={d.id} summary canAdd={false} addReason={null} onAdd={() => {}} primaryId={null} canSetPrimary={false} onSetPrimary={() => {}} />}
          related={null}
        />
      </RecordHeader>
    </div>
  );
}

// ---------------------------------------------------------------- 전체 보기

type Layer = 'edit' | 'contact' | 'archive' | 'reactivate' | 'transfer';

function FullView({ d, crumbs, recordNav, onTransferred }: HeaderProps & { d: AccountDetail; onTransferred: () => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const tz = useCompanySettings()?.timezone;
  const idPrefix = useTabIds();
  const me = useCurrentUser();
  const canReadActivity = canAny(me, [PERM.activityRead]);
  const canReadTask = canAny(me, [PERM.taskRead]);
  const tabs: TabDef[] = [...TABS_BASE.map((t) => (t.id === 'contacts' ? { ...t, count: d.relatedCounts.contacts } : t)), ...(canReadActivity ? [{ id: 'activity', label: '활동', count: d.relatedCounts.activities }] : [])];
  const [tab, selectTab] = useTabParam(tabs);
  const flow = useModalFlow<Layer>();
  const [err, setErr] = useState<unknown>(null);
  const archived = d.status === 'ARCHIVED';

  const specs = ACCOUNT_SPECS.filter((s) => (s.action === 'archive' ? !archived : s.action === 'reactivate' ? archived : true));
  const actions = resolveActions(specs, d.availableActions);
  const find = (name: string) => d.availableActions.find((a) => a.action === name);
  const addContact = find('add-contact');

  const onAction = (a: ResolvedAction) => {
    if (a.action === 'update') flow.open('edit');
    else if (a.action === 'add-contact') flow.open('contact');
    else if (a.action === 'archive') flow.open('archive');
    else if (a.action === 'reactivate') flow.open('reactivate');
    else if (a.action === 'transfer') flow.open('transfer');
  };

  const setPrimary = async (c: ContactRow) => {
    setErr(null);
    try {
      await prepareUpdateAccount(api, d, { primaryContactId: c.id }).send();
      await qc.invalidateQueries({ queryKey: ['accounts'] });
      toast(`${c.name} 담당자를 주요 담당자로 지정했습니다.`);
    } catch (e) {
      setErr(e); // 409 CONTACT_NOT_IN_ACCOUNT 등 — 헤더 아래 한 줄
    }
  };

  const status = (
    <>
      {STATUS_CHIP[d.status]}
      {d.classification && (
        <>
          {' '}
          <span className="p-chip gray" data-chip="classification">
            {d.classification.label}
          </span>
        </>
      )}
    </>
  );
  const registration = d.registrationNo ? `${d.jurisdiction ?? ''} ${d.registrationType === 'BRN' ? '사업자등록번호' : (d.registrationType ?? '')} ${d.registrationNo}`.trim() : null;

  return (
    <div className="c-page" data-access-level="FULL" data-archived={archived || undefined}>
      <RecordHeader
        crumbs={crumbs}
        recordNav={recordNav}
        title={d.name}
        titleId="rec-name"
        status={status}
        actions={<HeaderActions actions={actions} onAction={onAction} />}
        fields={[
          { label: '고객 코드', value: d.accountNumber },
          { label: '소유자', value: d.owner.name },
          { label: '전화', value: d.phone ?? DASH },
          { label: '웹 도메인', value: d.websiteDomain ?? DASH, hideSm: true },
        ]}
        error={err ? <HeaderError error={err} region="account-detail" onDismiss={() => setErr(null)} onAction={() => { setErr(null); void qc.invalidateQueries({ queryKey: ['accounts'] }); }} /> : undefined}
      >
        <RecordColumns
          mainLabel="고객사 내용"
          main={
            <>
              <Tabs tabs={tabs} selectedId={tab} onSelect={selectTab} label="고객사 내용" idPrefix={idPrefix} />
              <TabPanel idPrefix={idPrefix} id="overview" selected={tab === 'overview'}>
                <section className="p-card" aria-labelledby="h-info">
                  <div className="p-card-h">
                    <h2 id="h-info">기본 정보</h2>
                  </div>
                  <Defs
                    items={[
                      { label: '고객 코드', value: d.accountNumber },
                      { label: '표시명', value: d.name },
                      { label: '분류', value: d.classification?.label },
                      { label: '소유자', value: d.owner.name },
                      { label: '등록번호', value: registration },
                      { label: '정규화된 번호', value: d.registrationNoNormalized },
                      { label: '웹 도메인', value: d.websiteDomain },
                      { label: '전화', value: d.phone },
                      { label: '등록일', value: dayIn(d.createdAt, tz) },
                      { label: '수정일', value: dayIn(d.updatedAt, tz) },
                      ...(archived && d.archivedAt ? [{ label: '보관일', value: dayIn(d.archivedAt, tz) }] : []),
                    ]}
                  />
                </section>
                <AddressesCard d={d} />
              </TabPanel>
              <TabPanel idPrefix={idPrefix} id="contacts" selected={tab === 'contacts'}>
                <ContactsSection
                  accountId={d.id}
                  canAdd={!!addContact}
                  addReason={addContact && !addContact.enabled ? (actions.more.find((a) => a.action === 'add-contact')?.reason ?? '보관된 고객입니다.') : null}
                  onAdd={() => flow.open('contact')}
                  primaryId={d.primaryContact?.id ?? null}
                  canSetPrimary={!archived && !!find('update')?.enabled}
                  onSetPrimary={(c) => void setPrimary(c)}
                />
              </TabPanel>
              <TabPanel idPrefix={idPrefix} id="activity" selected={tab === 'activity'}>
                <ActivityTab target={{ kind: 'account', id: d.id, label: d.name, availableActions: d.availableActions, accountId: d.id }} />
              </TabPanel>
            </>
          }
          related={
            <RelatedPanel>
              <RelatedSection id="r-primary" title="주요 담당자" action={d.primaryContact ? <OpenLink to={contactPath(d.primaryContact.id)} label={`주요 담당자 ${d.primaryContact.name} 열기`} /> : undefined}>
                {d.primaryContact ? (
                  <Link className="p-link" to={contactPath(d.primaryContact.id)} data-slot="primary-contact">
                    {d.primaryContact.name}
                  </Link>
                ) : (
                  <p className="p-hint" data-slot="primary-contact-empty">
                    지정된 주요 담당자가 없습니다.
                  </p>
                )}
              </RelatedSection>
              {canReadTask && <OpenTasksPanel target={{ kind: 'account', id: d.id, label: d.name, availableActions: d.availableActions, openTasks: d.relatedCounts.openTasks }} />}
            </RelatedPanel>
          }
        />
      </RecordHeader>

      {flow.key === 'edit' && <AccountFormModal account={d} returnFocus={flow.returnFocus} onClose={flow.close} onSaved={flow.close} />}
      {flow.key === 'contact' && <ContactFormModal account={{ id: d.id, name: d.name }} returnFocus={flow.returnFocus} onClose={flow.close} onSaved={flow.close} />}
      {flow.key === 'transfer' && (
        <TransferDialog
          target={{ kind: 'account', detail: d }}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onDone={() => {
            onTransferred();
            flow.close();
          }}
        />
      )}
      {(flow.key === 'archive' || flow.key === 'reactivate') && <AccountActionDialog account={d} verb={flow.key} returnFocus={flow.returnFocus} onClose={flow.close} onDone={flow.close} />}
    </div>
  );
}

// ---------------------------------------------------------------- 개요: 주소

const ADDRESS_TYPE = { BILLING: '청구지', SHIPPING: '배송지', OTHER: '기타' } as const;

function AddressesCard({ d }: { d: AccountDetail }) {
  return (
    <section className="p-card" aria-labelledby="h-addr">
      <div className="p-card-h">
        <h2 id="h-addr">주소</h2>
        <span className="p-count">{d.addresses.length}</span>
      </div>
      {d.addresses.length === 0 ? (
        <StateRegion kind="empty" region="account-addresses">
          <EmptyContent title="등록된 주소가 없습니다." hint="수정에서 주소를 추가할 수 있습니다." icon={false} />
        </StateRegion>
      ) : (
        <div className="c-tablewrap" data-state-region="account-addresses">
          <table className="p-table">
            <thead>
              <tr>
                <th scope="col">유형</th>
                <th scope="col">주소</th>
                <th scope="col">우편번호</th>
                <th scope="col">국가</th>
              </tr>
            </thead>
            <tbody>
              {d.addresses.map((a) => (
                <tr key={a.id}>
                  <td>
                    {ADDRESS_TYPE[a.type]}
                    {a.isDefault && (
                      <>
                        {' '}
                        <span className="p-chip gray">기본</span>
                      </>
                    )}
                  </td>
                  <td style={{ whiteSpace: 'normal' }}>{[a.line1, a.line2, a.city].filter(Boolean).join(' ')}</td>
                  <td>{a.postalCode ?? DASH}</td>
                  <td>{a.country}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- 담당자 탭

const CONTACTS_PAGE = 50;

interface ContactsSectionProps {
  accountId: string;
  /** 요약 보기 — 이름·업무 이메일·업무 전화만 */
  summary?: boolean;
  canAdd: boolean;
  /** `＋ 담당자 추가`가 비활성인 이유(없으면 활성) */
  addReason: string | null;
  onAdd: () => void;
  primaryId: string | null;
  canSetPrimary: boolean;
  onSetPrimary: (c: ContactRow) => void;
}

function ContactsSection({ accountId, summary, canAdd, addReason, onAdd, primaryId, canSetPrimary, onSetPrimary }: ContactsSectionProps) {
  const api = useApi();
  const q = useQuery(listQuery<ListPage<ContactRow>>(api, 'contacts', { page: 1, pageSize: CONTACTS_PAGE, sort: 'name', filters: { accountId } }));
  const rows = q.data?.data.items ?? [];
  const total = q.data?.data.total ?? 0;
  const kind = q.isError ? 'error' : !q.data ? 'loading' : rows.length === 0 ? 'empty' : undefined;
  return (
    <section className="p-card" aria-labelledby="h-contacts" data-state-region="account-contacts" data-state={kind} aria-busy={kind === 'loading' || undefined}>
      <div className="p-card-h">
        <h2 id="h-contacts">담당자</h2>
        {q.data && <span className="p-count">{total}</span>}
        <span className="c-spacer" />
        {!summary && canAdd && (
          <>
            <button
              className="p-btn"
              type="button"
              aria-disabled={addReason ? true : undefined}
              title={addReason ?? undefined}
              onClick={() => {
                if (!addReason) onAdd();
              }}
              data-action="add-contact"
              data-focus-key="add-contact-tab"
            >
              ＋ 담당자 추가
            </button>
            {addReason && <span className="p-hint" data-slot="add-contact-reason">{addReason}</span>}
          </>
        )}
      </div>
      {kind === 'loading' ? (
        <LoadingBox text="담당자를 불러오는 중입니다." />
      ) : kind === 'error' ? (
        <ErrorContent error={q.error} title="담당자를 불러오지 못했습니다." onRetry={() => void q.refetch()} />
      ) : kind === 'empty' ? (
        <EmptyContent title="등록된 담당자가 없습니다." hint={summary ? undefined : '담당자를 추가해보세요.'} icon={false} />
      ) : (
        <div className="c-tablewrap">
          <table className="p-table">
            <thead>
              <tr>
                <th scope="col">이름</th>
                {!summary && <th scope="col">직책</th>}
                <th scope="col">업무 전화</th>
                <th scope="col">업무 이메일</th>
                {!summary && canSetPrimary && <th scope="col" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} data-row-id={c.id}>
                  <td>
                    {c.accessLevel === 'FULL' ? (
                      <Link className="p-link" to={contactPath(c.id)}>
                        {c.name}
                      </Link>
                    ) : (
                      c.name
                    )}
                    {primaryId === c.id && (
                      <>
                        {' '}
                        <span className="p-chip gray">주요</span>
                      </>
                    )}
                    {c.accessLevel === 'SUMMARY' && !summary && (
                      <>
                        {' '}
                        <SummaryChip />
                      </>
                    )}
                  </td>
                  {!summary && <td>{c.accessLevel === 'FULL' ? (c.jobTitle ?? DASH) : DASH}</td>}
                  <td>{c.businessPhone ?? DASH}</td>
                  <td>{c.businessEmail ?? DASH}</td>
                  {!summary && canSetPrimary && (
                    <td>
                      {c.accessLevel === 'FULL' && primaryId !== c.id && c.status === 'ACTIVE' && (
                        <button className="p-link" type="button" onClick={() => onSetPrimary(c)} aria-label={`${c.name}을(를) 주요 담당자로 지정`} data-action="set-primary">
                          주요 담당자로 지정
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {total > rows.length && (
            <p className="p-hint" data-slot="contacts-more">
              {total}건 중 {rows.length}건만 표시합니다. 전체 목록은 <Link className="p-link" to="/contacts">담당자 목록</Link>에서 검색하세요.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
