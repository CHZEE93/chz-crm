/**
 * Task 목록 (V4-FE-b, screen-spec §8) — FE-03c 목록 뷰. `/tasks`, 영역 이름 `task-list`(목록) · `task-detail`(서랍).
 *
 * 조건은 URL이 원천이다: `scope`(내 할 일 | 전체 — 전체는 `task.reassign` 권한이 있을 때만) · `status`(열림 | 완료 | 취소, 기본 열림) ·
 * `due`(전체 | 지연 | 오늘 | 이번 주 | 이후 — 열린 Task일 때만, 서버 dueBucket) · `q` · `sort`(기본 기한 오름차순 `dueAt`) · `page`.
 * 서랍은 `?task=<id>`(목록 조건 옆에 둔다) — 뒤로가기·새로고침·링크 공유에서 같은 서랍이 열린다.
 *
 * 열(Frontend 결정): 완료 체크 | 제목 | 기한(날짜만이면 날짜, 시각이 있으면 날짜 시:분 + `⚠ 지남`/`오늘` 칩) | 연결(영업기회·Lead·고객사 링크) | 담당 | 상태.
 * 폭이 좁으면(720px 미만) 담당·상태 열을 숨긴다.
 * 완료 체크 = 확인 창(screen-spec §8)을 거쳐 `complete`. 목록 항목에는 availableActions가 없어 실패(409·412·403)는 창 안 배너/오류 토스트 + 목록은 그대로(원위치).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { describeError } from '../api/errorCatalog';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { PERM, canAny } from '../auth/user';
import { useApi } from '../customer/api';
import { useModalFlow } from '../forms';
import { DataGrid, type GridColumn } from '../list/DataGrid';
import { FilterBar, ListHead, Pager, RefreshButton, SearchInput, SegmentFilter } from '../list/ListParts';
import { useListView } from '../list/useListView';
import { LiveAnnouncer } from '../ui/states';
import { useToast } from '../ui/toast';
import { DueChip, StatusChip } from './chips';
import { CompleteTaskDialog } from './TaskDialogs';
import { TaskDrawer, followUpOf } from './TaskDrawer';
import { TaskFormModal } from './TaskForm';
import { DASH, DUE_OPTIONS, RECORD_FILTERS, SCOPE_OPTIONS, TASK_REFRESH_KEYS, STATUS_OPTIONS, TASK_LIST_PATH, formatDue, makeTaskList, taskLinks, type Task } from './tasks';

export const TASK_LIST_TEXTS = { loadingText: 'Task를 불러오는 중입니다.', emptyTitle: '등록된 Task가 없습니다.', noResultsTitle: '조건에 맞는 Task가 없습니다.' };

interface ColumnOptions {
  timezone?: string;
  canComplete: boolean;
  linkable: { opportunity: boolean; lead: boolean; account: boolean };
  onComplete: (t: Task) => void;
}

export function taskColumns(o: ColumnOptions): GridColumn<Task>[] {
  return [
    {
      id: 'check',
      header: '완료',
      width: 64,
      cell: (t) => {
        if (t.status === 'DONE')
          return (
            <span className="c-checkbtn done" role="img" aria-label="완료됨">
              ✓
            </span>
          );
        if (t.status === 'CANCELLED')
          return (
            <span className="c-checkbtn off" role="img" aria-label="취소됨">
              —
            </span>
          );
        return (
          <button
            type="button"
            className="c-checkbtn"
            aria-label={`완료 처리: ${t.title}`}
            aria-disabled={!o.canComplete || undefined}
            title={o.canComplete ? '완료 처리' : '완료 처리 권한이 없습니다.'}
            data-focus-key={`done-${t.id}`}
            data-action="complete"
            onClick={() => o.canComplete && o.onComplete(t)}
          />
        );
      },
    },
    { id: 'title', header: '제목', sortable: true, cell: (t, ctx) => ctx.link(t.title) },
    {
      id: 'dueAt',
      header: '기한',
      sortable: true,
      cell: (t) => (
        <span className="c-due" data-slot="due">
          {formatDue(t, o.timezone)} <DueChip t={t} />
        </span>
      ),
    },
    {
      id: 'links',
      header: '연결',
      cell: (t) => {
        const links = taskLinks(t);
        if (links.length === 0) return DASH;
        return links.map((l, i) => (
          <span key={l.kind} className="c-link-item">
            {i > 0 && ', '}
            {o.linkable[l.kind] ? (
              <Link className="p-link" to={l.to}>
                {l.label}
              </Link>
            ) : (
              l.label
            )}
          </span>
        ));
      },
    },
    { id: 'owner', header: '담당', hideSm: true, cell: (t) => t.owner.name ?? DASH },
    { id: 'status', header: '상태', hideSm: true, cell: (t) => <StatusChip status={t.status} /> },
  ];
}

export function TaskListPage() {
  const api = useApi();
  const user = useCurrentUser();
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const timezone = useCompanySettings()?.timezone;
  const canAll = canAny(user, [PERM.taskReassign]);
  const canCreate = canAny(user, [PERM.taskCreate]);
  const canComplete = canAny(user, [PERM.taskComplete]);
  const def = useMemo(() => makeTaskList(user.id, canAll), [user.id, canAll]);
  const v = useListView(def, api, TASK_LIST_TEXTS);
  const [sp] = useSearchParams();
  const openId = sp.get('task');

  const flow = useModalFlow<'create' | 'complete' | 'follow'>();
  const [target, setTarget] = useState<Task | null>(null);
  const [followFrom, setFollowFrom] = useState<Task | null>(null);
  const focusKey = useRef<string | null>(null);

  // 목록이 바뀐 뒤(완료한 행이 빠진 뒤) 초점을 다음 행의 완료 체크로(없으면 `＋ 신규 Task`)
  useEffect(() => {
    const key = focusKey.current;
    if (!key) return;
    const el = [...document.querySelectorAll<HTMLElement>('[data-focus-key]')].find((n) => n.getAttribute('data-focus-key') === key);
    if (el) {
      focusKey.current = null;
      el.focus();
    }
  }, [v.items]);

  const refresh = () => Promise.all(TASK_REFRESH_KEYS.map((k) => qc.invalidateQueries({ queryKey: [...k] })));

  // ---------------------------------------------------------------- 서랍(?task=)
  const listSearch = () => {
    const s = new URLSearchParams(v.search);
    s.delete('task');
    const t = s.toString();
    return t ? `?${t}` : '';
  };
  const withTask = (id: string) => {
    const s = new URLSearchParams(v.search);
    s.set('task', id);
    return `?${s.toString()}`;
  };
  const closeDrawer = () => void navigate({ pathname: TASK_LIST_PATH, search: listSearch() }, { replace: true });
  // 서랍이 닫힌 뒤: 연 요소로의 복귀는 Layer가 한다. 연 요소가 없었거나(행 빈 곳 클릭) 사라졌으면(서랍에서 완료·취소해 열린 목록에서 빠짐)
  // 그 행의 링크 → 첫 행의 링크 → `＋ 신규 Task` 순으로(Esc·✕·뒤로가기 모두)
  // 상태 기반: 서랍이 닫힌 커밋부터 "초점이 유효하지 않으면(body·사라진 요소) 옮긴다"를 매 갱신마다 확인하고, 재조회가 끝나 초점이 유효하면 끝낸다.
  // 닫힘(Layer 복귀)과 재조회 렌더의 순서에 기대지 않는다 — 시간 지연 없음.
  const lastOpen = useRef<string | null>(null);
  const settleFor = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (lastOpen.current && !openId) settleFor.current = lastOpen.current;
    lastOpen.current = openId;
    const was = settleFor.current;
    if (!was || openId) return;
    const a = document.activeElement;
    if (!a || a === document.body || !a.isConnected) {
      const link = (sel: string) => document.querySelector<HTMLElement>(sel);
      (link(`tr[data-row-id="${was}"] [data-row-link]`) ?? link('tr[data-row-id] [data-row-link]') ?? link('[data-focus-key="new-task"]'))?.focus();
    }
    if (v.status !== 'refetching') settleFor.current = null;
  }, [openId, v.items, v.status]);

  // ---------------------------------------------------------------- 완료(목록의 체크)
  const startComplete = (t: Task) => {
    setTarget(t);
    flow.open('complete');
  };
  const completed = (_saved: unknown, opts: { followUp: boolean }) => {
    const idx = v.items.findIndex((x) => x.id === target?.id);
    const next = v.items[idx + 1] ?? v.items[idx - 1];
    focusKey.current = next ? `done-${next.id}` : 'new-task';
    if (opts.followUp && target) {
      setFollowFrom(target);
      flow.replace('follow');
    } else flow.close();
    void refresh();
  };
  /** 409 TASK_CLOSED(다른 곳에서 이미 종결): 원위치 + 오류 안내 + 목록 갱신 */
  const closedElsewhere = (e: unknown) => {
    flow.close();
    toast(describeError(e).message, { tone: 'error' });
    void refresh();
  };

  const columns = useMemo(
    () =>
      taskColumns({
        timezone,
        canComplete,
        linkable: { opportunity: canAny(user, [PERM.opportunityRead]), lead: canAny(user, [PERM.leadRead]), account: canAny(user, [PERM.accountRead]) },
        onComplete: startComplete,
      }),
    // startComplete는 flow.open만 쓴다(안정)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [timezone, canComplete, user],
  );

  const status = v.state.filters.status;
  const scopeOptions = canAll ? SCOPE_OPTIONS : SCOPE_OPTIONS.filter((o) => o.value === 'mine');
  const emptyHint = canCreate ? '상단의 신규 Task 버튼이나 영업기회에서 후속 Task를 추가해보세요.' : '영업기회에서 후속 Task를 추가해보세요.';
  return (
    <div className="c-page c-fill">
      <section className="p-card c-gridcard" aria-labelledby="pgTitle">
        <ListHead
          title="Task"
          titleId="pgTitle"
          count={v.total}
          busy={v.status === 'refetching'}
          primary={
            canCreate ? (
              <button className="p-btn primary" type="button" onClick={() => flow.open('create')} data-action="new-task" data-focus-key="new-task">
                ＋ 신규 Task
              </button>
            ) : undefined
          }
        />
        <FilterBar>
          {scopeOptions.length > 1 && <SegmentFilter name="scope" label="범위" options={scopeOptions} value={v.state.filters.scope} onChange={(x) => v.setFilter('scope', x)} />}
          {/* 상태를 바꾸면 기한 묶음은 풀린다(열린 Task에서만 쓴다) */}
          <SegmentFilter name="status" label="상태" options={STATUS_OPTIONS} value={status} onChange={(x) => v.update({ filters: { status: x, due: '' } })} />
          <SearchInput value={v.state.q} onCommit={v.setQ} label="Task 검색" placeholder="제목으로 검색" />
          {status === 'open' && <SegmentFilter name="due" label="기한 묶음" options={DUE_OPTIONS} value={v.state.filters.due} onChange={(x) => v.setFilter('due', x)} />}
          {RECORD_FILTERS.filter((r) => v.state.filters[r.key]).map((r) => (
            <span key={r.key} className="c-recfilter" data-slot="record-filter" data-filter={r.key}>
              <span className="p-chip line">{r.noun}의 Task만 보는 중</span>
              <button className="p-link" type="button" onClick={() => v.setFilter(r.key, '')}>
                필터 해제
              </button>
            </span>
          ))}
          <span className="c-spacer" />
          <RefreshButton onRefresh={v.refresh} />
        </FilterBar>
        <DataGrid
          region="task-list"
          labelledBy="pgTitle"
          describedBy="pagerText"
          columns={columns}
          rows={v.items}
          getRowId={def.getId}
          rowTarget={(row) => ({ to: `${TASK_LIST_PATH}${withTask(row.id)}` })}
          onRowOpen={v.onRowOpen}
          sort={v.state.sort}
          onSortChange={v.setSort}
          status={v.status}
          error={v.error}
          selectedId={openId ?? v.selectedId}
          containerRef={v.containerRef}
          views={{
            loadingText: TASK_LIST_TEXTS.loadingText,
            empty: { title: TASK_LIST_TEXTS.emptyTitle, hint: emptyHint },
            noResults: { title: TASK_LIST_TEXTS.noResultsTitle, onReset: v.reset },
            onRetry: v.refresh,
          }}
        />
        <Pager total={v.total} page={v.state.page} pageSize={v.pageSize} onPage={v.setPage} textId="pagerText" />
        <LiveAnnouncer text={v.announce} />
      </section>
      {openId && (
        <TaskDrawer
          key={openId}
          id={openId}
          onClose={closeDrawer}
          onOpenTask={(id) => void navigate({ pathname: TASK_LIST_PATH, search: withTask(id) }, { replace: true })}
        />
      )}
      {flow.key === 'create' && (
        <TaskFormModal
          mode="create"
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onSaved={(saved) => {
            flow.close();
            void refresh();
            toast(`'${saved.title}' Task를 등록했습니다.`);
          }}
        />
      )}
      {flow.key === 'complete' && target && (
        <CompleteTaskDialog target={target} offerFollowUp returnFocus={flow.returnFocus} onClose={flow.close} onDone={completed} onTaskClosed={closedElsewhere} />
      )}
      {flow.key === 'follow' && followFrom && (
        <TaskFormModal
          mode="create"
          prefill={{ followUpOf: followUpOf(followFrom) }}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onSaved={() => {
            flow.close();
            void refresh();
            toast('후속 Task를 등록했습니다.');
          }}
        />
      )}
    </div>
  );
}
