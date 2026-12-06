/**
 * 밑줄형 인라인 숫자 입력 (screen-spec §7.1 — 수량·단가·할인). 표 칸 안에서 쓰는 `.c-uin`(목업 `quotation.html`의 인라인 입력 표현) + 폼 필드 규칙.
 *
 *   값      폼에는 항상 **문자열**(Decimal) — `Number` 변환 없음. 서버가 준 `10.0000`은 건드리지 않고 그대로 두며 **표시만** 끝 0을 정리한다(`10`).
 *   표시    초점이 없을 때 정수부에 천 단위 콤마(`5,200,000`), 초점이 있는 동안은 사용자가 친 그대로(콤마 없음)
 *   입력    소수 자릿수를 넘기는 타이핑은 받지 않고(칸 아래 안내), 붙여넣기는 서버 입력 규칙(`parseDecimalInput`)으로 검사해 통과해야 들어간다(§7.1 입력 검증)
 *   오류    계산·저장 응답의 오류(`useField` 오류)는 칸 아래에, `aria-invalid`
 * 라벨은 눈에 보이지 않는 `aria-label`(`1행 수량`) — 표 머리가 열 이름이다.
 */
import { useState, type ClipboardEvent } from 'react';
import { parseDecimalInput } from '../api/decimal';
import { checkTypedDecimal, groupDigits, normalizeDecimal, useField } from '../forms';
import { trimZeros } from './lineLogic';

const PASTE_NOTE = {
  INVALID_DECIMAL: '붙여넣은 값이 숫자가 아니어서 입력하지 않았습니다.',
  DECIMAL_SCALE_EXCEEDED: (s: number) => `소수점 아래는 최대 ${s}자리까지 입력할 수 있어 붙여넣지 않았습니다.`,
  DECIMAL_PRECISION_EXCEEDED: (i: number) => `정수부는 최대 ${i}자리까지 입력할 수 있어 붙여넣지 않았습니다.`,
} as const;

export function UnderlineDecimal({ name, label, scale, integerDigits, required, field }: { name: string; label: string; scale: number; integerDigits: number; required?: boolean; field: string }) {
  const f = useField({ name, label, required });
  /** 초점이 있는 동안 입력 칸에 보이는 글자(사용자가 친 그대로). null = 초점 없음 */
  const [draft, setDraft] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const value = (f.value as string | undefined) ?? '';
  const shown = draft ?? groupDigits(trimZeros(value));
  const msgId = `${f.id}-msg`;
  const message = note ?? f.error;
  const describedBy = [message ? msgId : null].filter(Boolean).join(' ') || undefined;

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    const el = e.currentTarget;
    const cur = draft ?? trimZeros(value);
    const start = el.selectionStart ?? cur.length;
    const end = el.selectionEnd ?? cur.length;
    const candidate = `${cur.slice(0, start)}${text}${cur.slice(end)}`;
    const r = parseDecimalInput(candidate, scale, integerDigits);
    e.preventDefault();
    if (r.ok) {
      setDraft(r.value);
      f.onChange(r.value);
      setNote(null);
    } else if (candidate.replace(/[,\s]/g, '') === '') {
      setDraft('');
      f.onChange('');
    } else {
      setNote(r.code === 'INVALID_DECIMAL' ? PASTE_NOTE.INVALID_DECIMAL : r.code === 'DECIMAL_SCALE_EXCEEDED' ? PASTE_NOTE.DECIMAL_SCALE_EXCEEDED(scale) : PASTE_NOTE.DECIMAL_PRECISION_EXCEEDED(integerDigits));
    }
  };

  return (
    <>
      <input
        id={f.id}
        className="c-uin"
        type="text"
        inputMode={scale > 0 ? 'decimal' : 'numeric'}
        autoComplete="off"
        name={name}
        data-f={field}
        aria-label={label}
        aria-invalid={f.invalid || undefined}
        aria-describedby={describedBy}
        aria-required={required ? true : undefined}
        value={shown}
        onFocus={() => setDraft(trimZeros(value))}
        onChange={(e) => {
          const r = checkTypedDecimal(e.target.value, scale, integerDigits);
          if (r.ok) {
            setNote(null);
            setDraft(r.value);
            f.onChange(r.value);
          } else {
            setNote(r.note); // 받지 않는다 — 값은 그대로
          }
        }}
        onPaste={onPaste}
        onBlur={() => {
          setDraft(null);
          setNote(null);
          const n = normalizeDecimal(value);
          if (n !== value) f.onChange(n);
          f.onBlur();
        }}
      />
      {message && (
        <span className="p-hint err c-item-msg" id={msgId} {...(f.error && !note ? { 'data-field-error': '' } : {})}>
          {message}
        </span>
      )}
    </>
  );
}
