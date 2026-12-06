/**
 * 견적 목록 정의·열·상태 칩 (V6-FE-a). 열·필터·정렬은 계약(`ListQuotations` query)이 지원하는 범위에서 만든다.
 *
 *   필터   상태(`status` = 최신 개정의 저장 상태) · 담당자(`ownerUserId`) · 고객사(`accountId`)·영업기회(`opportunityId`)는 URL 파라미터(`?account=<id>`·`?opportunity=<id>`)로 들어올 때만
 *   검색   `q` = 견적 번호(서버)
 *   정렬   quoteNumber · expiresAt · latestSubtotal · latestGrandTotal · updatedAt (createdAt도 허용되지만 열이 없다). 기본 `-updatedAt`
 *   상태 칩  `effectiveStatus`(서버가 만료 등 유효 상태를 계산해 준다 — 화면은 날짜를 다시 비교하지 않는다)
 * 필터의 `상태`는 저장 상태(`status`)이고 칩은 유효 상태(`effectiveStatus`)라, 만료된 발송 견적은 칩 `만료됨`인데 필터 `발송됨`에 걸릴 수 있다 — 계약 그대로(문서에 적는다).
 */
import { moneyText } from '../opportunity/lists';
import { DASH, dayIn } from '../customer/lists';
import type { GridColumn } from '../list/DataGrid';
import type { ListDefinition } from '../list/listDef';
import { baseListParams, type ListStateDef } from '../list/listState';
import type { SegmentOption } from '../list/ListParts';
import { QUOTATION_LIST_PATH, QUOTATION_RESOURCE, STATUSES, STATUS_LABEL, quotationHref, type QuotationItem, type QuotationStatus } from './api';

export type QuotationFilter = 'status' | 'owner' | 'account' | 'opportunity';

export const STATUS_OPTIONS: readonly SegmentOption[] = [{ value: '', label: '전체' }, ...STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))];

export const quotationListState: ListStateDef<QuotationFilter> = {
  filters: {
    status: { values: STATUS_OPTIONS.map((o) => o.value), default: '' },
    // 구성원·고객사·영업기회 id는 서버가 정한다 — 허용 목록을 못 박지 않고 URL에 그대로 둔다(`''` = 전체)
    owner: { values: null, default: '' },
    account: { values: null, default: '' },
    opportunity: { values: null, default: '' },
  },
  sort: { default: '-updatedAt', keys: ['quoteNumber', 'expiresAt', 'latestSubtotal', 'latestGrandTotal', 'updatedAt', 'createdAt'] },
};

export const quotationList: ListDefinition<QuotationItem, QuotationFilter> = {
  path: QUOTATION_LIST_PATH,
  resource: QUOTATION_RESOURCE,
  noun: '견적',
  state: quotationListState,
  toParams: (s) => ({
    ...baseListParams(quotationListState, s),
    filters: {
      ...(s.filters.status ? { status: s.filters.status } : {}),
      ...(s.filters.owner ? { ownerUserId: s.filters.owner } : {}),
      ...(s.filters.account ? { accountId: s.filters.account } : {}),
      ...(s.filters.opportunity ? { opportunityId: s.filters.opportunity } : {}),
    },
  }),
  getId: (q) => q.id,
  getLabel: (q) => q.quoteNumber,
  detailPath: (id) => quotationHref(id),
  describe: (s) => STATUS_OPTIONS.find((o) => o.value === s.filters.status)?.label ?? '',
};

// ---------------------------------------------------------------- 표시

const STATUS_CHIP: Record<QuotationStatus, string> = {
  DRAFT: 'p-chip line',
  PENDING_APPROVAL: 'p-chip info',
  APPROVED: 'p-chip check',
  SENT: 'p-chip info',
  ACCEPTED: 'p-chip success',
  REJECTED: 'p-chip request',
  DECLINED: 'p-chip fail',
  WITHDRAWN: 'p-chip gray',
  EXPIRED: 'p-chip gray',
};

/** 상태 칩 — 색만으로 구분하지 않는다(글자가 상태 이름) */
export function QuotationStatusChip({ status }: { status: QuotationStatus }) {
  return (
    <span className={STATUS_CHIP[status]} data-chip="status" data-status={status}>
      {STATUS_LABEL[status]}
    </span>
  );
}

/** 견적 금액(Decimal 문자열 그대로 + 통화 자릿수 표시). KRW는 숫자만, 다른 통화는 코드를 붙인다 */
export function amountText(amount: string | null | undefined, currency: string): string {
  return amount === null || amount === undefined ? DASH : moneyText({ amount, currency });
}

export function quotationColumns(timezone?: string): GridColumn<QuotationItem>[] {
  return [
    {
      id: 'quoteNumber',
      header: '견적 번호',
      sortable: true,
      width: 150,
      cell: (q, ctx) => (
        <>
          {ctx.link(q.quoteNumber)} <span className="p-hint">개정 {q.latestRevisionNo}</span>
        </>
      ),
    },
    { id: 'account', header: '고객사', cell: (q) => q.account.name },
    { id: 'opportunity', header: '영업기회', hideSm: true, cell: (q) => q.opportunity.name },
    { id: 'status', header: '상태', cell: (q) => <QuotationStatusChip status={q.effectiveStatus} /> },
    { id: 'expiresAt', header: '유효 기한', hideSm: true, sortable: true, cell: (q) => q.validUntil },
    { id: 'latestSubtotal', header: '공급가액', align: 'num', hideSm: true, sortable: true, descFirst: true, cell: (q) => amountText(q.latestSubtotal, q.currency) },
    { id: 'latestGrandTotal', header: '합계', align: 'num', sortable: true, descFirst: true, cell: (q) => amountText(q.latestGrandTotal, q.currency) },
    { id: 'owner', header: '담당', hideSm: true, cell: (q) => q.owner.name ?? DASH },
    { id: 'updatedAt', header: '수정일', hideSm: true, sortable: true, descFirst: true, cell: (q) => dayIn(q.updatedAt, timezone) },
  ];
}
