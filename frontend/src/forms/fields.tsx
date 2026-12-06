/**
 * 필드 컴포넌트 (FE-03e) — 스킬 `.p-field`·`.p-input`·`.p-select`·`.p-seg`·`.p-hint` 마크업.
 *
 * 공통 규칙(스킬 SKILL §5, design-system-mapping §3.5, screen-spec §10)
 *   - 라벨은 입력 위, 필수는 `*`(빨강 아님, `.p-req`). 도움말·검증 결과는 필드 아래, 입력과 `aria-describedby`로 묶인다.
 *   - 오류는 `aria-invalid="true"` + 필드 아래 안내문(본문 색 + 빨강 ⚠, `.p-hint.err` — 글자 대비 4.5:1, 빨강은 아이콘·테두리만).
 *   - 값은 폼(react-hook-form)에 둔다. 서버 오류(422)는 같은 오류 자리에 나온다(`useAppForm`이 `setError`).
 *   - 필수 여부는 등록부에 올라가 주 버튼 비활성·사유 한 줄을 정한다. 조건부 필수는 `required` 값만 바꾸면 된다.
 *     비활성(`disabled`)인 칸은 필수로 세지 않는다(종속 필드는 숨기지 않고 비활성으로 둔다).
 */
import { useController } from 'react-hook-form';
import { useId, useLayoutEffect, useRef, useState, type ClipboardEvent, type ReactNode } from 'react';
import { parseDecimalInput } from '../api/decimal';
import { useFormScope } from './core';

// ---------------------------------------------------------------- 공통 껍데기

export interface FieldBaseProps {
  /** 폼 필드 이름(react-hook-form 경로: `lines.0.quantity`) */
  name: string;
  label: string;
  required?: boolean;
  disabled?: boolean;
  /** 필드 아래 도움말 */
  hint?: ReactNode;
  /** 제출 때 도는 형식 검사(오류 문구 또는 null) */
  validate?: (value: unknown) => string | null;
  /** 모달을 열 때 이 칸에 초점(없으면 첫 입력 칸) */
  autoFocus?: boolean;
}

/** 필드 하나의 상태(오류·id·등록)를 모은다 */
function useField(props: FieldBaseProps) {
  const scope = useFormScope();
  const { field, fieldState } = useController({ name: props.name, control: scope.methods.control });
  const uid = useId();
  const id = `f-${uid}`;
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  const error = fieldState.error?.message || (fieldState.error ? '입력을 확인해주세요.' : null);
  const required = !!props.required && !props.disabled;
  const validateRef = useRef(props.validate);
  useLayoutEffect(() => {
    validateRef.current = props.validate;
  });
  const { register } = scope.registry;
  const name = props.name;
  const label = props.label;
  // 첫 그리기 전에 등록해야 필수가 빈 상태의 주 버튼 비활성이 첫 화면부터 맞다(passive effect면 한 순간 활성으로 보인다)
  useLayoutEffect(() => register(name, { label, required, validate: (v) => validateRef.current?.(v) ?? null }), [register, name, label, required]);
  const describedBy = [props.hint ? hintId : null, error ? errId : null].filter(Boolean).join(' ') || undefined;
  const { value, onChange, onBlur } = field;
  return { value, onChange, onBlur, error, id, hintId, errId, describedBy, invalid: !!error };
}

function Shell({
  id,
  label,
  required,
  hint,
  hintId,
  error,
  errId,
  group,
  children,
  name,
  note,
  noteId,
}: {
  id: string;
  label: string;
  required?: boolean;
  hint?: ReactNode;
  hintId: string;
  error: string | null;
  errId: string;
  /** 라벨이 입력 하나에 묶이지 않는 묶음(세그먼트·체크 묶음) — `<span>` 라벨 + `aria-labelledby` */
  group?: boolean;
  children: ReactNode;
  name: string;
  note?: string | null;
  noteId?: string;
}) {
  const cls = required ? 'p-req' : undefined;
  return (
    <div className="p-field" data-field={name}>
      {group ? (
        <span className={cls ? `p-label ${cls}` : 'p-label'} id={`${id}-label`}>
          {label}
        </span>
      ) : (
        <label className={cls} htmlFor={id}>
          {label}
        </label>
      )}
      {children}
      {hint && (
        <span className="p-hint" id={hintId}>
          {hint}
        </span>
      )}
      {note && (
        <span className="p-hint" id={noteId} role="status">
          ⓘ {note}
        </span>
      )}
      {error && (
        <span className="p-hint err" id={errId} data-field-error="">
          {error}
        </span>
      )}
    </div>
  );
}

const af = (on?: boolean) => (on ? { 'data-autofocus': '' } : {});

// ---------------------------------------------------------------- 텍스트

/** `type`·`autoComplete`는 로그인 칸(FE-04)용 — 기본은 일반 텍스트·자동 완성 끔 */
export function TextField(props: FieldBaseProps & { placeholder?: string; maxLength?: number; inputMode?: 'text' | 'tel' | 'email' | 'url'; type?: 'text' | 'password' | 'email'; autoComplete?: string }) {
  const f = useField(props);
  return (
    <Shell id={f.id} label={props.label} required={props.required && !props.disabled} hint={props.hint} hintId={f.hintId} error={f.error} errId={f.errId} name={props.name}>
      <input
        id={f.id}
        className="p-input"
        type={props.type ?? 'text'}
        name={props.name}
        value={(f.value as string | undefined) ?? ''}
        onChange={(e) => f.onChange(e.target.value)}
        onBlur={f.onBlur}
        disabled={props.disabled}
        placeholder={props.placeholder}
        maxLength={props.maxLength}
        inputMode={props.inputMode}
        autoComplete={props.autoComplete ?? 'off'}
        aria-invalid={f.invalid || undefined}
        aria-describedby={f.describedBy}
        aria-required={props.required && !props.disabled ? true : undefined}
        {...af(props.autoFocus)}
      />
    </Shell>
  );
}

export function TextAreaField(props: FieldBaseProps & { placeholder?: string; maxLength?: number }) {
  const f = useField(props);
  return (
    <Shell id={f.id} label={props.label} required={props.required && !props.disabled} hint={props.hint} hintId={f.hintId} error={f.error} errId={f.errId} name={props.name}>
      <textarea
        id={f.id}
        className="p-input c-textarea"
        name={props.name}
        value={(f.value as string | undefined) ?? ''}
        onChange={(e) => f.onChange(e.target.value)}
        onBlur={f.onBlur}
        disabled={props.disabled}
        placeholder={props.placeholder}
        maxLength={props.maxLength}
        aria-invalid={f.invalid || undefined}
        aria-describedby={f.describedBy}
        aria-required={props.required && !props.disabled ? true : undefined}
        {...af(props.autoFocus)}
      />
    </Shell>
  );
}

// ---------------------------------------------------------------- 숫자·금액 (문자열 Decimal 유지)

/** 정수부에 천 단위 콤마(문자열 연산만). 값은 바꾸지 않고 보이는 모양만 */
export function groupDigits(value: string): string {
  const [int = '', frac] = value.split('.');
  const g = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac === undefined ? g : `${g}.${frac}`;
}

/** 입력 도중 값을 정식 Decimal 문자열 모양으로 — 앞 0 제거·끝 `.` 제거·`.5` → `0.5`. 비어 있으면 '' */
export function normalizeDecimal(text: string): string {
  if (text === '' || text === '.') return '';
  const [rawInt = '', frac] = text.split('.');
  const int = rawInt.replace(/^0+(?=\d)/, '') || '0';
  return frac ? `${int}.${frac}` : int;
}

type TypedCheck = { ok: true; value: string } | { ok: false; note: string };

/** 타이핑 중 입력 검사(접두 허용: `12.`, `.5`). 규칙 위반이면 입력을 받지 않고 이유를 알려 준다 */
export function checkTypedDecimal(raw: string, scale: number, integerDigits: number): TypedCheck {
  const cleaned = raw.replace(/[,\s]/g, '');
  if (!/^\d*\.?\d*$/.test(cleaned)) return { ok: false, note: '숫자만 입력할 수 있습니다.' };
  const [int = '', frac] = cleaned.split('.');
  if (scale === 0 && frac !== undefined) return { ok: false, note: '소수점 아래는 입력할 수 없습니다.' };
  if (int.length > integerDigits) return { ok: false, note: `정수부는 최대 ${integerDigits}자리까지 입력할 수 있습니다.` };
  if (frac !== undefined && frac.length > scale) return { ok: false, note: `소수점 아래는 최대 ${scale}자리까지 입력할 수 있습니다.` };
  return { ok: true, value: cleaned };
}

const PASTE_NOTE = {
  INVALID_DECIMAL: '붙여넣은 값이 숫자가 아니어서 입력하지 않았습니다.',
  DECIMAL_SCALE_EXCEEDED: (s: number) => `소수점 아래는 최대 ${s}자리까지 입력할 수 있어 붙여넣지 않았습니다.`,
  DECIMAL_PRECISION_EXCEEDED: (i: number) => `정수부는 최대 ${i}자리까지 입력할 수 있어 붙여넣지 않았습니다.`,
} as const;

export interface DecimalFieldProps extends FieldBaseProps {
  /** 소수 자릿수(금액 KRW 0·USD 2, 수량·단가 4, 세율 2 — `api/decimal.ts SCALE`) */
  scale: number;
  /** 정수부 최대 자릿수(기본 15 — 서버 규칙) */
  integerDigits?: number;
  /** 입력 오른쪽에 붙는 단위(`원`) — 표시만 */
  suffix?: string;
  placeholder?: string;
}

/**
 * 숫자·금액 입력. 폼 값은 항상 **문자열**(Decimal 문자열) — `Number` 변환이 없다.
 * 자릿수를 넘기는 타이핑은 받지 않고, 붙여넣기는 `parseDecimalInput`(서버 입력 규칙 = 같은 코드)으로 검사해 통과해야 들어간다.
 * 입력 중에는 콤마 없이, 칸을 벗어나면 정수부에 천 단위 콤마를 보여 준다(값은 그대로).
 */
export function DecimalField(props: DecimalFieldProps) {
  const integerDigits = props.integerDigits ?? 15;
  const f = useField(props);
  const [focused, setFocused] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const noteId = `${f.id}-note`;
  const value = (f.value as string | undefined) ?? '';
  const shown = focused ? value : groupDigits(value);
  const describedBy = [f.describedBy, note ? noteId : null].filter(Boolean).join(' ') || undefined;

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    const el = e.currentTarget;
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const candidate = `${value.slice(0, start)}${text}${value.slice(end)}`;
    const r = parseDecimalInput(candidate, props.scale, integerDigits);
    e.preventDefault();
    if (r.ok) {
      f.onChange(r.value);
      setNote(null);
    } else if (candidate.replace(/[,\s]/g, '') === '') {
      f.onChange('');
    } else {
      setNote(r.code === 'INVALID_DECIMAL' ? PASTE_NOTE.INVALID_DECIMAL : r.code === 'DECIMAL_SCALE_EXCEEDED' ? PASTE_NOTE.DECIMAL_SCALE_EXCEEDED(props.scale) : PASTE_NOTE.DECIMAL_PRECISION_EXCEEDED(integerDigits));
    }
  };

  return (
    <Shell id={f.id} label={props.label} required={props.required && !props.disabled} hint={props.hint} hintId={f.hintId} error={f.error} errId={f.errId} name={props.name} note={note} noteId={noteId}>
      <span className="c-input-row">
        <input
          id={f.id}
          className="p-input c-num"
          type="text"
          inputMode={props.scale > 0 ? 'decimal' : 'numeric'}
          name={props.name}
          value={shown}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            const r = checkTypedDecimal(e.target.value, props.scale, integerDigits);
            if (r.ok) {
              setNote(null);
              f.onChange(r.value);
            } else {
              setNote(r.note); // 받지 않는다 — 값은 그대로
            }
          }}
          onPaste={onPaste}
          onBlur={() => {
            setFocused(false);
            setNote(null);
            const n = normalizeDecimal(value);
            if (n !== value) f.onChange(n);
            f.onBlur();
          }}
            disabled={props.disabled}
          placeholder={props.placeholder}
          autoComplete="off"
          aria-invalid={f.invalid || undefined}
          aria-describedby={describedBy}
          aria-required={props.required && !props.disabled ? true : undefined}
          {...af(props.autoFocus)}
        />
        {props.suffix && <span className="c-suffix">{props.suffix}</span>}
      </span>
    </Shell>
  );
}

// ---------------------------------------------------------------- 날짜

export function DateField(props: FieldBaseProps & { kind?: 'date' | 'datetime'; min?: string; max?: string }) {
  const f = useField(props);
  return (
    <Shell id={f.id} label={props.label} required={props.required && !props.disabled} hint={props.hint} hintId={f.hintId} error={f.error} errId={f.errId} name={props.name}>
      <input
        id={f.id}
        className="p-input"
        type={props.kind === 'datetime' ? 'datetime-local' : 'date'}
        name={props.name}
        value={(f.value as string | undefined) ?? ''}
        min={props.min}
        max={props.max}
        onChange={(e) => f.onChange(e.target.value)}
        onBlur={f.onBlur}
        disabled={props.disabled}
        aria-invalid={f.invalid || undefined}
        aria-describedby={f.describedBy}
        aria-required={props.required && !props.disabled ? true : undefined}
        {...af(props.autoFocus)}
      />
    </Shell>
  );
}

// ---------------------------------------------------------------- 셀렉트

export interface Option {
  value: string;
  label: string;
  disabled?: boolean;
}

export function SelectField(props: FieldBaseProps & { options: readonly Option[]; placeholder?: string }) {
  const f = useField(props);
  return (
    <Shell id={f.id} label={props.label} required={props.required && !props.disabled} hint={props.hint} hintId={f.hintId} error={f.error} errId={f.errId} name={props.name}>
      <select
        id={f.id}
        className="p-select"
        name={props.name}
        value={(f.value as string | undefined) ?? ''}
        onChange={(e) => f.onChange(e.target.value)}
        onBlur={f.onBlur}
        disabled={props.disabled}
        aria-invalid={f.invalid || undefined}
        aria-describedby={f.describedBy}
        aria-required={props.required && !props.disabled ? true : undefined}
        {...af(props.autoFocus)}
      >
        <option value="">{props.placeholder ?? '선택'}</option>
        {props.options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </Shell>
  );
}

// ---------------------------------------------------------------- 세그먼트 (2–4개 배타 선택)

/** 라디오 묶음: ← → ↑ ↓ 로 옮기며 선택, 선택된 버튼만 탭 순서(로빙 초점) */
export function SegmentField(props: FieldBaseProps & { options: readonly Option[] }) {
  const f = useField(props);
  const value = (f.value as string | undefined) ?? '';
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = props.options.map((o, i) => (o.disabled || props.disabled ? -1 : i)).filter((i) => i >= 0);
  const current = props.options.findIndex((o) => o.value === value);
  const tabbable = current >= 0 && enabled.includes(current) ? current : (enabled[0] ?? -1);

  const move = (to: number) => {
    const o = props.options[to];
    if (!o) return;
    f.onChange(o.value);
    refs.current[to]?.focus();
  };
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const pos = enabled.indexOf(i);
    let next: number | undefined;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = enabled[(pos + 1) % enabled.length];
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = enabled[(pos - 1 + enabled.length) % enabled.length];
    else if (e.key === 'Home') next = enabled[0];
    else if (e.key === 'End') next = enabled[enabled.length - 1];
    if (next !== undefined) {
      e.preventDefault();
      move(next);
    }
  };

  return (
    <Shell id={f.id} label={props.label} required={props.required && !props.disabled} hint={props.hint} hintId={f.hintId} error={f.error} errId={f.errId} name={props.name} group>
      <div className="p-seg c-seg" role="radiogroup" aria-labelledby={`${f.id}-label`} aria-describedby={f.describedBy} aria-invalid={f.invalid || undefined}>
        {props.options.map((o, i) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            tabIndex={i === tabbable ? 0 : -1}
            disabled={o.disabled || props.disabled}
            ref={(el) => {
              refs.current[i] = el;
            }}
            onClick={() => f.onChange(o.value)}
            onKeyDown={(e) => onKey(e, i)}
            {...(i === tabbable ? af(props.autoFocus) : {})}
          >
            {o.label}
          </button>
        ))}
      </div>
    </Shell>
  );
}

// ---------------------------------------------------------------- 체크박스

export function CheckboxField(props: Omit<FieldBaseProps, 'label'> & { label: string }) {
  const f = useField(props);
  return (
    <div className="p-field" data-field={props.name}>
      <label className={`c-cbx${props.required && !props.disabled ? ' p-req' : ''}`} htmlFor={f.id}>
        <input
          id={f.id}
          type="checkbox"
          name={props.name}
          checked={!!f.value}
          onChange={(e) => f.onChange(e.target.checked)}
          onBlur={f.onBlur}
            disabled={props.disabled}
          aria-invalid={f.invalid || undefined}
          aria-describedby={f.describedBy}
          {...af(props.autoFocus)}
        />
        <span>{props.label}</span>
      </label>
      {props.hint && (
        <span className="p-hint" id={f.hintId}>
          {props.hint}
        </span>
      )}
      {f.error && (
        <span className="p-hint err" id={f.errId} data-field-error="">
          {f.error}
        </span>
      )}
    </div>
  );
}

// 다른 파일(Combobox)이 쓰는 내부 도우미
export { Shell as FieldShell, useField };
