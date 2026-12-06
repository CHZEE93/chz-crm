/**
 * 영업기회 목록 화면 (`/opportunities`, screen-spec §4, V3-FE) — FE-03c 목록 뷰 공통 컴포넌트 조립. 보기 두 가지(조건·보기는 URL):
 *
 *   테이블  `영업기회 N건` · 주 버튼 `＋ 신규 영업기회`(opportunity.create 권한이 있을 때) · `진행중|성공|실패` · `전체|내 것` · 검색 · `담당자 ⌄` · `단계 ⌄` · 정렬 · 페이지. 행 클릭 = 상세
 *   Kanban  `?view=kanban` — 같은 검색·담당자·내 것 조건, 열 = 진행 단계(KanbanBoard.tsx). 카드 클릭 = 상세
 * 상태 영역 이름: `opportunity-list`(테이블: loading·empty·no-results·error), `opportunity-board`·`kanban-column`(Kanban).
 */
import { useMemo } from 'react';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { PERM } from '../auth/user';
import { useModalFlow } from '../forms';
import { DataGrid } from '../list/DataGrid';
import { FilterBar, ListHead, Pager, RefreshButton, SearchInput, SegmentFilter, type ViewSwitchItem } from '../list/ListParts';
import { useListState, type ListStateApi } from '../list/listState';
import { useListView } from '../list/useListView';
import { LiveAnnouncer } from '../ui/states';
import { KanbanBoard, useKanbanData } from './KanbanBoard';
import { OpportunityFormModal } from './OpportunityForm';
import { OwnerFilter, StageFilter } from './OpportunityFilters';
import { useRowMoveMenu } from './useRowMoveMenu';
import { useApi } from './api';
import { OPP_SCOPES, OPP_STATUS, defaultSortForStatus, oppState, opportunityColumns, useOpportunityList, viewHref, type OppFilter, type OpportunityListDef } from './lists';

export const OPPORTUNITY_LIST_TEXTS = { loadingText: '영업기회를 불러오는 중입니다.', emptyTitle: '등록된 영업기회가 없습니다.', noResultsTitle: '조건에 맞는 영업기회가 없습니다.' };

export function OpportunityListPage() {
  const def = useOpportunityList();
  // 보기는 URL(`?view=kanban`)이 정한다. 보기마다 자기 조회만 한다(Kanban일 때 테이블 조회를 하지 않는다)
  const ls = useListState(oppState);
  return ls.state.filters.view === 'kanban' ? <BoardView def={def} ls={ls} /> : <TableView def={def} />;
}

function viewItems(ls: ListStateApi<OppFilter>, current: 'table' | 'kanban'): ViewSwitchItem[] {
  return [
    { label: '테이블', to: viewHref(ls.state, 'table'), current: current === 'table' },
    { label: 'Kanban', to: viewHref(ls.state, 'kanban'), current: current === 'kanban' },
  ];
}

function NewButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="p-btn primary" type="button" onClick={onClick} data-action="new-opportunity" data-focus-key="new-opportunity">
      ＋ 신규 영업기회
    </button>
  );
}

// ---------------------------------------------------------------- 테이블

function TableView({ def }: { def: OpportunityListDef }) {
  const api = useApi();
  const user = useCurrentUser();
  const timezone = useCompanySettings()?.timezone;
  const v = useListView(def, api, OPPORTUNITY_LIST_TEXTS);
  const status = v.state.filters.status;
  const columns = useMemo(() => opportunityColumns(status, timezone), [status, timezone]);
  const canCreate = user.permissions.includes(PERM.opportunityCreate);
  const flow = useModalFlow<'create'>();
  const rowMove = useRowMoveMenu(api, 'opportunity-list');

  return (
    <div className="c-page c-fill">
      <section className="p-card c-gridcard" aria-labelledby="pgTitle">
        <ListHead title="영업기회" titleId="pgTitle" count={v.total} busy={v.status === 'refetching'} views={viewItems(v, 'table')} primary={canCreate ? <NewButton onClick={() => flow.open('create')} /> : undefined} />
        <FilterBar>
          {/* 상태를 바꾸면 기본 정렬도 바뀐다(진행중 = 수정일, 성공·실패 = 종료일) — 한 번에 URL에 반영 */}
          <SegmentFilter name="status" label="상태" options={OPP_STATUS} value={status} onChange={(x) => v.update({ filters: { status: x }, sort: defaultSortForStatus(x) })} />
          <SegmentFilter name="scope" label="소유 범위" options={OPP_SCOPES} value={v.state.filters.scope} onChange={(x) => v.setFilter('scope', x)} />
          <SearchInput value={v.state.q} onCommit={v.setQ} label="영업기회 검색" placeholder="기회 번호, 기회명으로 검색" />
          <OwnerFilter value={v.state.filters.owner} onChange={(x) => v.setFilter('owner', x)} />
          <StageFilter value={v.state.filters.stage} onChange={(x) => v.setFilter('stage', x)} />
          <span className="c-spacer" />
          <RefreshButton onRefresh={v.refresh} />
        </FilterBar>
        <DataGrid
          region="opportunity-list"
          labelledBy="pgTitle"
          describedBy="pagerText"
          columns={columns}
          rows={v.items}
          getRowId={def.getId}
          rowTarget={v.rowTarget}
          onRowOpen={v.onRowOpen}
          rowMenu={rowMove.rowMenu}
          rowMenuLabel={rowMove.rowMenuLabel}
          onRowMenuOpenChange={rowMove.onRowMenuOpenChange}
          sort={v.state.sort}
          onSortChange={v.setSort}
          status={v.status}
          error={v.error}
          selectedId={v.selectedId}
          containerRef={v.containerRef}
          views={{
            loadingText: OPPORTUNITY_LIST_TEXTS.loadingText,
            empty: { title: OPPORTUNITY_LIST_TEXTS.emptyTitle, hint: 'Lead를 전환하거나 신규 영업기회를 등록해보세요.' },
            noResults: {
              title: OPPORTUNITY_LIST_TEXTS.noResultsTitle,
              onReset: v.reset,
              cta: canCreate ? (
                <div className="c-cta-bar">
                  <span className="p-hint">찾는 영업기회가 없나요?</span>
                  <span className="c-spacer" />
                  <button className="p-btn outline" type="button" onClick={() => flow.open('create')} data-focus-key="new-opportunity-cta">
                    ＋ 신규 영업기회 등록
                  </button>
                </div>
              ) : undefined,
            },
            onRetry: v.refresh,
          }}
        />
        <Pager total={v.total} page={v.state.page} pageSize={v.pageSize} onPage={v.setPage} textId="pagerText" />
        <LiveAnnouncer text={v.announce} />
      </section>
      {flow.key === 'create' && <OpportunityFormModal returnFocus={flow.returnFocus} onClose={flow.close} onSaved={flow.close} />}
      {rowMove.dialogs}
    </div>
  );
}

// ---------------------------------------------------------------- Kanban

function BoardView({ def, ls }: { def: OpportunityListDef; ls: ListStateApi<OppFilter> }) {
  const api = useApi();
  const user = useCurrentUser();
  const timezone = useCompanySettings()?.timezone;
  const data = useKanbanData(def, ls, api, user.id);
  const canCreate = user.permissions.includes(PERM.opportunityCreate);
  const flow = useModalFlow<'create'>();
  const busy = data.summary.isFetching || data.lists.some((l) => l.isFetching);

  return (
    <div className="c-page c-fill">
      <section className="p-card c-gridcard" aria-labelledby="pgTitle">
        <ListHead title="영업기회" titleId="pgTitle" count={data.total} busy={busy && data.total !== undefined} views={viewItems(ls, 'kanban')} primary={canCreate ? <NewButton onClick={() => flow.open('create')} /> : undefined} />
        <FilterBar>
          <SegmentFilter name="scope" label="소유 범위" options={OPP_SCOPES} value={ls.state.filters.scope} onChange={(x) => ls.setFilter('scope', x)} />
          <SearchInput value={ls.state.q} onCommit={ls.setQ} label="영업기회 검색" placeholder="기회 번호, 기회명으로 검색" />
          <OwnerFilter value={ls.state.filters.owner} onChange={(x) => ls.setFilter('owner', x)} />
          <span className="c-spacer" />
          <RefreshButton onRefresh={data.refresh} />
        </FilterBar>
        <KanbanBoard def={def} ls={ls} data={data} timezone={timezone} canCreate={canCreate} onCreate={() => flow.open('create')} />
        <LiveAnnouncer text={data.total === undefined ? '' : `진행 중 영업기회 ${data.total}건`} />
      </section>
      {flow.key === 'create' && <OpportunityFormModal returnFocus={flow.returnFocus} onClose={flow.close} onSaved={flow.close} />}
    </div>
  );
}
