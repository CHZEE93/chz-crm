/**
 * 품목 추가 두 갈래 (screen-spec §7·§7.1):
 *   `ItemSearch`    표 위 품목 검색 입력(코드 또는 이름) → 팝오버(폭 약 600, 탭 `전체(요약) | 품목 | 서비스`, 일치 문자 하이라이트, 활성·판매 가능 품목만)
 *                   `Enter`로 고른 품목을 행으로 추가 → 초점은 새 행 수량 칸(편집 표가 정한다). 결과 없음 `ⓘ 해당하는 품목이 없습니다.` / `품목 코드나 이름으로 검색해보세요.`
 *   `CatalogDrawer` `카탈로그에서 추가` → 오른쪽 서랍 `카탈로그에서 품목 추가` — 상품 검색 + 묶음별(품목·서비스) 목록, 누르면 행 추가, 푸터에 추가한 품목 수와 `닫기`
 * 명세의 `최근 사용` 탭은 계약에 근거 데이터가 없어 만들지 않았다. 하이라이트는 스킬의 `<mark>`(토큰 색)에 굵게를 더해 색에만 기대지 않는다.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { ApiClient } from '../api/client';
import { formatDecimal } from '../api/decimal';
import type { ProductItem } from '../api/generated';
import { Layer } from '../ui/Layer';
import type { FocusTarget } from '../ui/focus';
import { searchSellableProducts } from './api';
import { trimZeros } from './lineLogic';

export const EMPTY_TITLE = 'ⓘ 해당하는 품목이 없습니다.';
export const EMPTY_HINT = '품목 코드나 이름으로 검색해보세요.';
const SUMMARY_PER_GROUP = 5;

/** 입력이 멈춘 뒤에야 바뀌는 값(타이머 콜백에서만 setState) */
function useDebounced(value: string, ms: number): string {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function useCatalog(api: ApiClient, text: string, enabled: boolean) {
  const q = useDebounced(text.trim(), 200);
  const query = useQuery({
    queryKey: ['quotation-catalog', q],
    queryFn: ({ signal }) => searchSellableProducts(api, q, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  /** 목록이 지금 입력한 검색어의 결과인가(입력 직후·불러오는 동안은 앞 결과가 남아 있다 — 이때 Enter로 고르면 엉뚱한 후보가 들어간다) */
  const settled = q === text.trim() && !query.isPlaceholderData && !query.isFetching;
  return Object.assign(query, { settled });
}

/** 일치한 글자를 `<mark>`로(대소문자 무시) */
export function highlight(text: string, q: string): ReactNode {
  const t = q.trim();
  if (!t) return text;
  const i = text.toLowerCase().indexOf(t.toLowerCase());
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark className="c-hl">{text.slice(i, i + t.length)}</mark>
      {text.slice(i + t.length)}
    </>
  );
}

const kindMark = (type: ProductItem['type']) => <span className="c-qtype" data-type={type} role="img" aria-label={type === 'GOODS' ? '품목' : '서비스'} />;
const priceText = (p: ProductItem) => `${p.uomCode} · ${formatDecimal(trimZeros(p.basePrice))}`;

type Tab = 'all' | 'GOODS' | 'SERVICE';
const TABS: { id: Tab; label: string }[] = [
  { id: 'all', label: '전체(요약)' },
  { id: 'GOODS', label: '품목' },
  { id: 'SERVICE', label: '서비스' },
];

/** 탭에 보일 목록: 전체(요약) = 품목·서비스 각 몇 건, 품목·서비스 = 그 종류 전체 */
export function visibleItems(items: readonly ProductItem[], tab: Tab): ProductItem[] {
  if (tab === 'all') return [...items.filter((p) => p.type === 'GOODS').slice(0, SUMMARY_PER_GROUP), ...items.filter((p) => p.type === 'SERVICE').slice(0, SUMMARY_PER_GROUP)];
  return items.filter((p) => p.type === tab);
}

export function ItemSearch({ api, onAdd, disabled }: { api: ApiClient; onAdd: (p: ProductItem) => void; disabled?: boolean }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('all');
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const q = useCatalog(api, text, open);
  const items = q.data ?? [];
  const shown = visibleItems(items, tab);
  const idx = Math.min(active, Math.max(shown.length - 1, 0));

  const close = () => setOpen(false);
  const pick = (p: ProductItem) => {
    onAdd(p);
    setText('');
    setActive(0);
    close();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) setOpen(true);
      else if (shown.length) setActive((a) => (Math.min(a, shown.length - 1) + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length);
    } else if (e.key === 'Enter') {
      if (open) {
        e.preventDefault();
        const p = shown[idx];
        if (p && q.settled) pick(p); // 검색 결과가 입력을 따라잡기 전에는 고르지 않는다
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }
  };

  return (
    <div
      className="c-isearch"
      ref={wrap}
      onBlur={(e) => {
        // 입력·팝오버(탭 버튼 포함) 밖으로 초점이 나가면 닫는다
        if (!wrap.current?.contains(e.relatedTarget as Node | null)) close();
      }}
    >
      <input
        ref={input}
        className="p-input under c-isearch-in"
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-label="품목 검색"
        autoComplete="off"
        placeholder="품목 검색 (코드 또는 이름)"
        value={text}
        disabled={disabled}
        data-focus-key="item-search"
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {open && (
        <div className="c-qpop" data-slot="item-popover">
          <div className="p-seg c-qpop-tabs" role="radiogroup" aria-label="품목 종류" onMouseDown={(e) => e.preventDefault() /* 마우스로 눌러도 검색 입력의 초점을 유지(키보드는 Tab으로 닿는다) */}>
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={tab === t.id}
                onClick={() => {
                  setTab(t.id);
                  setActive(0);
                  input.current?.focus();
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
          <ul className="c-qpop-list" id={listId} role="listbox" aria-label="품목 후보" onMouseDown={(e) => e.preventDefault()}>
            {q.isError && <li className="c-combo-note">후보를 불러오지 못했습니다. 다시 입력해주세요.</li>}
            {(q.isPending || !q.settled) && (
              <li className="c-combo-note" data-slot="searching">
                <span className="c-spin" aria-hidden="true" /> 검색 중…
              </li>
            )}
            {q.isSuccess && q.settled && shown.length === 0 && (
              <li className="c-combo-note" data-state="no-results" data-state-region="item-search">
                <span>
                  <b>{EMPTY_TITLE}</b> {EMPTY_HINT}
                </span>
              </li>
            )}
            {shown.map((p, i) => (
              <li key={p.id} role="option" aria-selected={i === idx} className={`c-combo-opt${i === idx ? ' c-active' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => pick(p)} data-product={p.code}>
                <span className="c-catname">
                  {kindMark(p.type)} <span className="code">{highlight(p.code, text)}</span> {highlight(p.name, text)}
                </span>
                <span className="c-combo-detail">{priceText(p)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** 카탈로그 서랍 — 누르면 행이 추가된다(서랍은 열어 둔 채), 푸터에 이번에 추가한 품목 수 */
export function CatalogDrawer({ api, onAdd, onClose, returnFocus }: { api: ApiClient; onAdd: (p: ProductItem) => boolean; onClose: () => void; returnFocus?: FocusTarget | null }) {
  const titleId = useId();
  const [text, setText] = useState('');
  const [added, setAdded] = useState(0);
  const q = useCatalog(api, text, true);
  const items = q.data ?? [];
  const groups = [
    { title: '품목', rows: items.filter((p) => p.type === 'GOODS') },
    { title: '서비스', rows: items.filter((p) => p.type === 'SERVICE') },
  ];
  const none = q.isSuccess && items.length === 0;
  return (
    <Layer kind="drawer" labelledBy={titleId} onClose={onClose} returnFocus={returnFocus}>
      <div className="c-drawer-h">
        <h2 id={titleId}>카탈로그에서 품목 추가</h2>
        <button className="p-btn ghost icon" type="button" aria-label="닫기" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="c-drawer-b">
        <input className="p-input under" style={{ width: '100%' }} placeholder="상품 검색 (코드 또는 이름)" aria-label="상품 검색" value={text} onChange={(e) => setText(e.target.value)} data-autofocus="" />
        <span className="p-hint">활성·선택 가능한 상품만 보입니다. 누르면 견적 품목 행이 추가됩니다.</span>
        <div className="c-catlist" data-slot="catalog-list">
          {q.isPending && <span className="p-hint">불러오는 중…</span>}
          {q.isError && <span className="p-hint err">상품을 불러오지 못했습니다.</span>}
          {none && (
            <div className="p-empty" data-state="no-results" data-state-region="catalog" role="status">
              <b>{EMPTY_TITLE}</b>
              <span>{EMPTY_HINT}</span>
            </div>
          )}
          {!none &&
            groups.map((g) =>
              g.rows.length === 0 ? null : (
                <section key={g.title} aria-label={g.title}>
                  <h3>{g.title}</h3>
                  {g.rows.map((p) => (
                    <button
                      key={p.id}
                      className="c-cat"
                      type="button"
                      data-product={p.code}
                      onClick={() => {
                        if (onAdd(p)) setAdded((n) => n + 1);
                      }}
                    >
                      <span className="c-catname">
                        {kindMark(p.type)} <span className="code">{highlight(p.code, text)}</span> {highlight(p.name, text)}
                      </span>
                      <span className="sub">{priceText(p)}</span>
                    </button>
                  ))}
                </section>
              ),
            )}
        </div>
      </div>
      <div className="c-drawer-f">
        <span className="p-hint" role="status" aria-live="polite" data-slot="catalog-added">
          {added ? `추가한 품목 ${added}개` : '추가한 품목 없음'}
        </span>
        <span className="c-spacer" />
        <button className="p-btn" type="button" onClick={onClose} data-action="close-catalog">
          닫기
        </button>
      </div>
    </Layer>
  );
}
