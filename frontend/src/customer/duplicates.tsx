/**
 * 고객 중복 확인 (screen-spec §6 "중복 처리 표시", DE A2–A3).
 *
 * 입력 중 `GET /accounts/duplicate-candidates`를 지연 호출(`useAccountDuplicateCheck`, 입력이 멈춘 뒤 500ms)하고,
 * 저장 때 서버가 409로 돌려준 같은 정보(`DUPLICATE_ACCOUNT` + `candidates` / `DUPLICATE_REQUIRES_ADMIN`)도 **같은 모델**(`assessDuplicates`)로 처리한다.
 * 화면은 후보의 표시명·고객 코드·활성 여부·일치 신호만 쓴다(접근 제한 후보는 행·건수 없이 일반 안내 + 요청 참조).
 *
 *   확정 키 중복(활성)      등록번호 아래 `같은 등록번호의 고객이 있습니다. <표시명> <코드> 열기`   → 생성 불가
 *   확정 키 중복(보관)      `보관된 고객과 등록번호가 같습니다. 운영 관리자에게 재활성화를 요청하세요.` (+요청 참조)  → 생성 불가
 *   약한 후보(접근 가능)    필드 아래 후보 행 + `이 고객 열기`                                     → 신규 생성 사유* 입력 후 가능(등록만)
 *   약한 후보(접근 제한)    행·건수 없이 일반 안내 + 요청 참조                                      → 운영 관리자 확인 후(생성 불가)
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { MESSAGES_KO } from '../api/errorCatalog';
import { isApiError } from '../api/problem';
import { RequestRef } from '../forms';
import { accountPath, fetchAccountDuplicates, useApi, type AccountDuplicateCheckOut, type DuplicateCandidate } from './api';

type Signal = DuplicateCandidate['signals'][number];

export const SIGNAL_LABEL: Record<Signal, string> = {
  REGISTRATION_NO: '등록번호 일치',
  NAME: '표시명 일치',
  WEBSITE_DOMAIN: '웹 도메인 일치',
  PHONE: '전화 일치',
};

export const DUP_TEXT = {
  firmActive: '같은 등록번호의 고객이 있습니다.',
  firmArchived: '보관된 고객과 등록번호가 같습니다. 운영 관리자에게 재활성화를 요청하세요.',
  restricted: MESSAGES_KO['error.duplicateRequiresAdmin'],
  blockedFirmActive: '같은 등록번호의 고객이 있어 저장할 수 없습니다.',
  blockedFirmArchived: '보관된 고객과 등록번호가 같아 저장할 수 없습니다.',
  blockedRestricted: '운영 관리자 확인 전에는 저장할 수 없습니다.',
  weakTitle: '비슷한 고객이 있습니다. 같은 고객이 아닌지 확인해주세요.',
  reasonLabel: '신규 생성 사유',
  reasonHint: '비슷한 고객이 있어도 새로 등록하는 이유를 적어주세요.',
} as const;

export interface DupModel {
  /** 확정 키가 같은 활성 고객 */
  firmActive: DuplicateCandidate | null;
  /** 확정 키가 같은 보관 고객이 있다 */
  firmArchived: boolean;
  /** 확정 키가 같은 후보를 뺀 약한 후보(접근 가능한 것만) */
  weak: DuplicateCandidate[];
  /** 접근 제한 후보가 있다 — 행·건수 없음 */
  restricted: boolean;
  restrictedMessage: string | null;
  /** 약한 후보가 있어 등록 사유가 필요하다(등록만 — 수정에는 사유 칸이 없다) */
  needsReason: boolean;
  /** 저장을 막는 사유(푸터 왼쪽 한 줄). 막지 않으면 null */
  blockedReason: string | null;
  /** 요청 참조(응답의 추적 식별자) */
  traceId: string | null;
}

export const NO_DUP: DupModel = { firmActive: null, firmArchived: false, weak: [], restricted: false, restrictedMessage: null, needsReason: false, blockedReason: null, traceId: null };

export interface DupSource {
  candidates: readonly DuplicateCandidate[];
  firmKeyConflict: boolean;
  restrictedMatch: boolean;
  restrictedMessage?: string | null;
  overrideReasonRequired?: boolean;
  traceId?: string | null;
}

/** 확인 응답·409 응답 → 화면 모델. 처리 표(§6)의 다섯 경우가 여기서 갈린다 */
export function assessDuplicates(src: DupSource | null | undefined): DupModel {
  if (!src) return NO_DUP;
  const isFirm = (c: DuplicateCandidate) => src.firmKeyConflict && c.signals.includes('REGISTRATION_NO');
  const firm = src.candidates.filter(isFirm);
  const firmActive = firm.find((c) => c.active) ?? null;
  const firmArchived = !firmActive && firm.some((c) => !c.active);
  const weak = src.candidates.filter((c) => !isFirm(c));
  const restricted = src.restrictedMatch;
  const needsReason = weak.length > 0 && !src.firmKeyConflict && src.overrideReasonRequired !== false;
  const blockedReason = firmActive ? DUP_TEXT.blockedFirmActive : firmArchived ? DUP_TEXT.blockedFirmArchived : restricted ? DUP_TEXT.blockedRestricted : null;
  return {
    firmActive,
    firmArchived,
    weak,
    restricted,
    restrictedMessage: restricted ? (src.restrictedMessage ?? DUP_TEXT.restricted) : null,
    needsReason,
    blockedReason,
    traceId: src.traceId ?? null,
  };
}

/** 저장 시 409(`DUPLICATE_ACCOUNT`·`DUPLICATE_REQUIRES_ADMIN`)를 같은 모델로. 해당 오류가 아니면 null */
export function dupFromError(error: unknown): DupModel | null {
  if (!isApiError(error)) return null;
  const p = error.problem;
  if (p.code === 'DUPLICATE_REQUIRES_ADMIN') return assessDuplicates({ candidates: [], firmKeyConflict: false, restrictedMatch: true, traceId: p.traceId });
  if (p.code === 'DUPLICATE_ACCOUNT') {
    const raw = (p.body as { candidates?: DuplicateCandidate[] } | null)?.candidates ?? [];
    return assessDuplicates({ candidates: raw, firmKeyConflict: true, restrictedMatch: false, traceId: p.traceId });
  }
  return null;
}

// ---------------------------------------------------------------- 조회 훅

export interface DupInput {
  name?: string;
  jurisdiction?: string;
  registrationType?: string;
  registrationNo?: string;
  websiteDomain?: string;
  phone?: string;
}

/** 입력이 멈춘 뒤 조회까지의 지연(ms). 시험이 짧게 바꾼다(실제 화면은 500) */
export const DUP_TIMING = { debounceMs: 500 };

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  const key = JSON.stringify(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 값의 내용(key)이 바뀔 때만 다시 잰다
  }, [key, ms]);
  return v;
}

const clean = (s: string | undefined) => (s ?? '').trim();

/** 입력 → 확인 요청 파라미터(값이 없는 칸은 보내지 않는다). 하나도 없으면 null */
export function dupQuery(i: DupInput, excludeAccountId?: string) {
  const hasNo = clean(i.registrationNo) !== '';
  const q = {
    name: clean(i.name) || undefined,
    registrationNo: hasNo ? clean(i.registrationNo) : undefined,
    jurisdiction: hasNo && i.jurisdiction === 'KR' ? ('KR' as const) : undefined,
    registrationType: hasNo && i.registrationType === 'BRN' ? ('BRN' as const) : undefined,
    websiteDomain: clean(i.websiteDomain) || undefined,
    phone: clean(i.phone) || undefined,
    excludeAccountId,
  };
  return q.name || q.registrationNo || q.websiteDomain || q.phone ? q : null;
}

export interface DupCheck {
  model: DupModel;
  /** 확인 요청이 나가는 중 */
  pending: boolean;
  /** 확인 요청 자체가 실패(저장은 막지 않는다 — 서버가 저장 시 다시 판정) */
  failed: boolean;
  /** 서버가 정규화한 등록번호 */
  normalizedRegistrationNo: string | null;
}

export function useAccountDuplicateCheck(input: DupInput, excludeAccountId?: string): DupCheck {
  const api = useApi();
  const q = useDebounced(dupQuery(input, excludeAccountId), DUP_TIMING.debounceMs);
  const res = useQuery({
    queryKey: ['accounts', 'duplicates', q],
    enabled: q !== null,
    staleTime: 0,
    gcTime: 30_000,
    retry: false,
    queryFn: ({ signal }) => fetchAccountDuplicates(api, q!, signal),
  });
  if (q === null) return { model: NO_DUP, pending: false, failed: false, normalizedRegistrationNo: null };
  const r = res.data;
  const out: AccountDuplicateCheckOut | undefined = r?.data;
  return {
    model: out ? assessDuplicates({ ...out, traceId: r?.traceId }) : NO_DUP,
    pending: res.isFetching,
    failed: res.isError,
    normalizedRegistrationNo: out?.registrationNoNormalized ?? null,
  };
}

// ---------------------------------------------------------------- 표시

export type DupField = 'registration' | 'name' | 'websiteDomain' | 'phone';
const SIGNAL_OF: Record<DupField, Signal> = { registration: 'REGISTRATION_NO', name: 'NAME', websiteDomain: 'WEBSITE_DOMAIN', phone: 'PHONE' };

function CandidateRow({ c }: { c: DuplicateCandidate }) {
  return (
    <li className="c-dup-row" data-candidate-id={c.id}>
      <span className="c-dup-name">{c.name}</span>
      <span className="p-hint">{c.accountNumber}</span>
      <span className={c.active ? 'p-st doing' : 'p-chip gray'}>{c.active ? '활성' : '보관'}</span>
      <span className="p-hint">{c.signals.map((s) => SIGNAL_LABEL[s]).join(' · ')}</span>
      <Link className="p-link" to={accountPath(c.id)} target="_blank" rel="noopener" aria-label={`${c.name} ${c.accountNumber} 열기`}>
        이 고객 열기
      </Link>
    </li>
  );
}

function Ref({ traceId }: { traceId: string | null }) {
  return traceId ? (
    <>
      {' '}
      <RequestRef traceId={traceId} />
    </>
  ) : null;
}

/**
 * 필드 아래 중복 안내. 등록번호 아래에는 정규화 결과·확정 키 결과·접근 제한 안내(행·건수 없음),
 * 나머지 칸 아래에는 그 칸이 일치 신호인 약한 후보를 보여 준다.
 */
export function DuplicateNote({ model, field, normalized }: { model: DupModel; field: DupField; normalized?: string | null }) {
  const weakHere = model.weak.filter((c) => c.signals.includes(SIGNAL_OF[field]));
  const isReg = field === 'registration';
  const firmShown = isReg && (model.firmActive || model.firmArchived || model.restricted);
  if (!firmShown && weakHere.length === 0 && !(isReg && normalized)) return null;
  return (
    <div className="c-dup" data-dup-field={field} aria-live="polite">
      {isReg && normalized && <span className="p-hint c-dup-norm">정규화된 번호 {normalized}</span>}
      {isReg && model.firmActive && (
        <p className="p-hint err" data-dup="firm-active">
          {DUP_TEXT.firmActive}{' '}
          <Link className="p-link" to={accountPath(model.firmActive.id)} target="_blank" rel="noopener">
            {model.firmActive.name} {model.firmActive.accountNumber} 열기
          </Link>
        </p>
      )}
      {isReg && model.firmArchived && (
        <p className="p-hint err" data-dup="firm-archived">
          {DUP_TEXT.firmArchived}
          <Ref traceId={model.traceId} />
        </p>
      )}
      {isReg && model.restricted && (
        <p className="p-hint err" data-dup="restricted">
          {model.restrictedMessage}
          <Ref traceId={model.traceId} />
        </p>
      )}
      {weakHere.length > 0 && (
        <div data-dup="weak">
          <p className="p-hint">{DUP_TEXT.weakTitle}</p>
          <ul className="c-dup-list">
            {weakHere.map((c) => (
              <CandidateRow key={c.id} c={c} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
