/**
 * 레코드 헤더 — 2차 목업 `opportunity-detail.html`의 `.c-rec` 안 줄들 (FE-03c 첫 줄 → FE-03d 나머지).
 *
 *   1. 브레드크럼 + 이전·다음      `.c-rh.c-first.c-crumbrow`   (FE-03c)
 *   2. 이름 · 상태 칩 · 액션       `.c-rh.c-rh-title`           — **첫 줄 고정(sticky)**: 스크롤하면 본문 맨 위에 붙고, 붙으면 아래 1px 선
 *   3. 핵심 필드 한 줄(4~6개)      `.c-rh > dl.c-fields`        — 720 미만 줄바꿈, `hideSm` 필드는 숨김
 *   4. (선택) 오류 한 줄            `.c-rh > .c-err-line`        — 전이 거부 등(`HeaderError`)
 *   5. (선택) 단계 진행 바          `.c-rh.c-last > .c-pathrow`  — 영업기회·Lead만(`StageBar`)
 *
 * 줄을 주지 않으면 그 줄은 없다(고객사 상세는 진행 바 없음). 마지막 줄에 `c-last`(아래 선·radius)가 붙는다.
 * `children`은 줄들 뒤, 같은 `.c-rec` 안에 놓는다 — 탭 본문 + 관련 패널(`RecordColumns`). 이름 줄 sticky가 이 상자 안에서만 붙으므로
 * 본문은 반드시 이 안에 있어야 한다.
 *
 * 레코드 이름은 `h2`다: 셸 상단바에 화면 제목 `h1`이 있어 한 화면 h1 하나(FE-03c 결정). 모양은 목업 h1과 같다.
 * 헤더 액션(`actions`)은 `detail/actions.tsx`의 `HeaderActions`, 진행 바는 `detail/StageBar.tsx`.
 */
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import type { Crumb } from '../app/screens';
import { CrumbRow, type RecordNavProps } from './Crumbs';

export interface RecordField {
  label: string;
  value: ReactNode;
  /** 720 미만에서 숨긴다(번호 등 우선순위 낮은 필드) */
  hideSm?: boolean;
}

export interface RecordHeaderProps {
  crumbs: readonly Crumb[];
  recordNav?: RecordNavProps;
  /** 레코드 이름 — 주면 이름·상태·액션 줄이 생긴다 */
  title?: string;
  titleId?: string;
  /** 이름 옆 상태 칩 */
  status?: ReactNode;
  /** 오른쪽 액션 영역(`HeaderActions`) */
  actions?: ReactNode;
  fields?: readonly RecordField[];
  /** 핵심 필드 아래 오류 한 줄(`HeaderError`) */
  error?: ReactNode;
  /** 단계 진행 바 줄(`StageBar`) */
  path?: ReactNode;
  children?: ReactNode;
}

/** 이름 줄이 sticky로 붙으면 `data-stuck="true"`(아래 1px 선) — 목업 `watchSticky`와 같은 판정 */
function useStuck(ref: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const el = ref.current;
    const body = el?.closest<HTMLElement>('.p-body');
    if (!enabled || !el || !body) return;
    const check = () => {
      const stuck = getComputedStyle(el).position === 'sticky' && el.getBoundingClientRect().top <= body.getBoundingClientRect().top + 1 && body.scrollTop > 0;
      el.dataset.stuck = String(stuck);
    };
    body.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check);
    check();
    return () => {
      body.removeEventListener('scroll', check);
      window.removeEventListener('resize', check);
    };
  }, [ref, enabled]);
}

export function RecordHeader({ crumbs, recordNav, title, titleId, status, actions, fields, error, path, children }: RecordHeaderProps) {
  const titleRef = useRef<HTMLDivElement>(null);
  useStuck(titleRef, !!title);

  // 줄 목록: 마지막 줄에 c-last
  const rows: { key: string; node: (cls: string) => ReactNode }[] = [];
  if (title !== undefined) {
    rows.push({
      key: 'title',
      node: (cls) => (
        <div className={`c-rh c-rh-title${cls}`} ref={titleRef} data-slot="record-title" key="title">
          <h2 id={titleId}>{title}</h2>
          {status}
          {actions}
        </div>
      ),
    });
  }
  if (fields?.length) {
    rows.push({
      key: 'fields',
      node: (cls) => (
        <div className={`c-rh${cls}`} key="fields">
          <dl className="c-fields" data-slot="record-fields">
            {fields.map((f) => (
              <div key={f.label} className={f.hideSm ? 'c-hide-sm' : undefined}>
                <dt>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ),
    });
  }
  if (error) rows.push({ key: 'error', node: (cls) => <div className={`c-rh${cls}`} key="error">{error}</div> });
  if (path) rows.push({ key: 'path', node: (cls) => <div className={`c-rh${cls}`} key="path">{path}</div> });

  const hasRows = rows.length > 0;
  const body = (
    <>
      <CrumbRow items={crumbs} recordNav={recordNav} className={hasRows ? 'c-rh c-first c-crumbrow' : 'c-rh c-first c-last c-crumbrow'} />
      {rows.map((r, i) => r.node(i === rows.length - 1 ? ' c-last' : ''))}
      {children}
    </>
  );
  return title !== undefined ? (
    <article className="c-rec" data-slot="record-header" aria-labelledby={titleId}>
      {body}
    </article>
  ) : (
    <div className="c-rec" data-slot="record-header">
      {body}
    </div>
  );
}
