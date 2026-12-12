// @vitest-environment jsdom
/**
 * V8-FE 대시보드 (screen-spec §9.1) — 기간 필터 ↔ URL·조회 파라미터, 영역별 상태, 값 표시(통화별 금액·성공률·실패 사유).
 * 응답은 계약(2333c5c) 기준 가짜 응답 — 고정 시각(2026-12-09)·고정 데이터. **실서버 대조는 live 시험**(live-dashboard-flow).
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../src/api/client';
import { createQueryClient } from '../src/api/query';
import { FAKE_USERS } from '../src/auth/fakeUsers';
import { UserProvider } from '../src/auth/UserContext';
import { ApiProvider } from '../src/customer/api';
import { DashboardClock, DashboardPage, moneyText, ratePercent } from '../src/dashboard/DashboardPage';
import { customInvalid, periodFromParams, periodToParams, quarterRange, monthRange, shiftAt } from '../src/dashboard/period';
import { fakeFetch, json, problem, type Recorded } from './helpers/fakeFetch';

const NOW = new Date('2026-12-09T03:00:00.000Z');
const ASOF = '2026-12-09T05:05:00.000Z';
const U1 = { id: 'u-1', name: '지은솔' };
const U2 = { id: 'u-2', name: '한민재' };

export const PIPELINE = {
  asOf: ASOF,
  definition: '접근 가능한 열린 기회. 기준일은 예상 수주일.',
  periodFrom: '2026-12-01',
  periodTo: '2026-12-31',
  stages: [
    { stageId: 's2', stageKey: 'PROPOSAL', label: '제안', sortOrder: 20, count: 5, amounts: [{ currency: 'KRW', amount: '200000000' }] },
    { stageId: 's1', stageKey: 'QUALIFY', label: '자격 확인', sortOrder: 10, count: 4, amounts: [{ currency: 'KRW', amount: '100000000' }, { currency: 'USD', amount: '1200.50' }] },
    { stageId: 's3', stageKey: 'NEGOTIATION', label: '협상', sortOrder: 30, count: 2, amounts: [] },
  ],
  totalCount: 11,
  totalAmounts: [{ currency: 'KRW', amount: '300000000' }, { currency: 'USD', amount: '1200.50' }],
};
export const CLOSE = {
  asOf: ASOF,
  definition: '기간 내 종료 시각 기준.',
  periodFrom: '2026-12-01',
  periodTo: '2026-12-31',
  won: { count: 1, amounts: [{ currency: 'KRW', amount: '200000' }] },
  lost: { count: 1, amounts: [] },
  successRate: '0.5000',
  lostReasons: [{ codeId: 'c-1', code: 'PRICE', label: '가격', count: 1 }],
};
export const OWNERS = {
  asOf: ASOF,
  definition: '종료 시 담당자 기준.',
  periodFrom: '2026-12-01',
  periodTo: '2026-12-31',
  owners: [
    { user: U1, wonCount: 3, wonAmounts: [{ currency: 'KRW', amount: '900000' }], openCount: 2 },
    { user: U2, wonCount: 1, wonAmounts: [{ currency: 'KRW', amount: '100000' }], openCount: 0 },
  ],
};
export const QUOTES = {
  asOf: ASOF,
  definition: '계보별 최신 개정의 상태별 건수(현재 시점).',
  statuses: [
    { status: 'DRAFT', count: 2 },
    { status: 'PENDING_APPROVAL', count: 1 },
    { status: 'ACCEPTED', count: 0 },
  ],
  totalCount: 3,
};

type Overrides = Partial<Record<'pipeline-summary' | 'close-performance' | 'owner-performance' | 'quotation-summary', Response | ((r: Recorded) => Response)>>;

function server(over: Overrides = {}) {
  const bodies = { 'pipeline-summary': PIPELINE, 'close-performance': CLOSE, 'owner-performance': OWNERS, 'quotation-summary': QUOTES } as const;
  return fakeFetch(async (req) => {
    const key = new URL(req.url, 'http://x').pathname.split('/').pop() as keyof typeof bodies;
    const o = over[key];
    if (o) return typeof o === 'function' ? o(req) : o.clone();
    return json(bodies[key]);
  });
}

function Loc() {
  const l = useLocation();
  return <output data-testid="loc">{l.pathname + l.search}</output>;
}

function renderDash(fx: ReturnType<typeof fakeFetch>, url = '/dashboard') {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  const api = createApiClient({ fetch: fx.fetch, getCsrfToken: () => 'csrf' });
  const qc = createQueryClient();
  qc.setDefaultOptions({ queries: { retry: false, staleTime: 0 } });
  return render(
    <QueryClientProvider client={qc}>
      <ApiProvider value={api}>
        <UserProvider initialUser={{ ...FAKE_USERS.SALES_MANAGER }} settings={{ baseCurrency: 'KRW', currencyMinorUnit: 0, timezone: 'Asia/Seoul' } as never}>
          <DashboardClock.Provider value={() => NOW}>
            <MemoryRouter initialEntries={[url]}>
              <DashboardPage />
              <Loc />
            </MemoryRouter>
          </DashboardClock.Provider>
        </UserProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

const queryOf = (fx: ReturnType<typeof fakeFetch>, key: string) => {
  const c = [...fx.calls].reverse().find((x) => x.url.includes(`/reports/${key}`));
  return c ? new URL(c.url, 'http://x').searchParams : null;
};
const region = (name: string) => document.querySelector<HTMLElement>(`[data-state-region="${name}"]`)!;

beforeEach(() => sessionStorage.clear());
afterEach(() => cleanup());

describe('기간 계산(순수)', () => {
  it('월·분기 범위(양끝 포함)와 이동', () => {
    expect(monthRange('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(monthRange('2024-02')?.to).toBe('2024-02-29');
    expect(quarterRange('2026-Q4')).toEqual({ from: '2026-10-01', to: '2026-12-31' });
    expect(shiftAt('month', '2026-01', -1)).toBe('2025-12');
    expect(shiftAt('quarter', '2026-Q4', 1)).toBe('2027-Q1');
  });
  it('주소의 직접 입력 날짜는 달력에 있는 날짜만 받는다(형식 오류·없는 날짜는 빈 칸)', () => {
    const at = (q: string) => periodFromParams(new URLSearchParams(q), '2026-12-09');
    expect(at('period=custom&from=abc&to=2026-12-31')).toMatchObject({ kind: 'custom', from: '', to: '2026-12-31' });
    expect(at('period=custom&from=2026-13-45&to=2026-12-31').from).toBe('');
    expect(at('period=custom&from=2026-02-30&to=2026-12-31').from).toBe('');
    expect(at('period=custom&from=2026-00-10&to=2026-12-31').from).toBe('');
    expect(at('period=custom&from=2024-02-29&to=2026-12-31').from).toBe('2024-02-29');
    expect(customInvalid(at('period=custom&from=2026-13-45&to=2026-12-01'))).toBe(false);
  });
  it('기본값은 주입한 오늘의 이번 달, URL에는 기본값을 쓰지 않는다', () => {
    const p = periodFromParams(new URLSearchParams(), '2026-12-09');
    expect(p).toMatchObject({ kind: 'month', at: '2026-12', from: '2026-12-01', to: '2026-12-31' });
    expect(periodToParams(p, '2026-12-09').toString()).toBe('');
    expect(periodToParams({ ...p, at: '2026-11' }, '2026-12-09').toString()).toBe('at=2026-11');
    expect(periodFromParams(new URLSearchParams('period=all'), '2026-12-09')).toMatchObject({ kind: 'all', from: '', to: '' });
    expect(periodFromParams(new URLSearchParams('at=garbage'), '2026-12-09').at).toBe('2026-12');
    expect(customInvalid(periodFromParams(new URLSearchParams('period=custom&from=2026-12-10&to=2026-12-01'), '2026-12-09'))).toBe(true);
  });
});

describe('표시 값', () => {
  it('금액은 통화별로 나열(합산 없음), 없으면 —', () => {
    expect(moneyText([{ currency: 'KRW', amount: '1000' }, { currency: 'USD', amount: '3' }])).toBe('1,000원 · 3.00 USD');
    expect(moneyText([])).toBe('—');
  });
  it('성공률은 서버 문자열의 소수점만 옮긴다', () => {
    expect(ratePercent('0.5000')).toBe('50.0%');
    expect(ratePercent('0.6667')).toBe('66.7%');
    expect(ratePercent('0.0625')).toBe('6.3%');
    expect(ratePercent('1.0000')).toBe('100.0%');
    expect(ratePercent('0.0000')).toBe('0.0%');
  });
});

describe('대시보드 화면', () => {
  it('기본: 이번 달 기간으로 세 영역을 조회, 견적 현황은 기간 없이 조회', async () => {
    const fx = server();
    renderDash(fx);
    await waitFor(() => expect(region('dashboard-quotations').getAttribute('data-state')).toBe('success'));
    await waitFor(() => expect(region('dashboard-owners').getAttribute('data-state')).toBe('success'));
    for (const k of ['pipeline-summary', 'close-performance', 'owner-performance']) {
      expect(queryOf(fx, k)!.get('from')).toBe('2026-12-01');
      expect(queryOf(fx, k)!.get('to')).toBe('2026-12-31');
    }
    expect(queryOf(fx, 'quotation-summary')!.has('from')).toBe(false);
    expect(screen.getByText('2026년 12월')).toBeTruthy();
    expect(screen.getByText('견적 현황')).toBeTruthy();
    expect(screen.getByText('현재 시점 · 기간 필터 적용 안 함')).toBeTruthy();
  });

  it('파이프라인: 서버 합계·단계 순서(sortOrder)·건수·통화별 금액, 막대는 장식', async () => {
    renderDash(server());
    await waitFor(() => expect(region('dashboard-pipeline').getAttribute('data-state')).toBe('success'));
    const total = document.querySelector('[data-slot="pipeline-total"]')!.textContent!;
    expect(total).toContain('11건');
    expect(total).toContain('300,000,000원 · 1,200.50 USD');
    const rows = [...document.querySelectorAll('[data-slot="pipeline-stages"] tbody tr')];
    expect(rows.map((r) => r.querySelector('th')!.textContent)).toEqual(['자격 확인', '제안', '협상']);
    expect(rows[0]!.textContent).toContain('4건');
    expect(rows[0]!.textContent).toContain('100,000,000원 · 1,200.50 USD');
    expect(rows[2]!.textContent).toContain('—');
    expect(document.querySelectorAll('.c-dash-bar[aria-hidden="true"]').length).toBeGreaterThan(0);
    // 기간이 걸려 있으면 단계 링크 없음(영업기회 목록에는 예상 수주일 필터가 없어 건수가 달라진다)
    expect(document.querySelector('[data-slot="pipeline-stages"] a')).toBeNull();
    expect(screen.getAllByText(/기준 2026-12-09 14:05/).length).toBe(4);
  });

  it('전체 기간이면 단계가 해당 단계 필터가 걸린 영업기회 테이블로 연결된다', async () => {
    renderDash(server(), '/dashboard?period=all');
    await waitFor(() => expect(region('dashboard-pipeline').getAttribute('data-state')).toBe('success'));
    const a = within(document.querySelector('[data-slot="pipeline-stages"]') as HTMLElement).getByRole('link', { name: '제안' });
    expect(a.getAttribute('href')).toBe('/opportunities?stage=s2');
  });

  it('성공·실패: 건수·금액·성공률(서버 값)·실패 사유, 성공률 null이면 자료 없음', async () => {
    renderDash(server());
    await waitFor(() => expect(region('dashboard-close').getAttribute('data-state')).toBe('success'));
    const stats = document.querySelector('[data-slot="close-stats"]')!.textContent!;
    expect(stats).toContain('1건');
    expect(stats).toContain('200,000원');
    expect(stats).toContain('50.0%');
    expect(stats).toContain('성공 1 / 종료 2');
    expect(document.querySelector('[data-slot="lost-reasons"]')!.textContent).toContain('가격');
    cleanup();
    renderDash(server({ 'close-performance': json({ ...CLOSE, won: { count: 0, amounts: [] }, lost: { count: 2, amounts: [] }, successRate: null, lostReasons: [] }) }));
    await waitFor(() => expect(region('dashboard-close').getAttribute('data-state')).toBe('success'));
    expect(document.querySelector('[data-slot="close-stats"]')!.textContent).toContain('자료 없음');
  });

  it('담당자별·견적 현황(0건 상태 포함, 상태 이름은 기존 매핑)', async () => {
    renderDash(server());
    await waitFor(() => expect(region('dashboard-owners').getAttribute('data-state')).toBe('success'));
    const owners = [...document.querySelectorAll('[data-slot="owners"] tbody tr')].map((r) => r.textContent);
    expect(owners[0]).toContain('지은솔');
    expect(owners[0]).toContain('3건');
    expect(owners[0]).toContain('900,000원');
    expect(owners[0]).toContain('2건');
    await waitFor(() => expect(region('dashboard-quotations').getAttribute('data-state')).toBe('success'));
    const q = [...document.querySelectorAll('[data-slot="quotation-statuses"] tbody tr')].map((r) => r.textContent);
    expect(q).toEqual(['작성중2건', '승인대기1건', '수락됨0건']);
  });

  it('기간 필터: 이전 달·분기별·직접 입력이 URL과 조회 파라미터를 바꾼다(키보드 조작 가능한 버튼·라디오)', async () => {
    const u = userEvent.setup({ delay: null });
    const fx = server();
    renderDash(fx);
    await waitFor(() => expect(region('dashboard-owners').getAttribute('data-state')).toBe('success'));
    await u.click(screen.getByRole('button', { name: '이전 기간' }));
    expect(screen.getByTestId('loc').textContent).toBe('/dashboard?at=2026-11');
    await waitFor(() => expect(queryOf(fx, 'pipeline-summary')!.get('from')).toBe('2026-11-01'));
    expect(queryOf(fx, 'close-performance')!.get('to')).toBe('2026-11-30');
    await u.click(screen.getByRole('radio', { name: '분기별' }));
    expect(screen.getByTestId('loc').textContent).toBe('/dashboard?period=quarter');
    await waitFor(() => expect(queryOf(fx, 'owner-performance')!.get('from')).toBe('2026-10-01'));
    await u.click(screen.getByRole('radio', { name: '전체' }));
    await waitFor(() => expect(queryOf(fx, 'pipeline-summary')!.has('from')).toBe(false));
  });

  it('직접 입력: 시작일이 종료일보다 늦으면 조회하지 않고 안내', async () => {
    const fx = server();
    renderDash(fx, '/dashboard?period=custom&from=2026-12-10&to=2026-12-01');
    await waitFor(() => expect(region('dashboard-quotations').getAttribute('data-state')).toBe('success'));
    expect(screen.getByRole('alert').textContent).toContain('시작일이 종료일보다 늦을 수 없습니다.');
    expect(fx.calls.some((c) => c.url.includes('pipeline-summary'))).toBe(false);
  });

  it('영역 단위 상태: 한 영역이 실패·없음이어도 나머지는 그려진다(종료 0건이어도 성공률 자료 없음으로 그린다)', async () => {
    renderDash(
      server({
        'pipeline-summary': problem(500, 'INTERNAL_ERROR'),
        'owner-performance': json({ ...OWNERS, owners: [] }),
        'close-performance': json({ ...CLOSE, won: { count: 0, amounts: [] }, lost: { count: 0, amounts: [] }, successRate: null, lostReasons: [] }),
      }),
    );
    await waitFor(() => expect(region('dashboard-quotations').getAttribute('data-state')).toBe('success'));
    await waitFor(() => expect(region('dashboard-pipeline').getAttribute('data-state')).toBe('error'));
    expect(region('dashboard-pipeline').querySelector('[data-action="retry"]')).toBeTruthy();
    await waitFor(() => expect(region('dashboard-owners').getAttribute('data-state')).toBe('empty'));
    expect(region('dashboard-owners').textContent).toContain('해당 기간의 데이터가 없습니다.');
    await waitFor(() => expect(region('dashboard-close').getAttribute('data-state')).toBe('success'));
    const stats = region('dashboard-close').querySelector('[data-slot="close-stats"]')!.textContent!;
    expect(stats).toContain('0건');
    expect(stats).toContain('자료 없음');
    expect(region('dashboard-close').querySelector('[data-slot="rate-basis"]')).toBeNull();
  });

  it('권한 없음(403)은 영역마다 되풀이하지 않고 화면 단위로 한 번 — 요청 참조 포함', async () => {
    renderDash(server({ 'pipeline-summary': problem(403, 'FORBIDDEN'), 'close-performance': problem(403, 'FORBIDDEN'), 'owner-performance': problem(403, 'FORBIDDEN'), 'quotation-summary': problem(403, 'FORBIDDEN') }));
    await waitFor(() => expect(region('page').getAttribute('data-error')).toBe('forbidden'));
    expect(document.body.textContent!.match(/이 화면을 볼 권한이 없습니다\./g)).toHaveLength(1);
    expect(document.querySelector('[data-area]')).toBeNull();
    expect(region('page').textContent).toContain('요청 참조');
  });

  it('서버 422(from 필드 OUT_OF_RANGE)는 기간 필터 아래에 서버 문구로 보인다', async () => {
    const err = () => problem(422, 'VALIDATION_ERROR', { errors: [{ field: 'from', code: 'OUT_OF_RANGE', message: '시작일은 종료일보다 늦을 수 없습니다.' }] });
    renderDash(server({ 'pipeline-summary': err, 'close-performance': err, 'owner-performance': err }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('시작일은 종료일보다 늦을 수 없습니다.'));
    expect(document.querySelector('[data-slot="period"]')!.contains(screen.getByRole('alert'))).toBe(true);
    await waitFor(() => expect(region('dashboard-quotations').getAttribute('data-state')).toBe('success'));
    expect(region('dashboard-pipeline').textContent).not.toContain('집계를 불러오지 못했습니다.');
  });

  it('ⓘ 설명: 서버 definition 코드를 정의 본문(§9.1)으로 바꿔 보이고, 모르는 코드는 코드 글자를 노출하지 않는다', async () => {
    const codes = { 'pipeline-summary': PIPELINE, 'close-performance': CLOSE, 'owner-performance': OWNERS, 'quotation-summary': QUOTES };
    const withCode = (key: keyof typeof codes, definition: string) => json({ ...codes[key], definition });
    renderDash(
      server({
        'pipeline-summary': withCode('pipeline-summary', 'PIPELINE_OPEN_BY_EXPECTED_CLOSE_V1'),
        'close-performance': withCode('close-performance', 'CLOSED_BY_CLOSED_AT_V1'),
        'owner-performance': withCode('owner-performance', 'OWNER_CLOSED_OWNER_V1'),
        'quotation-summary': withCode('quotation-summary', 'QUOTATION_FUTURE_V9'),
      }),
    );
    await waitFor(() => expect(region('dashboard-quotations').getAttribute('data-state')).toBe('success'));
    await waitFor(() => expect(region('dashboard-owners').getAttribute('data-state')).toBe('success'));
    const defs = [...document.querySelectorAll('.c-dash-def')].map((e) => e.textContent!);
    expect(defs).toHaveLength(3);
    expect(defs[0]).toContain('예상 수주일');
    expect(defs[1]).toContain('성공 / (성공 + 실패)');
    expect(defs[2]).toContain('종료 시 담당자');
    expect(document.body.textContent).not.toMatch(/[A-Z]+_[A-Z0-9_]+_V\d/);
  });

  it('로딩 문구', async () => {
    renderDash(server({ 'pipeline-summary': (() => new Promise<Response>(() => {})) as never }));
    await waitFor(() => expect(region('dashboard-pipeline').getAttribute('data-state')).toBe('loading'));
    expect(region('dashboard-pipeline').textContent).toContain('··· 집계 중입니다.');
    expect(region('dashboard-pipeline').getAttribute('aria-busy')).toBe('true');
  });
});
