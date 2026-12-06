/**
 * 견적 행 금액 계산 훅 (V6-FE-a). **금액은 화면에서 계산하지 않는다** — 입력이 멈추면(300ms) `POST /quotations/calculate`를 불러
 * 행 금액·합계를 서버 값으로 채운다(screen-spec §7.1, ADR-008).
 *
 *   - 편집 중인 개정(`quotationId`·`revisionNo`)을 함께 보낸다 — 서버가 그 개정의 행에 스냅샷 세율·비활성 품목 허용을 저장과 같게 적용한다.
 *   - 입력이 저장된 기준과 같으면 부르지 않고 저장된 값(`baseline`)을 보인다.
 *   - 요청 순서 관리: 입력이 바뀌면 앞 요청은 취소(`AbortSignal`)하고, 늦게 온 옛 응답은 시퀀스로 버린다 → 오래된 응답이 최신 입력을 덮지 않는다.
 *   - 상태: `idle`(저장된 값) · `pending`(계산 중 — 이전 값은 흐리게) · `done`(서버 값 + 오류) · `failed`(호출 실패 — `다시 계산`).
 *   - 응답의 `errors[]`는 행 식별(`key`)로 되돌린다(경로 `lines[i].quantity`의 i는 요청에 실은 행 순서) — 행이 움직였어도 맞는 행에 붙는다.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ApiClient } from '../api/client';
import { describeFieldError } from '../api/errorCatalog';
import { parseFieldPath } from '../api/calculate';
import type { QuotationCalculateOut, QuotationRevisionDetail } from './api';
import { calculate, toLineIn, type EditLine } from './api';
import { linesSignature, requestRows } from './lineLogic';

export const CALC_DELAY_MS = 300;

export interface LineAmounts {
  lineNet: string | null;
  lineTax: string | null;
  lineTotal: string | null;
  taxRate: string | null;
}
export interface Totals {
  subtotal: string | null;
  taxTotal: string | null;
  grandTotal: string | null;
}

export interface CalcBaseline {
  sig: string;
  amounts: ReadonlyMap<string, LineAmounts>;
  totals: Totals;
}

/** 저장된 개정 → 기준(행별 금액·합계) */
export function baselineOf(rev: QuotationRevisionDetail, rows: readonly EditLine[]): CalcBaseline {
  const amounts = new Map<string, LineAmounts>();
  for (const l of rev.lines) amounts.set(l.id, { lineNet: l.lineNet, lineTax: l.lineTax, lineTotal: l.lineTotal, taxRate: l.taxRate });
  return { sig: linesSignature(rows), amounts, totals: { subtotal: rev.subtotal, taxTotal: rev.taxTotal, grandTotal: rev.grandTotal } };
}

export interface CellError {
  /** 행 안 필드 이름(`quantity`) */
  field: string;
  message: string;
}

export interface CalcView {
  phase: 'idle' | 'pending' | 'done' | 'failed';
  /** 이전 값을 보이고 있다(계산 중이거나 실패) */
  stale: boolean;
  amountOf: (key: string) => LineAmounts | null;
  totals: Totals;
  /** 행 식별 → 그 행의 칸 오류 */
  lineErrors: ReadonlyMap<string, readonly CellError[]>;
  /** `lines`(표 위) */
  tableErrors: readonly string[];
  /** `totals`와 그 밖의 문서 단위 오류(합계 아래) */
  totalsErrors: readonly string[];
  failure: unknown;
  retry: () => void;
}

interface Settled {
  sig: string;
  keys: string[];
  out: QuotationCalculateOut;
}

export function useLineCalc({ api, quotationId, revisionNo, rows, baseline }: { api: ApiClient; quotationId: string; revisionNo: number; rows: readonly EditLine[]; baseline: CalcBaseline }): CalcView {
  const sig = linesSignature(rows);
  const [settled, setSettled] = useState<Settled | null>(null);
  const [failed, setFailed] = useState<{ sig: string; error: unknown } | null>(null);
  const [nonce, setNonce] = useState(0);
  const rowsRef = useRef(rows);
  const seqRef = useRef(0);
  useLayoutEffect(() => {
    rowsRef.current = rows;
  });
  const baseSig = baseline.sig;

  useEffect(() => {
    if (sig === baseSig) return;
    const ac = new AbortController();
    const seq = ++seqRef.current;
    const timer = setTimeout(() => {
      const used = requestRows(rowsRef.current);
      calculate(api, { lines: used.map(toLineIn), quotationId, revisionNo }, ac.signal).then(
        (res) => {
          if (ac.signal.aborted || seq !== seqRef.current) return; // 늦게 온 옛 응답은 버린다
          setFailed(null);
          setSettled({ sig, keys: used.map((r) => r.key), out: res.data });
        },
        (error: unknown) => {
          if (ac.signal.aborted || seq !== seqRef.current) return;
          setFailed({ sig, error });
        },
      );
    }, CALC_DELAY_MS);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [api, sig, baseSig, quotationId, revisionNo, nonce]);

  const phase: CalcView['phase'] = sig === baseSig ? 'idle' : settled?.sig === sig ? 'done' : failed?.sig === sig ? 'failed' : 'pending';
  const shown = phase === 'idle' ? null : settled;

  const settledAmounts = new Map<string, LineAmounts>();
  if (settled) {
    settled.keys.forEach((k, i) => {
      const l = settled.out.lines[i];
      if (l) settledAmounts.set(k, { lineNet: l.lineNet, lineTax: l.lineTax, lineTotal: l.lineTotal, taxRate: l.taxRate });
    });
  }
  const amountOf = (key: string): LineAmounts | null => (phase === 'idle' ? (baseline.amounts.get(key) ?? null) : (settledAmounts.get(key) ?? baseline.amounts.get(key) ?? null));
  const totals: Totals = phase === 'idle' || !shown ? baseline.totals : { subtotal: shown.out.subtotal, taxTotal: shown.out.taxTotal, grandTotal: shown.out.grandTotal };

  // 오류 묶음은 응답이 바뀔 때만 새로 만든다(렌더마다 새 객체면 이를 의존하는 효과가 계속 돈다)
  const { lineErrors, tableErrors, totalsErrors } = useMemo(() => {
    const lineErrors = new Map<string, CellError[]>();
    const tableErrors: string[] = [];
    const totalsErrors: string[] = [];
    if (phase === 'done' && settled) {
      for (const e of settled.out.errors) {
        const seg = parseFieldPath(e.field);
        const msg = describeFieldError(e).message;
        if (seg[0] === 'lines' && typeof seg[1] === 'number') {
          const key = settled.keys[seg[1]];
          if (key === undefined) continue;
          const list = lineErrors.get(key) ?? [];
          list.push({ field: String(seg[2] ?? ''), message: msg });
          lineErrors.set(key, list);
        } else if (seg[0] === 'lines') tableErrors.push(msg);
        else totalsErrors.push(msg);
      }
    }
    return { lineErrors, tableErrors, totalsErrors };
  }, [phase, settled]);

  return {
    phase,
    stale: phase === 'pending' || phase === 'failed',
    amountOf,
    totals,
    lineErrors,
    tableErrors,
    totalsErrors,
    failure: failed?.error ?? null,
    retry: () => {
      setFailed(null);
      setNonce((n) => n + 1);
    },
  };
}
