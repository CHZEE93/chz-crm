/**
 * 영업기회 Kanban 보기 (screen-spec §4.2, V3-FE) — 목록 화면의 `테이블 | Kanban` 두 번째 보기.
 *
 *   열      진행(OPEN) 단계만, `/pipeline-stages` 순서(표시명·순서는 서버 값). 성공·실패 열은 없다
 *   열 머리  `단계명 · n건` + `예상 공급가액 합계` — `GET /opportunities/stage-summary`(목록과 같은 검색·소유자 조건·같은 권한 범위)
 *   카드    단계별 `GET /opportunities?stageId=…&status=OPEN&sort=expectedCloseDate`(열마다 한 번, 50건). 카드 3줄: 기회명 / 고객사 · 금액 / 예상 수주일 · 지남 · 담당자
 *   이동    카드를 다른 열에 끌어 놓거나(HTML Drag and Drop) 카드 `⋯` 메뉴(`'<단계>'(으)로 이동`·`실패 처리`, 컨텍스트 메뉴 키·Shift+F10) — 같은 함수(`useStageMove`). 터치 기기는 `⋯` 메뉴가 완전한 대안이다
 *   키보드  카드 링크 사이 `↑` `↓`(열 안) · `←` `→`(옆 열의 같은 위치) · `Home` `End`(열의 처음·끝). Tab은 카드를 하나씩 지난다
 *   복귀    상세 브레드크럼으로 돌아오면(`#r=<id>`) 같은 카드에 초점 + 잠깐 강조
 *   좁은 폭  720–1099 = Kanban 컨테이너 안 가로 스크롤 / 720 미만 = 열을 세로로 쌓는다(screen-spec §11, 페이지 가로 스크롤 없음)
 * 상태 영역 이름: `opportunity-board`(loading·empty·no-results·error), `kanban-column`(열마다 loading·empty·error).
 */
import { useQueries, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { Link, useLocation } from 'react-router';
import type { ApiClient } from '../api/client';
import { buildListParams, normalizeListParams, type ListParams } from '../api/list';
import { detailQuery, listQuery } from '../api/query';
import { useCurrentUser } from '../auth/UserContext';
import { PERM } from '../auth/user';
import { MenuButton, type MenuItem } from '../ui/Menu';
import { describeReason } from '../api/errorCatalog';
import { useStageMove, DETAIL_STALE_MS, type KanbanMove } from './useStageMove';
import { listContextState, readListPosition, rememberListPosition, returnRowId } from '../list/listContext';
import type { ListPage } from '../list/useListQuery';
import { serializeListState, type ListStateApi } from '../list/listState';
import { ErrorContent, LoadingBox, stateAttrs, type StateKind } from '../ui/states';
import { opportunityPath, openStages, useApi, usePipelineStages, type OpportunityDetail, type OpportunityItem, type PipelineStageOut, type StageSummaryOut } from './api';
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
  const api = useApi();
  const user = useCurrentUser();
  const canMove = user.permissions.includes(PERM.opportunityChangeStage);
  const canLose = user.permissions.includes(PERM.opportunityLose);
  const mover = useStageMove(api, data.columns);
  const boardRef = useRef<HTMLDivElement>(null);
  // 드래그 — 판단은 ref(이벤트가 이어서 와도 최신), 표시는 state. 브라우저 기본 드래그(HTML Drag and Drop), 새 의존성 없음
  const dragRef = useRef<{ item: OpportunityItem; fromStageId: string } | null>(null);
  const [dragging, setDragging] = useState<{ id: string; fromStageId: string } | null>(null);
  const [overStage, setOverStage] = useState<string | null>(null);
  const endDrag = () => {
    dragRef.current = null;
    setDragging(null);
    setOverStage(null);
  };
  const dropOnStage = (e: DragEvent<HTMLElement>, stageId: string) => {
    const d = dragRef.current;
    e.preventDefault();
    endDrag();
    if (d) void mover.move(d.item, d.fromStageId, stageId);
  };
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
          const items = displayItems(q?.data?.data.items ?? [], s.id, mover.optimistic);
          const count = sum?.count;
          const colKind = q?.isError ? 'error' : !q || q.isPending ? 'loading' : items.length === 0 ? 'empty' : undefined;
          // 드래그 중 열의 상태: 놓을 수 있음(`ready`·위에 있으면 `over`) / 지금 단계(`same`)
          const drop = !dragging ? undefined : dragging.fromStageId === s.id ? 'same' : overStage === s.id ? 'over' : 'ready';
          return (
            <section
              className="c-kcol"
              key={s.id}
              data-stage-id={s.id}
              data-drop={drop}
              aria-labelledby={`kh-${s.id}`}
              onDragOver={(e) => {
                if (!dragRef.current || dragRef.current.fromStageId === s.id) {
                  e.dataTransfer.dropEffect = 'none'; // 같은 열 — 금지 커서
                  return;
                }
                e.preventDefault(); // 놓을 수 있는 열
                e.dataTransfer.dropEffect = 'move';
                if (overStage !== s.id) setOverStage(s.id);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null) && overStage === s.id) setOverStage(null);
              }}
              onDrop={(e) => dropOnStage(e, s.id)}
            >
              <div className="c-kcol-h">
                <span className="c-kl1" id={`kh-${s.id}`}>
                  {s.label} <span className="c-kn">{count === undefined ? '' : `${count}건`}</span>
                  {drop && (
                    <span className="c-kdrop" aria-hidden="true">
                      {drop === 'same' ? '⊘ 현재 단계' : drop === 'over' ? '↓ 여기로 이동' : '↓ 놓을 수 있음'}
                    </span>
                  )}
                </span>
                <span className="c-ksum" data-slot="column-sum">
                  {sum ? `예상 공급가액 ${moneyText(sum.expectedAmount)}` : ''}
                </span>
              </div>
              <ul className="c-kcol-b" aria-label={`${s.label} 영업기회`} data-focus-region="" {...stateAttrs(colKind, 'kanban-column')}>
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
                  <Card
                    key={o.id}
                    o={o}
                    stageId={s.id}
                    columns={data.columns}
                    def={def}
                    ls={ls}
                    selected={selectedId === o.id}
                    today={today}
                    boardRef={boardRef}
                    mover={mover}
                    canMove={canMove}
                    canLose={canLose}
                    dragging={dragging?.id === o.id}
                    onDragBegin={(item) => {
                      dragRef.current = { item, fromStageId: s.id };
                      // 표시(흐림·열 강조)는 브라우저가 끌려가는 그림을 찍은 다음에 — 그림은 흐려지지 않게
                      setTimeout(() => {
                        if (dragRef.current?.item.id === item.id) setDragging({ id: item.id, fromStageId: s.id });
                      }, 0);
                    }}
                    onDragEnd={endDrag}
                  />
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
      {mover.dialogs}
    </div>
  );
}

/** 열에 그릴 카드 = 서버 목록 + 낙관적 이동(나간 카드는 빼고, 들어온 카드는 예상 수주일 순서 자리에 넣는다). 서버가 새 목록을 주면 중복 없이 서버 값이 이긴다 */
function displayItems(items: readonly OpportunityItem[], stageId: string, optimistic: KanbanMove['optimistic']): OpportunityItem[] {
  const kept = items.filter((o) => !optimistic[o.id] || optimistic[o.id]!.toStageId === stageId);
  const incoming = Object.values(optimistic)
    .filter((x) => x.toStageId === stageId && !kept.some((o) => o.id === x.item.id))
    .map((x) => x.item);
  if (incoming.length === 0) return kept;
  const key = (o: OpportunityItem) => o.expectedCloseDate ?? '9999-12-31';
  return [...kept, ...incoming].sort((a, b) => key(a).localeCompare(key(b)));
}

const noop = () => {};

interface CardProps {
  o: OpportunityItem;
  /** 카드가 지금 놓인 열 — 낙관적 이동 중에는 도착 열 */
  stageId: string;
  columns: readonly PipelineStageOut[];
  def: OpportunityListDef;
  ls: ListStateApi<OppFilter>;
  selected: boolean;
  today: string;
  boardRef: React.RefObject<HTMLDivElement | null>;
  mover: KanbanMove;
  canMove: boolean;
  canLose: boolean;
  dragging: boolean;
  onDragBegin: (o: OpportunityItem) => void;
  onDragEnd: () => void;
}

function Card({ o, stageId, columns, def, ls, selected, today, boardRef, mover, canMove, canLose, dragging, onDragBegin, onDragEnd }: CardProps) {
  const api = useApi();
  const late = isLate(o, today);
  // 단건(availableActions·version)은 드래그 시작·메뉴 열기 때 조회한다 — 목록 항목에는 없다(api §3.1)
  const [wanted, setWanted] = useState(false);
  const detail = useQuery({ ...detailQuery<OpportunityDetail>(api, 'opportunities', o.id), staleTime: DETAIL_STALE_MS, enabled: wanted });
  const busy = mover.busy.has(o.id);
  const available = detail.data?.data.availableActions;
  const stageAct = available?.find((a) => a.action === 'change-stage');
  const loseAct = available?.find((a) => a.action === 'lose');
  const showMenu = canMove || canLose;
  const denied = (a: typeof stageAct) => (a ? (a.enabled ? undefined : describeReason(a.reasonCode)) : '권한이 없습니다.');

  const items: MenuItem[] = detail.isError
    ? [{ label: '불러오지 못했습니다', hint: '다시 열어 보세요', disabled: true, onSelect: noop }]
    : !detail.data
      ? [{ label: '불러오는 중…', disabled: true, onSelect: noop }]
      : [
          ...(canMove
            ? columns
                .filter((c) => c.id !== stageId)
                .map((c) => ({
                  label: `'${c.label}'(으)로 이동`,
                  disabled: busy || !stageAct?.enabled,
                  hint: denied(stageAct),
                  onSelect: () => void mover.move(o, stageId, c.id),
                }))
            : []),
          ...(canLose ? [{ label: '실패 처리', danger: true, disabled: busy || !loseAct?.enabled, hint: denied(loseAct), onSelect: () => void mover.lose(o) }] : []),
        ];

  const openMenu = (li: HTMLElement) => li.querySelector<HTMLButtonElement>('button.c-kmenu')?.click();

  return (
    <li
      className="c-kcard"
      data-selected={selected || undefined}
      data-dragging={dragging || undefined}
      data-moving={busy || undefined}
      data-card-id={o.id}
      draggable={canMove && !busy && stageAct?.enabled !== false}
      aria-busy={busy || undefined}
      onDragStart={(e) => {
        if (!canMove || busy) {
          e.preventDefault();
          return;
        }
        e.dataTransfer.setData('text/plain', o.id);
        e.dataTransfer.effectAllowed = 'move';
        setWanted(true);
        // 끌려가는 그림에만 그림자(screen-spec §1 표면 규칙) — 그림이 찍힌 다음 클래스를 걷는다
        const el = e.currentTarget;
        el.classList.add('c-kcard-lift');
        setTimeout(() => el.classList.remove('c-kcard-lift'), 0);
        onDragBegin(o);
      }}
      onDragEnd={onDragEnd}
      // 컨텍스트 메뉴 키·`Shift+F10`·우클릭 = `⋯` 메뉴(screen-spec §4.2)
      onKeyDown={(e) => {
        if (!showMenu || !(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) return;
        e.preventDefault();
        openMenu(e.currentTarget);
      }}
      onContextMenu={(e) => {
        if (!showMenu) return;
        e.preventDefault();
        openMenu(e.currentTarget);
      }}
    >
      <span className="c-kl1">
        <Link
          className="c-kname"
          to={opportunityPath(o.id)}
          draggable={false} // 링크의 기본 드래그가 카드 드래그를 가로채지 않게
          // Kanban에서 연 상세는 브레드크럼이 Kanban으로 돌아오고(조건 유지), 목록 순서가 없어 이전·다음은 두지 않는다(`chzBoard`)
          state={{ ...listContextState({ path: def.path, search: ls.search, index: 0 }), chzBoard: true }}
          data-card-link=""
          data-card-id={o.id}
          data-focus-key={`card-${o.id}`}
          onClick={() => rememberListPosition(def.path, { search: ls.search, scrollTop: boardRef.current?.scrollLeft ?? 0, id: o.id })}
        >
          {o.name}
        </Link>
        {showMenu && (
          <MenuButton
            className="c-iconbtn c-kmenu"
            buttonLabel={`${o.name} 이동 메뉴`}
            menuLabel={`${o.name} 이동`}
            alignEnd
            items={items}
            data-focus-key={`card-menu-${o.id}`}
            onOpenChange={(open) => {
              if (!open) return;
              setWanted(true);
              if (detail.isError) void detail.refetch();
            }}
          >
            ⋯
          </MenuButton>
        )}
      </span>
      <span className="c-kl2">
        <span className="c-kacct">{o.account.name}</span>
        <span className="c-spacer" />
        <span className="c-kamt">{moneyText(o.expectedAmount)}</span>
      </span>
      <span className="c-kl3">
        <span>{o.expectedCloseDate ? o.expectedCloseDate.slice(5) : DASH}</span>
        {late && <LateChip />}
        <span className="c-spacer" />
        <span className="c-kowner">{o.owner.name ?? DASH}</span>
      </span>
    </li>
  );
}
