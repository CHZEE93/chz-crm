/**
 * 견적 목록 (`/quotes`, V6-FE-a) — FE-03c 목록 뷰. 영역 이름 `quotation-list`.
 * 조건(상태·담당자·검색어·정렬·페이지, 그리고 URL로 들어오는 고객사·영업기회)은 URL이 단일 원천이다. 행 클릭 = 견적 문서 화면.
 * **신규 견적 버튼은 없다** — 견적은 영업기회에서 만든다(screen-spec §5 `＋ 견적 작성`). 목록의 빈 화면은 그 안내를 한 줄 적는다.
 */
import { useMemo } from 'react';
import { useCompanySettings } from '../auth/UserContext';
import { DataGrid } from '../list/DataGrid';
import { DropFilter, FilterBar, ListHead, Pager, RefreshButton, SearchInput } from '../list/ListParts';
import { useListView } from '../list/useListView';
import { OwnerFilter } from '../opportunity/OpportunityFilters';
import { LiveAnnouncer } from '../ui/states';
import { useApi } from './api';
import { STATUS_OPTIONS, quotationColumns, quotationList } from './lists';

export const QUOTATION_LIST_TEXTS = { loadingText: '견적을 불러오는 중입니다.', emptyTitle: '작성된 견적이 없습니다.', noResultsTitle: '조건에 맞는 견적이 없습니다.' };

export function QuotationListPage() {
  const api = useApi();
  const timezone = useCompanySettings()?.timezone;
  const v = useListView(quotationList, api, QUOTATION_LIST_TEXTS);
  const columns = useMemo(() => quotationColumns(timezone), [timezone]);
  const { account, opportunity } = v.state.filters;

  return (
    <div className="c-page c-fill">
      <section className="p-card c-gridcard" aria-labelledby="pgTitle">
        <ListHead title="견적" titleId="pgTitle" count={v.total} busy={v.status === 'refetching'} />
        <FilterBar>
          <SearchInput value={v.state.q} onCommit={v.setQ} label="견적 검색" placeholder="견적 번호로 검색" />
          <DropFilter name="status" label="상태" options={STATUS_OPTIONS} value={v.state.filters.status} onChange={(x) => v.setFilter('status', x)} />
          <OwnerFilter value={v.state.filters.owner} onChange={(x) => v.setFilter('owner', x)} />
          {account && (
            <button className="p-chip line c-clearchip" type="button" onClick={() => v.setFilter('account', '')} data-filter="account" title="고객사 조건 해제">
              고객사 조건 적용 중 ✕
            </button>
          )}
          {opportunity && (
            <button className="p-chip line c-clearchip" type="button" onClick={() => v.setFilter('opportunity', '')} data-filter="opportunity" title="영업기회 조건 해제">
              영업기회 조건 적용 중 ✕
            </button>
          )}
          <span className="c-spacer" />
          <RefreshButton onRefresh={v.refresh} />
        </FilterBar>
        <DataGrid
          region="quotation-list"
          labelledBy="pgTitle"
          describedBy="pagerText"
          columns={columns}
          rows={v.items}
          getRowId={quotationList.getId}
          rowTarget={v.rowTarget}
          onRowOpen={v.onRowOpen}
          sort={v.state.sort}
          onSortChange={v.setSort}
          status={v.status}
          error={v.error}
          selectedId={v.selectedId}
          containerRef={v.containerRef}
          views={{
            loadingText: QUOTATION_LIST_TEXTS.loadingText,
            empty: { title: QUOTATION_LIST_TEXTS.emptyTitle, hint: '견적은 영업기회 화면에서 작성합니다.' },
            noResults: { title: QUOTATION_LIST_TEXTS.noResultsTitle, onReset: v.reset },
            onRetry: v.refresh,
          }}
        />
        <Pager total={v.total} page={v.state.page} pageSize={v.pageSize} onPage={v.setPage} textId="pagerText" />
        <LiveAnnouncer text={v.announce} />
      </section>
    </div>
  );
}
