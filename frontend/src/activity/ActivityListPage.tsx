/**
 * 활동 기록 화면 (`/activities`, ui-sitemap §4 "활동 기록 목록", V4-FE-a) — 상세 화면의 활동 탭과 **같은 타임라인 컴포넌트**에 조건을 붙인 목록.
 * 조건: 유형(세그먼트) · 작성자(`ownerUserId`) · 기간(`occurredAt[gte]`·`[lt]` — 기업 시간대의 날짜) · 검색어(`q`). 모두 URL이 단일 원천이다(새로고침·링크 공유).
 * 항목 → 상세 서랍 → `수정`. **새 활동 기록 버튼은 두지 않는다** — 활동은 연결 레코드(고객사·담당자·Lead·영업기회)의 상세에서 기록한다(연결 대상 고르기는 명세에 없다).
 * 건수는 cursor 목록이라 서버가 total을 주지 않는다 → 머리에 건수를 그리지 않는다. 상태 영역: `activity-timeline`, `activity-drawer`.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useCompanySettings } from '../auth/UserContext';
import { useModalFlow } from '../forms';
import { DropFilter, FilterBar, ListHead, RefreshButton, SearchInput } from '../list/ListParts';
import { useAssignableMembers } from '../lookups';
import { ActivityDrawer } from './ActivityDrawer';
import { ActivityFormModal } from './ActivityForm';
import { ACTIVITY_RESOURCE, ACTIVITY_TYPES, useApi, type ActivityDetail, type ActivityItem, type ActivityType } from './api';
import { ActivityTimeline } from './Timeline';
import { localInputToIso, nextDay } from './time';

const KEYS = { type: 'type', owner: 'owner', from: 'from', to: 'to', q: 'q' } as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function ActivityListPage({ now }: { now?: Date }) {
  const api = useApi();
  const qc = useQueryClient();
  const tz = useCompanySettings()?.timezone;
  const [params, setParams] = useSearchParams();
  const members = useAssignableMembers(api);
  const flow = useModalFlow<'view' | 'edit'>();
  const [viewing, setViewing] = useState<ActivityItem | null>(null);
  const [editing, setEditing] = useState<ActivityDetail | null>(null);

  const rawType = params.get(KEYS.type) ?? '';
  const type = (ACTIVITY_TYPES as readonly string[]).includes(rawType) ? (rawType as ActivityType) : '';
  const owner = params.get(KEYS.owner) ?? '';
  const from = DAY.test(params.get(KEYS.from) ?? '') ? params.get(KEYS.from)! : '';
  const to = DAY.test(params.get(KEYS.to) ?? '') ? params.get(KEYS.to)! : '';
  const q = params.get(KEYS.q) ?? '';

  const set = (key: string, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  const reset = () => setParams(new URLSearchParams(), { replace: true });

  const query = useMemo(
    () => ({
      ownerUserId: owner || undefined,
      from: from ? (localInputToIso(`${from}T00:00`, tz) ?? undefined) : undefined,
      to: to ? (localInputToIso(`${nextDay(to)}T00:00`, tz) ?? undefined) : undefined, // 끝 날짜의 하루 전체 포함
      q: q || undefined,
    }),
    [owner, from, to, q, tz],
  );
  const authorOptions = [{ value: '', label: '전체' }, ...(members.data ?? []).map((m) => ({ value: m.userId, label: m.displayName }))];
  const filtered = !!(owner || from || to || q);

  return (
    <div className="c-page c-fill">
      <section className="p-card c-gridcard" aria-labelledby="actTitle" data-screen="activities">
        <ListHead title="활동 기록" titleId="actTitle" />
        <FilterBar>
          <SearchInput value={q} onCommit={(v) => set(KEYS.q, v.trim())} label="활동 검색" placeholder="제목·내용으로 검색" />
          <DropFilter name="author" label="작성자" options={authorOptions} value={owner} onChange={(v) => set(KEYS.owner, v)} />
          <label className="c-datefilter">
            <span>시작일</span>
            <input className="p-input" type="date" value={from} max={to || undefined} onChange={(e) => set(KEYS.from, e.target.value)} data-filter="from" />
          </label>
          <label className="c-datefilter">
            <span>종료일</span>
            <input className="p-input" type="date" value={to} min={from || undefined} onChange={(e) => set(KEYS.to, e.target.value)} data-filter="to" />
          </label>
          <span className="c-spacer" />
          <RefreshButton onRefresh={() => void qc.invalidateQueries({ queryKey: [ACTIVITY_RESOURCE] })} />
        </FilterBar>
        <ActivityTimeline
          label="활동 목록"
          query={query}
          type={type}
          onTypeChange={(t) => set(KEYS.type, t)}
          filtered={filtered}
          onReset={reset}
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
          onClose={flow.close}
          onEdit={(a) => {
            setEditing(a);
            flow.replace('edit');
          }}
        />
      )}
      {flow.key === 'edit' && editing && <ActivityFormModal activity={editing} returnFocus={flow.returnFocus} onClose={flow.close} onSaved={flow.close} />}
    </div>
  );
}
