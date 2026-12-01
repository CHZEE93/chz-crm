/**
 * 브레드크럼 + 이전·다음 레코드 (FE-03a2 자리 → FE-03c 연결). 모양·마크업은 2차 목업(오너 승인 2026-12-01)의
 * `.c-crumbrow`/`.c-crumb`/`.c-recnav`와 같다: `nav aria-label="위치"`, 현재 항목 `aria-current="page"`,
 * 링크 글자 `--c-text-link`, 이전·다음 버튼 이름에 대상 레코드 이름.
 *
 * FE-03c: 줄은 레코드 헤더 첫 줄(`RecordHeader` → `.c-rh.c-first`) 안에 그린다. 이전·다음의 목록 맥락은
 * `src/list/useRecordNav.ts`가 `state`(`{ index, total, prev, next }` — 대상에 기록 상태 포함)로 넘긴다.
 * `state`가 없으면 두 버튼이 비활성(`이전 영업기회 없음`)이고 위치 숫자는 그리지 않는다(목록 맥락 없이 연 상세).
 * `notice`가 있으면(목록 맥락은 있으나 그 목록에 없는 레코드) 버튼 대신 안내 한 줄.
 */
import { Fragment } from 'react';
import { Link } from 'react-router';
import type { Crumb } from '../app/screens';

export interface RecordNavTarget {
  to: string;
  /** 버튼 이름에 붙는 대상 레코드 이름 */
  label: string;
  /** 이동할 때 넘길 기록 상태(목록 맥락) */
  state?: unknown;
}

export interface RecordNavState {
  /** 0부터 */
  index: number;
  total: number;
  prev?: RecordNavTarget;
  next?: RecordNavTarget;
}

export interface RecordNavProps {
  noun: string;
  state?: RecordNavState;
  notice?: string;
}

export function RecordNav({ noun, state, notice }: RecordNavProps) {
  if (notice) {
    return (
      <div className="c-recnav" data-slot="record-nav">
        <span data-slot="record-nav-notice">{notice}</span>
      </div>
    );
  }
  const button = (dir: 'prev' | 'next') => {
    const glyph = dir === 'prev' ? '‹' : '›';
    const word = dir === 'prev' ? '이전' : '다음';
    const target = state?.[dir];
    return target ? (
      <Link className="p-btn icon" to={target.to} state={target.state} aria-label={`${word} ${noun}: ${target.label}`}>
        {glyph}
      </Link>
    ) : (
      <button className="p-btn icon" type="button" disabled aria-label={`${word} ${noun} 없음`}>
        {glyph}
      </button>
    );
  };
  return (
    <div className="c-recnav" data-slot="record-nav">
      {button('prev')}
      {state && (
        <span>
          <b>{(state.index + 1).toLocaleString('ko-KR')}</b> / {state.total.toLocaleString('ko-KR')}
        </span>
      )}
      {button('next')}
    </div>
  );
}

export function CrumbRow({ items, recordNav, className = 'c-crumbrow' }: { items: readonly Crumb[]; recordNav?: RecordNavProps; className?: string }) {
  if (!items.length) return null;
  return (
    <div className={className} data-slot="crumbs">
      <nav className="c-crumb" aria-label="위치">
        {items.map((c, i) =>
          i === items.length - 1 ? (
            <span key={i} aria-current="page">
              {c.label}
            </span>
          ) : (
            <Fragment key={i}>
              {c.to ? <Link to={c.to}>{c.label}</Link> : <span>{c.label}</span>}
              <span aria-hidden="true">›</span>
            </Fragment>
          ),
        )}
      </nav>
      {recordNav && <RecordNav {...recordNav} />}
    </div>
  );
}
