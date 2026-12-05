/**
 * 단계 진행 바 (screen-spec §5 "단계 진행 바", crm-layout-principles §3.2·§7 결정 2·§8 결정 8, design-system-mapping §7).
 * 모양·마크업은 2차 목업 `opportunity-detail.html`의 `.c-pathrow`/`.c-path`/`.c-step`.
 *
 * 입력: 단계 목록(`label`·`category`·순서 — 표시명·순서는 서버 값, 화면 코드에 단계 이름을 고정하지 않는다)과 현재 단계.
 *   - `OPEN` 범주 단계가 순서대로 진행 단계이고, `WON` 범주는 맨 끝에 `성공 — 견적 수락 시`(누를 수 없음, `aria-disabled`).
 *     `LOST` 범주는 바에 그리지 않는다(실패는 오른쪽 끝 위험 행위 버튼 — `trailing` 자리).
 *   - 색만으로 전달하지 않는다: 완료 `✓`, 현재 `●` + 글자 `현재`, 성공 불가 `견적 수락 시`, 종결 `✓ 성공`·`✕ 실패` + 종료일·사유.
 *
 * 누르면 **이동하지 않고 신호만 낸다**(`onRequestMove`): 다음(진행 방향) 단계 → 호출부가 확인 창을, 이전 단계 → 사유 입력을 연다.
 * 확인 창·사유 입력의 최소 구현은 `StageMoveDialogs.tsx` — FE-03e의 폼·모달 공통이 같은 경계(`StageMoveRequest`)로 교체한다.
 *
 * 키보드: 단계 사이는 `←` `→` `Home` `End`(로빙 초점 — 바 전체가 탭 순서에 하나), `Enter`·`Space`로 누른다.
 */
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export type StageCategory = 'OPEN' | 'WON' | 'LOST';

export interface StageDef {
  id: string;
  /** 서버가 주는 표시명 */
  label: string;
  category: StageCategory;
  /** 순서(오름차순) — 서버 `sort_order` */
  order: number;
}

export type MoveDirection = 'forward' | 'backward';

/** 호출부에 주는 신호: `forward`면 확인 창, `backward`면 사유 입력을 띄운다 */
export interface StageMoveRequest {
  to: StageDef;
  from: StageDef;
  direction: MoveDirection;
}

export interface StageClosed {
  outcome: 'WON' | 'LOST';
  /** 종료일 `YYYY-MM-DD` */
  closedAt?: string | null;
  /** 실패 사유 등 */
  reason?: string | null;
  /** 진행 단계 표시: 기본 `done`(모두 ✓). 어디까지 갔는지 모르는 종결(Lead 부적격)은 `plain`(표시 없음) */
  steps?: 'done' | 'plain';
}

/** 끝 단계(성공)를 누를 수 있게 하는 Lead(V2-FE)용 확장 — 눌러도 이동하지 않고 호출부가 전환 화면을 연다 */
export interface StageEndAction {
  onPress: () => void;
  /** 있으면 누를 수 없다(`aria-disabled` + 이 사유) */
  disabledReason?: string | null;
}

export interface StageBarProps {
  stages: readonly StageDef[];
  /** 현재 단계 id(진행 중일 때) */
  currentId: string;
  /** 종결됐으면(성공·실패) 바 전체를 종결 상태로 — 누를 수 있는 단계가 없다 */
  closed?: StageClosed | null;
  onRequestMove: (req: StageMoveRequest) => void;
  /** 이동을 서버가 처리하는 동안 누르지 못하게 */
  busy?: boolean;
  /** 이 사용자가 단계를 옮길 수 없다(권한·행위 비활성) — 누르지 못하게 `aria-disabled`. `aria-busy`는 아니다 */
  locked?: boolean;
  /** 바 오른쪽 끝 자리(위험 행위 `실패 처리`) */
  trailing?: ReactNode;
  /** `성공` 단계에 붙는 글자 */
  wonNote?: string;
  /**
   * 이전(완료) 단계를 누르면: `reason` = 사유 입력(기본, 영업기회) · `none` = 누를 수 없다(`aria-disabled`, Lead는 역행 규칙이 없다).
   */
  backward?: 'reason' | 'none';
  /** 이 단계로는 이동할 수 없다는 사유(단계 id → 문구). 건너뛰기 불가(Lead 신규 → 적격) 등 — `aria-disabled` + 설명 */
  blocked?: Readonly<Record<string, string>>;
  /** 끝 단계를 누를 수 있게(Lead 전환 화면 열기). 없으면 눌 수 없는 끝 단계(영업기회 `성공`) */
  endAction?: StageEndAction;
  /** 종결 표시 이름(기본 `성공`·`실패`) — Lead는 `전환`·`부적격` */
  closedNames?: { won: string; lost: string };
}

/** 이 단계의 이동 방향 — 현재보다 앞이면 `backward`(이전 단계) */
export function directionOf(stages: readonly StageDef[], currentId: string, toId: string): MoveDirection {
  const open = stages.filter((s) => s.category === 'OPEN').sort((a, b) => a.order - b.order);
  return open.findIndex((s) => s.id === toId) < open.findIndex((s) => s.id === currentId) ? 'backward' : 'forward';
}

export function StageBar({ stages, currentId, closed, onRequestMove, busy, locked, trailing, wonNote = '견적 수락 시', backward = 'reason', blocked, endAction, closedNames = { won: '성공', lost: '실패' } }: StageBarProps) {
  const inert = busy || locked;
  const open = [...stages].filter((s) => s.category === 'OPEN').sort((a, b) => a.order - b.order);
  const won = [...stages].filter((s) => s.category === 'WON').sort((a, b) => a.order - b.order)[0];
  const current = open.find((s) => s.id === currentId);
  const listRef = useRef<HTMLOListElement>(null);
  const [roving, setRoving] = useState<string | null>(null);
  const curIndex = current ? open.indexOf(current) : -1;

  if (closed) {
    const isWon = closed.outcome === 'WON';
    const detail = [closed.closedAt, isWon ? null : closed.reason].filter(Boolean).join(' · ');
    return (
      <div className="c-pathrow" data-slot="stage-bar">
        <ol className="c-path c-closed" aria-label={`단계 진행 (종결: ${isWon ? closedNames.won : closedNames.lost})`}>
          {open.map((s) => (
            <li key={s.id}>
              <span className={closed.steps === 'plain' ? 'c-step' : 'c-step c-done'} data-stage-id={s.id}>
                {closed.steps !== 'plain' && (
                  <span className="c-ic" aria-hidden="true">
                    ✓
                  </span>
                )}
                {s.label}
              </span>
            </li>
          ))}
          <li>
            <span className={`c-step ${isWon ? 'c-won' : 'c-lost'}`} tabIndex={0} data-closed={closed.outcome}>
              <span className="c-ic" aria-hidden="true">
                {isWon ? '✓' : '✕'}
              </span>
              {isWon ? (won?.label ?? closedNames.won) : closedNames.lost}
              {detail && <small> {detail}</small>}
            </span>
          </li>
        </ol>
        {trailing}
      </div>
    );
  }

  // 로빙 초점: 기본은 현재 단계. 화살표로 옮기면 그 단계
  const items = [...open.map((s) => ({ stage: s, end: false })), ...(won ? [{ stage: won, end: true }] : [])];
  const rovingId = roving && items.some((i) => i.stage.id === roving) ? roving : (current?.id ?? items[0]?.stage.id);

  const onKeyDown = (e: KeyboardEvent<HTMLOListElement>) => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    const btns = [...(listRef.current?.querySelectorAll<HTMLElement>('button.c-step') ?? [])];
    const i = btns.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? btns.length - 1 : Math.min(btns.length - 1, Math.max(0, i + (e.key === 'ArrowRight' ? 1 : -1)));
    btns[next]?.focus();
  };

  return (
    <div className="c-pathrow" data-slot="stage-bar" data-focus-region="">
      <ol className="c-path" aria-label={`단계 진행 (현재: ${current?.label ?? '—'})`} ref={listRef} onKeyDown={onKeyDown} aria-busy={busy || undefined}>
        {items.map(({ stage: s, end }, idx) => {
          if (end && endAction) {
            // Lead: 끝 단계 = 전환. 누르면 이동하지 않고 전환 화면을 연다(적격일 때만 — 아니면 사유와 함께 `aria-disabled`)
            const off = inert || !!endAction.disabledReason;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  className="c-step c-end c-end-open"
                  aria-disabled={off || undefined}
                  tabIndex={rovingId === s.id ? 0 : -1}
                  data-stage-id={s.id}
                  data-focus-key={`step-${s.id}`}
                  onFocus={() => setRoving(s.id)}
                  title={endAction.disabledReason ?? undefined}
                  aria-label={endAction.disabledReason ? `${s.label} — ${endAction.disabledReason}` : `${s.label} — 전환 화면 열기`}
                  onClick={() => {
                    if (!off) endAction.onPress();
                  }}
                >
                  {s.label}
                </button>
              </li>
            );
          }
          if (end) {
            return (
              <li key={s.id}>
                <button
                  type="button"
                  className="c-step c-end"
                  aria-disabled="true"
                  tabIndex={rovingId === s.id ? 0 : -1}
                  data-stage-id={s.id}
                  data-focus-key={`step-${s.id}`}
                  onFocus={() => setRoving(s.id)}
                  title="성공은 견적의 고객 수락 기록으로 처리됩니다."
                  aria-label={`${s.label} — ${wonNote} 자동 처리, 직접 이동할 수 없음`}
                >
                  {s.label} <small>{wonNote}</small>
                </button>
              </li>
            );
          }
          const isCurrent = idx === curIndex;
          const done = idx < curIndex;
          const tab = rovingId === s.id ? 0 : -1;
          if (isCurrent) {
            return (
              <li key={s.id}>
                <button type="button" className="c-step" aria-current="step" tabIndex={tab} data-stage-id={s.id} data-focus-key={`step-${s.id}`} onFocus={() => setRoving(s.id)}>
                  <span className="c-ic" aria-hidden="true">
                    ●
                  </span>
                  {s.label} <small>현재</small>
                </button>
              </li>
            );
          }
          // 눌러도 이동할 수 없는 단계: 역행 불가(Lead) · 건너뛰기 불가 등 호출부가 준 사유
          const blockedWhy = blocked?.[s.id] ?? (done && backward === 'none' ? '이전 단계로는 돌아갈 수 없습니다.' : null);
          return (
            <li key={s.id}>
              <button
                type="button"
                className={`c-step ${done ? 'c-done' : 'c-future'}`}
                tabIndex={tab}
                data-stage-id={s.id}
                data-focus-key={`step-${s.id}`}
                aria-disabled={inert || blockedWhy ? true : undefined}
                title={blockedWhy ?? undefined}
                aria-label={
                  blockedWhy
                    ? `${s.label}${done ? ' (완료)' : ''} — ${blockedWhy}`
                    : `${s.label}${done ? ' (완료) — 이 단계로 되돌리기, 사유 필요' : ' — 이 단계로 이동'}`
                }
                onFocus={() => setRoving(s.id)}
                onClick={() => {
                  if (inert || !current || blockedWhy) return;
                  onRequestMove({ to: s, from: current, direction: done ? 'backward' : 'forward' });
                }}
              >
                {done && (
                  <span className="c-ic" aria-hidden="true">
                    ✓
                  </span>
                )}
                {s.label}
              </button>
            </li>
          );
        })}
      </ol>
      {trailing}
    </div>
  );
}
