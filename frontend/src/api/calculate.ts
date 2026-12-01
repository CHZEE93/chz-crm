/**
 * `POST /quotations/calculate` — 저장 없는 계산 미리보기 (api-conventions §3, screen-spec §7.1).
 *
 * 항상 200이고 잘못된 입력은 본문 `errors[]`로 온다(형태·경로·코드는 저장 API의 422와 같다).
 * - 잘못된 행: 그 행의 `lineNet`·`lineTax`는 null. 유효한 행은 값이 온다.
 * - 잘못된 행이 하나라도 있거나 문서 한도(합계 금액·200행)를 넘으면 `subtotal`·`taxTotal`·`grandTotal`은 null.
 *   문서 한도 오류의 경로는 `totals` 또는 `lines`.
 * 화면은 금액을 계산하지 않는다 — null은 `—`로 보여 주고 오류는 해당 칸·합계 박스 아래에 쓴다.
 *
 * [가정] 요청·응답 필드 이름은 api §3 문장(lineNet, lineTax, subtotal, taxTotal, grandTotal)에서 왔다. 이 엔드포인트는
 * 아직 OpenAPI에 없다(PHASE 3) — 생기면 생성 타입으로 바꾸고 이 타입은 지운다.
 */
import type { ApiClient, ApiResponse } from './client';
import type { DecimalString } from './decimal';
import type { FieldError } from './problem';

export interface CalculatedLine {
  lineNet: DecimalString | null;
  lineTax: DecimalString | null;
}

export interface CalculateResponse<L extends CalculatedLine = CalculatedLine> {
  currency: string;
  lines: L[];
  subtotal: DecimalString | null;
  taxTotal: DecimalString | null;
  grandTotal: DecimalString | null;
  errors: FieldError[];
}

export type PathSegment = string | number;

/** `lines[2].quantity` → `['lines', 2, 'quantity']`. 빈 문자열(본문 전체) → [] */
export function parseFieldPath(path: string): PathSegment[] {
  const out: PathSegment[] = [];
  const re = /([A-Za-z_][A-Za-z0-9_]*)|\[(\d+)\]|\['([^']*)'\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(path))) {
    if (m[1] !== undefined) out.push(m[1]);
    else if (m[2] !== undefined) out.push(Number(m[2]));
    else if (m[3] !== undefined) out.push(m[3]);
  }
  return out;
}

export interface CalculationView {
  /** 합계 세 줄을 보여 줄 수 있는지(모두 null이 아니고 오류 없음) */
  totalsAvailable: boolean;
  /** 행 번호 → 그 행 오류(칸별 `field`는 행 안 경로: `quantity`) */
  lineErrors: ReadonlyMap<number, ReadonlyArray<FieldError & { lineField: string }>>;
  /** 합계 박스 아래에 쓸 문서 단위 오류(`totals`, `lines`, 그 밖의 경로) */
  documentErrors: readonly FieldError[];
  /** 행 값이 null인지(잘못된 행) */
  isLineInvalid(index: number): boolean;
}

/** 계산 응답 → 화면용 묶음 */
export function viewCalculation(res: CalculateResponse): CalculationView {
  const lineErrors = new Map<number, Array<FieldError & { lineField: string }>>();
  const documentErrors: FieldError[] = [];
  for (const e of res.errors) {
    const seg = parseFieldPath(e.field);
    if (seg[0] === 'lines' && typeof seg[1] === 'number') {
      const list = lineErrors.get(seg[1]) ?? [];
      list.push({ ...e, lineField: e.field.replace(/^lines\[\d+\]\.?/, '') });
      lineErrors.set(seg[1], list);
    } else {
      documentErrors.push(e);
    }
  }
  const totalsAvailable =
    res.errors.length === 0 && res.subtotal !== null && res.taxTotal !== null && res.grandTotal !== null;
  return {
    totalsAvailable,
    lineErrors,
    documentErrors,
    isLineInvalid: (i) => lineErrors.has(i) || res.lines[i]?.lineNet === null || res.lines[i]?.lineTax === null,
  };
}

/**
 * 계산 호출. 저장이 아니라 멱등 키·If-Match 없이 보낸다. 입력이 멈출 때마다(약 300ms) 부르고,
 * 앞 요청은 `signal`로 취소한다(늦게 온 옛 응답이 새 값을 덮지 않게).
 */
export function calculateQuotation<L extends CalculatedLine = CalculatedLine>(
  api: ApiClient,
  body: unknown,
  signal?: AbortSignal,
): Promise<ApiResponse<CalculateResponse<L>>> {
  return api.post<CalculateResponse<L>>('/quotations/calculate', body, { signal });
}
