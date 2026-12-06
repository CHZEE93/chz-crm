/**
 * 검색형 콤보박스 (FE-03e) — WAI-ARIA 1.2 combobox(편집 가능 + 목록 자동 완성).
 *
 *   - 후보는 비동기: `search(q, signal)`. 입력할 때마다(디바운스) 부르고, 앞 요청은 `AbortSignal`로 취소하며 늦게 온 옛 응답은 버린다.
 *   - 키보드: `↓`/`↑` 열기·이동(처음·끝에서 돈다), `Enter` 선택(폼 제출로 번지지 않는다), `Esc` 목록 닫기(모달은 닫지 않는다 — `ui/Layer`가 확장 상태의 콤보박스에서는 Esc를 넘긴다),
 *     `Tab` 닫으며 다음 칸으로(선택하지 않은 글자는 지우고 선택값 표시로 되돌린다).
 *   - 값은 폼에 `{ value, label } | null`로 둔다. 글자를 고치면 선택이 풀린다(null) — 다시 골라야 필수가 채워진다.
 *   - 상태 글자: `검색 중…` · `일치하는 항목이 없습니다.` · `후보를 불러오지 못했습니다.` (목록 안, `role="status"`), 후보 수는 보이지 않는 라이브 영역으로 알린다.
 *   - 목록은 입력 아래에 떠 있다(`.c-combo-list`): 모달 본문의 스크롤 안에서 이어져 보이고, 활성 항목은 보이는 곳으로 스크롤한다.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FieldShell, useField, type FieldBaseProps } from './fields';

export interface ComboOption {
  value: string;
  label: string;
  /** 동명이인을 가르는 보조 정보(번호·연락처 등) */
  detail?: string;
  /** 고를 수 없는 후보(예: 종결된 대상) — 보이되 선택은 막는다. 사유는 detail에 */
  disabled?: boolean;
}

export interface ComboboxFieldProps extends FieldBaseProps {
  search: (q: string, signal: AbortSignal) => Promise<readonly ComboOption[]>;
  placeholder?: string;
  /** 이 글자 수 이상일 때 검색(기본 0 — 열면 바로 후보) */
  minChars?: number;
  debounceMs?: number;
  loadingText?: string;
  emptyText?: string;
  errorText?: string;
}

type Status = 'idle' | 'loading' | 'ok' | 'error';

export function ComboboxField(props: ComboboxFieldProps) {
  const { minChars = 0, debounceMs = 200 } = props;
  const f = useField(props);
  const selected = (f.value as ComboOption | null | undefined) ?? null;
  const listId = `${f.id}-list`;
  /** 입력 중인 글자(null = 입력 중이 아님 → 선택값 표시). 고르거나 칸을 벗어나면 null */
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? selected?.label ?? '';
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>('idle');
  const [items, setItems] = useState<readonly ComboOption[]>([]);
  const [active, setActive] = useState(-1);
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seqRef = useRef(0);
  const searchRef = useRef(props.search);
  useLayoutEffect(() => {
    searchRef.current = props.search;
  });
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const query = (q: string, delay: number) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    abortRef.current?.abort();
    if (q.trim().length < minChars) {
      setStatus('idle');
      setItems([]);
      setActive(-1);
      return;
    }
    setStatus('loading');
    const seq = ++seqRef.current;
    timerRef.current = setTimeout(() => {
      const ac = new AbortController();
      abortRef.current = ac;
      searchRef
        .current(q, ac.signal)
        .then((res) => {
          if (ac.signal.aborted || seq !== seqRef.current) return; // 늦게 온 옛 응답은 버린다
          setItems(res);
          setStatus('ok');
          setActive(res.length ? 0 : -1);
        })
        .catch((e: unknown) => {
          if (ac.signal.aborted || seq !== seqRef.current) return;
          void e;
          setItems([]);
          setStatus('error');
          setActive(-1);
        });
    }, delay);
  };

  const openList = (q: string) => {
    setOpen(true);
    query(q, 0);
  };
  const close = () => {
    setOpen(false);
    abortRef.current?.abort();
    seqRef.current += 1;
    if (timerRef.current) clearTimeout(timerRef.current);
  };
  const pick = (o: ComboOption) => {
    if (o.disabled) return;
    f.onChange(o);
    setTyped(null);
    close();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) openList(text);
      else if (items.length) setActive((a) => (a + 1) % items.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) openList(text);
      else if (items.length) setActive((a) => (a - 1 + items.length) % items.length);
    } else if (e.key === 'Enter') {
      if (open) {
        e.preventDefault(); // 선택이 폼 제출로 번지지 않게
        const o = items[active];
        if (o) pick(o);
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    } else if (e.key === 'Tab') {
      if (open) close();
    }
  };

  // 활성 항목이 보이게
  useEffect(() => {
    if (!open || active < 0) return;
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open, items]);

  const activeId = open && active >= 0 ? `${listId}-o${active}` : undefined;
  const announce = open ? (status === 'loading' ? (props.loadingText ?? '검색 중…') : status === 'ok' ? (items.length ? `후보 ${items.length}건` : (props.emptyText ?? '일치하는 항목이 없습니다.')) : '') : '';
  const emptyText = props.emptyText ?? '일치하는 항목이 없습니다.';

  return (
    <FieldShell id={f.id} label={props.label} required={props.required && !props.disabled} hint={props.hint} hintId={f.hintId} error={f.error} errId={f.errId} name={props.name}>
      <div className="c-combo">
        <input
          id={f.id}
          className="p-input"
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          aria-invalid={f.invalid || undefined}
          aria-describedby={f.describedBy}
          aria-required={props.required && !props.disabled ? true : undefined}
          autoComplete="off"
          name={props.name}
          value={text}
          placeholder={props.placeholder}
          disabled={props.disabled}
          onChange={(e) => {
            setTyped(e.target.value);
            if (selected) f.onChange(null); // 글자를 고치면 선택이 풀린다
            setOpen(true);
            query(e.target.value, debounceMs);
          }}
          onBlur={() => {
            f.onBlur();
            // 선택하지 않은 글자는 버리고 선택값 표시로 되돌린다
            close();
            setTyped(null);
          }}
          onKeyDown={onKeyDown}
          {...(props.autoFocus ? { 'data-autofocus': '' } : {})}
        />
        {open && (
          <ul className="c-combo-list" id={listId} role="listbox" aria-label={`${props.label} 후보`} ref={listRef} onMouseDown={(e) => e.preventDefault() /* 입력의 초점·blur를 유지 */}>
            {status === 'loading' && (
              <li className="c-combo-note" role="presentation">
                <span className="c-spin" aria-hidden="true" /> {props.loadingText ?? '검색 중…'}
              </li>
            )}
            {status === 'error' && (
              <li className="c-combo-note" role="presentation">
                {props.errorText ?? '후보를 불러오지 못했습니다. 다시 입력해주세요.'}
              </li>
            )}
            {status === 'ok' && items.length === 0 && (
              <li className="c-combo-note" role="presentation">
                {emptyText}
              </li>
            )}
            {status === 'ok' &&
              items.map((o, i) => (
                <li
                  key={o.value}
                  id={`${listId}-o${i}`}
                  data-idx={i}
                  role="option"
                  aria-selected={selected?.value === o.value}
                  aria-disabled={o.disabled || undefined}
                  className={`c-combo-opt${i === active ? ' c-active' : ''}`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(o)}
                >
                  <span>{o.label}</span>
                  {o.detail && <span className="c-combo-detail">{o.detail}</span>}
                </li>
              ))}
          </ul>
        )}
        <span className="c-sr" role="status" aria-live="polite">
          {announce}
        </span>
      </div>
    </FieldShell>
  );
}
