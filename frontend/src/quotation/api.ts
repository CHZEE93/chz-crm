/**
 * 견적 도메인 API 함수 (V6-FE-a). 계약 원천: backend/openapi/openapi.json → src/api/generated (계약 커밋 64158ac).
 *
 *   GET   /quotations  ·  /quotations/{id}  ·  /quotations/{id}/revisions  ·  /quotations/{id}/revisions/{revNo}
 *   POST  /quotations(생성, 멱등 키 선택)  ·  POST /quotations/{id}/actions/revise(계보 version)
 *   PATCH /quotations/{id}/revisions/{revNo}(개정 version)  ·  PUT …/lines(개정 version, 행 목록 전체 교체)
 *   POST  /quotations/calculate — 저장 없는 계산. If-Match·멱등 키 없음, 항상 200 + errors[]
 *
 * **If-Match에 쓰는 version이 둘이다.** 계보 version(견적 단건·목록 항목, `revise`)과 개정 version(개정 단건, `PATCH`·`PUT lines`).
 * 둘을 섞어 보내지 못하도록 호출은 `LineageRef`·`RevisionRef`(서로 다른 `kind`)로만 받는다 — 단건을 그대로 넘기는 함수가 없다.
 * 금액·수량·단가·율은 Decimal 문자열 — 숫자로 바꾸지 않는다. 행 세율(`taxRate`)은 읽기 전용이라 요청에 넣지 않는다(보내면 422 TAX_RATE_READ_ONLY).
 */
import type { ApiClient, ApiResponse, Submission as PostSubmission, Versioned } from '../api/client';
import type {
  ProductItem,
  QuotationCalculateIn,
  QuotationCalculateOut,
  QuotationCreateIn,
  QuotationDetail,
  QuotationItem,
  QuotationLineIn,
  QuotationLineOut,
  QuotationLinesIn,
  QuotationRevisionDetail,
  QuotationRevisionPatchIn,
  QuotationRevisionSummary,
  ReviseIn,
} from '../api/generated';
import type { Submission } from '../forms/core';
import { prepareUpdate } from '../customer/api';

export type { QuotationCalculateOut, QuotationCreateIn, QuotationDetail, QuotationItem, QuotationLineIn, QuotationLineOut, QuotationLinesIn, QuotationRevisionDetail, QuotationRevisionPatchIn, QuotationRevisionSummary, ReviseIn };
export { useApi } from '../customer/api';

export const QUOTATION_RESOURCE = 'quotations';
export const QUOTATION_LIST_PATH = '/quotes';
export const MAX_LINES = 200;
/** 한도에 가까워졌다고 알리는 행 수 */
export const NEAR_LINE_LIMIT = 190;

export type QuotationStatus = QuotationItem['status'];

export const STATUS_LABEL: Record<QuotationStatus, string> = {
  DRAFT: '작성중',
  PENDING_APPROVAL: '승인대기',
  APPROVED: '승인됨',
  REJECTED: '반려됨',
  SENT: '발송됨',
  ACCEPTED: '수락됨',
  DECLINED: '거절됨',
  WITHDRAWN: '철회됨',
  EXPIRED: '만료됨',
};
export const STATUSES = Object.keys(STATUS_LABEL) as QuotationStatus[];

// ---------------------------------------------------------------- 두 가지 version

/** 계보(견적) version — `revise`의 If-Match. 견적 단건·목록 항목의 `version` */
export interface LineageRef extends Versioned {
  readonly kind: 'lineage';
  readonly id: string;
}
/** 개정 version — `PATCH`·`PUT lines`의 If-Match. 개정 단건의 `version` */
export interface RevisionRef extends Versioned {
  readonly kind: 'revision';
  readonly quotationId: string;
  readonly revisionNo: number;
}

export const lineageRef = (q: { id: string; version: number }): LineageRef => ({ kind: 'lineage', id: q.id, version: q.version });
export const revisionRef = (quotationId: string, r: { revisionNo: number; version: number }): RevisionRef => ({ kind: 'revision', quotationId, revisionNo: r.revisionNo, version: r.version });

// ---------------------------------------------------------------- 경로

export const quotationPath = (id: string) => `/${QUOTATION_RESOURCE}/${encodeURIComponent(id)}`;
const revisionApiPath = (id: string, revNo: number) => `${quotationPath(id)}/revisions/${revNo}`;

/** 화면 경로: `/quotes/:id` (+ `?rev=n` — 최신 개정이 아닌 개정을 열 때만) */
export function quotationHref(id: string, opts: { rev?: number | null; tab?: string } = {}): string {
  const sp = new URLSearchParams();
  if (opts.rev) sp.set('rev', String(opts.rev));
  if (opts.tab) sp.set('tab', opts.tab);
  const s = sp.toString();
  return `${QUOTATION_LIST_PATH}/${encodeURIComponent(id)}${s ? `?${s}` : ''}`;
}

// ---------------------------------------------------------------- 조회

export const quotationKeys = {
  all: [QUOTATION_RESOURCE] as const,
  detail: (id: string) => [QUOTATION_RESOURCE, 'detail', id] as const,
  revision: (id: string, revNo: number) => [QUOTATION_RESOURCE, 'detail', id, 'revisions', revNo] as const,
};

export function quotationQuery(api: ApiClient, id: string) {
  return {
    queryKey: quotationKeys.detail(id),
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<QuotationDetail>(quotationPath(id), { signal }),
  };
}

/** 최신이 아닌 개정 단건(ETag = 개정 version) */
export function revisionQuery(api: ApiClient, id: string, revNo: number) {
  return {
    queryKey: quotationKeys.revision(id, revNo),
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<QuotationRevisionDetail>(revisionApiPath(id, revNo), { signal }),
  };
}

/** 개정 요약 목록(`GET /quotations/{id}/revisions`) — 영업기회 상세의 견적 탭이 쓴다 */
export function revisionListQuery(api: ApiClient, id: string) {
  return {
    queryKey: [...quotationKeys.detail(id), 'revisions'] as const,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ currency: string; items: QuotationRevisionSummary[] }>(`${quotationPath(id)}/revisions`, { signal }),
  };
}

// ---------------------------------------------------------------- 변경

/** 생성 — If-Match 없음, 새 멱등 키. 201 + `Location` + `ETag`(계보 version) */
export function prepareCreateQuotation(api: ApiClient, body: QuotationCreateIn): PostSubmission<QuotationDetail> {
  return api.prepareCreate<QuotationDetail>(`/${QUOTATION_RESOURCE}`, body);
}

/** 개정 머리 수정(보낸 필드만). If-Match = 개정 version. 멱등 키는 보내지 않는다 */
export function prepareUpdateRevision(api: ApiClient, target: RevisionRef, body: QuotationRevisionPatchIn): Submission<QuotationRevisionDetail> {
  return prepareUpdate<QuotationRevisionDetail>(api, revisionApiPath(target.quotationId, target.revisionNo), target, body);
}

/**
 * 행 목록 전체 교체(`PUT …/lines`). If-Match = 개정 version. 멱등 키가 없는 요청이라 같은 키 재전송은 없다(`canResend` false) —
 * 응답을 못 받았으면 사용자가 다시 누르고, 이미 반영됐다면 서버가 412로 알려 준다.
 */
export function preparePutLines(api: ApiClient, target: RevisionRef, body: QuotationLinesIn): Submission<QuotationRevisionDetail> {
  const send = () => api.put<QuotationRevisionDetail>(`${revisionApiPath(target.quotationId, target.revisionNo)}/lines`, target, body);
  return { send, resend: send, canResend: false };
}

/** 개정 작성 — If-Match = **계보** version + 새 멱등 키. 응답은 최신 `QuotationDetail`(새 개정이 최신) */
export function prepareRevise(api: ApiClient, target: LineageRef, body: ReviseIn): PostSubmission<QuotationDetail> {
  return api.prepareAction<QuotationDetail>(`${quotationPath(target.id)}/actions/revise`, target, body);
}

/** 저장 없는 계산. 멱등 키·If-Match 없이(CSRF만) — 앞 요청은 `signal`로 취소한다 */
export function calculate(api: ApiClient, body: QuotationCalculateIn, signal?: AbortSignal): Promise<ApiResponse<QuotationCalculateOut>> {
  return api.post<QuotationCalculateOut>(`/${QUOTATION_RESOURCE}/calculate`, body, { signal });
}

// ---------------------------------------------------------------- 편집 행 ↔ 요청

/** 편집 중인 행 하나. 값은 모두 문자열(Decimal 포함) — 숫자로 바꾸지 않는다 */
export interface EditLine {
  /** 화면 안에서의 행 식별(저장된 행 = 행 id, 새 행 = `n-<번호>`) — 계산 결과를 행에 되돌릴 때 쓴다 */
  key: string;
  /** 저장된 행의 id(같은 품목이면 서버가 스냅샷을 유지한다). 새 행은 null */
  id: string | null;
  product: { value: string; label: string } | null;
  description: string;
  quantity: string;
  unitPrice: string;
  /** 빈 칸 = 0(요청에서 생략) */
  discountRate: string;
  /** 행의 품목 정보(읽기·표시용 — 저장 행은 스냅샷 + 지금 카탈로그 상태, 새 행은 고른 품목) */
  meta: LineMeta | null;
}

export interface LineMeta {
  productCode: string;
  productName: string;
  uomCode: string;
  type: 'GOODS' | 'SERVICE';
  isActive: boolean;
  isSellable: boolean;
  /** 지금 카탈로그 기준가 */
  basePrice: string;
  /** 서버가 채운 행 세율(저장된 행). 새 행은 계산 응답이 오면 채워진다 */
  taxRate: string | null;
}

/** 요청 행이 가질 수 있는 필드(`QuotationLineIn`) — 이 밖의 필드(금액 `lineNet`·`lineTax`·`lineTotal`, 세율 `taxRate` 등 응답 전용 값)는 서버가 `UNKNOWN_FIELD`·`TAX_RATE_READ_ONLY`로 거부한다 */
export const LINE_IN_FIELDS = ['id', 'productId', 'quantity', 'unitPrice', 'discountRate', 'description'] as const;

/**
 * 요청 행(`QuotationLineIn`) — **계산·저장(PUT lines)·생성(POST lines)이 모두 이 함수 한 곳에서 만든다**. 화면 상태 객체를 펼쳐 보내지 않고 필드를 하나씩 고른다.
 * **`taxRate`·금액은 어떤 경우에도 넣지 않는다**. 빈 할인율·빈 설명은 생략.
 */
export function toLineIn(l: EditLine): QuotationLineIn {
  return {
    ...(l.id ? { id: l.id } : {}),
    productId: l.product?.value ?? '',
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    ...(l.discountRate.trim() !== '' ? { discountRate: l.discountRate } : {}),
    ...(l.description.trim() !== '' ? { description: l.description.trim() } : {}),
  };
}

/** 서버 행 → 편집 행 */
export function editLineOf(l: QuotationLineOut): EditLine {
  return {
    key: l.id,
    id: l.id,
    product: { value: l.productId, label: `${l.productCode} ${l.productName}` },
    description: l.description ?? '',
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    discountRate: l.discountRate,
    meta: { productCode: l.productCode, productName: l.productName, uomCode: l.uomCode, type: l.product.type, isActive: l.product.isActive, isSellable: l.product.isSellable, basePrice: l.product.basePrice, taxRate: l.taxRate },
  };
}

/** 고른 품목(검색 결과)에서 행 메타 */
export function metaOfProduct(p: ProductItem): LineMeta {
  return { productCode: p.code, productName: p.name, uomCode: p.uomCode, type: p.type, isActive: p.isActive, isSellable: p.isSellable, basePrice: p.basePrice, taxRate: null };
}

/** 지금 카탈로그에서 고를 수 없는 품목(비활성 또는 판매 불가)인가 */
export const isUnsellable = (m: LineMeta | null) => !!m && (!m.isActive || !m.isSellable);

// ---------------------------------------------------------------- 품목 검색(새 행 추가)

/** 새 행으로 고를 수 있는 상품 — 활성이고 판매 가능한 것만(계약에 판매 가능 필터가 없어 응답에서 거른다) */
export async function searchSellableProducts(api: ApiClient, q: string, signal?: AbortSignal): Promise<ProductItem[]> {
  const res = await api.get<{ items: ProductItem[] }>('/products', { query: { q: q.trim() || undefined, isActive: true, pageSize: 50, sort: 'code' }, signal });
  return res.data.items.filter((p) => p.isSellable && p.isActive);
}
