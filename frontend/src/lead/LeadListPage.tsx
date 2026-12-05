/**
 * Lead 목록 화면 (`/leads`, screen-spec §3, V2-FE) — FE-03c 목록 뷰 공통 컴포넌트 조립.
 *
 *   머리   `Lead N건` · 주 버튼 `＋ 신규 Lead`(lead.create 권한이 있을 때)
 *   필터   `상태 ⌄`(진행 중 기본 · 신규·접촉중·적격·전환·부적격·전체) · `소유자 ⌄` · `출처 ⌄` · 검색(회사명·담당자 이름·이메일) · 정렬(회사·등록일·수정일) · 페이지
 *   조건   전부 URL(`?status=…&owner=…&source=…&q=…&sort=…&page=…`) — 상세에 다녀와도 복원
 * 행 클릭 = 상세 페이지(신규는 회사 이름 뒤 빨간 점). 상태 영역 이름: `lead-list`(검색 결과 없음·빈 화면·오류·로딩).
 */
import { useMemo } from 'react';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { PERM } from '../auth/user';
import { useModalFlow } from '../forms';
import { DataGrid } from '../list/DataGrid';
import { DropFilter, FilterBar, ListHead, Pager, RefreshButton, SearchInput } from '../list/ListParts';
import { useListView } from '../list/useListView';
import { LiveAnnouncer } from '../ui/states';
import { LeadFilters } from './LeadFilters';
import { LeadFormModal } from './LeadForm';
import { useApi } from './api';
import { LEAD_STATUS_FILTER, leadColumns, leadList } from './lists';

export const LEAD_LIST_TEXTS = { loadingText: 'Lead를 불러오는 중입니다.', emptyTitle: '등록된 Lead가 없습니다.', noResultsTitle: '조건에 맞는 Lead가 없습니다.' };

export function LeadListPage() {
  const api = useApi();
  const user = useCurrentUser();
  const timezone = useCompanySettings()?.timezone;
  const v = useListView(leadList, api, LEAD_LIST_TEXTS);
  const columns = useMemo(() => leadColumns(timezone), [timezone]);
  const canCreate = user.permissions.includes(PERM.leadCreate);
  const flow = useModalFlow<'new'>();

  return (
    <div className="c-page c-fill">
      <section className="p-card c-gridcard" aria-labelledby="pgTitle">
        <ListHead
          title="Lead"
          titleId="pgTitle"
          count={v.total}
          busy={v.status === 'refetching'}
          primary={
            canCreate ? (
              <button className="p-btn primary" type="button" onClick={() => flow.open('new')} data-action="new-lead" data-focus-key="new-lead">
                ＋ 신규 Lead
              </button>
            ) : undefined
          }
        />
        <FilterBar>
          <DropFilter name="status" label="상태" options={LEAD_STATUS_FILTER} value={v.state.filters.status} onChange={(x) => v.setFilter('status', x)} />
          <LeadFilters owner={v.state.filters.owner} source={v.state.filters.source} onOwner={(x) => v.setFilter('owner', x)} onSource={(x) => v.setFilter('source', x)} />
          <SearchInput value={v.state.q} onCommit={v.setQ} label="Lead 검색" placeholder="회사명, 담당자 이름, 이메일로 검색" />
          <span className="c-spacer" />
          <RefreshButton onRefresh={v.refresh} />
        </FilterBar>
        <DataGrid
          region="lead-list"
          labelledBy="pgTitle"
          describedBy="pagerText"
          columns={columns}
          rows={v.items}
          getRowId={leadList.getId}
          rowTarget={v.rowTarget}
          onRowOpen={v.onRowOpen}
          sort={v.state.sort}
          onSortChange={v.setSort}
          status={v.status}
          error={v.error}
          selectedId={v.selectedId}
          containerRef={v.containerRef}
          views={{
            loadingText: LEAD_LIST_TEXTS.loadingText,
            empty: { title: LEAD_LIST_TEXTS.emptyTitle, hint: canCreate ? '상단의 신규 Lead 버튼으로 등록해보세요.' : undefined },
            noResults: {
              title: LEAD_LIST_TEXTS.noResultsTitle,
              onReset: v.reset,
              cta: canCreate ? (
                <div className="c-cta-bar">
                  <span className="p-hint">찾는 Lead가 없나요?</span>
                  <span className="c-spacer" />
                  <button className="p-btn outline" type="button" onClick={() => flow.open('new')} data-focus-key="new-lead-cta">
                    ＋ 신규 Lead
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
      {flow.key === 'new' && <LeadFormModal returnFocus={flow.returnFocus} onClose={flow.close} onSaved={flow.close} />}
    </div>
  );
}
