/**
 * 고객사·담당자 상세가 함께 쓰는 조각 (V1-FE).
 *  - `DetailLoadFrame`  불러오는 중·오류·없는 대상 — 브레드크럼 틀은 유지하고 본문 자리에 상태 영역(`<대상>-detail`)
 *  - `SummaryNotice`    요약 보기(`accessLevel: SUMMARY`) 안내: 회색 칩 `요약 보기` + `편집은 소유자만 할 수 있습니다.`
 *  - `Defs`             정의 목록(라벨 · 값)
 */
import type { UseQueryResult } from '@tanstack/react-query';
import { Fragment, useEffect, type ComponentProps, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { ApiResponse } from '../api/client';
import { describeError } from '../api/errorCatalog';
import { isApiErrorOf } from '../api/problem';
import { RecordHeader } from '../shell/RecordHeader';
import { focusableIn } from '../ui/focus';
import { ErrorContent, LoadingBox, stateAttrs } from '../ui/states';
import { DASH } from './lists';
import { eulReul } from './text';

export const SUMMARY_NOTE = '편집은 소유자만 할 수 있습니다.';

/** 소유자를 이관해 이 화면이 요약 보기로 바뀐 직후 안내 — 상세 머리 아래 한 줄 */
export function TransferredNotice() {
  return (
    <p className="p-hint c-latest-note" role="status" data-slot="transferred-notice">
      소유자를 이관해 이제 요약 보기로 열립니다. 편집은 새 소유자가 할 수 있습니다.
    </p>
  );
}

/**
 * 행위가 끝나 `⋯` 메뉴 자체가 사라지는 경우(예: 영업 담당자가 담당자를 비활성화하면 남는 행위가 없다) 초점이 body로 풀리지 않게
 * 같은 헤더 액션 영역의 첫 초점 요소로 돌린다. 창을 닫는 초점 복귀(ui/focus)는 `⋯`가 아직 있을 때 그리로 가고, 곧 사라지면 놓친다.
 */
export function settleActionsFocus() {
  const fix = () => {
    const a = document.activeElement;
    if (a && a !== document.body) return;
    const region = document.querySelector<HTMLElement>('[data-slot="record-actions"]');
    if (region) focusableIn(region)[0]?.focus();
  };
  setTimeout(fix, 0);
  setTimeout(fix, 80);
}

/** 이관 직후 요약 보기로 바뀌면 제목으로 초점(연 `⋯` 버튼이 사라졌으므로) */
export function useTransferredFocus(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const h = document.getElementById('rec-name');
    if (!h) return;
    h.setAttribute('tabindex', '-1');
    h.focus();
  }, [on]);
}

export function SummaryNotice() {
  return (
    <span className="p-hint c-summary-note" data-slot="summary-note">
      {SUMMARY_NOTE}
    </span>
  );
}

type Crumbs = ComponentProps<typeof RecordHeader>['crumbs'];
type RecordNav = ComponentProps<typeof RecordHeader>['recordNav'];

export function DetailLoadFrame({
  q,
  region,
  noun,
  crumbs,
  recordNav,
  listTo,
}: {
  q: Pick<UseQueryResult<ApiResponse<unknown>>, 'isError' | 'error' | 'refetch'>;
  region: string;
  noun: string;
  crumbs: Crumbs;
  recordNav: RecordNav;
  listTo: string;
}) {
  const notFound = isApiErrorOf(q.error, 'notFound');
  const kind = q.isError ? 'error' : 'loading';
  const trace = q.isError ? describeError(q.error).traceId : null;
  return (
    <div className="c-page" {...stateAttrs(kind, region)}>
      <RecordHeader crumbs={crumbs} recordNav={recordNav} />
      <section className="p-card">
        {kind === 'loading' ? (
          <LoadingBox text={`${noun}${eulReul(noun)} 불러오고 있습니다…`} />
        ) : notFound ? (
          <div className="p-empty">
            <b>{noun}{eulReul(noun)} 찾을 수 없습니다.</b>
            <span>삭제되었거나 접근할 수 없습니다.{trace ? ` (요청 참조 ${trace})` : ''}</span>
            <Link className="p-link" to={listTo}>
              목록으로
            </Link>
          </div>
        ) : (
          <ErrorContent error={q.error} title={`${noun}${eulReul(noun)} 불러오지 못했습니다.`} onRetry={() => void q.refetch()} />
        )}
      </section>
    </div>
  );
}

export function Defs({ items }: { items: readonly { label: string; value: ReactNode }[] }) {
  return (
    <dl className="c-kv">
      {items.map((it) => (
        <Fragment key={it.label}>
          <dt>{it.label}</dt>
          <dd>{it.value === null || it.value === undefined || it.value === '' ? DASH : it.value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
