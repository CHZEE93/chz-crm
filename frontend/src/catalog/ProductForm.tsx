/**
 * 상품 등록·수정 모달 폼 (V5-FE). 한 컴포넌트가 두 모드를 낸다 — 필드·필수·422 매핑·412 처리는 같다.
 *
 *   edit    PATCH(If-Match = 상세 version). 바꾼 필드만 보낸다. 판매 단위·기본 세율은 **읽기 전용 표시**(PATCH에 보내지 않는다).
 *           ERP가 원본(masterSource=ERP)이면 코드·명칭·유형·기준가도 잠긴다(서버 ERP_OWNED_FIELDS) — 판매 가능만 바꾼다.
 *   create  POST(새 멱등 키). 판매 단위·기본 세율 선택지는 **선택지 공급(`choices`)**으로만 받는다. 계약에 단위·세율 조회 API가
 *           없어(경로가 /products뿐) 화면은 지금 이 모드를 열지 않는다 — 조회 API가 계약에 생기면 `choices`를 연결한다.
 *
 * 상품 코드 중복은 서버가 422 `VALIDATION_ERROR` + `errors[{field:'code', code:'INVALID_VALUE', message:'이미 사용 중인 상품 코드입니다.'}]`로
 * 준다 — 서버 문구 그대로 코드 입력 아래에 표시된다(필드 이름 `code`).
 */
import { useRef } from 'react';
import type { ApiClient } from '../api/client';
import type { ProductCreateIn, ProductPatchIn } from '../api/generated';
import { formatDecimal } from '../api/decimal';
import { CheckboxField, DecimalField, ModalForm, SegmentField, SelectField, TextField, useAppForm, type Option } from '../forms';
import type { FocusTarget } from '../ui/focus';
import { ERP_LOCK_REASON, TYPE_LABEL, erpLocked, prepareCreateProduct, preparePatchProduct, type Product, type ProductType } from './products';

export interface ProductChoices {
  uoms: readonly Option[];
  taxRates: readonly Option[];
}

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
  | { mode: 'create'; choices: ProductChoices }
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
      uomId: '',
      defaultTaxRateId: '',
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
        }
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

  const title = edit ? '상품을 수정합니다.' : '상품을 등록합니다.';
  return (
    <ModalForm
      form={form}
      title={title}
      submitLabel="저장"
      pendingLabel="저장 중…"
      onClose={onClose}
      returnFocus={returnFocus}
      blockedReason={edit && !form.dirty ? '변경한 내용이 없습니다.' : null}
      intro={locked ? <span className="p-hint">{ERP_LOCK_REASON}</span> : undefined}
    >
      <TextField name="code" label="코드" required maxLength={50} disabled={locked} autoFocus hint="기업 안에서 겹치지 않는 값입니다." />
      <TextField name="name" label="명칭" required maxLength={200} disabled={locked} />
      <SegmentField name="type" label="유형" required options={TYPE_CHOICES} disabled={locked} />
      {props.mode === 'create' ? (
        <>
          <SelectField name="uomId" label="판매 단위" required options={props.choices.uoms} placeholder="선택해주세요" />
          <SelectField name="defaultTaxRateId" label="기본 세율" options={props.choices.taxRates} placeholder="없음" />
        </>
      ) : (
        <>
          <ReadOnly label="판매 단위" value={`${props.product.uomName} (${props.product.uomCode})`} />
          <ReadOnly label="기본 세율" value={props.product.defaultTaxRate === null ? '없음' : `${props.product.defaultTaxRateCode ?? ''} ${formatDecimal(props.product.defaultTaxRate, { scale: 2 })}%`.trim()} />
        </>
      )}
      <DecimalField name="basePrice" label="기준가" required scale={4} disabled={locked} />
      <CheckboxField name="isSellable" label="판매 가능(새 견적 행에서 선택할 수 있음)" />
    </ModalForm>
  );
}

/** 이 화면에서 바꾸지 않는 값 — 라벨 + 값(입력 칸이 아니다) */
function ReadOnly({ label, value }: { label: string; value: string }) {
  return (
    <div className="p-field" data-readonly-field={label}>
      <span className="p-label">{label}</span>
      <div>{value}</div>
      <span className="p-hint">이 화면에서는 바꿀 수 없습니다.</span>
    </div>
  );
}
