/**
 * 화면 단위 상태 화면 (FE-03a 자리). 문구는 docs/ux/screen-spec-draft.md §10.
 * 모양은 스킬 빈 상태(.p-empty: 진한 한 줄 + 보조 한 줄)를 흰 카드 안에 둔다.
 * 상태 식별(screen-spec §1 상태 식별, Q05): role + data-state + data-state-region="page".
 * FE-03c: 틀은 화면 상태 5종 컴포넌트의 `StateRegion`(src/ui/states.tsx)으로 바꿨다 — 속성 규칙이 한 곳에 있다.
 */
import { useState } from 'react';
import { Link, useRevalidator } from 'react-router';
import { describeError, FE_DEFAULT_MESSAGES_KO, MESSAGES_KO, type ApiError } from '../api';
import { EmptyContent, StateRegion } from '../ui/states';

export const MSG = {
  notFound: '찾을 수 없습니다. 삭제되었거나 접근할 수 없습니다.',
  forbidden: '이 화면을 볼 권한이 없습니다.',
  renderError: '화면을 표시하지 못했습니다.',
  renderErrorNext: '새로고침하거나 잠시 후 다시 시도해주세요. 계속되면 관리자에게 요청 참조와 함께 알려주세요.',
  preparing: '준비 중입니다.',
  /** 문서 문구 없음 — FE 기본(FE-04가 로그인 모달로 대신한다) */
  sessionExpired: FE_DEFAULT_MESSAGES_KO['fallback.sessionExpired'],
  serverError: MESSAGES_KO['error.internal'],
} as const;

/** 요청 참조 자리: 서버 오류 응답의 traceId를 그대로 보여 주고 복사 버튼을 붙인다(screen-spec §10). */
export function TraceRef({ traceId }: { traceId?: string }) {
  const [copied, setCopied] = useState(false);
  if (!traceId) return null;
  const copy = () => {
    void navigator.clipboard?.writeText(traceId).then(() => setCopied(true));
  };
  return (
    <span className="c-trace" data-slot="trace-ref">
      요청 참조 <code>{traceId}</code>
      <button className="p-link" type="button" onClick={copy}>
        {copied ? '복사됨' : '복사'}
      </button>
    </span>
  );
}

export function PlaceholderScreen({ title, detail }: { title: string; detail?: string }) {
  return (
    <StateRegion as="section" className="p-card c-page-state" kind="empty" region="page">
      <EmptyContent icon={false} title={MSG.preparing} hint={detail ?? `${title} 화면은 이후 작업에서 만듭니다.`} />
    </StateRegion>
  );
}

/** 없는 경로 / 없는 대상 / 범위 밖 / 다른 기업 — 같은 화면·같은 문구(404 구분 없음) */
export function NotFoundState({ listPath, traceId }: { listPath: string; traceId?: string }) {
  return (
    <StateRegion as="section" className="p-card c-page-state" kind="error" region="page" data-error="not-found">
      <div className="p-empty">
        <b>{MSG.notFound}</b>
        <TraceRef traceId={traceId} />
        <Link className="p-link" to={listPath}>
          목록으로
        </Link>
      </div>
    </StateRegion>
  );
}

export function ForbiddenState({ traceId }: { traceId?: string }) {
  return (
    <StateRegion as="section" className="p-card c-page-state" kind="error" region="page" data-error="forbidden">
      <div className="p-empty">
        <b>{MSG.forbidden}</b>
        <TraceRef traceId={traceId} />
      </div>
    </StateRegion>
  );
}

export function RenderErrorState({ traceId }: { traceId?: string }) {
  return (
    <StateRegion as="section" className="p-card c-page-state" kind="error" region="page" data-error="render">
      <div className="p-empty">
        <b>{MSG.renderError}</b>
        <span>{MSG.renderErrorNext}</span>
        <TraceRef traceId={traceId} />
        <button className="p-btn" type="button" onClick={() => window.location.reload()}>
          새로고침
        </button>
      </div>
    </StateRegion>
  );
}

/**
 * 401: 세션 만료 신호는 API 클라이언트가 이미 냈다(api/session.ts) — 로그인 모달은 FE-04.
 * 모달이 생기기 전까지 화면 본문에 안내만 둔다.
 */
export function SessionExpiredState({ traceId }: { traceId?: string }) {
  return (
    <StateRegion as="section" className="p-card c-page-state" kind="error" region="page" data-error="unauthenticated">
      <div className="p-empty">
        <b>{MSG.sessionExpired}</b>
        <TraceRef traceId={traceId} />
      </div>
    </StateRegion>
  );
}

/**
 * 그 밖의 API 오류(500·503·409·412·네트워크·비표준 응답 …): 매핑표 문구(없으면 서버 문구) + 요청 참조 + 다시 불러오기.
 * 화면 조회(loader) 실패에 쓰고, 변경 요청의 오류는 화면 안(필드·배너·다이얼로그)에서 처리한다(FE-03c~e).
 */
export function ApiErrorState({ error }: { error: ApiError }) {
  const d = describeError(error);
  const revalidator = useRevalidator();
  return (
    <StateRegion
      as="section"
      className="p-card c-page-state"
      kind="error"
      region="page"
      data-error={d.kind === 'server' ? 'server' : 'api'}
      data-error-code={d.code ?? d.kind}
    >
      <div className="p-empty">
        <b>{d.message}</b>
        <TraceRef traceId={d.traceId ?? undefined} />
        <button className="p-btn" type="button" onClick={() => void revalidator.revalidate()}>
          {d.action?.label ?? '새로고침'}
        </button>
      </div>
    </StateRegion>
  );
}
