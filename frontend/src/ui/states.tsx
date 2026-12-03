/**
 * 화면 상태 5종 (FE-03c) — 로딩 · 빈 화면 · 검색 결과 없음 · 오류 · 성공(토스트는 toast.tsx).
 * 문구·구성: screen-spec §1 상태 식별·§10, design-system-mapping §4.3, 2차 목업 `mockups/states.html`.
 *
 * 상태 식별(screen-spec §1, QA Q05·D04):
 *   - `data-state` = 상태 종류(`loading|empty|no-results|error|success`), 한 화면에서 고유할 필요 없음
 *   - `data-state-region` = 영역 이름(`opportunity-list`, `account-list`, `toast`, `page` …) — 재조회·문구 변경 뒤에도 같은 요소
 *   - 역할: 로딩·빈 화면·결과 없음·성공 = `role="status"`(로딩은 `aria-busy="true"`), 오류 = `role="alert"`
 *
 * `StateRegion`이 속성을 붙이는 틀이고, 나머지는 그 안에 넣는 내용(역할 없음 — 중첩 라이브 영역을 만들지 않는다).
 * 목록 그리드는 DataGrid가 자기 영역(.c-gridbody)에 같은 속성을 붙인다.
 */
import { useState, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { describeError } from '../api/errorCatalog';

export type StateKind = 'loading' | 'empty' | 'no-results' | 'error' | 'success';

/** 상태 종류 → 역할·라이브 속성 */
export function stateAttrs(kind: StateKind | undefined, region: string) {
  return {
    'data-state-region': region,
    'data-state': kind,
    role: kind === 'error' ? 'alert' : kind ? 'status' : undefined,
    'aria-busy': kind === 'loading' ? true : undefined,
    'aria-live': kind === 'loading' ? ('polite' as const) : undefined,
  };
}

type RegionProps = { kind: StateKind; region: string; as?: 'div' | 'section'; children?: ReactNode } & Omit<
  ComponentPropsWithoutRef<'div'>,
  'role' | 'children'
>;

/** 상태 영역 틀: data-state·data-state-region·role·aria-busy */
export function StateRegion({ kind, region, as = 'div', children, ...rest }: RegionProps) {
  const Tag = as;
  return (
    <Tag {...rest} {...stateAttrs(kind, region)}>
      {children}
    </Tag>
  );
}

/** 로딩(표): 머리줄은 그대로 두고 첫 행 자리에 `··· ○○을 불러오는 중입니다.` (스킬 patterns §8, 목업) */
export function LoadingRow({ colSpan, text }: { colSpan: number; text: string }) {
  return (
    <tr className="c-loading-row">
      <td colSpan={colSpan}>··· {text}</td>
    </tr>
  );
}

/** 로딩(표가 아닌 영역 — 상세 본문 등): 스피너 + 한 줄. 스켈레톤은 쓰지 않는다 */
export function LoadingBox({ text }: { text: string }) {
  return (
    <div className="c-loading-box">
      <span className="c-spin" aria-hidden="true" />
      {text}
    </div>
  );
}

function EmptyIcon() {
  return (
    <svg className="c-empty-ic" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M9 7V4h6v3" />
    </svg>
  );
}

/** 빈 화면(최초 조회가 성공했고 데이터가 없음): 아이콘 + 진한 한 줄 + 보조 한 줄(다음 행동) */
export function EmptyContent({ title, hint, icon = true }: { title: string; hint?: string; icon?: boolean }) {
  return (
    <div className="p-empty">
      {icon && <EmptyIcon />}
      <b>{title}</b>
      {hint && <span>{hint}</span>}
    </div>
  );
}

export const NO_RESULTS_HINT = '검색어나 필터를 바꿔보세요.';

/** 검색 결과 없음: `ⓘ 조건에 맞는 ○○이 없습니다.` + 보조 + `필터 초기화` */
export function NoResultsContent({ title, hint = NO_RESULTS_HINT, onReset }: { title: string; hint?: string; onReset?: () => void }) {
  return (
    <div className="p-empty">
      <b>ⓘ {title}</b>
      <span>{hint}</span>
      {onReset && (
        <button className="p-link" type="button" onClick={onReset} data-action="reset-filters">
          필터 초기화
        </button>
      )}
    </div>
  );
}

/** 요청 참조 + 복사(screen-spec §10). 목업 오류 배너 형식 */
function useCopy(text: string | null) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    if (text) void navigator.clipboard?.writeText(text).then(() => setCopied(true));
  };
  return { copied, copy };
}

export const LIST_LOAD_ERROR = '목록을 불러오지 못했습니다.';

/**
 * 조회 오류 배너(카드 안): 원인 + 다음 조치(`다시 시도`) + 요청 참조(+ 복사). 필터 줄은 그대로 둔다.
 * 원인 문구는 FE-03b `describeError`(500 → screen-spec §10 문구, 네트워크 → FE 기본 문구, 그 밖 → 서버 문구).
 */
export function ErrorContent({ error, title = LIST_LOAD_ERROR, onRetry }: { error: unknown; title?: string; onRetry?: () => void }) {
  const d = describeError(error);
  const { copied, copy } = useCopy(d.traceId);
  return (
    <div className="p-banner-err" data-error-kind={d.kind} data-error-code={d.code ?? undefined}>
      <span className="c-ico-danger" aria-hidden="true">
        ⚠
      </span>
      <span className="c-err-text">
        <b>{title}</b> {d.message !== title && <span>{d.message}</span>}
        {d.traceId && (
          <>
            <br />
            <span className="c-ref-code">요청 참조 {d.traceId}</span>
          </>
        )}
      </span>
      <span className="p-spacer" />
      {d.traceId && (
        <button className="p-btn" type="button" onClick={copy}>
          {copied ? '복사됨' : '복사'}
        </button>
      )}
      {onRetry && (
        <button className="p-btn" type="button" onClick={onRetry} data-action="retry">
          다시 시도
        </button>
      )}
    </div>
  );
}

/** 상태 전환을 보조 기술에 알리는 상시 라이브 영역(시각적으로 숨김). 내용이 바뀔 때만 읽힌다 */
export function LiveAnnouncer({ text, id }: { text: string; id?: string }) {
  return (
    <div className="c-sr" role="status" aria-live="polite" aria-atomic="true" id={id} data-slot="announcer">
      {text}
    </div>
  );
}
