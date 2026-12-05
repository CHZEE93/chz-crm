/**
 * 상품 등록·수정 모달 폼 (V5-FE, 선택지 연결 V5-FE-b). 한 컴포넌트가 두 모드를 낸다 — 필드·필수·422 매핑·412 처리는 같다.
 *
 *   edit    PATCH(If-Match = 상세 version). 바꾼 필드만 보낸다. 계약 `ProductPatchIn`이 `uomId`·`defaultTaxRateId`를 받으므로
 *           판매 단위·기본 세율을 선택할 수 있다(기본 세율은 `없음`으로 비울 수 있다 = null).
 *           ERP가 원본(masterSource=ERP)이면 코드·명칭·유형·판매 단위·기준가가 잠긴다(서버 ERP_OWNED_FIELDS) — 판매 단위는 읽기 전용 표시,
 *           기본 세율·판매 가능은 바꿀 수 있다.
 *   create  POST(새 멱등 키). 판매 단위*(이름 + 코드)·기본 세율 선택지는 조회 API(`lookups/units-of-measure`·`tax-rates`)에서 받고,
 *           세율의 기본값은 `isDefault`인 세율이다(사용자가 이미 고른 값은 덮지 않는다). 조회 실패 시 선택 칸에 오류와 `다시 시도`, 다른 입력은 유지.
 *
 * 상품 코드 중복은 서버가 422 `VALIDATION_ERROR` + `errors[{field:'code', code:'INVALID_VALUE', message:'이미 사용 중인 상품 코드입니다.'}]`로
 * 준다 — 서버 문구 그대로 코드 입력 아래에 표시된다(필드 이름 `code`).
 */
import { useEffect, useRef } from 'react';
import type { ApiClient } from '../api/client';
import type { ProductCreateIn, ProductPatchIn } from '../api/generated';
import { CheckboxField, DecimalField, ModalForm, SegmentField, TextField, useAppForm, useFormScope, type Option } from '../forms';
import { LookupSelect } from '../lookups';
import { taxRateLabel, taxRateOption, uomOption, useTaxRates, useUnitsOfMeasure } from '../lookups/catalog';
import type { FocusTarget } from '../ui/focus';
import { ERP_LOCK_REASON, TYPE_LABEL, erpLocked, prepareCreateProduct, preparePatchProduct, type Product, type ProductType } from './products';

interface Values {
  code: string;
  name: string;
  type: ProductType;
  basePrice: string;
  isSellable: boolean;
  uomId: string;
  defaultTaxRateId: string;
}

const TYPE_CHOICES: readonly Option[] = [
  { value: 'GOODS', label: TYPE_LABEL.GOODS },
  { value: 'SERVICE', label: TYPE_LABEL.SERVICE },
];

type Props = {
  api: ApiClient;
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  /** 저장 성공 — 호출부가 토스트·재조회·모달 닫기를 한다 */
  onSaved: (saved: Product) => void;
} & (
  | { mode: 'edit'; product: Product; /** 412 `최신 내용 불러오기` — 최신 상품을 돌려준다 */ reload: () => Promise<Product | undefined> }
  | { mode: 'create' }
);

export function ProductFormModal(props: Props) {
  const { api, onClose, returnFocus, onSaved } = props;
  const edit = props.mode === 'edit';
  const product = edit ? props.product : null;
  // prepare는 매번 최신 버전(If-Match)을 읽어야 한다 — 412 뒤 최신 내용을 불러오면 이 ref가 새 상품을 가리킨다
  const latest = useRef<Product | null>(product);
  const locked = product ? erpLocked(product) : false;

  const form = useAppForm<Values, Product>({
    defaultValues: {
      code: product?.code ?? '',
      name: product?.name ?? '',
      type: product?.type ?? 'GOODS',
      basePrice: product?.basePrice ?? '',
      isSellable: product?.isSellable ?? true,
      uomId: product?.uomId ?? '',
      defaultTaxRateId: product?.defaultTaxRateId ?? '',
    },
    prepare: (v) => {
      if (props.mode === 'edit') {
        const cur = latest.current!;
        const body: ProductPatchIn = {};
        if (!erpLocked(cur)) {
          if (v.code.trim() !== cur.code) body.code = v.code.trim();
          if (v.name.trim() !== cur.name) body.name = v.name.trim();
          if (v.type !== cur.type) body.type = v.type;
          if (v.basePrice !== cur.basePrice) body.basePrice = v.basePrice;
          if (v.uomId !== cur.uomId) body.uomId = v.uomId;
        }
        if (v.defaultTaxRateId !== (cur.defaultTaxRateId ?? '')) body.defaultTaxRateId = v.defaultTaxRateId || null;
        if (v.isSellable !== cur.isSellable) body.isSellable = v.isSellable;
        return preparePatchProduct(api, cur, body);
      }
      const body: ProductCreateIn = {
        code: v.code.trim(),
        name: v.name.trim(),
        type: v.type,
        uomId: v.uomId,
        basePrice: v.basePrice,
        isSellable: v.isSellable,
        ...(v.defaultTaxRateId ? { defaultTaxRateId: v.defaultTaxRateId } : {}),
      };
      return prepareCreateProduct(api, body);
    },
    onSuccess: (res) => onSaved(res.data),
    onReload: async () => {
      if (props.mode !== 'edit') return;
      const fresh = await props.reload();
      if (fresh) latest.current = fresh;
    },
  });

  // 판매 단위는 필수 — 선택지가 하나도 없으면 선택 칸이 안내로 바뀌어 필수 검사가 닿지 않으므로 여기서 저장을 막는다(같은 조회 캐시를 공유)
  const units = useUnitsOfMeasure(api);
  const noUnits = !edit && units.isSuccess && units.data.length === 0;
  const title = edit ? '상품을 수정합니다.' : '상품을 등록합니다.';
  return (
    <ModalForm
      form={form}
      title={title}
      submitLabel="저장"
      pendingLabel="저장 중…"
      onClose={onClose}
      returnFocus={returnFocus}
      blockedReason={noUnits ? '판매 단위가 없어 저장할 수 없습니다.' : edit && !form.dirty ? '변경한 내용이 없습니다.' : null}
      intro={locked ? <span className="p-hint">{ERP_LOCK_REASON}</span> : undefined}
    >
      <TextField name="code" label="코드" required maxLength={50} disabled={locked} autoFocus hint="기업 안에서 겹치지 않는 값입니다." />
      <TextField name="name" label="명칭" required maxLength={200} disabled={locked} />
      <SegmentField name="type" label="유형" required options={TYPE_CHOICES} disabled={locked} />
      {locked && product ? (
        <ReadOnly label="판매 단위" value={`${product.uomName} (${product.uomCode})`} hint="ERP가 원본이라 바꿀 수 없습니다." />
      ) : (
        <UomSelect api={api} current={product} />
      )}
      <TaxSelect api={api} current={product} fillDefault={!edit} />
      <DecimalField name="basePrice" label="기준가" required scale={4} disabled={locked} />
      <CheckboxField name="isSellable" label="판매 가능(새 견적 행에서 선택할 수 있음)" />
    </ModalForm>
  );
}

/** 판매 단위 선택(필수) — 조회 실패 시 오류 + 다시 시도, 수정에서 현재 값이 목록에 없어도 값을 남긴다 */
function UomSelect({ api, current }: { api: ApiClient; current: Product | null }) {
  const q = useUnitsOfMeasure(api);
  return (
    <LookupSelect
      name="uomId"
      label="판매 단위"
      region="product-uom"
      query={q}
      toOption={uomOption}
      noun="판매 단위 목록"
      required
      emptyText="등록된 판매 단위가 없어 상품을 등록할 수 없습니다. 기준 정보를 확인해주세요."
      placeholder="선택해주세요"
      currentLabel={current ? `${current.uomName} (${current.uomCode})` : undefined}
    />
  );
}

/** 기본 세율 선택(선택 사항, `없음` = 비움). 등록에서는 세율 목록이 도착했을 때 `isDefault` 세율을 한 번 채운다 */
function TaxSelect({ api, current, fillDefault }: { api: ApiClient; current: Product | null; fillDefault: boolean }) {
  const q = useTaxRates(api);
  const { methods } = useFormScope();
  const filled = useRef(false);
  useEffect(() => {
    if (!fillDefault || filled.current || !q.data) return;
    filled.current = true;
    const def = q.data.find((t) => t.isDefault);
    if (def && !methods.getValues('defaultTaxRateId')) methods.setValue('defaultTaxRateId', def.id, { shouldDirty: false });
  }, [fillDefault, q.data, methods]);
  return (
    <LookupSelect
      name="defaultTaxRateId"
      label="기본 세율"
      region="product-tax-rate"
      query={q}
      toOption={taxRateOption}
      noun="세율 목록"
      placeholder="없음"
      currentLabel={current?.defaultTaxRate ? taxRateLabel({ code: current.defaultTaxRateCode ?? '', rate: current.defaultTaxRate }) : undefined}
    />
  );
}

/** 이 화면에서 바꿀 수 없는 값 — 라벨 + 값(입력 칸이 아니다) */
function ReadOnly({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="p-field" data-readonly-field={label}>
      <span className="p-label">{label}</span>
      <div>{value}</div>
      <span className="p-hint">{hint}</span>
    </div>
  );
}
