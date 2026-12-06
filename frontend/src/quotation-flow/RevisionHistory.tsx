/**
 * `개정·상태 이력` 탭 본문 (V6-FE-b, screen-spec §7 탭 · §7.2 마지막 항목).
 *
 * 개정 항목: `개정 n (n일 전)` · 작성자 · 상태 칩 · `상태 이력 펼치기`(승인·반려·거절·철회 사유 포함).
 * 개정 목록은 화면이 이미 읽은 `QuotationDetail.revisions`를 받는다(번호 내림차순). 상태 이력(`statusHistory`)은 개정 단건에만 있어
 * 펼칠 때 `GET /quotations/{id}/revisions/{revNo}`를 읽는다 — 조회만으로는 이력이 생기지 않는다.
 * 만료는 서버의 effectiveStatus·expiredEffectiveAt(효력 시각)·expiredRecordedAt(기록 시각)을 그대로 보인다. 개정 간 비교는 P1.
 * 상태 영역 이름: `quotation-history`(개정 목록), `quotation-history-detail`(펼친 상태 이력: loading·error).
 */
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { dayKey, relativeDay, stampIn } from '../activity/time';
import { useCompanySettings } from '../auth/UserContext';
import { EmptyContent, ErrorContent, LoadingBox, stateAttrs } from '../ui/states';
import { STATUS_LABEL } from './actions';
import { revisionPath, useApi, type QuotationRevisionDetail, type QuotationRevisionSummary, type QuotationStatus } from './api';

export const HISTORY_TEXT = {
  title: '개정·상태 이력',
  empty: '이전 개정이 없습니다.',
  expand: '상태 이력 펼치기',
  collapse: '상태 이력 접기',
  loading: '상태 이력을 불러오는 중입니다.',
  error: '상태 이력을 불러오지 못했습니다.',
  none: '기록된 상태 변경이 없습니다.',
} as const;

const DASH = '—';

export function StatusChip({ status }: { status: QuotationStatus }) {
  const gray = status === 'WITHDRAWN' || status === 'EXPIRED' || status === 'DECLINED' || status === 'REJECTED';
  return (
    <span className={gray ? 'p-chip gray' : 'p-chip line'} data-chip="quotation-status" data-status={status}>
      {STATUS_LABEL[status]}
    </span>
  );
}

/** 상태 변경 한 줄의 `이전 → 다음` */
export function transitionText(from: QuotationStatus | null, to: QuotationStatus): string {
  return `${from ? STATUS_LABEL[from] : DASH} → ${STATUS_LABEL[to]}`;
}

function HistoryDetail({ lineageId, revisionNo, timezone, panelId }: { lineageId: string; revisionNo: number; timezone?: string; panelId: string }) {
  const api = useApi();
  const q = useQuery({
    queryKey: ['quotations', lineageId, 'revision', revisionNo],
    queryFn: ({ signal }) => api.get<QuotationRevisionDetail>(revisionPath(lineageId, revisionNo), { signal }),
  });
  const d = q.data?.data;
  const kind = q.isError ? 'error' : !d ? 'loading' : undefined;
  return (
    <div id={panelId} data-slot="status-history" {...stateAttrs(kind, 'quotation-history-detail')}>
      {kind === 'loading' ? (
        <LoadingBox text={HISTORY_TEXT.loading} />
      ) : kind === 'error' ? (
        <ErrorContent error={q.error} title={HISTORY_TEXT.error} onRetry={() => void q.refetch()} />
      ) : d ? (
        <>
          {d.sentAt && (
            <p className="p-hint" data-slot="sent-record">
              발송 {stampIn(d.sentAt, timezone)}
              {d.sentChannel ? ` · 방법 ${d.sentChannel}` : ''}
              {d.sentRecordedBy?.name ? ` · 기록자 ${d.sentRecordedBy.name}` : ''}
            </p>
          )}
          {d.expiredEffectiveAt && (
            <p className="p-hint" data-slot="expired-record">
              유효기간 만료 {stampIn(d.expiredEffectiveAt, timezone)}
              {d.expiredRecordedAt ? ` (기록 ${stampIn(d.expiredRecordedAt, timezone)})` : ''}
            </p>
          )}
          {d.statusHistory.length === 0 ? (
            <p className="p-hint">{HISTORY_TEXT.none}</p>
          ) : (
            <div className="c-tablewrap">
              <table className="p-table">
                <thead>
                  <tr>
                    <th scope="col">시각</th>
                    <th scope="col">변경</th>
                    <th scope="col">행위자</th>
                    <th scope="col">사유</th>
                  </tr>
                </thead>
                <tbody>
                  {d.statusHistory.map((e) => (
                    <tr key={e.id} data-to-status={e.toStatus}>
                      <td>{stampIn(e.effectiveAt, timezone)}</td>
                      <td className="c-hist-chg">{transitionText(e.fromStatus, e.toStatus)}</td>
                      <td>{e.actor.name ?? DASH}</td>
                      <td className="c-hist-chg">{e.reason ?? DASH}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

function RevisionItem({ lineageId, rev, today, timezone }: { lineageId: string; rev: QuotationRevisionSummary; today: string; timezone?: string }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const day = dayKey(rev.createdAt, timezone);
  return (
    <tbody data-revision={rev.revisionNo}>
      <tr>
        <th scope="row">
          개정 {rev.revisionNo}
          {day ? ` (${relativeDay(day, today)})` : ''}
        </th>
        <td>{rev.createdBy.name ?? DASH}</td>
        <td>
          <StatusChip status={rev.effectiveStatus} />
        </td>
        <td>
          <button className="p-btn ghost" type="button" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen((v) => !v)} data-action="toggle-history">
            {open ? HISTORY_TEXT.collapse : HISTORY_TEXT.expand}
          </button>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={4}>
            <HistoryDetail lineageId={lineageId} revisionNo={rev.revisionNo} timezone={timezone} panelId={panelId} />
          </td>
        </tr>
      )}
    </tbody>
  );
}

export function RevisionHistory({ lineageId, revisions, now }: { lineageId: string; revisions: readonly QuotationRevisionSummary[]; /** 지금 시각(`n일 전`) — 테스트·점검이 고정한다 */ now?: Date }) {
  const timezone = useCompanySettings()?.timezone;
  const today = dayKey((now ?? new Date()).toISOString(), timezone) ?? '';
  const items = [...revisions].sort((a, b) => b.revisionNo - a.revisionNo);
  return (
    <section className="p-card" aria-labelledby="h-rev-history" {...stateAttrs(items.length === 0 ? 'empty' : undefined, 'quotation-history')}>
      <div className="p-card-h">
        <h2 id="h-rev-history">{HISTORY_TEXT.title}</h2>
      </div>
      {items.length === 0 ? (
        <EmptyContent title={HISTORY_TEXT.empty} icon={false} />
      ) : (
        <div className="c-tablewrap">
          <table className="p-table" data-slot="revisions">
            <thead>
              <tr>
                <th scope="col">개정</th>
                <th scope="col">작성자</th>
                <th scope="col">상태</th>
                <th scope="col">상태 이력</th>
              </tr>
            </thead>
            {items.map((r) => (
              <RevisionItem key={r.id} lineageId={lineageId} rev={r} today={today} timezone={timezone} />
            ))}
            {items.length === 1 && (
              <tbody>
                <tr>
                  <td colSpan={4} className="p-hint" data-slot="no-previous">
                    {HISTORY_TEXT.empty}
                  </td>
                </tr>
              </tbody>
            )}
          </table>
        </div>
      )}
    </section>
  );
}
