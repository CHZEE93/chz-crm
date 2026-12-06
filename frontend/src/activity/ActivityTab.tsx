/**
 * 레코드 상세의 `활동` 탭 본문 (V4-FE-a) — 고객사·담당자·Lead·영업기회 상세가 같은 컴포넌트를 쓴다.
 *   타임라인(`ActivityTimeline`) + 탭 안 주 버튼 `＋ 활동 기록` — 단건 응답 `availableActions`의 `log-activity`로만 판단한다(없으면 그리지 않고, `enabled:false`면 비활성 + 사유, 가능이면 활성)
 *   항목 → 상세 서랍 → `수정`(서버 `availableActions`) → 수정 모달. 기록 모달은 이 레코드로 연결이 고정된다.
 * 서랍·모달을 닫으면 연 요소로 초점이 돌아간다(`useModalFlow`) — 저장 뒤 다시 그려져도 `data-focus-key`가 같은 요소로.
 * 건수는 호출부가 탭 이름 옆에 `relatedCounts.activities`로 보인다(저장 뒤 상세를 다시 조회해 갱신 — `REFRESH_KEYS`).
 */
import { useState } from 'react';
import { useModalFlow } from '../forms';
import { ActivityDrawer } from './ActivityDrawer';
import { ActivityFormModal } from './ActivityForm';
import { findAction, logActivityReason, type ActivityDetail, type ActivityItem, type ActivityTarget } from './api';
import { ActivityTimeline } from './Timeline';

type Layer = 'view' | 'create' | 'edit';

export function ActivityTab({ target, now }: { target: ActivityTarget; now?: Date }) {
  const flow = useModalFlow<Layer>();
  const [viewing, setViewing] = useState<ActivityItem | null>(null);
  const [editing, setEditing] = useState<ActivityDetail | null>(null);
  // 단건 응답의 `log-activity`: 없으면 권한 없음(버튼 없음), `enabled:false`면 비활성 + 사유, 가능이면 활성
  const logAction = findAction(target.availableActions, 'log-activity');
  const blocked = logActivityReason(logAction);
  const context = { kind: target.kind, id: target.id };

  const create = !!logAction && (
    <>
      {blocked && (
        <span className="p-hint" id="activity-create-reason" data-slot="create-blocked">
          {blocked}
        </span>
      )}
      <button
        className="p-btn primary"
        type="button"
        data-action="create-activity"
        data-focus-key="act-create-activity"
        aria-disabled={blocked ? true : undefined}
        aria-describedby={blocked ? 'activity-create-reason' : undefined}
        title={blocked ?? undefined}
        onClick={() => {
          if (!blocked) flow.open('create');
        }}
      >
        ＋ 활동 기록
      </button>
    </>
  );

  return (
    <>
      <section className="p-card" aria-labelledby="h-activity" data-slot="activity-card">
        <div className="p-card-h">
          <h2 id="h-activity">활동</h2>
          <span className="c-spacer" />
          {create}
        </div>
      <ActivityTimeline
        query={{ link: { kind: target.kind, id: target.id } }}
        context={context}
        canLog={!!logAction && !blocked}
        now={now}
        onOpen={(a) => {
          setViewing(a);
          flow.open('view');
        }}
      />
      </section>
      {flow.key === 'view' && viewing && (
        <ActivityDrawer
          item={viewing}
          context={context}
          onClose={flow.close}
          onEdit={(a) => {
            setEditing(a);
            flow.replace('edit');
          }}
        />
      )}
      {flow.key === 'create' && <ActivityFormModal target={target} returnFocus={flow.returnFocus} onClose={flow.close} onSaved={flow.close} />}
      {flow.key === 'edit' && editing && <ActivityFormModal activity={editing} returnFocus={flow.returnFocus} onClose={flow.close} onSaved={flow.close} />}
    </>
  );
}
