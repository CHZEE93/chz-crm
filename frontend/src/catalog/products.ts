/**
 * 상품 카탈로그 도메인 (V5-FE) — 계약: backend/openapi/openapi.json `/api/v1/products`.
 *
 * - 목록·단건·생성·수정(PATCH, If-Match)·행위(activate / deactivate, If-Match). 물리 삭제는 없다.
 * - 금액·세율은 Decimal **문자열**로 주고받는다(`basePrice` 응답 4자리 고정, 요청 4자리 이하).
 * - 계약: 목록 항목은 `ProductItem`(availableActions 없음), 단건·POST·PATCH·행위 응답은 `ProductOut`(availableActions 포함).
 *   화면의 행위 버튼은 아직 `productActions` 임시 계산을 쓴다 — availableActions로 바꾸는 일은 후속 V5-FE-b.
 */
import type { ApiClient, ApiResponse, Submission as PostSubmission } from '../api/client';
import type { Submission } from '../forms/core';
import type { ListParams } from '../api/list';
import type { ProductCreateIn, ProductItem, ProductOut, ProductPatchIn } from '../api/generated';
import type { AvailableAction } from '../detail/actions';
import type { ListDefinition } from '../list/listDef';
import { baseListParams, type ListStateDef } from '../list/listState';
import { PERM, canAny, type CurrentUser } from '../auth/user';

/** 목록 항목(availableActions 없음). 단건·생성·수정·행위 응답은 `ProductDetail`(= ProductOut, availableActions 포함). */
export type Product = ProductItem;
export type ProductDetail = ProductOut;
export type ProductType = Product['type'];

export const PRODUCT_RESOURCE = 'products';
export const PRODUCT_LIST_PATH = '/products';

export const TYPE_LABEL: Record<ProductType, string> = { GOODS: '품목', SERVICE: '서비스' };
export const SOURCE_LABEL: Record<Product['masterSource'], string> = { CRM: 'CRM', ERP: 'ERP' };

// ---------------------------------------------------------------- 목록 정의

export type ProductFilter = 'active' | 'type';

export const ACTIVE_OPTIONS = [
  { value: 'active', label: '활성' },
  { value: 'inactive', label: '비활성' },
  { value: 'all', label: '전체' },
] as const;
export const TYPE_OPTIONS = [
  { value: '', label: '전체' },
  { value: 'GOODS', label: '품목' },
  { value: 'SERVICE', label: '서비스' },
] as const;

export const productListState: ListStateDef<ProductFilter> = {
  filters: {
    active: { values: ACTIVE_OPTIONS.map((o) => o.value), default: 'active' },
    type: { values: TYPE_OPTIONS.map((o) => o.value), default: '' },
  },
  // 계약 정렬 키: code · name · basePrice · createdAt (기본 code)
  sort: { default: 'code', keys: ['code', 'name', 'basePrice'] },
};

export const productList: ListDefinition<Product, ProductFilter> = {
  path: PRODUCT_LIST_PATH,
  resource: PRODUCT_RESOURCE,
  noun: '상품',
  state: productListState,
  toParams: (s): ListParams => ({
    ...baseListParams(productListState, s),
    filters: {
      ...(s.filters.active === 'all' ? {} : { isActive: s.filters.active === 'active' }),
      ...(s.filters.type ? { type: s.filters.type } : {}),
    },
  }),
  getId: (p) => p.id,
  getLabel: (p) => `${p.code} ${p.name}`,
  detailPath: (id) => `${PRODUCT_LIST_PATH}/${encodeURIComponent(id)}`,
  describe: (s) => ACTIVE_OPTIONS.find((o) => o.value === s.filters.active)?.label ?? '',
};

// ---------------------------------------------------------------- 행위 계산 (계약에 availableActions 없음)

export const ERP_LOCK_REASON = 'ERP가 원본인 상품은 코드·명칭·유형·기준가를 CRM에서 바꿀 수 없습니다.';

/** ERP가 원본이면 코드·명칭·유형·단위·기준가는 잠긴다(서버 ERP_OWNED_FIELDS, ADR-015). 판매 가능만 CRM에서 바꾼다 */
export function erpLocked(p: Pick<Product, 'masterSource'>): boolean {
  return p.masterSource === 'ERP';
}

/**
 * 이 사용자에게 보일 행위(`availableActions` 형태). 계약에 단건 `availableActions`가 없어 isActive + 권한으로 계산한다.
 * - `catalog.manage`가 없으면 아무 행위도 없다(읽기 전용 역할에는 버튼을 그리지 않는다).
 * - 수정: 항상 가능(ERP 원본이면 일부 필드만 — 폼이 잠근다).
 * - 활성이면 `deactivate`, 비활성이면 `activate`.
 */
export function productActions(p: Pick<Product, 'isActive' | 'masterSource'>, user: Pick<CurrentUser, 'permissions'>): AvailableAction[] {
  if (!canAny(user, [PERM.catalogManage])) return [];
  return [
    { action: 'edit', enabled: true },
    p.isActive ? { action: 'deactivate', enabled: true } : { action: 'activate', enabled: true },
  ];
}

// ---------------------------------------------------------------- 호출

export function getProduct(api: ApiClient, id: string, signal?: AbortSignal): Promise<ApiResponse<ProductDetail>> {
  return api.get<ProductDetail>(`/${PRODUCT_RESOURCE}/${encodeURIComponent(id)}`, { signal });
}

export function prepareCreateProduct(api: ApiClient, body: ProductCreateIn): PostSubmission<ProductDetail> {
  return api.prepareCreate<ProductDetail>(`/${PRODUCT_RESOURCE}`, body);
}

/** 바꾼 필드만(PATCH). If-Match = 대상의 version */
export function patchProduct(api: ApiClient, target: Product, body: ProductPatchIn): Promise<ApiResponse<ProductDetail>> {
  return api.patch<ProductDetail>(`/${PRODUCT_RESOURCE}/${encodeURIComponent(target.id)}`, target, body);
}

export function prepareSetActive(api: ApiClient, target: Product, active: boolean): PostSubmission<ProductDetail> {
  return api.prepareAction<ProductDetail>(`/${PRODUCT_RESOURCE}/${encodeURIComponent(target.id)}/actions/${active ? 'activate' : 'deactivate'}`, target);
}

/**
 * PATCH를 폼의 `prepare`에 맞추는 보내기 한 번. 멱등 키가 없는 요청이라 같은 키 재전송은 없다(`canResend` 항상 false) —
 * 응답을 못 받았으면 사용자가 다시 누르고, 이미 반영됐다면 서버가 412로 알려 준다(최신 내용 불러오기).
 */
export function preparePatchProduct(api: ApiClient, target: Product, body: ProductPatchIn): Submission<ProductDetail> {
  const send = () => patchProduct(api, target, body);
  return { send, resend: send, canResend: false };
}
