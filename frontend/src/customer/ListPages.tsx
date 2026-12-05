/**
 * 고객사·담당자 목록 화면 (V1-FE) — FE-03c 목록 뷰 공통 컴포넌트 조립.
 *
 *   /accounts   `고객사 N건` · 주 버튼 `＋ 신규 고객사`(account.create 권한이 있을 때) · `활성 | 보관` · `분류 ⌄`(코드값 조회) · 검색 · 정렬 · 페이지
 *   /contacts   `담당자 N건` · 주 버튼 `＋ 신규 담당자`(contact.create) · `활성 | 비활성` · 검색
 * 행 클릭 = 상세 페이지. 다른 담당자 소유(SUMMARY) 행에는 회색 `요약 보기` 칩. 상태 영역 이름: `account-list`·`contact-list`(검색 결과 없음·빈 화면·오류·로딩).
 */
import { useMemo, useState } from 'react';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { PERM } from '../auth/user';
import { useModalFlow } from '../forms';
import { DataGrid } from '../list/DataGrid';
import { FilterBar, ListHead, Pager, RefreshButton, SearchInput, SegmentFilter } from '../list/ListParts';
import { useListView } from '../list/useListView';
import { LiveAnnouncer } from '../ui/states';
import { AccountFormModal } from './AccountForm';
import { ClassificationFilter } from './ClassificationFilter';
import { ContactFormModal } from './ContactForm';
import { useApi } from './api';
import { ACCOUNT_STATUS, CONTACT_STATUS, accountColumns, accountList, contactColumns, contactList } from './lists';

export const ACCOUNT_LIST_TEXTS = { loadingText: '고객사를 불러오는 중입니다.', emptyTitle: '등록된 고객사가 없습니다.', noResultsTitle: '조건에 맞는 고객사가 없습니다.' };
export const CONTACT_LIST_TEXTS = { loadingText: '담당자를 불러오는 중입니다.', emptyTitle: '등록된 담당자가 없습니다.', noResultsTitle: '조건에 맞는 담당자가 없습니다.' };

export function AccountListPage() {
  const api = useApi();
  const user = useCurrentUser();
  const timezone = useCompanySettings()?.timezone;
  const v = useListView(accountList, api, ACCOUNT_LIST_TEXTS);
  const columns = useMemo(() => accountColumns(timezone), [timezone]);
  const canCreate = user.permissions.includes(PERM.accountCreate);
  const flow = useModalFlow<'account' | 'contact'>();
  /** `등록 후 담당자 추가`의 고객 — 등록한 고객이 담당자 모달에 미리 골라진다 */
  const [newAccount, setNewAccount] = useState<{ id: string; name: string } | null>(null);

  return (
    <div className="c-page c-fill">
      <section className="p-card c-gridcard" aria-labelledby="pgTitle">
        <ListHead
          title="고객사"
          titleId="pgTitle"
          count={v.total}
          busy={v.status === 'refetching'}
          primary={
            canCreate ? (
              <button className="p-btn primary" type="button" onClick={() => flow.open('account')} data-action="new-account" data-focus-key="new-account">
                ＋ 신규 고객사
              </button>
            ) : undefined
          }
        />
        <FilterBar>
          <SegmentFilter name="status" label="활성 여부" options={ACCOUNT_STATUS} value={v.state.filters.status} onChange={(x) => v.setFilter('status', x)} />
          <ClassificationFilter value={v.state.filters.classification} onChange={(x) => v.setFilter('classification', x)} />
          <SearchInput value={v.state.q} onCommit={v.setQ} label="고객사 검색" placeholder="고객 코드, 표시명, 도메인으로 검색" />
          <span className="c-spacer" />
          <RefreshButton onRefresh={v.refresh} />
        </FilterBar>
        <DataGrid
          region="account-list"
          labelledBy="pgTitle"
          describedBy="pagerText"
          columns={columns}
          rows={v.items}
          getRowId={accountList.getId}
          rowTarget={v.rowTarget}
          onRowOpen={v.onRowOpen}
          sort={v.state.sort}
          onSortChange={v.setSort}
          status={v.status}
          error={v.error}
          selectedId={v.selectedId}
          containerRef={v.containerRef}
          views={{
            loadingText: ACCOUNT_LIST_TEXTS.loadingText,
            empty: { title: ACCOUNT_LIST_TEXTS.emptyTitle, hint: canCreate ? '상단의 신규 고객사 버튼으로 등록해보세요.' : undefined },
            noResults: {
              title: ACCOUNT_LIST_TEXTS.noResultsTitle,
              onReset: v.reset,
              cta: canCreate ? (
                <div className="c-cta-bar">
                  <span className="p-hint">찾는 고객사가 없나요?</span>
                  <span className="c-spacer" />
                  <button className="p-btn outline" type="button" onClick={() => flow.open('account')} data-focus-key="new-account-cta">
                    ＋ 신규 고객사 등록
                  </button>
                </div>
              ) : undefined,
            },
            onRetry: v.refresh,
          }}
        />
        <Pager total={v.total} page={v.state.page} pageSize={v.pageSize} onPage={v.setPage} textId="pagerText" />
        <LiveAnnouncer text={v.announce} />
      </section>
      {flow.key === 'account' && (
        <AccountFormModal
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onSaved={(a, { addContact }) => {
            if (addContact) {
              setNewAccount({ id: a.id, name: a.name });
              flow.replace('contact');
            }
            else flow.close();
          }}
        />
      )}
      {flow.key === 'contact' && <ContactFormModal account={newAccount} returnFocus={flow.returnFocus} onClose={flow.close} onSaved={flow.close} />}
    </div>
  );
}

export function ContactListPage() {
  const api = useApi();
  const user = useCurrentUser();
  const v = useListView(contactList, api, CONTACT_LIST_TEXTS);
  const columns = useMemo(() => contactColumns(), []);
  const canCreate = user.permissions.includes(PERM.contactCreate);
  const flow = useModalFlow<'contact'>();

  return (
    <div className="c-page c-fill">
      <section className="p-card c-gridcard" aria-labelledby="pgTitle">
        <ListHead
          title="담당자"
          titleId="pgTitle"
          count={v.total}
          busy={v.status === 'refetching'}
          primary={
            canCreate ? (
              <button className="p-btn primary" type="button" onClick={() => flow.open('contact')} data-action="new-contact" data-focus-key="new-contact">
                ＋ 신규 담당자
              </button>
            ) : undefined
          }
        />
        <FilterBar>
          <SegmentFilter name="status" label="활성 여부" options={CONTACT_STATUS} value={v.state.filters.status} onChange={(x) => v.setFilter('status', x)} />
          <SearchInput value={v.state.q} onCommit={v.setQ} label="담당자 검색" placeholder="이름, 업무 이메일로 검색" />
          <span className="c-spacer" />
          <RefreshButton onRefresh={v.refresh} />
        </FilterBar>
        <DataGrid
          region="contact-list"
          labelledBy="pgTitle"
          describedBy="pagerText"
          columns={columns}
          rows={v.items}
          getRowId={contactList.getId}
          rowTarget={v.rowTarget}
          onRowOpen={v.onRowOpen}
          sort={v.state.sort}
          onSortChange={v.setSort}
          status={v.status}
          error={v.error}
          selectedId={v.selectedId}
          containerRef={v.containerRef}
          views={{
            loadingText: CONTACT_LIST_TEXTS.loadingText,
            empty: { title: CONTACT_LIST_TEXTS.emptyTitle, hint: canCreate ? '상단의 신규 담당자 버튼으로 등록해보세요.' : undefined },
            noResults: { title: CONTACT_LIST_TEXTS.noResultsTitle, onReset: v.reset },
            onRetry: v.refresh,
          }}
        />
        <Pager total={v.total} page={v.state.page} pageSize={v.pageSize} onPage={v.setPage} textId="pagerText" />
        <LiveAnnouncer text={v.announce} />
      </section>
      {flow.key === 'contact' && <ContactFormModal returnFocus={flow.returnFocus} onClose={flow.close} onSaved={flow.close} />}
    </div>
  );
}
