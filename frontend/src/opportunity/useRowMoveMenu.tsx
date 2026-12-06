/**
 * 영업기회 테이블 행 `⋯` 메뉴 (screen-spec §4, V3-FE-d) — Kanban 카드 메뉴와 **같은 이동 코드**(`useStageMove`)를 쓴다.
 *
 *   항목    `'<단계>'(으)로 이동`(현재 단계 제외, 사용 중인 진행 단계) + `실패 처리`. 규칙·다이얼로그·문구는 Kanban과 같다
 *   노출    성공·실패 보기의 행에는 메뉴가 없다. 목록 항목에는 availableActions가 없다 — 메뉴 노출은 권한(`opportunity.change_stage`·`opportunity.lose`)으로, 가능 여부는 단건 값으로 판단한다
 *   단건    메뉴를 열 때 조회·캐시(그동안 `불러오는 중…`). 불러오지 못하면 다시 열 때 재조회
 */
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import type { ApiClient } from '../api/client';
import { describeReason } from '../api/errorCatalog';
import { detailQuery } from '../api/query';
import { PERM } from '../auth/user';
import { useCurrentUser } from '../auth/UserContext';
import type { MenuItem } from '../ui/Menu';
import { openStages, usePipelineStages, type OpportunityDetail, type OpportunityItem } from './api';
import { DETAIL_STALE_MS, useStageMove } from './useStageMove';

const noop = () => {};

export function useRowMoveMenu(api: ApiClient, region: string) {
  const user = useCurrentUser();
  const canMove = user.permissions.includes(PERM.opportunityChangeStage);
  const canLose = user.permissions.includes(PERM.opportunityLose);
  const stages = usePipelineStages(api);
  const open = useMemo(() => openStages(stages.data ?? []), [stages.data]);
  const mover = useStageMove(api, open, { region });
  const qc = useQueryClient();

  // 메뉴를 연 적 있는 행의 단건
  const [wanted, setWanted] = useState<readonly string[]>([]);
  const details = useQueries({ queries: wanted.map((id) => ({ ...detailQuery<OpportunityDetail>(api, 'opportunities', id), staleTime: DETAIL_STALE_MS })) });
  const detailOf = (id: string) => details[wanted.indexOf(id)];

  const showMenu = canMove || canLose;
  const denied = (a: { enabled: boolean; reasonCode?: string | null } | undefined) => (a ? (a.enabled ? undefined : describeReason(a.reasonCode)) : '권한이 없습니다.');

  const rowMenu = (o: OpportunityItem): readonly MenuItem[] => {
    if (!showMenu || o.status !== 'OPEN') return []; // 성공·실패 보기의 행에는 `⋯`가 없다(screen-spec §4). 목록 뒤에 종결된 경우는 아래 단건 값이 비활성 + 사유로 막는다
    const q = detailOf(o.id);
    if (q?.isError) return [{ label: '불러오지 못했습니다', hint: '다시 열어 보세요', disabled: true, onSelect: noop }];
    const detail = q?.data?.data;
    if (!detail) return [{ label: '불러오는 중…', disabled: true, onSelect: noop }];
    const busy = mover.busy.has(o.id);
    const stageAct = detail.availableActions.find((a) => a.action === 'change-stage');
    const loseAct = detail.availableActions.find((a) => a.action === 'lose');
    const closed = detail.status !== 'OPEN';
    return [
      ...(canMove
        ? open
            .filter((c) => c.id !== o.stage.id && c.isActive)
            .map((c) => ({
              label: `'${c.label}'(으)로 이동`,
              disabled: busy || closed || !stageAct?.enabled,
              hint: denied(stageAct),
              onSelect: () => void mover.move(o, o.stage.id, c.id),
            }))
        : []),
      ...(canLose ? [{ label: '실패 처리', danger: true, disabled: busy || closed || !loseAct?.enabled, hint: denied(loseAct), onSelect: () => void mover.lose(o) }] : []),
    ];
  };

  const onOpenChange = (o: OpportunityItem, isOpen: boolean) => {
    if (!isOpen) return;
    const q = detailOf(o.id);
    if (!q) setWanted((w) => (w.includes(o.id) ? w : [...w, o.id]));
    else if (q.isError) void qc.invalidateQueries({ queryKey: detailQuery<OpportunityDetail>(api, 'opportunities', o.id).queryKey });
  };

  return { rowMenu, rowMenuLabel: (o: OpportunityItem) => `${o.name} 이동 메뉴`, onRowMenuOpenChange: onOpenChange, dialogs: mover.dialogs };
}
