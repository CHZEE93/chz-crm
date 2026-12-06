/**
 * 견적 품목 표의 읽기 쪽 조각 (screen-spec §7.1, 목업 `quotation.html`의 `c-items` 표): 읽기 전용 표 · 합계 박스 · 폭 판정 · 열 정의.
 * 편집 표는 `LineEditor.tsx`가 같은 열(`ItemsColgroup`·`ItemsHead`)과 같은 CSS를 쓴다.
 * 열: 종류 아이콘 | 코드 + 품목명 | 단위 | 수량 | 단가 | 할인% | 세율% | 공급가액 | 세액 (편집일 때만 행 조작). **행 합계 열은 명세 표에 없어 두지 않는다**(합계는 합계 박스).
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
/** 수량·단가·율 표시: 끝 0 정리 + 천 단위 (`10.0000` → `10`, `5200000.0000` → `5,200,000`, `0.00` → `0`) */
export const plain = (v: string | null | undefined) => (v === null || v === undefined || v === '' ? DASH : formatDecimal(trimZeros(v)));

export function CurrencyUnit({ currency }: { currency: string }) {
  return <>{currency === 'KRW' ? '원' : currency}</>;
}

/** 비활성·판매 불가 품목 표시(색 + 글자 + 아이콘) + 처리 안내 `대체하거나 제거해주세요.` */
export function ProductWarning({ isActive, isSellable }: { isActive: boolean; isSellable: boolean }) {
  if (isActive && isSellable) return null;
  return (
    <span className="c-item-tag c-qwarn" data-slot="product-warning">
      <span aria-hidden="true">⚠ </span>
      {!isActive ? '비활성 품목' : '판매 불가 품목'} · 대체하거나 제거해주세요.
    </span>
  );
}

/** 종류 표시는 색이 아니라 모양: 품목 ▫ = 네모, 서비스 ◇ = 마름모 */
export function TypeMark({ type }: { type: 'GOODS' | 'SERVICE' }) {
  return <span className="c-qtype" data-type={type} title={type === 'GOODS' ? '품목' : '서비스'} role="img" aria-label={type === 'GOODS' ? '품목' : '서비스'} />;
}

export function ItemsColgroup({ editable }: { editable: boolean }) {
  return (
    <colgroup>
      <col style={{ width: 24 }} />
      <col />
      <col style={{ width: 44 }} />
      <col style={{ width: 72 }} />
      <col style={{ width: 120 }} />
      <col style={{ width: 64 }} />
      <col style={{ width: 56 }} />
      <col style={{ width: 120 }} />
      <col style={{ width: 104 }} />
      {editable && <col style={{ width: 64 }} />}
    </colgroup>
  );
}

export function ItemsHead({ editable }: { editable: boolean }) {
  return (
    <thead>
      <tr>
        <th scope="col">
          <span className="c-sr">종류</span>
        </th>
        <th scope="col">품목</th>
        <th scope="col">단위</th>
        <th scope="col" className="num">
          수량
        </th>
        <th scope="col" className="num">
          단가
        </th>
        <th scope="col" className="num">
          할인%
        </th>
        <th scope="col" className="num">
          세율%
        </th>
        <th scope="col" className="num">
          공급가액
        </th>
        <th scope="col" className="num">
          세액
        </th>
        {editable && (
          <th scope="col">
            <span className="c-sr">행 조작</span>
          </th>
        )}
      </tr>
    </thead>
  );
}

/** 읽기 전용 표 — 저장된 개정의 행(스냅샷 값 + 지금 카탈로그 상태 표시). 입력 칸이 없고 값이 글자다 */
export function LinesReadOnly({ lines, currency }: { lines: readonly QuotationLineOut[]; currency: string }) {
  return (
    <div className="c-itemswrap">
      <table className="c-items" data-slot="lines-readonly">
        <caption className="c-sr">견적 품목(읽기 전용)</caption>
        <ItemsColgroup editable={false} />
        <ItemsHead editable={false} />
        <tbody>
          {lines.length === 0 && (
            <tr>
              <td className="ic">
                <TypeMark type="GOODS" />
              </td>
              <td colSpan={8}>
                <span className="p-placeholder-err" data-state="empty" data-state-region="quotation-items">
                  품목을 1개 이상 추가해주세요.
                </span>
              </td>
            </tr>
          )}
          {lines.map((l) => (
            <tr key={l.id} data-line-id={l.id}>
              <td className="ic">
                <TypeMark type={l.product.type} />
              </td>
              <td title={`${l.productCode} ${l.productName}`}>
                <span className="code">{l.productCode}</span>
                {l.productName}
                <ProductWarning isActive={l.product.isActive} isSellable={l.product.isSellable} />
                {l.description && <span className="c-item-tag c-qdesc">{l.description}</span>}
              </td>
              <td>{l.uomCode}</td>
              <td className="num">{plain(l.quantity)}</td>
              <td className="num">{plain(l.unitPrice)}</td>
              <td className="num">{plain(l.discountRate)}</td>
              <td className="num">{plain(l.taxRate)}</td>
              <td className="num c-supply">{money(l.lineNet, currency)}</td>
              <td className="num">{money(l.lineTax, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * 합계 박스 — 공급가액 · 세액 · 합계(서버 값, `p-box p-dl`). 아래 한 줄: 계산 중 `계산 중…` / 합계가 비면 사유 / 계산 실패.
 * 계산 응답을 기다리는 동안은 이전 값을 흐리게(`c-stale`).
 */
export function TotalsBox({
  currency,
  totals,
  phase,
  errors,
  failure,
  emptyReason,
}: {
  currency: string;
  totals: Totals;
  phase: 'idle' | 'pending' | 'done' | 'failed';
  /** 서버가 합계 쪽에 낸 오류 문구(`totals` 경로 등) */
  errors?: readonly string[];
  failure?: ReactNode;
  /** 합계가 비었는데 서버가 `totals` 오류를 따로 주지 않았을 때의 사유(잘못된 행이 있다) */
  emptyReason?: string | null;
}) {
  const stale = phase === 'pending' || phase === 'failed';
  const cell = (v: string | null) => (
    <span className="amt">
      {money(v, currency)}
      {v !== null && (
        <>
          {' '}
          <CurrencyUnit currency={currency} />
        </>
      )}
    </span>
  );
  return (
    <div className="c-total-wrap" data-slot="quotation-totals" data-phase={phase}>
      <div>
        <div className={`p-box p-dl${stale ? ' c-stale' : ''}`} aria-label="합계">
          <div data-total="subtotal">
            <span>공급가액</span>
            {cell(totals.subtotal)}
          </div>
          <div data-total="taxTotal">
            <span>세액</span>
            {cell(totals.taxTotal)}
          </div>
          <div className="c-total" data-total="grandTotal">
            <span>합계</span>
            {cell(totals.grandTotal)}
          </div>
        </div>
        <div className="c-calc" data-state-region="quote-totals" role="status" aria-live="polite" aria-busy={phase === 'pending' || undefined}>
          {phase === 'pending' && (
            <span data-slot="calc-status">
              <span className="c-spin" aria-hidden="true" /> 계산 중…
            </span>
          )}
          {phase !== 'pending' && emptyReason && !errors?.length && <span className="p-hint err" data-slot="totals-reason">{emptyReason}</span>}
        </div>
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
    </div>
  );
}
