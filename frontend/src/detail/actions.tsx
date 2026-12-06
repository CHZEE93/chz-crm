/**
 * 헤더 액션 — `availableActions`로 그린다 (api-conventions §3.1, crm-layout-principles §2-6, screen-spec §5 "헤더 액션").
 *
 * 화면은 "이 화면에서 낼 수 있는 행위" 정의(`ActionSpec[]`: 이름·모양·자리)만 갖고, 지금 사용자에게 무엇이 보이는지는
 * 서버가 준 `availableActions`가 정한다:
 *   - 목록에 **없는** 행위(권한 없음)는 그리지 않는다.
 *   - `enabled: false`는 **비활성 + 사유**(`reasonCode` → FE-03b 매핑표 문구, `describeReason`)로 그린다.
 *     버튼은 `aria-disabled`(초점은 받고 누르면 아무 일도 없음) + `title`·`aria-describedby`로 사유, `⋯` 메뉴 항목은 항목 옆 보조 글자로 사유.
 *   - `enabled: true`만 누를 수 있다.
 *   - `local: true`인 행위(예: `활동 전체 보기` — 서버 행위가 아닌 화면 이동)는 목록과 무관하게 늘 보인다.
 *
 * 자리(`placement`): `primary`(주 버튼 — 0~1개, 둘 이상이면 첫째만 주 버튼, 나머지는 보조) · `secondary`(보조 버튼) ·
 * `more`(`⋯` 메뉴) · `path`(단계 진행 바 오른쪽 끝 위험 행위 — `PathActions`로 따로 그린다).
 * 보조·주 버튼은 정의 순서대로 놓이고 `⋯`가 맨 끝이다(목업 `opportunity-detail.html`의 순서).
 */
import { useId, type ReactNode } from 'react';
import { Link } from 'react-router';
import { describeReason } from '../api/errorCatalog';
import { MenuButton, type MenuItem } from '../ui/Menu';

/** 서버 `availableActions[]` 항목 (api-conventions §3.1). 행위에 따라 대상 참조 같은 필드가 더 올 수 있다 */
export interface AvailableAction {
  action: string;
  enabled: boolean;
  reasonCode?: string | null;
  [extra: string]: unknown;
}

export type ActionPlacement = 'primary' | 'secondary' | 'more' | 'path';

export interface ActionSpec {
  /** 서버 `availableActions[].action` 값 */
  action: string;
  label: string;
  placement: ActionPlacement;
  /** `p-btn danger` — 위험 행위(글자는 본문 색, 빨강은 테두리·앞 아이콘: design-system-mapping §11.2) */
  danger?: boolean;
  /** 서버 행위가 아니라 화면 이동 같은 것 — `availableActions`와 무관하게 늘 보이고 누를 수 있다 */
  local?: boolean;
  /** 링크로 그린다(예: `수락된 견적 보기`) */
  to?: string;
}

export interface ResolvedAction extends ActionSpec {
  enabled: boolean;
  /** 비활성 사유 문구(`enabled`면 null) */
  reason: string | null;
  /** 서버가 준 원본 항목(대상 참조 등 — 행위를 부를 때 쓴다) */
  source: AvailableAction | null;
}

export interface ResolvedActions {
  primary: ResolvedAction | null;
  secondary: ResolvedAction[];
  more: ResolvedAction[];
  path: ResolvedAction[];
}

/** 정의 × 서버 목록 → 그릴 것. 목록에 없는 행위는 빠진다 */
export function resolveActions(specs: readonly ActionSpec[], available: readonly AvailableAction[] | undefined): ResolvedActions {
  const out: ResolvedActions = { primary: null, secondary: [], more: [], path: [] };
  for (const spec of specs) {
    const found = available?.find((a) => a.action === spec.action) ?? null;
    if (!found && !spec.local) continue; // 권한이 없는 행위는 그리지 않는다(존재 노출 최소화)
    const enabled = spec.local ? true : found!.enabled === true;
    const r: ResolvedAction = { ...spec, enabled, reason: enabled ? null : describeReason(found?.reasonCode), source: found };
    if (spec.placement === 'primary') {
      if (out.primary) out.secondary.push({ ...r, placement: 'secondary' });
      else out.primary = r;
    } else if (spec.placement === 'secondary') out.secondary.push(r);
    else if (spec.placement === 'more') out.more.push(r);
    else out.path.push(r);
  }
  return out;
}

export type ActionHandler = (action: ResolvedAction) => void;

/** 버튼 하나. 비활성은 `aria-disabled` + 사유(`title`, `aria-describedby`) — 누르면 아무 일도 없다 */
export function ActionButton({ action, onAction, variant }: { action: ResolvedAction; onAction: ActionHandler; variant?: 'primary' }) {
  const reasonId = useId();
  const cls = ['p-btn', variant === 'primary' ? 'primary' : '', action.danger ? 'danger' : ''].filter(Boolean).join(' ');
  const disabled = !action.enabled;
  const reason = disabled ? (
    <span className="c-sr" id={reasonId}>
      {action.reason}
    </span>
  ) : null;
  if (action.to && !disabled) {
    return (
      <Link className={cls} to={action.to} data-action={action.action} data-focus-key={`act-${action.action}`}>
        {action.label}
      </Link>
    );
  }
  return (
    <>
      <button
        type="button"
        className={cls}
        data-action={action.action}
        data-focus-key={`act-${action.action}`}
        aria-disabled={disabled || undefined}
        aria-describedby={disabled ? reasonId : undefined}
        title={disabled ? (action.reason ?? undefined) : undefined}
        onClick={() => {
          if (!disabled) onAction(action);
        }}
      >
        {action.label}
      </button>
      {reason}
    </>
  );
}

/** 헤더 오른쪽 액션 영역: 보조 버튼들 → 주 버튼(0~1개) → `⋯` 메뉴. `lead`는 버튼 앞의 안내 글(예: 종결 요약) */
export function HeaderActions({ actions, onAction, lead, beforePrimary, moreLabel = '더보기' }: { actions: ResolvedActions; onAction: ActionHandler; lead?: ReactNode; /** 보조 버튼 뒤·주 버튼 앞(견적: `철회` 뒤 `임시 저장`) */ beforePrimary?: ReactNode; moreLabel?: string }) {
  // 정의 순서를 지키되 주 버튼이 보조 버튼들 뒤에 온다(목업: 활동 기록 · 수정 · [고객 수락 기록] · ⋯)
  const items: MenuItem[] = actions.more.map((a) => ({
    label: a.label,
    disabled: !a.enabled,
    danger: a.danger,
    hint: a.reason ?? undefined,
    onSelect: () => onAction(a),
  }));
  return (
    <div className="c-actions" data-slot="record-actions" data-focus-region="">
      {lead}
      {actions.secondary.map((a) => (
        <ActionButton key={a.action} action={a} onAction={onAction} />
      ))}
      {beforePrimary}
      {actions.primary && <ActionButton key={actions.primary.action} action={actions.primary} onAction={onAction} variant="primary" />}
      {items.length > 0 && (
        <MenuButton items={items} menuLabel={moreLabel} buttonLabel={moreLabel} className="p-btn icon" alignEnd data-focus-key="act-more">
          ⋯
        </MenuButton>
      )}
    </div>
  );
}

/** 단계 진행 바 오른쪽 끝의 위험 행위 버튼(`실패 처리` 등) */
export function PathActions({ actions, onAction }: { actions: readonly ResolvedAction[]; onAction: ActionHandler }) {
  if (!actions.length) return null;
  return (
    <>
      {actions.map((a) => (
        <ActionButton key={a.action} action={a} onAction={onAction} />
      ))}
    </>
  );
}
