/**
 * Decimal 문자열 표시 (api-conventions §5, data-model §1.4, ADR-008).
 *
 * 금액·수량·단가·율은 API에서 문자열로 오고(`"1126"`, `"0.12"`, `"1.2500"`, `"10.00"`) **그대로 둔다**.
 * `Number()`·`parseFloat`로 바꾸지 않고, 이 모듈은 문자열 연산만 한다(부동소수점 없음, 계산 없음 — 금액 계산은 서버).
 * - 표시: 천 단위 콤마, 자릿수가 모자라면 0을 채운다. 자릿수를 넘는 값은 반올림하지 않고 그대로 보인다(서버 값 신뢰).
 * - 입력 정리: 콤마·공백 제거 후 형식·자릿수 검사(서버와 같은 규칙: 부호·지수·앞자리 0 없음).
 */

/** API Decimal 문자열(표기 규칙은 서버가 지킨다) */
export type DecimalString = string;

/** 응답 표기: 부호는 표시용으로만 허용(서버 입력 규칙은 부호 없음) */
const DECIMAL_RE = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?$/;
/** 서버 입력 규칙(shared/decimals.py `_DECIMAL_TEXT`) */
const INPUT_RE = /^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/;

export const DASH = '—';

/**
 * ISO 4217 소수 자릿수 — 기본값. 기준 통화의 자릿수는 `/auth/me`의 `currencyMinorUnit`(FE-04)을 우선한다.
 * 백엔드 `shared/decimals.py` `_DEFAULT_MINOR_UNITS`와 같은 값(F-08이 currency 테이블로 바꾸면 서버 값을 따른다).
 */
export const DEFAULT_MINOR_UNITS: Readonly<Record<string, number>> = { KRW: 0, USD: 2, JPY: 0, EUR: 2, CNY: 2 };

/** data-model §1.4 고정 자릿수 */
export const SCALE = { quantity: 4, unitPrice: 4, rate: 2 } as const;

export function isDecimalString(v: unknown): v is DecimalString {
  return typeof v === 'string' && DECIMAL_RE.test(v);
}

function group(intPart: string): string {
  // 오른쪽에서 3자리씩 — 문자열 연산
  let out = '';
  for (let i = 0; i < intPart.length; i++) {
    if (i > 0 && (intPart.length - i) % 3 === 0) out += ',';
    out += intPart[i];
  }
  return out;
}

export interface FormatOptions {
  /** 최소 소수 자릿수(모자라면 0 채움). 넘치는 자릿수는 자르지 않는다 */
  scale?: number;
  /** 천 단위 콤마(기본 true) */
  grouping?: boolean;
}

/**
 * Decimal 문자열 → 표시 문자열. null·undefined → `—`(calculate의 잘못된 행·합계).
 * 형식이 아닌 값은 바꾸지 않고 그대로 돌려준다(화면이 깨지지 않게).
 */
export function formatDecimal(value: DecimalString | null | undefined, options: FormatOptions = {}): string {
  if (value === null || value === undefined) return DASH;
  const m = DECIMAL_RE.exec(value);
  if (!m) return value;
  const [, sign, int, frac = ''] = m;
  const scale = options.scale ?? 0;
  const fraction = frac.length >= scale ? frac : frac + '0'.repeat(scale - frac.length);
  const intText = options.grouping === false ? int! : group(int!);
  return `${sign}${intText}${fraction ? `.${fraction}` : ''}`;
}

/** 금액 표시: 통화 자릿수만큼(KRW 0, USD 2). 통화 기호는 붙이지 않는다(열 머리·단위 표기는 화면 몫) */
export function formatMoney(
  amount: DecimalString | null | undefined,
  currency: string,
  minorUnits: Readonly<Record<string, number>> = DEFAULT_MINOR_UNITS,
): string {
  return formatDecimal(amount, { scale: minorUnits[currency] ?? 0 });
}

/** 율(%) 표시: `"10.00"` → `10.00` */
export function formatRate(rate: DecimalString | null | undefined): string {
  return formatDecimal(rate, { scale: SCALE.rate });
}

export type DecimalInputResult =
  | { ok: true; value: DecimalString }
  | { ok: false; code: 'INVALID_DECIMAL' | 'DECIMAL_SCALE_EXCEEDED' | 'DECIMAL_PRECISION_EXCEEDED' };

/**
 * 입력값 정리: 콤마·공백 제거 → 서버 입력 규칙 검사. 실패 코드는 서버 `errors[].code`와 같다(api §6.3).
 * 값은 바꾸지 않는다(0 채움·반올림 없음) — 서버가 자릿수 이하 값을 받는다(api §5).
 */
export function parseDecimalInput(text: string, scale: number, integerDigits = 15): DecimalInputResult {
  const cleaned = text.replace(/[,\s]/g, '');
  const m = INPUT_RE.exec(cleaned);
  if (!m) return { ok: false, code: 'INVALID_DECIMAL' };
  if ((m[2] ?? '').length > scale) return { ok: false, code: 'DECIMAL_SCALE_EXCEEDED' };
  if (m[1]!.length > integerDigits) return { ok: false, code: 'DECIMAL_PRECISION_EXCEEDED' };
  return { ok: true, value: cleaned };
}
