/**
 * 레코드 상세의 작은 공통 조각 (FE-03d) — 2차 목업 `opportunity-detail.html` 마크업.
 *
 *   RecordColumns  탭 본문 카드(`.c-rec-main`) + 오른쪽 관련 패널 320(`.c-rec-cols`): ≥1100 두 열, 1099 이하 본문 아래
 *   RelatedPanel / RelatedSection / OpenLink / AddButton / TaskRow   관련 패널(`.c-related`/`.c-rel`/`.c-rel-h`/`.c-task`)
 *   Timeline       활동 타임라인(`.c-tl`, `<time datetime>`)
 *   NarrowNote     좁은 화면 안내(`.c-narrow-note`) — 1099 이하에서만 보인다(CSS)
 *   InfoBanner     정보 띠(`.c-banner`)
 *   HeaderError    전이 거부 등 헤더 아래 빨강 한 줄(`.c-err-line`): 원인 + 가능한 조치 + 요청 참조
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { describeError } from '../api/errorCatalog';

// ---------------------------------------------------------------- 본문 + 관련 패널

export function RecordColumns({ main, related, mainLabel }: { main: ReactNode; related: ReactNode; mainLabel: string }) {
  return (
    <div className="c-rec-cols" data-slot="record-body">
      <section className="p-card c-rec-main" aria-label={mainLabel}>
        {main}
      </section>
      {related}
    </div>
  );
}

// ---------------------------------------------------------------- 관련 패널

export function RelatedPanel({ label = '관련 정보', children }: { label?: string; children: ReactNode }) {
  return (
    <aside className="p-card c-related" aria-label={label} data-slot="related-panel">
      {children}
    </aside>
  );
}

/** 묶음 하나: 제목 · 건수 · 오른쪽 `열기`/`＋ 추가` 자리(`action`) */
export function RelatedSection({ id, title, count, action, children }: { id: string; title: string; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="c-rel" aria-labelledby={id} data-section={id}>
      <div className="c-rel-h">
        <h2 id={id}>{title}</h2>
        {count !== undefined && <span className="p-count">{count}</span>}
        <span className="c-spacer" />
        {action}
      </div>
      {children}
    </section>
  );
}

/** `열기` — 관련 레코드 상세로 */
export function OpenLink({ to, label }: { to: string; label: string }) {
  return (
    <Link className="p-link" to={to} aria-label={label}>
      열기
    </Link>
  );
}

/** `＋ 추가` — 그 자리에서 바로 추가(폼은 FE-03e) */
export function AddButton({ onClick, label, focusKey }: { onClick: () => void; label: string; focusKey?: string }) {
  return (
    <button className="p-link" type="button" onClick={onClick} aria-label={label} data-focus-key={focusKey}>
      ＋ 추가
    </button>
  );
}

/** Task 한 줄(관련 패널). 제목을 누르면 `onOpen`(서랍) */
export function TaskRow({ title, due, late, today, onOpen, focusKey }: { title: string; due: string; late?: boolean; today?: boolean; onOpen: () => void; focusKey: string }) {
  return (
    <div className="c-task">
      <span className="c-check" aria-hidden="true" />
      <button className="c-tasklink" type="button" onClick={onOpen} data-focus-key={focusKey}>
        {title}
      </button>
      <span className="c-sub">
        기한 {due}
        {today ? ' (오늘)' : ''}
        {late && <span className="p-chip request">지연</span>}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------- 타임라인

export interface TimelineEntry {
  id: string;
  /** 발생 날짜 `YYYY-MM-DD`(`<time datetime>`) */
  at: string;
  /** 상대 표기(`3일 전`) — 계산은 호출부(기업 시간대) */
  relative?: string;
  /** 유형 칩(통화·이메일·방문·미팅) */
  type: string;
  /** `Lead에서` 표시 */
  fromLead?: boolean;
  title: string;
  by: string;
  body?: string;
}

export function Timeline({ items }: { items: readonly TimelineEntry[] }) {
  return (
    <ul className="c-tl" data-slot="timeline">
      {items.map((a) => (
        <li key={a.id}>
          <time dateTime={a.at}>
            {a.at}
            {a.relative && <small>{a.relative}</small>}
          </time>
          <div className="c-tl-h">
            <span className="p-chip line">{a.type}</span>
            {a.fromLead && <span className="p-chip gray">Lead에서</span>}
            <b>{a.title}</b>
            <span className="p-hint">{a.by}</span>
          </div>
          {a.body && <p>{a.body}</p>}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- 안내·띠·오류

/** 좁은 화면 안내 — 1099px 이하에서만 보인다(`.c-narrow-note`의 CSS). 기본 문구는 견적 품목 표용(screen-spec §11) */
export function NarrowNote({ children = '품목 편집은 더 넓은 화면에서 할 수 있습니다.' }: { children?: ReactNode }) {
  return (
    <div className="c-narrow-note" data-slot="narrow-note">
      {children}
    </div>
  );
}

/** 정보 띠(이전 개정 안내·요약 보기 안내) */
export function InfoBanner({ children }: { children: ReactNode }) {
  return (
    <div className="c-banner" data-slot="info-banner">
      {children}
    </div>
  );
}

/**
 * 헤더 아래 빨강 한 줄(screen-spec §5 오류: 전이 거부 — 원인 + 현재 단계에서 가능한 조치 + 요청 참조).
 * 원인·조치 문구는 FE-03b `describeError`. 글자는 본문 색 + 앞 빨강 ⚠(§11.2). 역할 `alert` — 나타날 때 바로 읽힌다.
 */
export function HeaderError({ error, region, onAction, onDismiss }: { error: unknown; region: string; onAction?: () => void; onDismiss?: () => void }) {
  const d = describeError(error);
  return (
    <div className="c-err-line c-err-in-header" role="alert" data-state="error" data-state-region={region} data-error-code={d.code ?? undefined}>
      <span>
        {d.message}
        {d.traceId && <span className="c-ref-code"> 요청 참조 {d.traceId}</span>}
      </span>
      {onAction && d.action?.label && (
        <button className="p-link" type="button" onClick={onAction} data-action="error-action">
          {d.action.label}
        </button>
      )}
      {onDismiss && (
        <button className="p-link" type="button" onClick={onDismiss}>
          닫기
        </button>
      )}
    </div>
  );
}
