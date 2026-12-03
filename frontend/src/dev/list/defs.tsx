/**
 * 예시 목록 정의·열 구성 (개발 전용). 열 구성은 2차 목업 `opportunities.html`(COLS)·`accounts.html`과 같다.
 * PHASE 3 화면 단위가 실제 목록을 만들 때 이 모양을 따라 `ListDefinition` + `GridColumn[]`를 만든다.
 */
import { formatMoney } from '../../api/decimal';
import type { GridColumn } from '../../list/DataGrid';
import type { ListDefinition } from '../../list/listDef';
import { baseListParams, type ListStateDef } from '../../list/listState';
import type { AccountItem, OpportunityItem, PersonRef } from './fixtures';
import { ME } from './fixtures';

export const DEV_BASE = '/dev/list';

// ---------------------------------------------------------------- 영업기회

type OppFilter = 'status' | 'scope' | 'owner';
export const OPP_STATUS = [
  { value: 'open', label: '진행중', api: 'OPEN' },
  { value: 'won', label: '성공', api: 'WON' },
  { value: 'lost', label: '실패', api: 'LOST' },
] as const;
export const OWNERS = [
  { value: '', label: '전체' },
  { value: 'u-eunsol', label: '지은솔' },
  { value: 'u-minjae', label: '한민재' },
  { value: 'u-jihu', label: '오지후' },
] as const;
export const SCOPES = [
  { value: 'mine', label: '내 것' },
  { value: 'all', label: '전체' },
] as const;

const oppState: ListStateDef<OppFilter> = {
  filters: {
    status: { values: OPP_STATUS.map((s) => s.value), default: 'open' },
    scope: { values: SCOPES.map((s) => s.value), default: 'all' },
    owner: { values: OWNERS.map((s) => s.value), default: '' },
  },
  sort: { default: '-lastActivityAt', keys: ['name', 'expectedAmount', 'expectedCloseDate', 'lastActivityAt', 'acceptedAmount', 'closedAt'] },
};

export const opportunityList: ListDefinition<OpportunityItem, OppFilter> = {
  path: `${DEV_BASE}/opportunities`,
  resource: 'opportunities',
  noun: '영업기회',
  state: oppState,
  toParams: (s) => ({
    ...baseListParams(oppState, s),
    scope: s.filters.scope === 'mine' ? 'mine' : 'all',
    filters: {
      status: OPP_STATUS.find((x) => x.value === s.filters.status)!.api,
      ...(s.filters.owner ? { ownerId: s.filters.owner } : {}),
    },
  }),
  getId: (o) => o.id,
  getLabel: (o) => o.name,
  detailPath: (id) => `${DEV_BASE}/opportunities/${encodeURIComponent(id)}`,
  describe: (s) => OPP_STATUS.find((x) => x.value === s.filters.status)!.label,
};

/** 상태가 바뀌면 기본 정렬도 바뀐다(목업: 진행중 = 최근 활동일, 성공·실패 = 종료일, 내림차순) */
export function defaultSortForStatus(status: string): string {
  return status === 'open' ? '-lastActivityAt' : '-closedAt';
}

const AVATAR: Record<string, [string, string]> = { 지은솔: ['은솔', ''], 한민재: ['민재', 'blue'], 오지후: ['지후', 'pink'] };
export function Owner({ p }: { p: PersonRef }) {
  const [ini, cls] = AVATAR[p.name] ?? [p.name.slice(-2), ''];
  return (
    <span className="c-owner">
      <span className={`p-avatar sm${cls ? ' ' + cls : ''}`} aria-hidden="true">
        {ini}
      </span>
      {p.name}
    </span>
  );
}

const TODAY = '2026-12-01';

function StageCell({ o }: { o: OpportunityItem }) {
  if (o.status === 'WON') return <span className="p-chip success">성공</span>;
  if (o.status === 'LOST') return <span className="p-chip fail">실패</span>;
  return <span className="p-st doing">{o.stage.name}</span>;
}

const nameCol: GridColumn<OpportunityItem> = {
  id: 'name',
  header: '기회명',
  sortable: true,
  cell: (o, ctx) => (
    <>
      {ctx.link(o.name)} <span className="p-hint">{o.number}</span>
    </>
  ),
};
const acctCol: GridColumn<OpportunityItem> = { id: 'account', header: '고객사', cell: (o) => o.account.name };
const ownerCol: GridColumn<OpportunityItem> = { id: 'owner', header: '담당자', hideSm: true, cell: (o) => <Owner p={o.owner} /> };

export const OPP_COLUMNS: Record<string, GridColumn<OpportunityItem>[]> = {
  open: [
    nameCol,
    acctCol,
    { id: 'stage', header: '단계', cell: (o) => <StageCell o={o} /> },
    { id: 'expectedAmount', header: '예상 공급가액', align: 'num', sortable: true, descFirst: true, cell: (o) => formatMoney(o.expectedAmount, o.currency) },
    {
      id: 'expectedCloseDate',
      header: '예상 수주일',
      hideSm: true,
      sortable: true,
      descFirst: true,
      cell: (o) => (
        <>
          {o.expectedCloseDate}
          {o.expectedCloseDate < TODAY && (
            <>
              {' '}
              <span className="p-st wait">지남</span>
            </>
          )}
        </>
      ),
    },
    ownerCol,
    { id: 'lastActivityAt', header: '최근 활동일', hideSm: true, sortable: true, descFirst: true, cell: (o) => o.lastActivityAt },
  ],
  won: [
    nameCol,
    acctCol,
    { id: 'acceptedAmount', header: '수락 공급가액', align: 'num', sortable: true, descFirst: true, cell: (o) => formatMoney(o.acceptedAmount, o.currency) },
    { id: 'closedAt', header: '종료일', sortable: true, descFirst: true, cell: (o) => o.closedAt },
    ownerCol,
  ],
  lost: [
    nameCol,
    acctCol,
    { id: 'closedAt', header: '종료일', sortable: true, descFirst: true, cell: (o) => o.closedAt },
    { id: 'lostReason', header: '종료 사유', cell: (o) => o.lostReason },
    ownerCol,
  ],
};

// ---------------------------------------------------------------- 고객사

type AcctFilter = 'status' | 'category';
export const ACCT_STATUS = [
  { value: 'active', label: '활성', api: 'ACTIVE' },
  { value: 'archived', label: '보관', api: 'ARCHIVED' },
] as const;
export const ACCT_CATEGORY = [
  { value: '', label: '전체' },
  { value: '제조', label: '제조' },
  { value: '유통', label: '유통' },
  { value: '서비스', label: '서비스' },
] as const;

const acctState: ListStateDef<AcctFilter> = {
  filters: {
    status: { values: ACCT_STATUS.map((s) => s.value), default: 'active' },
    category: { values: ACCT_CATEGORY.map((c) => c.value), default: '' },
  },
  sort: { default: 'name', keys: ['name', 'lastActivityAt'] },
};

export const accountList: ListDefinition<AccountItem, AcctFilter> = {
  path: `${DEV_BASE}/accounts`,
  resource: 'accounts',
  noun: '고객사',
  state: acctState,
  toParams: (s) => ({
    ...baseListParams(acctState, s),
    filters: {
      status: ACCT_STATUS.find((x) => x.value === s.filters.status)!.api,
      ...(s.filters.category ? { category: s.filters.category } : {}),
    },
  }),
  getId: (a) => a.id,
  getLabel: (a) => a.name,
  detailPath: (id) => `${DEV_BASE}/accounts/${encodeURIComponent(id)}`,
  describe: (s) => ACCT_STATUS.find((x) => x.value === s.filters.status)!.label,
};

export const ACCT_COLUMNS: GridColumn<AccountItem>[] = [
  { id: 'accountNumber', header: '고객 코드', width: 110, cell: (a) => a.accountNumber },
  {
    id: 'name',
    header: '표시명',
    sortable: true,
    cell: (a, ctx) => (
      <>
        {ctx.link(a.name)}
        {a.owner.id !== ME.id && (
          <>
            {' '}
            <span className="p-chip gray" title="다른 담당자 소유 — 요약 보기로만 열립니다.">
              요약 보기
            </span>
          </>
        )}
      </>
    ),
  },
  { id: 'category', header: '분류', cell: (a) => a.category },
  { id: 'owner', header: '소유자', hideSm: true, cell: (a) => a.owner.name },
  { id: 'status', header: '활성', hideSm: true, cell: (a) => (a.status === 'ACTIVE' ? '활성' : '보관') },
  { id: 'lastActivityAt', header: '최근 활동일', hideSm: true, sortable: true, descFirst: true, cell: (a) => a.lastActivityAt },
];
