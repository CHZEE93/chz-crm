/**
 * 단계 이력 탭 (screen-spec §5 "변경 이력", V3-FE) — `GET /opportunities/{id}/stage-history`.
 * 시각 · 변경(이전 → 다음 단계, 전이 종류) · 행위자 · 사유. 서버는 시각 오름차순으로 주고, 화면은 **최신이 위**로 보인다.
 * 조회만으로는 이력이 생기지 않는다. 상태 영역 이름: `opportunity-stage-history`(loading·empty·error).
 */
import { useQuery } from '@tanstack/react-query';
import { useCompanySettings } from '../auth/UserContext';
import { EmptyContent, ErrorContent, LoadingBox, stateAttrs } from '../ui/states';
import { fetchStageHistory, useApi, type StageHistoryEntry } from './api';
import { DASH } from './lists';

export const HISTORY_TEXT = {
  title: '단계 이력',
  note: '조회만으로는 이력이 생기지 않습니다.',
  loading: '단계 이력을 불러오는 중입니다.',
  empty: '기록된 단계 변경이 없습니다.',
  error: '단계 이력을 불러오지 못했습니다.',
} as const;

const TRANSITION_LABEL: Record<StageHistoryEntry['transition'], string> = {
  ADVANCE: '다음 단계로 이동',
  REGRESS: '이전 단계로 되돌림',
  WIN: '성공(견적 수락)',
  LOSE: '실패 처리',
  REOPEN: '재개',
  TRANSFER: '소유자 이관',
};

/** 기업 시간대의 `2026-11-30 14:20` */
export function timeIn(iso: string, timezone = 'Asia/Seoul'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d);
}

/** 변경 열 — 이전 → 다음 단계(상태가 바뀐 전이는 상태 이름) */
export function changeText(e: StageHistoryEntry): string {
  if (e.transition === 'TRANSFER') return `소유자 → ${e.owner.name ?? DASH}`;
  if (e.transition === 'LOSE') return `${e.fromStage?.label ?? DASH} → 실패${e.lossReason ? ` (${e.lossReason.label})` : ''}`;
  if (e.transition === 'REOPEN') return `실패 → ${e.toStage.label}`;
  if (e.transition === 'WIN') return `${e.fromStage?.label ?? DASH} → 성공`;
  return `${e.fromStage?.label ?? DASH} → ${e.toStage.label}`;
}

export function StageHistoryTab({ id }: { id: string }) {
  const api = useApi();
  const tz = useCompanySettings()?.timezone;
  const q = useQuery({ queryKey: ['opportunities', 'detail', id, 'stage-history'], queryFn: ({ signal }) => fetchStageHistory(api, id, signal) });
  const items = q.data ? [...q.data.data.items].reverse() : [];
  const kind = q.isError ? 'error' : !q.data ? 'loading' : items.length === 0 ? 'empty' : undefined;
  return (
    <section className="p-card" aria-labelledby="h-stage-history" {...stateAttrs(kind, 'opportunity-stage-history')}>
      <div className="p-card-h">
        <h2 id="h-stage-history">{HISTORY_TEXT.title}</h2>
        <span className="p-hint">{HISTORY_TEXT.note}</span>
      </div>
      {kind === 'loading' ? (
        <LoadingBox text={HISTORY_TEXT.loading} />
      ) : kind === 'error' ? (
        <ErrorContent error={q.error} title={HISTORY_TEXT.error} onRetry={() => void q.refetch()} />
      ) : kind === 'empty' ? (
        <EmptyContent title={HISTORY_TEXT.empty} icon={false} />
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
              {items.map((e) => (
                <tr key={e.id} data-transition={e.transition}>
                  <td>{timeIn(e.changedAt, tz)}</td>
                  <td className="c-hist-chg">
                    {changeText(e)} <span className="p-hint">{TRANSITION_LABEL[e.transition]}</span>
                  </td>
                  <td>{e.changedBy.name ?? DASH}</td>
                  <td className="c-hist-chg">{e.reason ?? DASH}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
