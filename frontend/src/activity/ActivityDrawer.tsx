/**
 * 활동 상세 서랍 (V4-FE-a) — 타임라인 항목을 누르면 오른쪽에서 여는 480 서랍(FE-03d `Drawer`).
 * 목록 항목으로 먼저 그리고, 단건 조회(`GET /activities/{id}`)로 `availableActions`·`version`을 받으면 푸터에 `수정`을 둔다(목록에는 availableActions가 없다).
 * `update`가 없으면 `수정`을 그리지 않고, `enabled:false`면 비활성 + 사유. 조회 실패는 서랍 안에 오류 + `다시 시도`(항목 내용은 그대로).
 * 상태 영역: `activity-drawer`.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { describeReason } from '../api/errorCatalog';
import { detailQuery } from '../api/query';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { canAny } from '../auth/user';
import { Drawer } from '../detail/Drawer';
import { Defs } from '../customer/detailParts';
import { ErrorContent, stateAttrs } from '../ui/states';
import { ACTIVITY_RESOURCE, TYPE_GLYPH, TYPE_LABEL, useApi, type ActivityDetail, type ActivityItem } from './api';
import { linksOf, titleOf } from './Timeline';
import { stampIn } from './time';
import type { LinkKind } from './api';

export const DRAWER_REGION = 'activity-drawer';

export function ActivityDrawer({ item, context, onClose, onEdit }: { item: ActivityItem; context?: { kind: LinkKind; id: string }; onClose: () => void; onEdit: (a: ActivityDetail) => void }) {
  const api = useApi();
  const user = useCurrentUser();
  const tz = useCompanySettings()?.timezone;
  const q = useQuery(detailQuery<ActivityDetail>(api, ACTIVITY_RESOURCE, item.id));
  const detail = q.data?.data;
  // 단건 응답은 어느 레코드의 타임라인에서 열었는지 모른다 — `fromLead`는 목록 항목의 값을 이어 쓴다
  const a: ActivityItem = detail ? { ...detail, fromLead: detail.fromLead || item.fromLead } : item;
  const update = detail?.availableActions.find((x) => x.action === 'update');
  const links = linksOf(a).filter((l) => canAny(user, [l.perm]));
  void context; // 서랍은 연결 대상을 모두 보여 준다(자기 레코드 포함 — 어디에 붙은 활동인지 한눈에)

  return (
    <Drawer
      title={titleOf(a)}
      status={
        <span className="p-chip line c-act-type" data-type={a.activityType}>
          <span aria-hidden="true">{TYPE_GLYPH[a.activityType]}</span> {TYPE_LABEL[a.activityType]}
        </span>
      }
      region={DRAWER_REGION}
      onClose={onClose}
      footer={
        <>
          {update && (
            <button
              className="p-btn"
              type="button"
              disabled={!update.enabled}
              aria-describedby={!update.enabled ? 'activity-edit-reason' : undefined}
              onClick={() => detail && onEdit(detail)}
              data-action="edit-activity"
            >
              수정
            </button>
          )}
          {update && !update.enabled && (
            <span className="p-hint" id="activity-edit-reason">
              {describeReason(update.reasonCode)}
            </span>
          )}
          <button className="p-btn ghost" type="button" onClick={onClose} data-action="drawer-dismiss">
            닫기
          </button>
        </>
      }
    >
      <div {...stateAttrs(q.isError && !q.data ? 'error' : undefined, DRAWER_REGION + '-load')}>
        {q.isError && !q.data && <ErrorContent error={q.error} title="활동 정보를 모두 불러오지 못했습니다." onRetry={() => void q.refetch()} />}
      </div>
      <Defs
        items={[
          { label: '제목', value: a.subject?.trim() },
          { label: '내용', value: a.body ? <span className="c-act-bodytext">{a.body}</span> : null },
          { label: '발생 시각', value: stampIn(a.occurredAt, tz) },
          ...(a.durationMin != null ? [{ label: '소요 시간', value: `${a.durationMin}분` }] : []),
          { label: '작성자', value: a.author.name },
          {
            label: '연결',
            value:
              links.length === 0 ? null : (
                <span data-slot="links">
                  {links.map((l, i) => (
                    <span key={l.key}>
                      {i > 0 && ' · '}
                      {l.noun} <Link className="p-link" to={l.to}>{l.text}</Link>
                    </span>
                  ))}
                </span>
              ),
          },
          ...(a.fromLead ? [{ label: '출처', value: '원본 Lead의 활동' }] : []),
          { label: '기록 시각', value: stampIn(a.createdAt, tz) },
        ]}
      />
    </Drawer>
  );
}
