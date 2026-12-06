/**
 * 견적 승인함 (`/quotes/approvals`, screen-spec §9.2, V6-FE-b) — 목록 뷰(영업 관리자).
 *
 * 목록 머리 `승인함 n건` / 전체 폭 표. 행을 누르면 **견적 화면**(§7)으로 간다 — 승인대기 견적의 헤더에 `승인`(주 버튼)·`반려`(사유*)가 있고(§7.2),
 * 자기 제출본이면 둘 다 비활성 + `본인이 제출한 견적은 승인·반려할 수 없습니다.`(서버 `SELF_DECISION_FORBIDDEN`). 승인·반려한 견적은 다음 조회에서 목록에서 빠진다.
 * 조건은 URL: `q`(견적번호) · `sort`(기본 오래 기다린 순 = `updatedAt` 오름차순) · `page`. 상태는 `PENDING_APPROVAL`로 고정이다. 영역 이름 `approval-list`.
 *
 * 열: 견적번호 | 개정 | 고객사 | 공급가액 | 합계. **명세의 `제출자`·`제출일` 열은 계약(`QuotationItem`)에 없어 뺐다** — 목록 항목에 제출자·제출 시각이 없다(개정 단건에만 있다).
 * 폭이 좁으면(720px 미만) 고객사 열을 숨긴다.
 */
import { formatMoney } from '../api/decimal';
import type { ListParams } from '../api/list';
import { useMemo } from 'react';
import { DataGrid, type GridColumn } from '../list/DataGrid';
import type { ListDefinition } from '../list/listDef';
import { FilterBar, ListHead, Pager, RefreshButton, SearchInput } from '../list/ListParts';
import { baseListParams, type ListStateDef } from '../list/listState';
import { useListView } from '../list/useListView';
import { LiveAnnouncer } from '../ui/states';
import { APPROVAL_STATUS, quotationHref, useApi, type QuotationItem } from './api';
import { StatusChip } from './RevisionHistory';

export const APPROVAL_LIST_PATH = '/quotes/approvals';
export const APPROVAL_TEXTS = {
  title: '승인함',
  loadingText: '승인함을 불러오는 중입니다.',
  emptyTitle: '승인 대기 중인 견적이 없습니다.',
  noResultsTitle: '조건에 맞는 견적이 없습니다.',
} as const;

export const approvalState: ListStateDef<never> = {
  filters: {} as never,
  // 계약 정렬 키: createdAt · expiresAt · latestGrandTotal · latestSubtotal · quoteNumber · updatedAt. 오래 기다린 것부터
  sort: { default: 'updatedAt', keys: ['updatedAt', 'quoteNumber', 'latestSubtotal', 'latestGrandTotal', 'expiresAt', 'createdAt'] },
};

export const approvalList: ListDefinition<QuotationItem, never> = {
  path: APPROVAL_LIST_PATH,
  resource: 'quotations',
  noun: '견적',
  state: approvalState,
  toParams: (s): ListParams => ({ ...baseListParams(approvalState, s), filters: { status: APPROVAL_STATUS } }),
  getId: (q) => q.id,
  getLabel: (q) => q.quoteNumber,
  detailPath: (id) => quotationHref(id),
};

/** 금액 열: 통화 자릿수만큼. KRW는 숫자만, 다른 통화는 뒤에 통화 코드(Decimal 문자열 그대로 — 계산하지 않는다) */
export function moneyCell(amount: string, currency: string): string {
  const t = formatMoney(amount, currency);
  return currency === 'KRW' ? t : `${t} ${currency}`;
}

export function approvalColumns(): GridColumn<QuotationItem>[] {
  return [
    {
      id: 'quoteNumber',
      header: '견적번호',
      sortable: true,
      cell: (q, ctx) => (
        <>
          {ctx.link(q.quoteNumber)}
          {/* 목록의 `status` 필터는 저장 상태다 — 유효기간이 지난 승인대기는 서버의 effectiveStatus(만료됨)를 칩으로 보인다(화면에서 판단하지 않는다) */}
          {q.effectiveStatus !== APPROVAL_STATUS && (
            <>
              {' '}
              <StatusChip status={q.effectiveStatus} />
            </>
          )}
        </>
      ),
    },
    { id: 'revision', header: '개정', cell: (q) => `개정 ${q.latestRevisionNo}` },
    {
      id: 'account',
      header: '고객사',
      hideSm: true,
      cell: (q) => q.account.name,
    },
    { id: 'latestSubtotal', header: '공급가액', align: 'num', sortable: true, descFirst: true, cell: (q) => moneyCell(q.latestSubtotal, q.currency) },
    { id: 'latestGrandTotal', header: '합계', align: 'num', sortable: true, descFirst: true, cell: (q) => moneyCell(q.latestGrandTotal, q.currency) },
  ];
}

export function ApprovalInboxPage() {
  const api = useApi();
  const v = useListView(approvalList, api, APPROVAL_TEXTS);
  const columns = useMemo(() => approvalColumns(), []);
  return (
    <div className="c-page c-fill">
      <section className="p-card c-gridcard" aria-labelledby="pgTitle">
        <ListHead title={APPROVAL_TEXTS.title} titleId="pgTitle" count={v.total} busy={v.status === 'refetching'} />
        <FilterBar>
          <SearchInput value={v.state.q} onCommit={v.setQ} label="승인함 검색" placeholder="견적번호로 검색" />
          <span className="c-spacer" />
          <RefreshButton onRefresh={v.refresh} />
        </FilterBar>
        <DataGrid
          region="approval-list"
          labelledBy="pgTitle"
          describedBy="pagerText"
          columns={columns}
          rows={v.items}
          getRowId={approvalList.getId}
          rowTarget={v.rowTarget}
          onRowOpen={v.onRowOpen}
          sort={v.state.sort}
          onSortChange={v.setSort}
          status={v.status}
          error={v.error}
          selectedId={v.selectedId}
          containerRef={v.containerRef}
          views={{
            loadingText: APPROVAL_TEXTS.loadingText,
            empty: { title: APPROVAL_TEXTS.emptyTitle },
            noResults: { title: APPROVAL_TEXTS.noResultsTitle, onReset: v.reset },
            onRetry: v.refresh,
          }}
        />
        <Pager total={v.total} page={v.state.page} pageSize={v.pageSize} onPage={v.setPage} textId="pagerText" />
        <LiveAnnouncer text={v.announce} />
      </section>
    </div>
  );
}
