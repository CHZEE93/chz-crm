/**
 * 고객사·담당자 목록 정의·열 (V1-FE). 열·필터·정렬은 계약(`ListAccounts`·`ListContacts` query)이 지원하는 범위에서 screen-spec §6을 따른다.
 *
 *   정렬   고객사 accountNumber·createdAt·name·updatedAt / 담당자 createdAt·name·updatedAt  (계약 허용값 — 허용 밖은 400 INVALID_SORT)
 *   필터   고객사 status(ACTIVE|ARCHIVED)·classification(코드값 id — URL `?classification=<id>`, 서버 `classificationCode`) / 담당자 status(ACTIVE|INACTIVE)
 *   검색   고객사 `q` = 고객 코드·표시명·도메인, 담당자 `q` = 이름·업무 이메일 (서버 처리)
 *
 * 계약에 없어 화면에 두지 않은 것: `최근 활동일` 열·정렬(활동 모듈 전 — `lastActivityAt` 없음, 수정일로 대신).
 */
import type { GridColumn } from '../list/DataGrid';
import type { ListDefinition } from '../list/listDef';
import { baseListParams, type ListStateDef } from '../list/listState';
import type { SegmentOption } from '../list/ListParts';
import { accountPath, contactPath, type AccountRow, type ContactRow } from './api';

export const DASH = '—';

/** 기업 시간대의 날짜(`2026-11-28`). 시간대가 없으면 Asia/Seoul */
export function dayIn(iso: string, timezone = 'Asia/Seoul'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

// ---------------------------------------------------------------- 고객사

export const ACCOUNT_STATUS: readonly (SegmentOption & { api: 'ACTIVE' | 'ARCHIVED' })[] = [
  { value: 'active', label: '활성', api: 'ACTIVE' },
  { value: 'archived', label: '보관', api: 'ARCHIVED' },
];

type AccountFilter = 'status' | 'classification';
const accountState: ListStateDef<AccountFilter> = {
  filters: {
    status: { values: ACCOUNT_STATUS.map((s) => s.value), default: 'active' },
    // 코드값 id는 서버가 정한다 — 허용 목록을 못 박지 않고 URL에 그대로 둔다(`''` = 전체)
    classification: { values: null, default: '' },
  },
  sort: { default: 'name', keys: ['accountNumber', 'name', 'updatedAt'] },
};

export const accountList: ListDefinition<AccountRow, AccountFilter> = {
  path: '/accounts',
  resource: 'accounts',
  noun: '고객사',
  state: accountState,
  toParams: (s) => ({
    ...baseListParams(accountState, s),
    filters: {
      status: ACCOUNT_STATUS.find((x) => x.value === s.filters.status)!.api,
      ...(s.filters.classification ? { classificationCode: s.filters.classification } : {}),
    },
  }),
  getId: (a) => a.id,
  getLabel: (a) => a.name,
  detailPath: accountPath,
  describe: (s) => ACCOUNT_STATUS.find((x) => x.value === s.filters.status)!.label,
};

export const SUMMARY_CHIP_TITLE = '다른 담당자 소유 — 요약 보기로만 열립니다.';

export function SummaryChip() {
  return (
    <span className="p-chip gray" title={SUMMARY_CHIP_TITLE} data-chip="summary">
      요약 보기
    </span>
  );
}

export function accountColumns(timezone?: string): GridColumn<AccountRow>[] {
  return [
    { id: 'accountNumber', header: '고객 코드', width: 110, sortable: true, cell: (a) => a.accountNumber },
    {
      id: 'name',
      header: '표시명',
      sortable: true,
      cell: (a, ctx) => (
        <>
          {ctx.link(a.name)}
          {a.accessLevel === 'SUMMARY' && (
            <>
              {' '}
              <SummaryChip />
            </>
          )}
        </>
      ),
    },
    { id: 'classification', header: '분류', cell: (a) => (a.accessLevel === 'FULL' ? (a.classification?.label ?? DASH) : DASH) },
    { id: 'owner', header: '소유자', hideSm: true, cell: (a) => (a.accessLevel === 'FULL' ? a.owner.name : DASH) },
    { id: 'status', header: '활성', hideSm: true, cell: (a) => (a.status === 'ACTIVE' ? '활성' : '보관') },
    { id: 'updatedAt', header: '수정일', hideSm: true, sortable: true, descFirst: true, cell: (a) => (a.accessLevel === 'FULL' ? dayIn(a.updatedAt, timezone) : DASH) },
  ];
}

// ---------------------------------------------------------------- 담당자

export const CONTACT_STATUS: readonly (SegmentOption & { api: 'ACTIVE' | 'INACTIVE' })[] = [
  { value: 'active', label: '활성', api: 'ACTIVE' },
  { value: 'inactive', label: '비활성', api: 'INACTIVE' },
];

type ContactFilter = 'status';
const contactState: ListStateDef<ContactFilter> = {
  filters: { status: { values: CONTACT_STATUS.map((s) => s.value), default: 'active' } },
  sort: { default: 'name', keys: ['name', 'updatedAt'] },
};

export const contactList: ListDefinition<ContactRow, ContactFilter> = {
  path: '/contacts',
  resource: 'contacts',
  noun: '담당자',
  state: contactState,
  toParams: (s) => ({
    ...baseListParams(contactState, s),
    filters: { status: CONTACT_STATUS.find((x) => x.value === s.filters.status)!.api },
  }),
  getId: (c) => c.id,
  getLabel: (c) => c.name,
  detailPath: contactPath,
  describe: (s) => CONTACT_STATUS.find((x) => x.value === s.filters.status)!.label,
};

export function contactColumns(): GridColumn<ContactRow>[] {
  return [
    {
      id: 'name',
      header: '이름',
      sortable: true,
      cell: (c, ctx) => (
        <>
          {ctx.link(c.name)}
          {c.accessLevel === 'SUMMARY' && (
            <>
              {' '}
              <SummaryChip />
            </>
          )}
        </>
      ),
    },
    { id: 'account', header: '고객사', cell: (c) => (c.accessLevel === 'FULL' ? c.account.name : DASH) },
    { id: 'jobTitle', header: '직책', hideSm: true, cell: (c) => (c.accessLevel === 'FULL' ? (c.jobTitle ?? DASH) : DASH) },
    { id: 'businessPhone', header: '연락처', hideSm: true, cell: (c) => c.businessPhone ?? DASH },
    { id: 'businessEmail', header: '업무 이메일', cell: (c) => c.businessEmail ?? DASH },
  ];
}
