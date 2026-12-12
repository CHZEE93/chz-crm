/**
 * 대시보드 기간 필터 (screen-spec §9.1: `월별 | 분기별 | 직접입력`, 기본 이번 달) — URL ↔ 조회 기간.
 *
 *   ?period=all                      기간 없음(전체)
 *   ?period=month&at=2026-12         월(없으면 이번 달)
 *   ?period=quarter&at=2026-Q4       분기(없으면 이번 분기)
 *   ?period=custom&from=…&to=…       직접 입력(YYYY-MM-DD, 양끝 포함)
 * 기본값은 URL에 쓰지 않는다(`period` 없음 = 이번 달). 오늘 날짜는 호출자가 넣는다(`today` = 기업 시간대의 YYYY-MM-DD) — 현재 시각에 직접 의존하지 않는다.
 */
export type PeriodKind = 'all' | 'month' | 'quarter' | 'custom';
export const PERIOD_KINDS: readonly PeriodKind[] = ['all', 'month', 'quarter', 'custom'];

export interface Period {
  kind: PeriodKind;
  /** month: `YYYY-MM`, quarter: `YYYY-Qn`, 그 밖: '' */
  at: string;
  /** 조회 기간(양끝 포함, YYYY-MM-DD). all이면 둘 다 '' */
  from: string;
  to: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** 형식만이 아니라 달력에 있는 날짜인가(2026-13-45·2026-02-30 제외) — 날짜 입력칸에 넣을 수 없는 값을 주소에서 받지 않는다 */
const isDate = (v: string) => {
  const t = DATE_RE.test(v) ? Date.parse(`${v}T00:00:00Z`) : NaN;
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
};
const MONTH_RE = /^(\d{4})-(\d{2})$/;
const QUARTER_RE = /^(\d{4})-Q([1-4])$/;

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function monthRange(at: string): { from: string; to: string } | null {
  const m = MONTH_RE.exec(at);
  if (!m || +m[2]! < 1 || +m[2]! > 12) return null;
  const y = +m[1]!;
  const mo = +m[2]!;
  return { from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${pad(lastDay(y, mo))}` };
}

export function quarterRange(at: string): { from: string; to: string } | null {
  const m = QUARTER_RE.exec(at);
  if (!m) return null;
  const y = +m[1]!;
  const startMonth = (+m[2]! - 1) * 3 + 1;
  const endMonth = startMonth + 2;
  return { from: `${y}-${pad(startMonth)}-01`, to: `${y}-${pad(endMonth)}-${pad(lastDay(y, endMonth))}` };
}

export const monthOf = (today: string) => today.slice(0, 7);
export const quarterOf = (today: string) => `${today.slice(0, 4)}-Q${Math.floor((+today.slice(5, 7) - 1) / 3) + 1}`;

/** 한 칸 이동(delta ±1) */
export function shiftAt(kind: 'month' | 'quarter', at: string, delta: number): string {
  if (kind === 'month') {
    const m = MONTH_RE.exec(at)!;
    const idx = +m[1]! * 12 + (+m[2]! - 1) + delta;
    return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
  }
  const q = QUARTER_RE.exec(at)!;
  const idx = +q[1]! * 4 + (+q[2]! - 1) + delta;
  return `${Math.floor(idx / 4)}-Q${(idx % 4) + 1}`;
}

export function periodLabel(p: Period): string {
  if (p.kind === 'all') return '전체 기간';
  if (p.kind === 'month') return `${p.at.slice(0, 4)}년 ${+p.at.slice(5, 7)}월`;
  if (p.kind === 'quarter') return `${p.at.slice(0, 4)}년 ${p.at.slice(6)}분기`;
  return p.from && p.to ? `${p.from} ~ ${p.to}` : '기간을 입력하세요';
}

export function periodFromParams(sp: URLSearchParams, today: string): Period {
  const raw = sp.get('period');
  const kind: PeriodKind = (PERIOD_KINDS as readonly string[]).includes(raw ?? '') ? (raw as PeriodKind) : 'month';
  if (kind === 'all') return { kind, at: '', from: '', to: '' };
  if (kind === 'custom') {
    const from = sp.get('from') ?? '';
    const to = sp.get('to') ?? '';
    return { kind, at: '', from: isDate(from) ? from : '', to: isDate(to) ? to : '' };
  }
  const at0 = sp.get('at') ?? '';
  const at = kind === 'month' ? (monthRange(at0) ? at0 : monthOf(today)) : quarterRange(at0) ? at0 : quarterOf(today);
  const r = kind === 'month' ? monthRange(at)! : quarterRange(at)!;
  return { kind, at, ...r };
}

/** 기본값(이번 달)이면 쓰지 않는다 */
export function periodToParams(p: Period, today: string): URLSearchParams {
  const sp = new URLSearchParams();
  if (p.kind === 'all') sp.set('period', 'all');
  else if (p.kind === 'custom') {
    sp.set('period', 'custom');
    if (p.from) sp.set('from', p.from);
    if (p.to) sp.set('to', p.to);
  } else if (p.kind === 'quarter') {
    sp.set('period', 'quarter');
    if (p.at !== quarterOf(today)) sp.set('at', p.at);
  } else if (p.at !== monthOf(today)) sp.set('at', p.at);
  return sp;
}

/** 종류를 바꿀 때의 새 기간(오늘 기준) */
export function periodOfKind(kind: PeriodKind, today: string, prev?: Period): Period {
  return periodFromParams(new URLSearchParams(kind === 'custom' ? { period: 'custom', from: prev?.from || '', to: prev?.to || '' } : { period: kind }), today);
}

/** 직접 입력이 조회 가능한지: 둘 다 비었거나, from ≤ to */
export const customInvalid = (p: Period) => p.kind === 'custom' && !!p.from && !!p.to && p.from > p.to;
