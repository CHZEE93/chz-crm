/**
 * 본문 맨 위 브레드크럼 + 이전·다음 레코드 자리 (FE-03a2). 모양·마크업은 2차 목업(오너 승인 2026-12-01)의
 * `.c-crumbrow`/`.c-crumb`/`.c-recnav`와 같다: `nav aria-label="위치"`, 현재 항목 `aria-current="page"`,
 * 링크 글자 `--c-text-link`, 이전·다음 버튼 이름에 대상 레코드 이름.
 *
 * 이전·다음의 실제 목록 맥락(정렬·필터를 따른 앞뒤 레코드, 위치 n / 전체)은 FE-03c가 `state`로 넘긴다.
 * 그 전에는 두 버튼이 비활성(`이전 영업기회 없음`)이고 위치 숫자는 그리지 않는다.
 */
import { Fragment } from 'react';
import { Link } from 'react-router';
import type { Crumb } from '../app/screens';

export interface RecordNavTarget {
  to: string;
  /** 버튼 이름에 붙는 대상 레코드 이름 */
  label: string;
}

export interface RecordNavState {
  /** 0부터 */
  index: number;
  total: number;
  prev?: RecordNavTarget;
  next?: RecordNavTarget;
}

export function RecordNav({ noun, state }: { noun: string; state?: RecordNavState }) {
  const button = (dir: 'prev' | 'next') => {
    const glyph = dir === 'prev' ? '‹' : '›';
    const word = dir === 'prev' ? '이전' : '다음';
    const target = state?.[dir];
    return target ? (
      <Link className="p-btn icon" to={target.to} aria-label={`${word} ${noun}: ${target.label}`}>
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
          <b>{state.index + 1}</b> / {state.total}
        </span>
      )}
      {button('next')}
    </div>
  );
}

export function CrumbRow({ items, recordNav }: { items: readonly Crumb[]; recordNav?: { noun: string; state?: RecordNavState } }) {
  if (!items.length) return null;
  return (
    <div className="c-crumbrow" data-slot="crumbs">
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
      {recordNav && <RecordNav noun={recordNav.noun} state={recordNav.state} />}
    </div>
  );
}
