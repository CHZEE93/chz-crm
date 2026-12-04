/**
 * 고객사·담당자 상세가 함께 쓰는 조각 (V1-FE).
 *  - `DetailLoadFrame`  불러오는 중·오류·없는 대상 — 브레드크럼 틀은 유지하고 본문 자리에 상태 영역(`<대상>-detail`)
 *  - `SummaryNotice`    요약 보기(`accessLevel: SUMMARY`) 안내: 회색 칩 `요약 보기` + `편집은 소유자만 할 수 있습니다.`
 *  - `Defs`             정의 목록(라벨 · 값)
 */
import type { UseQueryResult } from '@tanstack/react-query';
import { Fragment, type ComponentProps, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { ApiResponse } from '../api/client';
import { describeError } from '../api/errorCatalog';
import { isApiErrorOf } from '../api/problem';
import { RecordHeader } from '../shell/RecordHeader';
import { ErrorContent, LoadingBox, stateAttrs } from '../ui/states';
import { DASH } from './lists';
import { eulReul } from './text';

export const SUMMARY_NOTE = '편집은 소유자만 할 수 있습니다.';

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
