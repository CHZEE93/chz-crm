/**
 * Lead 목록 정의·열 (V2-FE). 열·필터·정렬은 계약(`ListLeads` query)이 지원하는 범위에서 screen-spec §3을 따른다.
 *
 *   정렬   companyName·createdAt·updatedAt (계약 허용값 — 밖은 400 INVALID_SORT). 기본 `-createdAt`
 *   필터   status(`open` = 신규·접촉중·적격 기본 | 개별 상태 | `all`) · ownerUserId(구성원 id) · sourceCode(코드값 id, 서버 `sourceCode`)
 *   검색   `q` = 회사명·담당자 이름·이메일(서버 처리)
 *
 * 계약에 없어 두지 않은 것: Lead 번호·`이름`(연락 수단과 별도 이름은 `contactName` 하나뿐), 관심 내용, 최근 활동일 열(활동 모듈 전).
 * 열: 회사(링크 — 신규는 이름 뒤 빨간 점) · 상태 · 담당자 이름 · 출처 · 소유자 · 등록일.
 */
import type { GridColumn } from '../list/DataGrid';
import type { ListDefinition } from '../list/listDef';
import { baseListParams, type ListStateDef } from '../list/listState';
import { DASH, dayIn } from '../customer/lists';
import { leadPath, type LeadItem, type LeadStatus } from './api';

export interface StatusOption {
  value: string;
  label: string;
  api: readonly LeadStatus[] | null;
}

export const OPEN_STATUSES: readonly LeadStatus[] = ['NEW', 'CONTACTING', 'QUALIFIED'];

/** 상태 필터 선택지. `api: null`이면 상태 조건을 보내지 않는다 */
export const LEAD_STATUS_FILTER: readonly StatusOption[] = [
  { value: 'open', label: '진행 중', api: OPEN_STATUSES },
  { value: 'new', label: '신규', api: ['NEW'] },
  { value: 'contacting', label: '접촉중', api: ['CONTACTING'] },
  { value: 'qualified', label: '적격', api: ['QUALIFIED'] },
  { value: 'converted', label: '전환', api: ['CONVERTED'] },
  { value: 'disqualified', label: '부적격', api: ['DISQUALIFIED'] },
  { value: 'all', label: '전체', api: null },
];

export const STATUS_LABEL: Record<LeadStatus, string> = { NEW: '신규', CONTACTING: '접촉중', QUALIFIED: '적격', CONVERTED: '전환', DISQUALIFIED: '부적격' };

type LeadFilter = 'status' | 'owner' | 'source';
const leadState: ListStateDef<LeadFilter> = {
  filters: {
    status: { values: LEAD_STATUS_FILTER.map((s) => s.value), default: 'open' },
    // 구성원 id·코드값 id는 서버가 정한다 — 목록을 못 박지 않고 URL에 그대로 둔다(`''` = 전체)
    owner: { values: null, default: '' },
    source: { values: null, default: '' },
  },
  sort: { default: '-createdAt', keys: ['companyName', 'createdAt', 'updatedAt'] },
};

export const leadList: ListDefinition<LeadItem, LeadFilter> = {
  path: '/leads',
  resource: 'leads',
  noun: 'Lead',
  state: leadState,
  toParams: (s) => {
    const statuses = LEAD_STATUS_FILTER.find((x) => x.value === s.filters.status)!.api;
    return {
      ...baseListParams(leadState, s),
      filters: {
        ...(statuses ? { status: [...statuses] } : {}),
        ...(s.filters.owner ? { ownerUserId: s.filters.owner } : {}),
        ...(s.filters.source ? { sourceCode: s.filters.source } : {}),
      },
    };
  },
  getId: (l) => l.id,
  getLabel: (l) => l.companyName,
  detailPath: leadPath,
  describe: (s) => LEAD_STATUS_FILTER.find((x) => x.value === s.filters.status)!.label,
};

/** 상태 표시: 신규 회색 · 접촉중·적격 파랑 tint · 전환 청록 · 부적격 빨강(글자 외에 문구로도 구분) */
export function StatusChip({ status }: { status: LeadStatus }) {
  const label = STATUS_LABEL[status];
  switch (status) {
    case 'NEW':
      return <span className="p-chip gray" data-status={status}>{label}</span>;
    case 'CONTACTING':
    case 'QUALIFIED':
      return <span className="p-st doing" data-status={status}>{label}</span>;
    case 'CONVERTED':
      return <span className="p-chip success" data-status={status}>{label}</span>;
    case 'DISQUALIFIED':
      return <span className="p-chip fail" data-status={status}>{label}</span>;
  }
}

export function NewDot() {
  return <span className="c-newdot" role="img" aria-label="신규" title="신규 Lead" />;
}

export function leadColumns(timezone?: string): GridColumn<LeadItem>[] {
  return [
    {
      id: 'companyName',
      header: '회사',
      sortable: true,
      cell: (l, ctx) => (
        <>
          {ctx.link(l.companyName)}
          {l.status === 'NEW' && (
            <>
              {' '}
              <NewDot />
            </>
          )}
        </>
      ),
    },
    { id: 'status', header: '상태', cell: (l) => <StatusChip status={l.status} /> },
    { id: 'contactName', header: '담당자 이름', hideSm: true, cell: (l) => l.contactName ?? DASH },
    { id: 'source', header: '출처', hideSm: true, cell: (l) => l.source?.label ?? DASH },
    { id: 'owner', header: '소유자', hideSm: true, cell: (l) => l.owner.name ?? DASH },
    { id: 'createdAt', header: '등록일', hideSm: true, sortable: true, descFirst: true, cell: (l) => dayIn(l.createdAt, timezone) },
  ];
}
