/**
 * 화면 단위 상태 화면 (FE-03a 자리). 문구는 docs/ux/screen-spec-draft.md §10.
 * 모양은 스킬 빈 상태(.p-empty: 진한 한 줄 + 보조 한 줄)를 흰 카드 안에 둔다.
 * 상태 식별(screen-spec §1 상태 식별, Q05): role + data-state + data-state-region="page".
 * 영역 단위 상태 5종 컴포넌트(로딩·빈·결과 없음·오류·성공)는 FE-03c.
 */
import { useState } from 'react';
import { Link } from 'react-router';

export const MSG = {
  notFound: '찾을 수 없습니다. 삭제되었거나 접근할 수 없습니다.',
  forbidden: '이 화면을 볼 권한이 없습니다.',
  renderError: '화면을 표시하지 못했습니다.',
  renderErrorNext: '새로고침하거나 잠시 후 다시 시도해주세요. 계속되면 관리자에게 요청 참조와 함께 알려주세요.',
  preparing: '준비 중입니다.',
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
    <section className="p-card c-page-state" role="status" data-state="empty" data-state-region="page">
      <div className="p-empty">
        <b>{MSG.preparing}</b>
        <span>{detail ?? `${title} 화면은 이후 작업에서 만듭니다.`}</span>
      </div>
    </section>
  );
}

/** 없는 경로 / 없는 대상 / 범위 밖 / 다른 기업 — 같은 화면·같은 문구(404 구분 없음) */
export function NotFoundState({ listPath, traceId }: { listPath: string; traceId?: string }) {
  return (
    <section className="p-card c-page-state" role="alert" data-state="error" data-state-region="page" data-error="not-found">
      <div className="p-empty">
        <b>{MSG.notFound}</b>
        <TraceRef traceId={traceId} />
        <Link className="p-link" to={listPath}>
          목록으로
        </Link>
      </div>
    </section>
  );
}

export function ForbiddenState({ traceId }: { traceId?: string }) {
  return (
    <section className="p-card c-page-state" role="alert" data-state="error" data-state-region="page" data-error="forbidden">
      <div className="p-empty">
        <b>{MSG.forbidden}</b>
        <TraceRef traceId={traceId} />
      </div>
    </section>
  );
}

export function RenderErrorState({ traceId }: { traceId?: string }) {
  return (
    <section className="p-card c-page-state" role="alert" data-state="error" data-state-region="page" data-error="render">
      <div className="p-empty">
        <b>{MSG.renderError}</b>
        <span>{MSG.renderErrorNext}</span>
        <TraceRef traceId={traceId} />
        <button className="p-btn" type="button" onClick={() => window.location.reload()}>
          새로고침
        </button>
      </div>
    </section>
  );
}
