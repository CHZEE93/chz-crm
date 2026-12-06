/**
 * Kanban 카드의 단계 이동 (screen-spec §4.2, V3-FE-b) — **드래그와 카드 `⋯` 메뉴가 같은 함수(`move`)를 부른다**.
 *
 *   전진(뒤 순서 단계)   바로 change-stage. 성공 토스트. (다음 단계 확인 창은 상세 단계 막대의 결정 — Kanban 이동에는 적용하지 않는다)
 *   역행(앞 순서 단계)   사유 입력 다이얼로그(상세 단계 막대와 같은 `StageMoveDialogs`) → change-stage(reason). 취소하면 아무 일도 없다
 *   같은 열             아무 일도 없다
 *   성공(Won)·실패 열    Kanban에 열이 없으므로 놓을 곳이 없다. 성공은 견적 수락으로만 바뀐다. 실패는 메뉴의 `실패 처리`(상세와 같은 `LoseDialog`)
 *
 * 가능 여부는 **단건의 `availableActions`**로 판단한다(목록 항목에는 없다). 단건은 드래그 시작·메뉴 열기 때 조회해 캐시하고, If-Match는 그 단건의 `version`.
 * 낙관적 갱신(screen-spec §10): 요청하는 즉시 카드를 새 열로 옮기고, 실패하면 원위치 + 오류 토스트. 성공하면 `['opportunities']`(열 머리 stage-summary·카드 목록·단건)를
 * 서버 값으로 다시 조회한 뒤 낙관적 표시를 걷는다. 요청 중인 카드는 다시 옮길 수 없다.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { ApiClient } from '../api/client';
import { describeError, describeReason } from '../api/errorCatalog';
import { isApiErrorOf } from '../api/problem';
import { detailQuery } from '../api/query';
import { StageMoveDialogs } from '../detail/StageMoveDialogs';
import type { StageMoveRequest } from '../detail/StageBar';
import { captureFocus, releaseFocus, restoreFocus, type FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import { LoseDialog } from './ActionDialogs';
import { prepareOpportunityAction, type OpportunityDetail, type OpportunityItem, type PipelineStageOut } from './api';

/** 카드 단건(availableActions·version)을 이 시간 동안 캐시 — 드래그 시작·메뉴 열기 직후 이동·실패 처리가 같은 값을 쓴다 */
export const DETAIL_STALE_MS = 15_000;

export const MOVE_TEXT_KANBAN = {
  moved: (name: string, label: string) => `'${name}' 기회를 '${label}' 단계로 이동했습니다.`,
  failed: (name: string, why: string) => `'${name}' 기회를 이동하지 못했습니다. ${why}`,
  versionConflict: '다른 사용자가 먼저 수정했습니다. 최신 내용으로 다시 불러왔습니다.',
  denied: '이 영업기회의 단계를 옮길 수 없습니다.',
  loseDenied: '이 영업기회는 지금 실패 처리할 수 없습니다.',
} as const;

export interface KanbanMove {
  /** 요청이 끝나기 전까지의 낙관적 위치(카드 id → 도착 단계) */
  optimistic: Readonly<Record<string, { toStageId: string; item: OpportunityItem }>>;
  /** 요청 중인 카드 */
  busy: ReadonlySet<string>;
  /** 전진 = 바로, 역행 = 사유 다이얼로그. 드래그·메뉴 공통 */
  move: (item: OpportunityItem, fromStageId: string, toStageId: string) => Promise<void>;
  /** 실패 처리 — 사유 모달 */
  lose: (item: OpportunityItem) => Promise<void>;
  /** 이동·실패 처리 다이얼로그(보드 끝에 그린다) */
  dialogs: ReactNode;
}

export function useStageMove(api: ApiClient, columns: readonly PipelineStageOut[]): KanbanMove {
  const qc = useQueryClient();
  const toast = useToast();
  const [optimistic, setOptimistic] = useState<KanbanMove['optimistic']>({});
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const busyRef = useRef(new Set<string>()); // 같은 틱의 두 번째 호출도 막는다(state는 다음 렌더에야 바뀐다)
  const [back, setBack] = useState<{ item: OpportunityItem; detail: OpportunityDetail; req: StageMoveRequest; returnFocus: FocusTarget | null } | null>(null);
  const [backError, setBackError] = useState<unknown>(null);
  const [loseTarget, setLoseTarget] = useState<{ detail: OpportunityDetail; returnFocus: FocusTarget | null } | null>(null);
  // 실패 처리 성공: 카드가 칸반에서 사라진다. 창 닫힘과 목록 갱신 중 무엇이 먼저든 같은 목적지가 되게, 복귀는 Layer가 아니라 여기서
  // "창이 닫혔고 + 그 카드가 사라졌다"가 참인 첫 커밋에 한 번 한다(소속 열의 첫 초점 요소 — ui/focus 규칙 3).
  const loseSettle = useRef<{ id: string; target: FocusTarget } | null>(null);
  useLayoutEffect(() => {
    const p = loseSettle.current;
    if (!p || loseTarget) return;
    if (document.querySelector(`[data-focus-key="card-menu-${p.id}"]`)) return; // 아직 갱신 전 — 갱신 렌더에서 다시 본다
    loseSettle.current = null;
    restoreFocus({ ...p.target, released: false });
  });

  // 메뉴로 옮겼으면 카드가 새 열에서 다시 그려지며 초점을 잃는다 — 같은 카드(새 위치)의 메뉴 버튼으로 돌려준다(원위치 복귀도 같다)
  const pendingFocus = useRef<string | null>(null);
  const settleFocus = () => {
    const id = pendingFocus.current;
    if (!id) return;
    const el = document.querySelector<HTMLElement>(`[data-focus-key="card-menu-${id}"]`);
    const a = document.activeElement;
    if (el && (!a || a === document.body || !a.isConnected)) el.focus(); // 사라진 요소(옮겨진 카드)에 있던 초점만 되찾는다
  };
  /** 상태를 바로 화면에 반영(flushSync)한 뒤 초점을 정리한다 */
  const commit = (fn: () => void) => {
    flushSync(fn);
    settleFocus();
  };

  const setBusyId = (id: string, on: boolean) => {
    if (on) busyRef.current.add(id);
    else busyRef.current.delete(id);
    setBusy(new Set(busyRef.current));
  };

  const loadDetail = useCallback((id: string) => qc.fetchQuery({ ...detailQuery<OpportunityDetail>(api, 'opportunities', id), staleTime: DETAIL_STALE_MS }).then((r) => r.data), [api, qc]);

  /** 오류 토스트 — 서버 안내(원인·요청 참조), 412는 공통 문구 */
  const fail = (item: OpportunityItem, e: unknown) => {
    const d = describeError(e);
    const why = isApiErrorOf(e, 'versionConflict') ? MOVE_TEXT_KANBAN.versionConflict : d.message;
    toast(`${MOVE_TEXT_KANBAN.failed(item.name, why)}${d.traceId ? ` 요청 참조 ${d.traceId}` : ''}`, { tone: 'error' });
  };

  /** 낙관적 이동 + 요청. 오류를 돌려준다(사유 거부 422는 호출부가 다이얼로그 안에 보인다) */
  const run = async (item: OpportunityItem, detail: OpportunityDetail, to: PipelineStageOut, reason?: string): Promise<unknown> => {
    commit(() => {
      setBusyId(item.id, true);
      setOptimistic((o) => ({ ...o, [item.id]: { toStageId: to.id, item } }));
    });
    let error: unknown = null;
    try {
      await prepareOpportunityAction(api, detail, 'change-stage', { stageId: to.id, ...(reason ? { reason } : {}) }).send();
      await qc.invalidateQueries({ queryKey: ['opportunities'] });
      await new Promise((r) => setTimeout(r, 0)); // 조회 결과가 화면에 닿은 다음에 낙관적 표시를 걷는다(걷는 순간 옛 열로 깜빡이지 않게)
      toast(MOVE_TEXT_KANBAN.moved(item.name, to.label));
    } catch (e) {
      error = e;
      // 412·409는 화면이 낡았다는 뜻 — 서버 값으로 다시 맞춘다
      if (isApiErrorOf(e, 'versionConflict') || isApiErrorOf(e, 'conflict')) void qc.invalidateQueries({ queryKey: ['opportunities'] });
      if (!isApiErrorOf(e, 'validation') || !reason) fail(item, e);
    } finally {
      commit(() => {
        setOptimistic((o) => {
          const rest = { ...o };
          delete rest[item.id];
          return rest;
        });
        setBusyId(item.id, false);
      });
      pendingFocus.current = null;
    }
    return error;
  };

  const focusOf = (id: string) => captureFocus(document.querySelector<HTMLElement>(`[data-focus-key="card-menu-${id}"]`));

  const move: KanbanMove['move'] = async (item, fromStageId, toStageId) => {
    if (fromStageId === toStageId || busyRef.current.has(item.id)) return;
    if (document.activeElement?.getAttribute('data-focus-key') === `card-menu-${item.id}`) pendingFocus.current = item.id;
    const to = columns.find((c) => c.id === toStageId);
    const from = columns.find((c) => c.id === fromStageId);
    if (!to || !from) return; // 성공·실패 단계는 열이 없다 — 옮길 수 없다
    setBusyId(item.id, true);
    let detail: OpportunityDetail;
    try {
      detail = await loadDetail(item.id);
    } catch (e) {
      setBusyId(item.id, false);
      fail(item, e);
      return;
    }
    const act = detail.availableActions.find((a) => a.action === 'change-stage');
    if (detail.status !== 'OPEN' || !act?.enabled) {
      setBusyId(item.id, false);
      toast(MOVE_TEXT_KANBAN.failed(item.name, act && !act.enabled ? describeReason(act.reasonCode) : MOVE_TEXT_KANBAN.denied), { tone: 'error' });
      return;
    }
    if (to.sortOrder < from.sortOrder) {
      setBusyId(item.id, false);
      setBackError(null);
      setBack({ item, detail, req: { to: toDef(to), from: toDef(from), direction: 'backward' }, returnFocus: focusOf(item.id) });
      return;
    }
    await run(item, detail, to);
  };

  const lose: KanbanMove['lose'] = async (item) => {
    if (busyRef.current.has(item.id)) return;
    setBusyId(item.id, true);
    try {
      const detail = await loadDetail(item.id);
      const act = detail.availableActions.find((a) => a.action === 'lose');
      if (detail.status !== 'OPEN' || !act?.enabled) toast(MOVE_TEXT_KANBAN.loseDenied, { tone: 'error' });
      else setLoseTarget({ detail, returnFocus: focusOf(item.id) });
    } catch (e) {
      fail(item, e);
    } finally {
      setBusyId(item.id, false);
    }
  };

  const dialogs = (
    <>
      <StageMoveDialogs
        request={back?.req ?? null}
        busy={!!back && busy.has(back.item.id)}
        error={backError}
        returnFocus={back?.returnFocus}
        onCancel={() => {
          setBack(null);
          setBackError(null);
        }}
        onConfirm={(req, input) => {
          const cur = back;
          if (!cur) return;
          void run(cur.item, cur.detail, columns.find((c) => c.id === req.to.id)!, input.reason).then((err) => {
            if (err && isApiErrorOf(err, 'validation')) {
              setBackError(err); // 사유 거부 — 창을 연 채 사유 칸 아래에 표시(카드는 원위치로 돌아갔다)
              return;
            }
            setBack(null);
            setBackError(null);
          });
        }}
      />
      {loseTarget && (
        <LoseDialog
          opportunity={loseTarget.detail}
          returnFocus={loseTarget.returnFocus}
          onClose={() => setLoseTarget(null)}
          onDone={() => {
            if (loseTarget.returnFocus) {
              releaseFocus(loseTarget.returnFocus); // Layer 자동 복귀는 끈다
              loseSettle.current = { id: loseTarget.detail.id, target: loseTarget.returnFocus };
            }
            setLoseTarget(null);
          }}
        />
      )}
    </>
  );

  return { optimistic, busy, move, lose, dialogs };
}

const toDef = (s: PipelineStageOut) => ({ id: s.id, label: s.label, category: s.category, order: s.sortOrder });
