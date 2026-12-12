/**
 * 대시보드 (`/dashboard`, screen-spec §9.1, V8-FE) — 대시보드·설정 유형(내용 폭 카드). 영역 다섯(기간 필터 + 네 조회):
 *
 *   기간 필터       월별 | 분기별 | 직접 입력 | 전체 — URL(`?period=…`), 기본 이번 달. pipeline·close·owner 세 영역에만 적용(견적 현황은 현재 시점)
 *   dashboard-pipeline    파이프라인 현황: 진행 중 기회 건수·예상 공급가액 + 단계별 건수·금액(막대 + 표). 기준일 = 예상 수주일
 *   dashboard-close       성공·실패 요약: 성공 건수·금액 / 실패 건수 / 성공률 + 실패 사유. 기준일 = 종료일
 *   dashboard-owners      담당자별 실적(종료 시 담당자 기준)
 *   dashboard-quotations  견적 현황(계보별 최신 개정의 상태별 건수, 기간 필터 미적용)
 * 영역마다 조회가 따로라 로딩·오류·권한 없음·없음·정상을 영역 단위로 그린다(`data-state-region` = 위 이름). 한 영역의 실패가 다른 영역을 막지 않는다.
 *
 * 값은 서버가 준 그대로다: 건수·금액·합계·성공률을 화면에서 다시 더하거나 계산하지 않는다(금액은 통화별 배열 — 통화 간 합산 없음).
 * 막대는 CSS(폭 = 비율)이고 장식이다(aria-hidden) — 같은 값이 옆 글자·표에 있다. 막대 비율만 숫자로 계산한다(금액은 기업 기준 통화만).
 */
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { clockIn, dayKey } from '../activity/time';
import { formatMoney } from '../api/decimal';
import type { Money } from '../api/generated';
import { isApiError } from '../api/problem';
import { useCompanySettings } from '../auth/UserContext';
import { useApi } from '../customer/api';
import { RefreshButton, SegmentFilter, formatCount } from '../list/ListParts';
import { STATUS_LABEL } from '../quotation/api';
import { ForbiddenState } from '../pages/states';
import { ErrorContent, LoadingBox, StateRegion, type StateKind } from '../ui/states';
import { useReport, type CloseSummary, type OwnerSummary, type PipelineSummary, type QuotationSummary, type ReportRange } from './api';
import { customInvalid, periodFromParams, periodLabel, periodOfKind, periodToParams, shiftAt, type Period, type PeriodKind } from './period';

/** 오늘(기업 시간대)을 정하는 시각. 테스트·점검이 고정 시각을 넣는다 */
export const DashboardClock = createContext<() => Date>(() => new Date());

export const DASHBOARD_TEXTS = {
  loading: '··· 집계 중입니다.',
  empty: '해당 기간의 데이터가 없습니다.',
  forbidden: '이 화면을 볼 권한이 없습니다.',
  noRate: '자료 없음',
  quotationScope: '현재 시점 · 기간 필터 적용 안 함',
  invalidRange: '시작일이 종료일보다 늦을 수 없습니다.',
} as const;

/**
 * 서버 `definition`은 지표 정의 **코드**다(`PIPELINE_OPEN_BY_EXPECTED_CLOSE_V1` 등, 본문은 data-model §5). ⓘ에는 정의 본문(screen-spec §9.1 표)을 보인다.
 * 모르는 코드(새 정의 버전)는 코드 글자를 그대로 보이지 않고 ⓘ 줄을 만들지 않는다. 문장으로 온 값은 그대로 쓴다.
 */
export const DEFINITION_TEXT: Readonly<Record<string, string>> = {
  PIPELINE_OPEN_BY_EXPECTED_CLOSE_V1: '접근 가능한 열린 기회의 고유 건수와 예상 공급가액 합. 단계별 값은 현재 단계로 나눈 것으로 영업기회 목록·Kanban과 같다. 기간은 예상 수주일 기준.',
  CLOSED_BY_CLOSED_AT_V1: '기간 내 종료 시각 기준. 금액은 수락 견적의 공급가액(ERP 주문 금액과 별개). 재개된 실패는 제외. 성공률 = 성공 / (성공 + 실패), 분모가 0이면 자료 없음.',
  OWNER_CLOSED_OWNER_V1: '종료 시 담당자 기준 성공 건수·금액. 진행 중은 기간과 무관한 현재 담당 건수.',
  QUOTATION_LATEST_EFFECTIVE_STATUS_V1: '계보별 최신 개정의 유효 상태(만료 반영)별 건수. 현재 시점이며 기간 필터는 적용하지 않는다.',
};
export function definitionText(definition: string): string | null {
  const known = DEFINITION_TEXT[definition];
  if (known) return known;
  return /^[A-Z0-9_]+$/.test(definition) ? null : definition;
}

const KIND_OPTIONS = [
  { value: 'month', label: '월별' },
  { value: 'quarter', label: '분기별' },
  { value: 'custom', label: '직접 입력' },
  { value: 'all', label: '전체' },
] as const;

/** 통화별 금액 나열(통화 간 합산 없음). KRW는 `원`, 그 밖은 뒤에 통화 코드 */
export function moneyText(amounts: readonly Money[]): string {
  if (amounts.length === 0) return '—';
  return amounts.map((m) => (m.currency === 'KRW' ? `${formatMoney(m.amount, m.currency)}원` : `${formatMoney(m.amount, m.currency)} ${m.currency}`)).join(' · ');
}

/** 서버 소수 문자열(`"0.5000"`) → 퍼센트 한 자리(`50.0%`). 소수점을 옮기고 자리 맞춤만 한다(비율을 다시 계산하지 않는다) */
export function ratePercent(rate: string): string {
  const [i = '0', f = ''] = rate.split('.');
  const hundredths = BigInt(i + (f + '0000').slice(0, 4)); // 0.6667 → 6667(= 66.67%)
  const tenths = (hundredths + 5n) / 10n; // 반올림해 한 자리
  return `${tenths / 10n}.${tenths % 10n}%`;
}

const amountIn = (amounts: readonly Money[], currency: string) => amounts.find((m) => m.currency === currency)?.amount;
const ratio = (value: number, max: number) => (max > 0 && value > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0);

function Bar({ pct }: { pct: number }) {
  return (
    <span className="c-dash-bar" aria-hidden="true">
      <i style={{ width: `${pct}%` }} />
    </span>
  );
}

function asOfText(asOf: string, tz?: string): string {
  const d = dayKey(asOf, tz);
  return d ? `기준 ${d} ${clockIn(asOf, tz)}` : '';
}

// ---------------------------------------------------------------- 영역 틀(상태 5종)

interface AreaProps<T extends { asOf: string; definition: string }> {
  region: string;
  title: string;
  titleId: string;
  note?: string;
  query: UseQueryResult<T>;
  isEmpty: (data: T) => boolean;
  tz?: string;
  disabled?: string;
  children: (data: T) => ReactNode;
}

function Area<T extends { asOf: string; definition: string }>({ region, title, titleId, note, query, isEmpty, tz, disabled, children }: AreaProps<T>) {
  let kind: StateKind;
  let body: ReactNode;
  if (disabled) {
    kind = 'empty';
    body = <p className="p-hint c-dash-msg">{disabled}</p>;
  } else if (query.isError) {
    const forbidden = isApiError(query.error) && query.error.status === 403;
    kind = 'error';
    body = forbidden ? (
      <div className="p-empty">
        <b>{DASHBOARD_TEXTS.forbidden}</b>
      </div>
    ) : (
      <ErrorContent error={query.error} title="집계를 불러오지 못했습니다." onRetry={() => void query.refetch()} />
    );
  } else if (query.data === undefined) {
    kind = 'loading';
    body = <LoadingBox text={DASHBOARD_TEXTS.loading} />;
  } else if (isEmpty(query.data)) {
    kind = 'empty';
    body = (
      <div className="p-empty">
        <b>{DASHBOARD_TEXTS.empty}</b>
      </div>
    );
  } else {
    kind = 'success';
    body = children(query.data);
  }
  const data = !disabled && !query.isError ? query.data : undefined;
  return (
    <section className="p-card c-dash-card" aria-labelledby={titleId} data-area={region}>
      <header className="c-dash-head">
        <h2 id={titleId}>{title}</h2>
        {note && <span className="c-dash-note">{note}</span>}
        <span className="c-spacer" />
        {data && <span className="c-dash-asof">{asOfText(data.asOf, tz)}</span>}
        {query.isFetching && data !== undefined && <span className="c-spin" aria-hidden="true" />}
      </header>
      <StateRegion kind={kind} region={region} className="c-dash-body">
        {body}
      </StateRegion>
      {data && kind === 'success' && definitionText(data.definition) && <p className="c-dash-def">ⓘ {definitionText(data.definition)}</p>}
    </section>
  );
}

// ---------------------------------------------------------------- 영역

function PipelineBody({ data, baseCurrency, linkStages }: { data: PipelineSummary; baseCurrency: string; linkStages: boolean }) {
  const stages = [...data.stages].sort((a, b) => a.sortOrder - b.sortOrder);
  const maxCount = Math.max(0, ...stages.map((s) => s.count));
  const amountOf = (s: (typeof stages)[number]) => Number(amountIn(s.amounts, baseCurrency) ?? 0);
  const maxAmount = Math.max(0, ...stages.map(amountOf));
  const hasBase = stages.some((s) => amountIn(s.amounts, baseCurrency) !== undefined);
  return (
    <>
      <p className="c-dash-total" data-slot="pipeline-total">
        진행 중 기회 <b>{formatCount(data.totalCount)}건</b> · 예상 공급가액 <b>{moneyText(data.totalAmounts)}</b>
      </p>
      <table className="p-table c-dash-table" data-slot="pipeline-stages">
        <caption className="c-sr">단계별 건수·금액</caption>
        <thead>
          <tr>
            <th scope="col">단계</th>
            <th scope="col">건수</th>
            <th scope="col">예상 공급가액</th>
          </tr>
        </thead>
        <tbody>
          {stages.map((s) => (
            <tr key={s.stageId} data-stage={s.stageKey}>
              <th scope="row">
                {linkStages ? (
                  <Link className="p-link" to={`/opportunities?stage=${encodeURIComponent(s.stageId)}`}>
                    {s.label}
                  </Link>
                ) : (
                  s.label
                )}
              </th>
              <td>
                <Bar pct={ratio(s.count, maxCount)} />
                <span className="c-dash-val">{formatCount(s.count)}건</span>
              </td>
              <td>
                {hasBase && <Bar pct={ratio(amountOf(s), maxAmount)} />}
                <span className="c-dash-val">{moneyText(s.amounts)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function LostReasons({ rows }: { rows: CloseSummary['lostReasons'] }) {
  const max = Math.max(0, ...rows.map((r) => r.count));
  return (
    <table className="p-table c-dash-table" data-slot="lost-reasons">
      <caption className="c-sr">실패 사유별 건수</caption>
      <thead>
        <tr>
          <th scope="col">사유</th>
          <th scope="col">건수</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.codeId}>
            <th scope="row">{r.label}</th>
            <td>
              <Bar pct={ratio(r.count, max)} />
              <span className="c-dash-val">{formatCount(r.count)}건</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CloseBody({ data }: { data: CloseSummary }) {
  return (
    <>
      <div className="c-dash-stats" data-slot="close-stats">
        <div className="c-dash-stat">
          <span className="c-dash-k">성공</span>
          <b className="c-dash-big">{formatCount(data.won.count)}건</b>
          <span>{moneyText(data.won.amounts)}</span>
        </div>
        <div className="c-dash-stat">
          <span className="c-dash-k">실패</span>
          <b className="c-dash-big">{formatCount(data.lost.count)}건</b>
        </div>
        <div className="c-dash-stat">
          <span className="c-dash-k">성공률</span>
          <b className="c-dash-big">{data.successRate === null ? DASHBOARD_TEXTS.noRate : ratePercent(data.successRate)}</b>
          {data.successRate !== null && (
            <span data-slot="rate-basis">
              성공 {formatCount(data.won.count)} / 종료 {formatCount(data.won.count + data.lost.count)}
            </span>
          )}
        </div>
      </div>
      <h3 className="c-dash-sub">실패 사유</h3>
      {data.lostReasons.length === 0 ? <p className="p-hint c-dash-msg">기록된 실패 사유가 없습니다.</p> : <LostReasons rows={data.lostReasons} />}
    </>
  );
}

function OwnersBody({ data }: { data: OwnerSummary }) {
  const max = Math.max(0, ...data.owners.map((o) => o.wonCount));
  return (
    <table className="p-table c-dash-table" data-slot="owners">
      <caption className="c-sr">담당자별 성공 건수·금액과 진행 중 기회</caption>
      <thead>
        <tr>
          <th scope="col">담당자</th>
          <th scope="col">성공 건수</th>
          <th scope="col">성공 금액</th>
          <th scope="col">진행 중</th>
        </tr>
      </thead>
      <tbody>
        {data.owners.map((o) => (
          <tr key={o.user.id}>
            <th scope="row">{o.user.name}</th>
            <td>
              <Bar pct={ratio(o.wonCount, max)} />
              <span className="c-dash-val">{formatCount(o.wonCount)}건</span>
            </td>
            <td>{moneyText(o.wonAmounts)}</td>
            <td>{formatCount(o.openCount)}건</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function QuotationBody({ data }: { data: QuotationSummary }) {
  const max = Math.max(0, ...data.statuses.map((s) => s.count));
  return (
    <>
      <p className="c-dash-total" data-slot="quotation-total">
        견적 <b>{formatCount(data.totalCount)}건</b>
      </p>
      <table className="p-table c-dash-table" data-slot="quotation-statuses">
        <caption className="c-sr">견적 상태별 건수</caption>
        <thead>
          <tr>
            <th scope="col">상태</th>
            <th scope="col">건수</th>
          </tr>
        </thead>
        <tbody>
          {data.statuses.map((s) => (
            <tr key={s.status} data-status={s.status}>
              <th scope="row">{(STATUS_LABEL as Record<string, string>)[s.status] ?? s.status}</th>
              <td>
                <Bar pct={ratio(s.count, max)} />
                <span className="c-dash-val">{formatCount(s.count)}건</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

// ---------------------------------------------------------------- 기간 필터

function PeriodBar({ period, today, tz, message, onChange, onRefresh }: { period: Period; today: string; tz?: string; message?: string; onChange: (p: Period) => void; onRefresh: () => void }) {
  const stepper = period.kind === 'month' || period.kind === 'quarter';
  const step = (d: number) => {
    if (period.kind !== 'month' && period.kind !== 'quarter') return;
    onChange(periodFromParams(new URLSearchParams({ period: period.kind, at: shiftAt(period.kind, period.at, d) }), today));
  };
  return (
    <section className="p-card c-dash-filter" aria-label="기간 필터" data-slot="period">
      <SegmentFilter label="기간 종류" name="period" options={KIND_OPTIONS} value={period.kind} onChange={(v) => onChange(periodOfKind(v as PeriodKind, today, period))} />
      {stepper && (
        <span className="c-dash-step">
          <button className="p-btn icon" type="button" aria-label="이전 기간" onClick={() => step(-1)} data-action="period-prev">
            ‹
          </button>
          <b data-slot="period-label">{periodLabel(period)}</b>
          <button className="p-btn icon" type="button" aria-label="다음 기간" onClick={() => step(1)} data-action="period-next">
            ›
          </button>
        </span>
      )}
      {period.kind === 'custom' && (
        <span className="c-dash-custom">
          <label>
            <span className="c-dash-k">시작일</span>
            <input className="p-input" type="date" value={period.from} onChange={(e) => onChange({ ...period, from: e.target.value })} />
          </label>
          <label>
            <span className="c-dash-k">종료일</span>
            <input className="p-input" type="date" value={period.to} onChange={(e) => onChange({ ...period, to: e.target.value })} />
          </label>
        </span>
      )}
      {period.kind === 'all' && <b>{periodLabel(period)}</b>}
      <span className="c-dash-tz">{tz ?? ''}</span>
      <span className="c-spacer" />
      <RefreshButton onRefresh={onRefresh} />
      {message && (
        <p className="c-dash-invalid" role="alert">
          <span className="c-ico-danger" aria-hidden="true">
            ⚠
          </span>{' '}
          {message}
        </p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- 화면

export function DashboardPage() {
  const api = useApi();
  const qc = useQueryClient();
  const settings = useCompanySettings();
  const tz = settings?.timezone;
  const baseCurrency = settings?.baseCurrency ?? 'KRW';
  const clock = useContext(DashboardClock);
  const today = useMemo(() => dayKey(clock().toISOString(), tz) ?? '', [clock, tz]);
  const [sp, setSp] = useSearchParams();
  const period = periodFromParams(sp, today);
  const range: ReportRange = { from: period.from, to: period.to };
  const invalid = customInvalid(period);
  const pipeline = useReport<PipelineSummary>(api, 'pipeline-summary', range, !invalid);
  const close = useReport<CloseSummary>(api, 'close-performance', range, !invalid);
  const owners = useReport<OwnerSummary>(api, 'owner-performance', range, !invalid);
  const quotations = useReport<QuotationSummary>(api, 'quotation-summary', range);
  const errors = [pipeline, close, owners, quotations].map((q) => q.error).filter(isApiError);
  // 한 권한(report.read)이라 403은 영역이 아니라 화면 전체의 일이다 — 영역마다 같은 문구를 되풀이하지 않는다
  const forbidden = errors.find((e) => e.status === 403);
  // 서버 422(from/to 필드 오류, 예: OUT_OF_RANGE)는 기간 필터 아래에 보인다(화면은 제출 전에 막지만 서버가 먼저 거절하면)
  const serverRange = [pipeline, close, owners].map((q) => q.error).filter(isApiError).flatMap((e) => (e.status === 422 ? e.problem.errors : [])).find((f) => f.field === 'from' || f.field === 'to')?.message;
  const rangeMessage = invalid ? DASHBOARD_TEXTS.invalidRange : serverRange;
  const disabled = rangeMessage;
  const setPeriod = (p: Period) => setSp(periodToParams(p, today), { replace: true });
  if (forbidden) {
    return (
      <div className="c-page c-dash" data-screen="dashboard">
        <ForbiddenState traceId={forbidden.traceId ?? undefined} />
      </div>
    );
  }
  return (
    <div className="c-page c-dash" data-screen="dashboard">
      <PeriodBar period={period} today={today} tz={tz} message={rangeMessage} onChange={setPeriod} onRefresh={() => void qc.invalidateQueries({ queryKey: ['reports'] })} />
      <Area region="dashboard-pipeline" title="파이프라인 현황" titleId="dash-pipeline" note="예상 수주일 기준" query={pipeline} tz={tz} disabled={disabled} isEmpty={(d) => d.totalCount === 0}>
        {(d) => <PipelineBody data={d} baseCurrency={baseCurrency} linkStages={period.kind === 'all'} />}
      </Area>
      <Area region="dashboard-close" title="성공·실패 요약" titleId="dash-close" note="종료일 기준" query={close} tz={tz} disabled={disabled} isEmpty={() => false}>
        {(d) => <CloseBody data={d} />}
      </Area>
      <Area region="dashboard-owners" title="담당자별 실적" titleId="dash-owners" note="종료 시 담당자 기준" query={owners} tz={tz} disabled={disabled} isEmpty={(d) => d.owners.length === 0}>
        {(d) => <OwnersBody data={d} />}
      </Area>
      <Area region="dashboard-quotations" title="견적 현황" titleId="dash-quotations" note={DASHBOARD_TEXTS.quotationScope} query={quotations} tz={tz} isEmpty={(d) => d.totalCount === 0}>
        {(d) => <QuotationBody data={d} />}
      </Area>
    </div>
  );
}
