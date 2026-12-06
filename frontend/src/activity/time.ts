/**
 * 활동 시각 보조 (V4-FE-a) — 서버 값(UTC ISO)을 **기업 시간대**로 보여 주고, 폼의 `datetime-local` 값을 기업 시간대 기준 ISO로 바꾼다.
 * 지금 시각에 의존하는 계산(`n일 전`)은 `now`를 인자로 받는다 — 테스트·점검 스크립트가 시각을 고정할 수 있게.
 */
const DEFAULT_TZ = 'Asia/Seoul';

interface Parts {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
}

function partsOf(date: Date, timezone: string): Parts {
  const out: Record<string, number> = {};
  for (const p of new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return { y: out.year!, mo: out.month!, d: out.day!, h: out.hour!, mi: out.minute! };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 기업 시간대의 날짜 `YYYY-MM-DD`. 해석할 수 없으면 null */
export function dayKey(iso: string, timezone = DEFAULT_TZ): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = partsOf(d, timezone);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
}

/** 기업 시간대의 시각 `HH:mm` */
export function clockIn(iso: string, timezone = DEFAULT_TZ): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = partsOf(d, timezone);
  return `${pad(p.h)}:${pad(p.mi)}`;
}

/** 기업 시간대의 `YYYY-MM-DD HH:mm` */
export function stampIn(iso: string, timezone = DEFAULT_TZ): string {
  const k = dayKey(iso, timezone);
  return k ? `${k} ${clockIn(iso, timezone)}` : iso;
}

const dayNumber = (key: string) => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10))) / 86_400_000;

/** `오늘` · `n일 전` · `n일 후`(날짜 키 두 개의 차 — 기업 시간대 기준) */
export function relativeDay(day: string, today: string): string {
  const diff = dayNumber(today) - dayNumber(day);
  if (diff === 0) return '오늘';
  return diff > 0 ? `${diff}일 전` : `${-diff}일 후`;
}

/** 폼 `datetime-local` 값(`YYYY-MM-DDTHH:mm`) → 기업 시간대 기준 UTC ISO. 형식이 아니면 null */
export function localInputToIso(local: string, timezone = DEFAULT_TZ): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!m) return null;
  const guess = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  const offset = (utc: number) => {
    const p = partsOf(new Date(utc), timezone);
    return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - utc;
  };
  let t = guess - offset(guess);
  t = guess - offset(t); // 일광 절약 경계에서 한 번 더 맞춘다
  return new Date(t).toISOString();
}

/** 서버 ISO → 폼 `datetime-local` 값(기업 시간대) */
export function isoToLocalInput(iso: string, timezone = DEFAULT_TZ): string {
  const k = dayKey(iso, timezone);
  return k ? `${k}T${clockIn(iso, timezone)}` : '';
}

/** `YYYY-MM-DD`의 다음 날 */
export function nextDay(key: string): string {
  const d = new Date((dayNumber(key) + 1) * 86_400_000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
