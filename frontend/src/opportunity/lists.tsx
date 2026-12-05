/**
 * 영업기회 목록 정의·열 (V3-FE). 열·필터·정렬은 계약(`ListOpportunities` query)이 지원하는 범위에서 screen-spec §4를 따른다.
 *
 *   보기   `?view=kanban`(없으면 테이블) — 조건과 함께 URL에 둔다. Kanban도 같은 검색·소유자 조건을 쓴다
 *   필터   테이블: 상태(진행중|성공|실패 → `status`)·`내 것|전체`(내 것 = `ownerUserId=<나>`)·담당자(`ownerUserId`)·단계(`stageId`) / Kanban: 내 것|전체·담당자·검색(상태는 진행 중 고정)
 *   정렬   name·expectedAmount·expectedCloseDate·updatedAt·closedAt (계약 허용값 — 허용 밖은 400 INVALID_SORT). 진행중 기본 `-updatedAt`, 성공·실패 기본 `-closedAt`
 *   검색   `q` = 기회 번호·기회명(서버)
 *
 * 계약에 없어 두지 않은 것: `최근 활동일` 열·정렬(활동 모듈 전 — 수정일로 대신), `예상 수주일 ⌄` 기간 필터(계약에는 `expectedCloseDate[gte|lte]`가 있으나 이번 범위에 넣지 않음).
 */
import { useMemo } from 'react';
import { formatMoney } from '../api/decimal';
import { useCurrentUser } from '../auth/UserContext';
import type { GridColumn } from '../list/DataGrid';
import type { ListDefinition } from '../list/listDef';
import { baseListParams, serializeListState, type ListState, type ListStateDef } from '../list/listState';
import type { SegmentOption } from '../list/ListParts';
import { dayIn, DASH } from '../customer/lists';
import { opportunityPath, type Money, type OpportunityItem } from './api';

export { DASH, dayIn };

export const OPP_STATUS: readonly (SegmentOption & { api: 'OPEN' | 'WON' | 'LOST' })[] = [
  { value: 'open', label: '진행중', api: 'OPEN' },
  { value: 'won', label: '성공', api: 'WON' },
  { value: 'lost', label: '실패', api: 'LOST' },
];
export const OPP_SCOPES: readonly SegmentOption[] = [
  { value: 'all', label: '전체' },
  { value: 'mine', label: '내 것' },
];
export const OPP_VIEWS = [
  { value: 'table', label: '테이블' },
  { value: 'kanban', label: 'Kanban' },
] as const;

export type OppFilter = 'view' | 'status' | 'scope' | 'owner' | 'stage';

export const oppState: ListStateDef<OppFilter> = {
  filters: {
    view: { values: OPP_VIEWS.map((v) => v.value), default: 'table' },
    status: { values: OPP_STATUS.map((s) => s.value), default: 'open' },
    scope: { values: OPP_SCOPES.map((s) => s.value), default: 'all' },
    // 구성원·단계 id는 서버가 정한다 — 허용 목록을 못 박지 않고 URL에 그대로 둔다(`''` = 전체)
    owner: { values: null, default: '' },
    stage: { values: null, default: '' },
  },
  sort: { default: '-updatedAt', keys: ['name', 'expectedAmount', 'expectedCloseDate', 'updatedAt', 'closedAt'] },
};

/** 상태가 바뀌면 기본 정렬도 바뀐다(진행중 = 수정일, 성공·실패 = 종료일, 내림차순) */
export function defaultSortForStatus(status: string): string {
  return status === 'open' ? '-updatedAt' : '-closedAt';
}

/** 조건 → 소유자 필터 값(`ownerUserId`). 담당자를 골랐으면 그 사람, 아니면 `내 것`일 때 나 */
export function ownerFilterOf(state: ListState<OppFilter>, meId: string): string | undefined {
  if (state.filters.owner) return state.filters.owner;
  return state.filters.scope === 'mine' ? meId : undefined;
}

/** Kanban과 단계 요약이 같이 쓰는 필터(검색·소유자) — 목록과 같은 정의 */
export function sharedFilters(state: ListState<OppFilter>, meId: string): { q?: string; filters: { ownerUserId?: string } } {
  const owner = ownerFilterOf(state, meId);
  return { ...(state.q.trim() ? { q: state.q.trim() } : {}), filters: owner ? { ownerUserId: owner } : {} };
}

/** 검색어·담당자·내 것이 기본값과 다른가(Kanban의 `검색 결과 없음` 판정 — 보기·상태·단계는 세지 않는다) */
export function isBoardFiltered(state: ListState<OppFilter>): boolean {
  return !!state.q.trim() || !!state.filters.owner || state.filters.scope !== 'all';
}

export type OpportunityListDef = ListDefinition<OpportunityItem, OppFilter>;

export function makeOpportunityList(meId: string): OpportunityListDef {
  return {
    path: '/opportunities',
    resource: 'opportunities',
    noun: '영업기회',
    state: oppState,
    toParams: (s) => {
      const kanban = s.filters.view === 'kanban';
      const owner = ownerFilterOf(s, meId);
      return {
        ...baseListParams(oppState, s),
        filters: {
          status: kanban ? 'OPEN' : OPP_STATUS.find((x) => x.value === s.filters.status)!.api,
          ...(!kanban && s.filters.stage ? { stageId: s.filters.stage } : {}),
          ...(owner ? { ownerUserId: owner } : {}),
        },
      };
    },
    getId: (o) => o.id,
    getLabel: (o) => o.name,
    detailPath: opportunityPath,
    describe: (s) => (s.filters.view === 'kanban' ? 'Kanban' : OPP_STATUS.find((x) => x.value === s.filters.status)!.label),
  };
}

/** 로그인 사용자의 목록 정의(`내 것`이 사용자 id를 쓴다) — 목록 화면과 상세(이전·다음)가 같은 정의를 쓴다 */
export function useOpportunityList(): OpportunityListDef {
  const me = useCurrentUser().id;
  return useMemo(() => makeOpportunityList(me), [me]);
}

/** 이 조건을 다른 보기로 바꾼 목록 링크(`?view=kanban&…`) — 페이지는 1로 */
export function viewHref(state: ListState<OppFilter>, view: 'table' | 'kanban'): string {
  const s = serializeListState(oppState, { ...state, page: 1, filters: { ...state.filters, view } }).toString();
  return `/opportunities${s ? `?${s}` : ''}`;
}

// ---------------------------------------------------------------- 표시

/** 금액: 기준 통화(KRW)는 숫자만, 다른 통화는 뒤에 통화 코드. Decimal 문자열 그대로 — 계산하지 않는다 */
export function moneyText(m: Money | null | undefined, minorUnits?: Record<string, number>): string {
  if (!m) return DASH;
  const t = formatMoney(m.amount, m.currency, minorUnits);
  return m.currency === 'KRW' ? t : `${t} ${m.currency}`;
}

/** 오늘(기업 시간대) `YYYY-MM-DD` — 예상 수주일이 지났는지 */
export function todayIn(timezone?: string, now: Date = new Date()): string {
  return dayIn(now.toISOString(), timezone);
}

export const isLate = (o: Pick<OpportunityItem, 'status' | 'expectedCloseDate'>, today: string) => o.status === 'OPEN' && !!o.expectedCloseDate && o.expectedCloseDate < today;

export function LateChip() {
  return (
    <span className="p-st wait" data-chip="late">
      지남
    </span>
  );
}

export function opportunityColumns(status: string, timezone?: string, today: string = todayIn(timezone)): GridColumn<OpportunityItem>[] {
  const cols: GridColumn<OpportunityItem>[] = [
    { id: 'name', header: '기회명', sortable: true, cell: (o, ctx) => ctx.link(o.name) },
    { id: 'account', header: '고객사', cell: (o) => o.account.name },
    { id: 'stage', header: '단계', cell: (o) => o.stage.label },
    { id: 'expectedAmount', header: '예상 공급가액', align: 'num', sortable: true, descFirst: true, cell: (o) => moneyText(o.expectedAmount) },
    {
      id: 'expectedCloseDate',
      header: '예상 수주일',
      hideSm: true,
      sortable: true,
      cell: (o) => (
        <>
          {o.expectedCloseDate ?? DASH}
          {isLate(o, today) && (
            <>
              {' '}
              <LateChip />
            </>
          )}
        </>
      ),
    },
    { id: 'owner', header: '담당자', hideSm: true, cell: (o) => o.owner.name ?? DASH },
  ];
  if (status === 'won') cols.push({ id: 'wonAmount', header: '수락 공급가액', align: 'num', hideSm: true, cell: (o) => moneyText(o.wonAmount) });
  if (status === 'lost') cols.push({ id: 'lossReason', header: '종료 사유', hideSm: true, cell: (o) => o.lossReason?.label ?? DASH });
  if (status === 'won' || status === 'lost') cols.push({ id: 'closedAt', header: '종료일', hideSm: true, sortable: true, descFirst: true, cell: (o) => (o.closedAt ? dayIn(o.closedAt, timezone) : DASH) });
  else cols.push({ id: 'updatedAt', header: '수정일', hideSm: true, sortable: true, descFirst: true, cell: (o) => dayIn(o.updatedAt, timezone) });
  return cols;
}
