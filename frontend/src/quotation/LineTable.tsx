/**
 * 견적 품목 표의 읽기 쪽 조각 (V6-FE-a): 읽기 전용 표 · 합계 박스 · 폭 판정.
 * 편집 표는 `LineEditor.tsx`. 두 표는 같은 열 구성(순번 · 품목+설명 · 단위 · 수량 · 단가 · 할인 · 세율 · 공급가액 · 세액 · 합계)과 같은 CSS(`c-qlines`)를 쓴다.
 * 금액은 서버 값(저장된 행의 `lineNet` 등 또는 계산 응답)을 보일 뿐 화면에서 계산하지 않는다. 표시 서식(천 단위·통화 자릿수·끝 0 정리)만 한다.
 */
import { useSyncExternalStore, type ReactNode } from 'react';
import { DASH, formatDecimal, formatMoney } from '../api/decimal';
import type { QuotationLineOut } from './api';
import { trimZeros } from './lineLogic';
import type { Totals } from './useLineCalc';

/** 견적 품목 편집이 되는 가장 좁은 화면 폭(screen-spec §11) */
export const WIDE_QUERY = '(min-width: 1100px)';

function subscribe(cb: () => void) {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  const mq = window.matchMedia(WIDE_QUERY);
  mq.addEventListener?.('change', cb);
  return () => mq.removeEventListener?.('change', cb);
}
const snapshot = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(WIDE_QUERY).matches : true);

/** 폭이 1100 이상인가 — 품목 표 편집 가능 폭. matchMedia가 없으면 넓은 것으로 본다 */
export function useWide(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => true);
}

export const money = (v: string | null | undefined, currency: string) => (v === null || v === undefined ? DASH : formatMoney(v, currency));
/** 수량·단가·율 표시: 끝 0 정리 + 천 단위 */
export const plain = (v: string | null | undefined) => (v === null || v === undefined || v === '' ? DASH : formatDecimal(trimZeros(v)));

export function CurrencyUnit({ currency }: { currency: string }) {
  return <>{currency === 'KRW' ? '원' : currency}</>;
}

/** 품목 열 경고 — 비활성·판매 불가(색 + 글자 + 아이콘) */
export function ProductWarning({ isActive, isSellable }: { isActive: boolean; isSellable: boolean }) {
  if (isActive && isSellable) return null;
  return (
    <span className="c-qwarn" data-slot="product-warning">
      <span aria-hidden="true">⚠ </span>
      {!isActive ? '비활성 품목' : '판매 불가 품목'}
    </span>
  );
}

export function TypeMark({ type }: { type: 'GOODS' | 'SERVICE' }) {
  // 색이 아닌 모양으로 구분: 품목 ▫ / 서비스 ◇ (screen-spec §7.1)
  return (
    <span className="c-qtype" data-type={type} title={type === 'GOODS' ? '품목' : '서비스'} role="img" aria-label={type === 'GOODS' ? '품목' : '서비스'} />
  );
}

export const LINE_HEADERS: { id: string; label: string; num?: boolean }[] = [
  { id: 'no', label: '순번' },
  { id: 'product', label: '품목' },
  { id: 'uom', label: '단위' },
  { id: 'quantity', label: '수량', num: true },
  { id: 'unitPrice', label: '단가', num: true },
  { id: 'discountRate', label: '할인(%)', num: true },
  { id: 'taxRate', label: '세율(%)', num: true },
  { id: 'lineNet', label: '공급가액', num: true },
  { id: 'lineTax', label: '세액', num: true },
  { id: 'lineTotal', label: '합계', num: true },
];

export function LineHead({ trailing }: { trailing?: ReactNode }) {
  return (
    <thead>
      <tr>
        {LINE_HEADERS.map((h) => (
          <th key={h.id} scope="col" className={h.num ? 'c-qnum' : undefined} data-col={h.id}>
            {h.label}
          </th>
        ))}
        {trailing}
      </tr>
    </thead>
  );
}

/** 읽기 전용 표 — 저장된 개정의 행(스냅샷 값 + 지금 카탈로그 상태 표시) */
export function LinesReadOnly({ lines, currency }: { lines: readonly QuotationLineOut[]; currency: string }) {
  return (
    <div className="c-qlines-wrap c-qlines-ro">
      <table className="c-qlines" data-slot="lines-readonly">
        <caption className="c-sr">견적 품목(읽기 전용)</caption>
        <LineHead />
        <tbody>
          {lines.length === 0 && (
            <tr>
              <td colSpan={LINE_HEADERS.length} className="c-qempty">
                품목이 없습니다.
              </td>
            </tr>
          )}
          {lines.map((l) => (
            <tr key={l.id} data-line-id={l.id}>
              <td>{l.lineNo}</td>
              <td className="c-qprodcell">
                <TypeMark type={l.product.type} /> <span className="c-qcode">{l.productCode}</span> {l.productName}
                <ProductWarning isActive={l.product.isActive} isSellable={l.product.isSellable} />
                {l.description && <span className="p-hint c-qdesc">{l.description}</span>}
              </td>
              <td>{l.uomCode}</td>
              <td className="c-qnum">{plain(l.quantity)}</td>
              <td className="c-qnum">{plain(l.unitPrice)}</td>
              <td className="c-qnum">{plain(l.discountRate)}</td>
              <td className="c-qnum">{plain(l.taxRate)}</td>
              <td className="c-qnum c-qstrong">{money(l.lineNet, currency)}</td>
              <td className="c-qnum">{money(l.lineTax, currency)}</td>
              <td className="c-qnum">{money(l.lineTotal, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 합계 박스 — 공급가액 · 세액 · 합계(서버 값). 계산 중·오류·실패는 이 아래에 한 줄로 */
export function TotalsBox({
  currency,
  totals,
  phase,
  errors,
  failure,
}: {
  currency: string;
  totals: Totals;
  phase: 'idle' | 'pending' | 'done' | 'failed';
  errors?: readonly string[];
  failure?: ReactNode;
}) {
  const rows: { id: string; label: string; value: string | null; strong?: boolean }[] = [
    { id: 'subtotal', label: '공급가액', value: totals.subtotal },
    { id: 'taxTotal', label: '세액', value: totals.taxTotal },
    { id: 'grandTotal', label: '합계', value: totals.grandTotal, strong: true },
  ];
  const stale = phase === 'pending' || phase === 'failed';
  return (
    <div className="c-qtotals-wrap" data-slot="quotation-totals" data-phase={phase}>
      <dl className={`c-qtotals${stale ? ' c-stale' : ''}`} aria-label="합계">
        {rows.map((r) => (
          <div key={r.id} data-total={r.id}>
            <dt>{r.label}</dt>
            <dd className={r.strong ? 'c-qstrong' : undefined}>
              {money(r.value, currency)}
              {r.value !== null && (
                <>
                  {' '}
                  <CurrencyUnit currency={currency} />
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {phase === 'pending' && (
        <p className="p-hint c-qcalc" role="status" data-slot="calc-status">
          <span className="c-spin" aria-hidden="true" /> 계산 중…
        </p>
      )}
      {failure}
      {errors && errors.length > 0 && (
        <ul className="c-qerrs" data-slot="totals-errors">
          {errors.map((m, i) => (
            <li key={i} className="p-hint err">
              {m}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
