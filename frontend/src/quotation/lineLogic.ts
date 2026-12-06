/**
 * 견적 행 편집의 순수 함수 (V6-FE-a). 금액은 계산하지 않는다 — 문자열 비교·정리만 한다(Number 변환 없음).
 */
import type { ProductItem } from '../api/generated';
import { metaOfProduct, toLineIn, type EditLine } from './api';

/** Decimal 문자열의 끝 0·끝 점 제거: `5200000.0000` → `5200000`, `12.50` → `12.5`. 값은 같다(문자열 처리) */
export function trimZeros(s: string): string {
  if (!s.includes('.')) return s;
  return s.replace(/0+$/, '').replace(/\.$/, '');
}

/** 같은 Decimal 값인가(끝 0 무시) — 단가 ↔ 카탈로그 기준가 비교용 */
export function sameDecimal(a: string | null | undefined, b: string | null | undefined): boolean {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  return trimZeros(a.trim()) === trimZeros(b.trim());
}

/** 계산 요청에 실을 행: 품목을 고른 행만(품목 없는 행은 서버에 보낼 수 없다) */
export function requestRows(rows: readonly EditLine[]): EditLine[] {
  return rows.filter((r) => !!r.product);
}

/** 계산 요청 행의 서명 — 같으면 같은 입력(서버 호출을 건너뛴다) */
export function linesSignature(rows: readonly EditLine[]): string {
  return JSON.stringify(requestRows(rows).map(toLineIn));
}

const rowSig = (r: EditLine) => JSON.stringify([r.id, r.product?.value ?? null, r.description, r.quantity, r.unitPrice, r.discountRate]);

/** 저장된 기준과 다른 행 수(바뀐 행 + 추가 + 삭제, 순서만 바뀌었으면 1) — `저장되지 않은 변경 n건` */
export function changedCount(base: readonly EditLine[], cur: readonly EditLine[]): number {
  const baseByKey = new Map(base.map((r) => [r.key, rowSig(r)]));
  let n = 0;
  for (const r of cur) {
    const b = baseByKey.get(r.key);
    if (b === undefined || b !== rowSig(r)) n += 1;
  }
  const curKeys = new Set(cur.map((r) => r.key));
  for (const r of base) if (!curKeys.has(r.key)) n += 1;
  if (n === 0) {
    const baseOrder = base.map((r) => r.key).join('\u0000');
    const curOrder = cur.map((r) => r.key).join('\u0000');
    if (baseOrder !== curOrder) n = 1;
  }
  return n;
}

let counter = 0;
/** 새 행 식별(저장 전). 저장하면 서버 행 id로 바뀐다 */
export function newLineKey(): string {
  counter += 1;
  return `n-${counter}`;
}

export function blankLine(): EditLine {
  return { key: newLineKey(), id: null, product: null, description: '', quantity: '1', unitPrice: '', discountRate: '', meta: null };
}

/** 고른 상품으로 새 행 — 수량 1, 단가 = 카탈로그 기준가(끝 0만 정리한 문자열) */
export function lineFromProduct(p: ProductItem): EditLine {
  return { key: newLineKey(), id: null, product: { value: p.id, label: `${p.code} ${p.name}` }, description: '', quantity: '1', unitPrice: trimZeros(p.basePrice), discountRate: '', meta: metaOfProduct(p) };
}
