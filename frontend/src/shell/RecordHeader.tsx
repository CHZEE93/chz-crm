/**
 * 레코드 헤더의 최소 틀 (FE-03c) — 2차 목업 `opportunity-detail.html`의 `.c-rec` + 첫 줄 `.c-rh.c-first.c-crumbrow`.
 *
 * FE-03c는 브레드크럼이 들어갈 **첫 줄 자리만** 만든다. 이름·상태·액션 줄(`.c-rh-title`), 핵심 필드(`.c-fields`),
 * 단계 진행 바(`.c-pathrow`), 탭은 FE-03d가 `children`으로 넣는다 — 마지막 줄에 `c-last`(아래 선·radius)를 붙인다.
 * children이 없으면 첫 줄이 곧 마지막 줄이다.
 *
 * 이 틀 안으로 옮기면서 FE-03a2의 임시 흰 바탕 규칙(`.p-body > .c-crumbrow`)은 없앴다(crm-ext.css).
 */
import type { ReactNode } from 'react';
import type { Crumb } from '../app/screens';
import { CrumbRow, type RecordNavProps } from './Crumbs';

export function RecordHeader({ crumbs, recordNav, children }: { crumbs: readonly Crumb[]; recordNav?: RecordNavProps; children?: ReactNode }) {
  return (
    <div className="c-rec" data-slot="record-header">
      <CrumbRow items={crumbs} recordNav={recordNav} className={children ? 'c-rh c-first c-crumbrow' : 'c-rh c-first c-last c-crumbrow'} />
      {children}
    </div>
  );
}
