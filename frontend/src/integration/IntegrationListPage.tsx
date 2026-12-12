/**
 * ERP 연동 요청 (V7-FE, screen-spec §9.3) — 목록 뷰 + 서랍. `/admin/integrations`, 영역 이름 `integration-list`(목록) · `integration-detail`(서랍).
 *
 * 조건은 URL이 원천이다: `status`(상태 프리셋 탭) · `action`(조치 사유) · `q`(견적번호·고객명·고객번호·외부 주문 참조) · `revision`(견적 개정 id — 견적 화면에서 오는 링크) · `sort`(기본 최신순)
 * · 서랍 `request=<id>`(요청 id 딥링크 — 새로고침·링크 공유에서 같은 서랍).
 * 목록은 cursor라 서버가 건수를 주지 않는다 → 머리에 건수·`조치 필요 n건` 집계를 그리지 않는다. `더 보기`로 다음 쪽을 이어 붙인다.
 *
 * 열(PM 결정: 요청 번호 대신 견적 번호 + 개정): 견적 | 상태 | 고객사 | 시도 | 외부 참조 | 요청 시각. 견적·고객사는 글자만(연동 운영자에게 견적 화면 링크를 두지 않는다 — §9.3).
 * 재개·매핑 정정은 서랍에서(availableActions). 성공 뒤 서랍·목록은 서버 값으로 갱신하고 초점은 `useSettleFocus`.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { stampIn } from '../activity/time';
import { detailQuery } from '../api/query';
import type { ApiResponse } from '../api/client';
import { useCompanySettings } from '../auth/UserContext';
import { useModalFlow } from '../forms';
import { DataGrid, type GridColumn } from '../list/DataGrid';
import { DropFilter, FilterBar, ListHead, RefreshButton, SearchInput, SegmentFilter } from '../list/ListParts';
import { gridStatusOf } from '../list/useListQuery';
import { ErpStatusChip } from '../quotation-accept/ErpStatus';
import { LiveAnnouncer } from '../ui/states';
import { useToast } from '../ui/toast';
import { useSettleFocus } from '../ui/useSettleFocus';
import {
  ACTION_CODE_LABEL,
  DASH,
  DEFAULT_SORT,
  requestLabel,
  INTEGRATION_LIST_PATH,
  INTEGRATION_RESOURCE,
  INTEGRATION_TEXT,
  REGION_LIST,
  SORT_KEYS,
  STATUS_TABS,
  detailKey,
  useApi,
  useIntegrationFeed,
  useIntegrationSummary,
  type ActionCode,
  type IntegrationRequestDetail,
  type IntegrationRequestItem,
  type IntegrationStatus,
} from './api';
import { MappingDialog, RetryDialog, type MappingTarget } from './dialogs';
import { IntegrationDrawer } from './IntegrationDrawer';

const KEYS = {
  status: 'status',
  action: 'action',
  q: 'q',
  revision: 'revision',
  sort: 'sort',
  request: 'request',
} as const;
const ACTION_OPTIONS = [
  { value: '', label: '전체' },
  ...(Object.keys(ACTION_CODE_LABEL) as ActionCode[]).map((c) => ({
    value: c,
    label: ACTION_CODE_LABEL[c],
  })),
];
const STATUS_VALUES = STATUS_TABS.map((t) => t.value as string);

type Flow =
  | { kind: 'retry' }
  | {
      kind: 'mapping';
      target: { kind: 'customer' } | { kind: 'line'; lineNo: number };
    };

function columns(tz: string | undefined): GridColumn<IntegrationRequestItem>[] {
  return [
    { id: 'id', header: '견적', cell: (r, ctx) => ctx.link(requestLabel(r.quotation)) },
    // 외부 참조·모의 주문은 아래 `외부 참조` 열에 — 칩에는 넘기지 않는다(같은 값이 두 번 보이지 않게)
    {
      id: 'status',
      header: '상태',
      cell: (r) => <ErpStatusChip integration={{ requestId: r.id, status: r.status, actionCode: r.actionCode, externalOrderRef: null, isMock: false }} />,
    },
    {
      id: 'customer',
      header: '고객사',
      hideSm: true,
      cell: (r) => r.customer.name,
    },
    {
      id: 'attempts',
      header: '시도',
      align: 'num',
      cell: (r) => r.autoAttempts,
    },
    {
      id: 'ref',
      header: '외부 참조',
      cell: (r) => (
        <span data-slot="order-ref">
          {r.externalOrderRef ?? DASH}
          {r.isMock && (
            <>
              {' '}
              <span className="p-chip gray" data-chip="mock">
                모의 주문
              </span>
            </>
          )}
        </span>
      ),
    },
    {
      id: 'createdAt',
      header: '요청 시각',
      sortable: true,
      descFirst: true,
      cell: (r) => stampIn(r.createdAt, tz),
    },
  ];
}

export function IntegrationListPage() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const tz = useCompanySettings()?.timezone;
  const [params, setParams] = useSearchParams();

  const rawStatus = params.get(KEYS.status) ?? '';
  const status = (STATUS_VALUES.includes(rawStatus) ? rawStatus : '') as IntegrationStatus | '';
  const rawAction = params.get(KEYS.action) ?? '';
  const action = (rawAction in ACTION_CODE_LABEL ? rawAction : '') as ActionCode | '';
  const q = params.get(KEYS.q) ?? '';
  const revision = params.get(KEYS.revision) ?? '';
  const rawSort = params.get(KEYS.sort) ?? '';
  const sort = SORT_KEYS.some((k) => rawSort === k || rawSort === `-${k}`) ? rawSort : DEFAULT_SORT;
  const openId = params.get(KEYS.request);

  const set = (patch: Record<string, string>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        next.delete(KEYS.request); // 조건이 바뀌면 서랍은 닫는다
        return next;
      },
      { replace: true },
    );
  const filtered = !!(status || action || q || revision);
  const reset = () => setParams(new URLSearchParams(), { replace: true });

  // 상태별 건수 — 실패하면 건수 자리만 비우고 목록은 그대로
  const summary = useIntegrationSummary(api, { actionCode: action, q, revisionId: revision });
  const counts = summary.data?.data;
  const countOf = (s: string) => (s ? counts?.byStatus.find((c) => c.status === s)?.count : counts?.total);
  const total = counts?.total;
  const actionRequired = countOf('ACTION_REQUIRED') ?? 0;
  const statusTabs = STATUS_TABS.map((t) => {
    const n = countOf(t.value);
    return n === undefined ? t : { ...t, label: `${t.label} ${n}` };
  });
  const feed = useIntegrationFeed(api, {
    status,
    actionCode: action,
    q,
    revisionId: revision,
    sort,
  });
  const items = useMemo(() => feed.data?.pages.flatMap((p) => p.data.items) ?? [], [feed.data]);
  const gridStatus = gridStatusOf(
    {
      status: feed.status,
      isFetching: feed.isFetching && !feed.isFetchingNextPage,
      itemCount: feed.data ? items.length : undefined,
    },
    filtered,
  );
  const cols = useMemo(() => columns(tz), [tz]);

  // ---------------------------------------------------------------- 더 보기: 새로 붙은 첫 행으로 초점
  const [announce, setAnnounce] = useState('');
  const beforeMore = useRef<number | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (beforeMore.current === null || feed.isFetchingNextPage) return;
    const from = beforeMore.current;
    beforeMore.current = null;
    if (feed.isFetchNextPageError || items.length <= from) return;
    setAnnounce(`연동 요청 ${items.length - from}건을 더 불러왔습니다.`);
    bodyRef.current?.querySelectorAll<HTMLElement>('[data-row-link]')[from]?.focus();
  }, [feed.isFetchingNextPage, feed.isFetchNextPageError, items.length]);
  const more = () => {
    beforeMore.current = items.length;
    void feed.fetchNextPage();
  };

  // ---------------------------------------------------------------- 서랍(?request=)
  const keep = (p: URLSearchParams) => {
    const s = new URLSearchParams(p);
    s.delete(KEYS.request);
    return s;
  };
  const rowTo = (id: string) => {
    const s = keep(params);
    s.set(KEYS.request, id);
    return `${INTEGRATION_LIST_PATH}?${s.toString()}`;
  };
  const closeDrawer = () => {
    const s = keep(params).toString();
    void navigate({ pathname: INTEGRATION_LIST_PATH, search: s ? `?${s}` : '' }, { replace: true });
  };
  const openItem = openId ? items.find((i) => i.id === openId) : undefined;

  // 서랍이 닫힌 뒤 연 요소가 사라졌으면(딥링크로 열었다 등) 그 행의 링크 → 첫 행의 링크로
  const lastOpen = useRef<string | null>(null);
  useLayoutEffect(() => {
    const was = lastOpen.current;
    lastOpen.current = openId;
    if (!was || openId) return;
    const a = document.activeElement;
    if (!a || a === document.body || !a.isConnected) {
      const find = (sel: string) => document.querySelector<HTMLElement>(sel);
      (find(`tr[data-row-id="${was}"] [data-row-link]`) ?? find('tr[data-row-id] [data-row-link]'))?.focus();
    }
  }, [openId, items]);

  // ---------------------------------------------------------------- 재개·매핑 정정
  const flow = useModalFlow<'retry' | 'mapping'>();
  const [pending, setPending] = useState<Flow | null>(null);
  // 최신 단건(서랍과 같은 캐시) — 412 뒤 다시 읽으면 다이얼로그가 새 version으로 보낸다
  const detailQ = useQuery({
    ...detailQuery<IntegrationRequestDetail>(api, INTEGRATION_RESOURCE, openId ?? ''),
    enabled: !!openId,
  });
  const detail = detailQ.data?.data;
  const settle = useSettleFocus({
    open: flow.key !== null,
    version: detail?.version,
    find: () => {
      const el = document.getElementById('integration-summary');
      el?.setAttribute('tabindex', '-1');
      return el;
    },
  });

  const refresh = () => qc.invalidateQueries({ queryKey: [INTEGRATION_RESOURCE] }); // 목록·건수·단건 모두
  const reload = () => void qc.refetchQueries({ queryKey: detailKey(openId ?? ''), exact: true });
  const done = (next: IntegrationRequestDetail, message: string) => {
    if (openId) qc.setQueryData<ApiResponse<IntegrationRequestDetail>>(detailKey(openId), (old) => (old ? { ...old, data: next } : old));
    settle();
    flow.closeSettled();
    setPending(null);
    toast(message);
    void qc.invalidateQueries({ queryKey: [INTEGRATION_RESOURCE, 'list'] });
    void qc.invalidateQueries({ queryKey: [INTEGRATION_RESOURCE, 'summary'] });
  };
  const close = () => {
    flow.close();
    setPending(null);
  };
  const mappingTarget: MappingTarget | null =
    pending?.kind === 'mapping' && detail
      ? pending.target.kind === 'customer'
        ? { kind: 'customer' }
        : (() => {
            const line = detail.lines.find((l) => l.lineNo === (pending.target as { lineNo: number }).lineNo);
            return line ? { kind: 'line' as const, line } : null;
          })()
      : null;

  return (
    <div className="c-page c-fill">
      <section className="p-card c-gridcard" aria-labelledby="intTitle" data-screen="integrations">
        <ListHead
          title="ERP 연동 요청"
          titleId="intTitle"
          count={total}
          busy={gridStatus === 'refetching'}
          primary={
            actionRequired ? (
              <button className="p-btn" type="button" onClick={() => set({ [KEYS.status]: 'ACTION_REQUIRED' })} data-action="show-action-required" data-slot="action-required-count">
                ⚠ 조치 필요 {actionRequired}건
              </button>
            ) : undefined
          }
        />
        <FilterBar>
          <SegmentFilter name="status" label="상태" options={statusTabs} value={status} onChange={(v) => set({ [KEYS.status]: v })} />
          <SearchInput value={q} onCommit={(v) => set({ [KEYS.q]: v.trim() })} label="연동 요청 검색" placeholder="견적번호·고객·외부 참조로 검색" />
          <DropFilter name="action" label="조치 사유" options={ACTION_OPTIONS} value={action} onChange={(v) => set({ [KEYS.action]: v })} />
          {revision && (
            <span className="c-recfilter" data-slot="record-filter" data-filter="revision">
              <span className="p-chip line">한 견적 개정의 요청만 보는 중</span>
              <button className="p-link" type="button" onClick={() => set({ [KEYS.revision]: '' })}>
                필터 해제
              </button>
            </span>
          )}
          <span className="c-spacer" />
          <RefreshButton onRefresh={() => void refresh()} />
        </FilterBar>
        <DataGrid
          region={REGION_LIST}
          labelledBy="intTitle"
          columns={cols}
          rows={items}
          getRowId={(r) => r.id}
          rowTarget={(r) => ({ to: rowTo(r.id) })}
          sort={sort}
          onSortChange={(s) => set({ [KEYS.sort]: s === DEFAULT_SORT ? '' : s })}
          status={gridStatus}
          error={feed.error}
          selectedId={openId}
          containerRef={bodyRef}
          views={{
            loadingText: INTEGRATION_TEXT.loading,
            empty: {
              title: INTEGRATION_TEXT.empty,
              hint: INTEGRATION_TEXT.emptyHint,
            },
            noResults: { title: INTEGRATION_TEXT.noResults, onReset: reset },
            onRetry: () => void feed.refetch(),
          }}
        />
        {feed.hasNextPage && (
          <div className="c-act-more">
            <button className="p-btn" type="button" onClick={more} disabled={feed.isFetchingNextPage} data-action="more-integrations">
              {feed.isFetchingNextPage ? INTEGRATION_TEXT.moreBusy : INTEGRATION_TEXT.more}
            </button>
            {feed.isFetchNextPageError && (
              <span className="p-hint err" role="alert">
                {INTEGRATION_TEXT.moreError}
              </span>
            )}
          </div>
        )}
        <LiveAnnouncer text={announce} />
      </section>
      {openId && (
        <IntegrationDrawer
          key={openId}
          id={openId}
          item={openItem}
          onClose={closeDrawer}
          onRetry={() => {
            setPending({ kind: 'retry' });
            flow.open('retry');
          }}
          onMapping={(_d, target) => {
            setPending({
              kind: 'mapping',
              target: target.kind === 'customer' ? { kind: 'customer' } : { kind: 'line', lineNo: target.line.lineNo },
            });
            flow.open('mapping');
          }}
        />
      )}
      {flow.key === 'retry' && detail && <RetryDialog detail={detail} returnFocus={flow.returnFocus} onClose={close} onReload={reload} onDone={(d) => done(d, INTEGRATION_TEXT.retried)} />}
      {flow.key === 'mapping' && detail && mappingTarget && (
        <MappingDialog detail={detail} target={mappingTarget} returnFocus={flow.returnFocus} onClose={close} onReload={reload} onDone={(d) => done(d, INTEGRATION_TEXT.mappingSaved)} />
      )}
    </div>
  );
}
