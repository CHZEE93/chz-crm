/**
 * 목록 머리 · 필터 줄 · 페이지네이션 (FE-03c). 모양·마크업은 2차 목업 `mockups/opportunities.html`·`accounts.html`
 * (`.c-listhead`·`.c-segnav`·`.c-filters`·`.c-pager`)과 같다.
 *
 *   목록 머리: 제목 · 건수 · (빈 칸) · 보기 전환 자리 · 주 버튼
 *   필터 줄:   프리셋 세그먼트 · 범위 `내 것 | 전체` · 검색(입력 지연 후 조회) · 셀렉트형 필터 자리 · `▼ 필터` · (빈 칸) · `↻`
 *   페이지네이션: `n건 중 a–b` · `페이지당 50건` · `‹` `p / 전체` `›`
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDecimal } from '../api/decimal';
import { MenuButton } from '../ui/Menu';

/** 건수 표기: 천 단위 콤마(문자열 연산 — FE-03b formatDecimal) */
export function formatCount(n: number): string {
  return formatDecimal(String(Math.max(0, Math.trunc(n))));
}

// ---------------------------------------------------------------- 목록 머리

export interface ViewSwitchItem {
  label: string;
  /** 없으면 자리만(링크 없음 — 예: Kanban은 P1) */
  to?: string;
  current?: boolean;
  title?: string;
}

export function ListHead({
  title,
  titleId,
  count,
  busy,
  views,
  primary,
}: {
  title: string;
  titleId: string;
  /** 건수(모르면 생략 — 첫 조회 중) */
  count?: number;
  /** 재조회 중 표시(스피너, 보조 기술에는 그리드 영역의 aria-busy·알림이 전한다) */
  busy?: boolean;
  views?: readonly ViewSwitchItem[];
  primary?: ReactNode;
}) {
  return (
    <div className="c-listhead">
      {/* 상단바에 화면 제목 h1이 있어 목록 머리는 h2(모양은 목업 h1과 같다) */}
      <h2 id={titleId}>{title}</h2>
      <span className="c-count" data-slot="count">
        {count === undefined ? '' : `${formatCount(count)}건`}
      </span>
      {busy && <span className="c-spin" aria-hidden="true" data-slot="busy" />}
      <span className="c-spacer" />
      {views && (
        <nav className="c-segnav" aria-label="보기 전환">
          {views.map((v) =>
            v.to && !v.current ? (
              <Link key={v.label} to={v.to}>
                {v.label}
              </Link>
            ) : (
              <a key={v.label} aria-current={v.current ? 'page' : undefined} aria-disabled={v.current ? undefined : true} title={v.title}>
                {v.label}
              </a>
            ),
          )}
        </nav>
      )}
      {primary}
    </div>
  );
}

// ---------------------------------------------------------------- 필터 줄

export function FilterBar({ children }: { children: ReactNode }) {
  return (
    <div className="c-filters" role="group" aria-label="목록 조건">
      {children}
    </div>
  );
}

export interface SegmentOption {
  value: string;
  label: string;
}

/** 배타적 2–4개 선택(스킬 세그먼트 `.p-seg`, 라디오 그룹). `←` `→`로 바로 바꾼다 */
export function SegmentFilter({
  label,
  options,
  value,
  onChange,
  name,
}: {
  label: string;
  options: readonly SegmentOption[];
  value: string;
  onChange: (value: string) => void;
  name: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const i = options.findIndex((o) => o.value === value);
    const next = (i + delta + options.length) % options.length;
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div className="p-seg" role="radiogroup" aria-label={label} onKeyDown={onKeyDown} data-filter={name}>
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => o.value !== value && onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const SEARCH_DELAY_MS = 300;

/**
 * 검색 입력(스킬 밑줄형 `.p-input.under`): 입력을 멈추고 300ms 뒤 조회(design-system-mapping §3.2), `Enter`는 바로.
 * URL(q)이 바깥에서 바뀌면(뒤로가기·필터 초기화) 입력 칸도 따라간다.
 */
export function SearchInput({
  value,
  onCommit,
  label,
  placeholder,
  delay = SEARCH_DELAY_MS,
}: {
  value: string;
  onCommit: (q: string) => void;
  label: string;
  placeholder: string;
  delay?: number;
}) {
  const [text, setText] = useState(value);
  const [synced, setSynced] = useState(value);
  // URL 값이 바뀌면 입력 칸을 맞춘다(렌더 중 비교 — effect 안 setState 없이)
  if (value !== synced) {
    setSynced(value);
    if (text.trim() !== value) setText(value);
  }
  const commitRef = useRef(onCommit);
  useEffect(() => {
    commitRef.current = onCommit;
  });
  useEffect(() => {
    if (text.trim() === value) return;
    const t = setTimeout(() => commitRef.current(text), delay);
    return () => clearTimeout(t);
  }, [text, value, delay]);
  return (
    // 돋보기는 래퍼의 ::before(mask-image + --c-search-icon, FE-05) — 스킬의 data URI 배경은 테마 색을 따르지 못한다
    <span className="c-search-under">
      <input
        className="p-input under c-search"
        value={text}
        placeholder={placeholder}
        aria-label={label}
        data-filter="q"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onCommit(text);
        }}
      />
    </span>
  );
}

/** 셀렉트형 필터(`담당자 ⌄`, `분류 ⌄`): 단일 선택 메뉴. 고른 값이 있으면 버튼에 `분류: 제조` */
export function DropFilter({
  label,
  options,
  value,
  onChange,
  name,
}: {
  label: string;
  options: readonly SegmentOption[];
  value: string;
  onChange: (value: string) => void;
  name: string;
}) {
  const current = options.find((o) => o.value === value);
  const text = current && current.value !== '' ? `${label}: ${current.label}` : label;
  return (
    <span data-filter={name} className="c-dropwrap">
      <MenuButton
        className="p-btn c-dropbtn"
        menuLabel={label}
        selectable
        items={options.map((o) => ({ label: o.label, checked: o.value === value, onSelect: () => o.value !== value && onChange(o.value) }))}
      >
        {text}
      </MenuButton>
    </span>
  );
}

/** 필터 자리(동작은 해당 화면 단위에서 — 예: `▼ 필터`, 목록에 따라 `담당자 ⌄`) */
export function FilterSlot({ label, dropdown, title }: { label: string; dropdown?: boolean; title?: string }) {
  return (
    <button className={dropdown ? 'p-btn c-dropbtn' : 'p-btn'} type="button" aria-disabled="true" title={title ?? '이후 작업에서 연결합니다.'}>
      {label}
    </button>
  );
}

export function RefreshButton({ onRefresh }: { onRefresh: () => void }) {
  return (
    <button className="p-btn icon" type="button" aria-label="새로고침" title="새로고침" onClick={onRefresh} data-action="refresh">
      ↻
    </button>
  );
}

// ---------------------------------------------------------------- 페이지네이션

export interface PagerProps {
  total: number | undefined;
  page: number;
  pageSize: number;
  onPage: (page: number) => void;
  /** 그리드 aria-describedby가 가리키는 범위 문구 id */
  textId: string;
}

export function pageRange(total: number, page: number, pageSize: number) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const p = Math.min(Math.max(1, page), pages);
  const from = total === 0 ? 0 : (p - 1) * pageSize + 1;
  const to = Math.min(total, p * pageSize);
  return { pages, page: p, from, to };
}

/** `1,248건 중 51–100` · `페이지당 50건` · `‹` `2 / 25` `›` (서버 total 기준). 첫 페이지 이전·마지막 페이지 다음은 비활성 */
export function Pager({ total, page, pageSize, onPage, textId }: PagerProps) {
  const known = total !== undefined;
  const r = pageRange(total ?? 0, page, pageSize);
  return (
    <div className="c-pager" data-slot="pager">
      <span id={textId} data-slot="range">
        {known && (
          <>
            <b>{formatCount(total)}</b>건 중 {formatCount(r.from)}–{formatCount(r.to)}
          </>
        )}
      </span>
      <span className="c-spacer" />
      <span className="c-hide-sm">페이지당 {pageSize}건</span>
      <button className="p-btn icon" type="button" aria-label="이전 페이지" disabled={!known || r.page <= 1} onClick={() => onPage(r.page - 1)}>
        ‹
      </button>
      <span data-slot="page">
        <b>{known ? r.page : page}</b> / {known ? r.pages : '–'}
      </span>
      <button className="p-btn icon" type="button" aria-label="다음 페이지" disabled={!known || r.page >= r.pages} onClick={() => onPage(r.page + 1)}>
        ›
      </button>
    </div>
  );
}
