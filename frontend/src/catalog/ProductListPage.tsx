/**
 * 상품 목록 (V5-FE) — FE-03c 목록 뷰. `/products`, 영역 이름 `product-list`.
 * 조건(활성 여부·유형·검색어·정렬·페이지)은 URL이 단일 원천이다. 행 클릭 = 상세 페이지.
 * 주 버튼(신규 상품)은 없다 — 등록은 단위·세율 조회 API가 계약에 생긴 뒤 연결한다(docs/v5-fe-catalog.md §4).
 */
import { api as defaultApi, type ApiClient } from '../api';
import type { GridColumn } from '../list/DataGrid';
import { DataGrid } from '../list/DataGrid';
import { DropFilter, FilterBar, ListHead, Pager, RefreshButton, SearchInput, SegmentFilter } from '../list/ListParts';
import { useListView } from '../list/useListView';
import { formatDecimal } from '../api/decimal';
import { LiveAnnouncer } from '../ui/states';
import { ACTIVE_OPTIONS, SOURCE_LABEL, TYPE_LABEL, TYPE_OPTIONS, productList, type Product } from './products';

const TEXTS = { loadingText: '상품을 불러오는 중입니다.', emptyTitle: '등록된 상품이 없습니다.', noResultsTitle: '조건에 맞는 상품이 없습니다.' };

export const PRODUCT_COLUMNS: GridColumn<Product>[] = [
  { id: 'code', header: '코드', sortable: true, width: 140, cell: (p, ctx) => ctx.link(p.code) },
  {
    id: 'name',
    header: '명칭',
    sortable: true,
    cell: (p) => (
      <>
        {p.name}
        {!p.isActive && (
          <>
            {' '}
            <span className="p-chip gray">비활성</span>
          </>
        )}
      </>
    ),
  },
  { id: 'type', header: '유형', hideSm: true, cell: (p) => TYPE_LABEL[p.type] },
  { id: 'uom', header: '판매 단위', hideSm: true, cell: (p) => p.uomName },
  { id: 'basePrice', header: '기준가', align: 'num', sortable: true, descFirst: true, cell: (p) => formatDecimal(p.basePrice, { scale: 4 }) },
  { id: 'sellable', header: '판매 가능', hideSm: true, cell: (p) => (p.isSellable ? '가능' : '불가') },
  { id: 'masterSource', header: '원본', hideSm: true, cell: (p) => SOURCE_LABEL[p.masterSource] },
];

export function ProductListPage({ api = defaultApi }: { api?: ApiClient }) {
  const v = useListView(productList, api, TEXTS);
  return (
    <div className="c-page c-fill">
      <section className="p-card c-gridcard" aria-labelledby="pgTitle">
        <ListHead title="상품" titleId="pgTitle" count={v.total} busy={v.status === 'refetching'} />
        <FilterBar>
          <SearchInput value={v.state.q} onCommit={v.setQ} label="상품 검색" placeholder="코드 또는 명칭으로 검색" />
          <SegmentFilter name="active" label="활성 여부" options={ACTIVE_OPTIONS} value={v.state.filters.active} onChange={(x) => v.setFilter('active', x)} />
          <DropFilter name="type" label="유형" options={TYPE_OPTIONS} value={v.state.filters.type} onChange={(x) => v.setFilter('type', x)} />
          <span className="c-spacer" />
          <RefreshButton onRefresh={v.refresh} />
        </FilterBar>
        <DataGrid
          region="product-list"
          labelledBy="pgTitle"
          describedBy="pagerText"
          columns={PRODUCT_COLUMNS}
          rows={v.items}
          getRowId={productList.getId}
          rowTarget={v.rowTarget}
          onRowOpen={v.onRowOpen}
          sort={v.state.sort}
          onSortChange={v.setSort}
          status={v.status}
          error={v.error}
          selectedId={v.selectedId}
          containerRef={v.containerRef}
          views={{
            loadingText: TEXTS.loadingText,
            empty: { title: TEXTS.emptyTitle, hint: '상품이 등록되면 이 목록에 나타납니다.' },
            noResults: { title: TEXTS.noResultsTitle, onReset: v.reset },
            onRetry: v.refresh,
          }}
        />
        <Pager total={v.total} page={v.state.page} pageSize={v.pageSize} onPage={v.setPage} textId="pagerText" />
        <LiveAnnouncer text={v.announce} />
      </section>
    </div>
  );
}
