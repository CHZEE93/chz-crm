/**
 * 영업기회 Kanban 보기 (screen-spec §4.2, V3-FE) — 목록 화면의 `테이블 | Kanban` 두 번째 보기.
 *
 *   열      진행(OPEN) 단계만, `/pipeline-stages` 순서(표시명·순서는 서버 값). 성공·실패 열은 없다
 *   열 머리  `단계명 · n건` + `예상 공급가액 합계` — `GET /opportunities/stage-summary`(목록과 같은 검색·소유자 조건·같은 권한 범위)
 *   카드    단계별 `GET /opportunities?stageId=…&status=OPEN&sort=expectedCloseDate`(열마다 한 번, 50건). 카드 3줄: 기회명 / 고객사 · 금액 / 예상 수주일 · 지남 · 담당자
 *   이동    **드래그로 옮기지 않는다**(MVP — 범위 밖). 카드를 열면 상세의 단계 진행 바에서 옮긴다(확인 창·역행 사유 규칙 그대로) — 키보드·보조 기술도 같다
 *   키보드  카드 링크 사이 `↑` `↓`(열 안) · `←` `→`(옆 열의 같은 위치) · `Home` `End`(열의 처음·끝). Tab은 카드를 하나씩 지난다
 *   복귀    상세 브레드크럼으로 돌아오면(`#r=<id>`) 같은 카드에 초점 + 잠깐 강조
 *   좁은 폭  720–1099 = Kanban 컨테이너 안 가로 스크롤 / 720 미만 = 열을 세로로 쌓는다(screen-spec §11, 페이지 가로 스크롤 없음)
 * 상태 영역 이름: `opportunity-board`(loading·empty·no-results·error), `kanban-column`(열마다 loading·empty·error).
 */
import { useQueries, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { Link, useLocation } from 'react-router';
import type { ApiClient } from '../api/client';
import { buildListParams, normalizeListParams, type ListParams } from '../api/list';
import { listQuery } from '../api/query';
import { listContextState, readListPosition, rememberListPosition, returnRowId } from '../list/listContext';
import type { ListPage } from '../list/useListQuery';
import { serializeListState, type ListStateApi } from '../list/listState';
import { ErrorContent, LoadingBox, stateAttrs, type StateKind } from '../ui/states';
import { opportunityPath, openStages, usePipelineStages, type OpportunityItem, type PipelineStageOut, type StageSummaryOut } from './api';
import { DASH, isBoardFiltered, isLate, LateChip, moneyText, oppState, sharedFilters, todayIn, type OppFilter, type OpportunityListDef } from './lists';

export const BOARD_TEXT = {
  loading: '영업기회를 불러오는 중입니다.',
  columnLoading: '불러오는 중입니다.',
  emptyColumn: '이 단계의 영업기회가 없습니다.',
  emptyTitle: '등록된 영업기회가 없습니다.',
  emptyHint: 'Lead를 전환하거나 신규 영업기회를 등록해보세요.',
  noResults: '조건에 맞는 영업기회가 없습니다.',
  loadError: '영업기회를 불러오지 못했습니다.',
  columnError: '이 단계의 영업기회를 불러오지 못했습니다.',
} as const;

const COLUMN_PAGE = 50;

const summaryKey = (p: ListParams) => ['opportunities', 'stage-summary', normalizeListParams(p)] as const;

/** Kanban이 쓰는 데이터 — 단계 목록 + 열 머리 요약 + 단계별 카드. 화면(목록 머리의 건수·새로고침)도 이 값을 쓴다 */
export function useKanbanData(def: OpportunityListDef, ls: ListStateApi<OppFilter>, api: ApiClient, meId: string) {
  void def;
  const stages = usePipelineStages(api);
  const shared = sharedFilters(ls.state, meId);
  const baseFilters = { status: 'OPEN', ...shared.filters };
  const summaryParams: ListParams = { ...(shared.q ? { q: shared.q } : {}), filters: baseFilters };
  const summary = useQuery({
    queryKey: summaryKey(summaryParams),
    queryFn: ({ signal }) => api.get<StageSummaryOut>('/opportunities/stage-summary', { signal, query: buildListParams(summaryParams) }),
  });
  const summaryOf = (id: string) => summary.data?.data.items.find((i) => i.stage.id === id);
  // 비활성 단계는 기회가 남아 있을 때만 열로 둔다(숨기면 그 기회가 보드에서 사라진다)
  const columns: PipelineStageOut[] = openStages(stages.data ?? []).filter((s) => s.isActive || (summaryOf(s.id)?.count ?? 0) > 0);
  const lists = useQueries({
    queries: columns.map((s) => listQuery<ListPage<OpportunityItem>>(api, 'opportunities', { page: 1, pageSize: COLUMN_PAGE, sort: 'expectedCloseDate', ...(shared.q ? { q: shared.q } : {}), filters: { ...baseFilters, stageId: s.id } })),
  });
  const total = summary.data?.data.total;
  return {
    stages,
    summary,
    summaryOf,
    columns,
    lists,
    total,
    refresh: () => {
      void stages.refetch();
      void summary.refetch();
      lists.forEach((l) => void l.refetch());
    },
  };
}

export type KanbanData = ReturnType<typeof useKanbanData>;

export function boardStateKind(d: KanbanData, filtered: boolean): StateKind | undefined {
  if (d.stages.isError || d.summary.isError) return 'error';
  if (d.stages.isPending || d.summary.isPending) return 'loading';
  if (d.total === 0) return filtered ? 'no-results' : 'empty';
  return undefined;
}

/** 이 조건에서 한 단계만 보는 테이블 링크(`더 보기`) */
function stageTableHref(ls: ListStateApi<OppFilter>, stageId: string): string {
  const s = serializeListState(oppState, { ...ls.state, page: 1, filters: { ...ls.state.filters, view: 'table', status: 'open', stage: stageId } }).toString();
  return `/opportunities${s ? `?${s}` : ''}`;
}

export interface KanbanBoardProps {
  def: OpportunityListDef;
  ls: ListStateApi<OppFilter>;
  data: KanbanData;
  timezone?: string;
  canCreate: boolean;
  onCreate: () => void;
}

export function KanbanBoard({ def, ls, data, timezone, canCreate, onCreate }: KanbanBoardProps) {
  const location = useLocation();
  const boardRef = useRef<HTMLDivElement>(null);
  const backId = returnRowId(location.hash);
  const memo = readListPosition(def.path);
  const selectedId = backId ?? (memo && memo.search === ls.search ? memo.id : null);
  const filtered = isBoardFiltered(ls.state);
  const kind = boardStateKind(data, filtered);
  const today = todayIn(timezone);

  // 상세에서 돌아오면 같은 카드로 초점(카드가 그려진 뒤 한 번)
  const restored = useRef<string | null>(null);
  const cardsReady = data.lists.length > 0 && data.lists.every((l) => !l.isPending);
  useEffect(() => {
    if (!backId || !cardsReady || restored.current === location.key) return;
    restored.current = location.key;
    const link = [...(boardRef.current?.querySelectorAll<HTMLElement>('[data-card-link]') ?? [])].find((a) => a.dataset.cardId === backId);
    if (!link) return;
    link.focus();
    const card = link.closest('.c-kcard');
    card?.classList.add('c-flash');
    setTimeout(() => card?.classList.remove('c-flash'), 2600);
  });

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];
    const cur = (e.target as HTMLElement).closest<HTMLElement>('[data-card-link]');
    if (!cur || !keys.includes(e.key)) return;
    const cols = [...(boardRef.current?.querySelectorAll<HTMLElement>('.c-kcol') ?? [])].map((c) => [...c.querySelectorAll<HTMLElement>('[data-card-link]')]);
    const ci = cols.findIndex((c) => c.includes(cur));
    if (ci < 0) return;
    const ri = cols[ci]!.indexOf(cur);
    let next: HTMLElement | undefined;
    if (e.key === 'ArrowDown') next = cols[ci]![ri + 1];
    else if (e.key === 'ArrowUp') next = cols[ci]![ri - 1];
    else if (e.key === 'Home') next = cols[ci]![0];
    else if (e.key === 'End') next = cols[ci]![cols[ci]!.length - 1];
    else {
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      for (let k = ci + dir; k >= 0 && k < cols.length; k += dir) {
        if (cols[k]!.length) {
          next = cols[k]![Math.min(ri, cols[k]!.length - 1)];
          break;
        }
      }
    }
    e.preventDefault();
    next?.focus();
  };

  const bar =
    kind === 'empty' ? (
      <div className="c-boardbar" role="status">
        <b>{BOARD_TEXT.emptyTitle}</b>
        <span className="p-hint">{canCreate ? BOARD_TEXT.emptyHint : null}</span>
        {canCreate && (
          <button className="p-btn outline" type="button" onClick={onCreate} data-focus-key="new-opportunity-cta">
            ＋ 신규 영업기회 등록
          </button>
        )}
      </div>
    ) : kind === 'no-results' ? (
      <div className="c-boardbar" role="status">
        <span aria-hidden="true">ⓘ</span>
        <b>{BOARD_TEXT.noResults}</b>
        <button className="p-link" type="button" onClick={() => ls.update({ q: '', filters: { owner: '', scope: 'all' } })} data-action="reset-filters">
          필터 초기화
        </button>
      </div>
    ) : null;

  if (kind === 'error') {
    return (
      <div className="c-boardbody" {...stateAttrs('error', 'opportunity-board')}>
        <ErrorContent error={data.stages.error ?? data.summary.error} title={BOARD_TEXT.loadError} onRetry={data.refresh} />
      </div>
    );
  }
  if (data.stages.isPending) {
    return (
      <div className="c-boardbody" {...stateAttrs('loading', 'opportunity-board')}>
        <LoadingBox text={BOARD_TEXT.loading} />
      </div>
    );
  }

  return (
    <div className="c-boardbody" {...stateAttrs(kind, 'opportunity-board')}>
      {bar}
      <div className="c-board" ref={boardRef} onKeyDown={onKeyDown} role="group" aria-label="영업기회 Kanban">
        {data.columns.map((s, i) => {
          const sum = data.summaryOf(s.id);
          const q = data.lists[i];
          const items = q?.data?.data.items ?? [];
          const count = sum?.count;
          const colKind = q?.isError ? 'error' : !q || q.isPending ? 'loading' : items.length === 0 ? 'empty' : undefined;
          return (
            <section className="c-kcol" key={s.id} data-stage-id={s.id} aria-labelledby={`kh-${s.id}`}>
              <div className="c-kcol-h">
                <span className="c-kl1" id={`kh-${s.id}`}>
                  {s.label} <span className="c-kn">{count === undefined ? '' : `${count}건`}</span>
                </span>
                <span className="c-ksum" data-slot="column-sum">
                  {sum ? `예상 공급가액 ${moneyText(sum.expectedAmount)}` : ''}
                </span>
              </div>
              <ul className="c-kcol-b" aria-label={`${s.label} 영업기회`} {...stateAttrs(colKind, 'kanban-column')}>
                {colKind === 'loading' && (
                  <li className="c-kempty" aria-busy="true">
                    {BOARD_TEXT.columnLoading}
                  </li>
                )}
                {colKind === 'error' && (
                  <li className="c-kempty">
                    <ErrorContent error={q?.error} title={BOARD_TEXT.columnError} onRetry={() => void q?.refetch()} />
                  </li>
                )}
                {colKind === 'empty' && <li className="c-kempty">{BOARD_TEXT.emptyColumn}</li>}
                {items.map((o) => (
                  <Card key={o.id} o={o} def={def} ls={ls} selected={selectedId === o.id} today={today} boardRef={boardRef} />
                ))}
                {sum && count !== undefined && count > items.length && items.length > 0 && (
                  <li className="c-kmore" data-slot="column-more">
                    {count}건 중 {items.length}건만 표시합니다. <Link className="p-link" to={stageTableHref(ls, s.id)}>테이블에서 전체 보기</Link>
                  </li>
                )}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Card({ o, def, ls, selected, today, boardRef }: { o: OpportunityItem; def: OpportunityListDef; ls: ListStateApi<OppFilter>; selected: boolean; today: string; boardRef: React.RefObject<HTMLDivElement | null> }) {
  const late = isLate(o, today);
  return (
    <li className="c-kcard" data-selected={selected || undefined} data-card-id={o.id}>
      <span className="c-kl1">
        <Link
          className="c-kname"
          to={opportunityPath(o.id)}
          // Kanban에서 연 상세는 브레드크럼이 Kanban으로 돌아오고(조건 유지), 목록 순서가 없어 이전·다음은 두지 않는다(`chzBoard`)
          state={{ ...listContextState({ path: def.path, search: ls.search, index: 0 }), chzBoard: true }}
          data-card-link=""
          data-card-id={o.id}
          data-focus-key={`card-${o.id}`}
          onClick={() => rememberListPosition(def.path, { search: ls.search, scrollTop: boardRef.current?.scrollLeft ?? 0, id: o.id })}
        >
          {o.name}
        </Link>
      </span>
      <span className="c-kl2">
        <span>{o.account.name}</span>
        <span className="c-spacer" />
        <span className="c-kamt">{moneyText(o.expectedAmount)}</span>
      </span>
      <span className="c-kl3">
        <span>{o.expectedCloseDate ? o.expectedCloseDate.slice(5) : DASH}</span>
        {late && <LateChip />}
        <span className="c-spacer" />
        <span>{o.owner.name ?? DASH}</span>
      </span>
    </li>
  );
}
