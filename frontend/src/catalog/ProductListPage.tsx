/**
 * 상품 목록 (V5-FE) — FE-03c 목록 뷰. `/products`, 영역 이름 `product-list`.
 * 조건(활성 여부·유형·검색어·정렬·페이지)은 URL이 단일 원천이다. 행 클릭 = 상세 페이지.
 * 주 버튼 `＋ 신규 상품`은 `catalog.manage`가 있을 때만(목록 항목에는 availableActions가 없어 권한으로 판단). 등록 모달 → 성공 시 상세로 이동 + 토스트.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { api as defaultApi, type ApiClient } from '../api';
import { useCurrentUser } from '../auth/UserContext';
import { PERM, canAny } from '../auth/user';
import { useModalFlow } from '../forms';
import { useToast } from '../ui/toast';
import { ProductFormModal } from './ProductForm';
import type { GridColumn } from '../list/DataGrid';
import { DataGrid } from '../list/DataGrid';
import { DropFilter, FilterBar, ListHead, Pager, RefreshButton, SearchInput, SegmentFilter } from '../list/ListParts';
import { useListView } from '../list/useListView';
import { formatDecimal } from '../api/decimal';
import { LiveAnnouncer } from '../ui/states';
import { ACTIVE_OPTIONS, PRODUCT_RESOURCE, SOURCE_LABEL, TYPE_LABEL, TYPE_OPTIONS, productList, type Product } from './products';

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
  const user = useCurrentUser();
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const flow = useModalFlow<'create'>();
  const canCreate = canAny(user, [PERM.catalogManage]);
  return (
    <div className="c-page c-fill">
      <section className="p-card c-gridcard" aria-labelledby="pgTitle">
        <ListHead title="상품" titleId="pgTitle" count={v.total} busy={v.status === 'refetching'}
          primary={
            canCreate ? (
              <button className="p-btn primary" type="button" onClick={() => flow.open('create')} data-action="new-product" data-focus-key="new-product">
                ＋ 신규 상품
              </button>
            ) : undefined
          }
        />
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
            empty: { title: TEXTS.emptyTitle, hint: canCreate ? '상단의 신규 상품 버튼으로 등록해보세요.' : '상품이 등록되면 이 목록에 나타납니다.' },
            noResults: { title: TEXTS.noResultsTitle, onReset: v.reset },
            onRetry: v.refresh,
          }}
        />
        <Pager total={v.total} page={v.state.page} pageSize={v.pageSize} onPage={v.setPage} textId="pagerText" />
        <LiveAnnouncer text={v.announce} />
      </section>
      {flow.key === 'create' && (
        <ProductFormModal
          mode="create"
          api={api}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onSaved={(saved) => {
            void qc.invalidateQueries({ queryKey: [PRODUCT_RESOURCE] });
            flow.close();
            toast(`'${saved.name}' 상품을 등록했습니다.`);
            void navigate(productList.detailPath(saved.id));
          }}
        />
      )}
    </div>
  );
}
