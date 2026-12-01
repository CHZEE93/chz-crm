/**
 * FE-03c 목록 뷰 예시 화면 — **개발 전용**(개발 서버·devtools 모드 빌드에만 있고 운영 빌드에서는 빠진다).
 *
 *   /dev/list/opportunities       영업기회 목록(목업 opportunities.html의 열 구성)
 *   /dev/list/opportunities/:id   상세 자리 — 레코드 헤더 첫 줄(브레드크럼 + ‹ n / m ›)
 *   /dev/list/accounts            고객사 목록(1,248건 — QA D05 fixture)
 *   /dev/list/accounts/:id        상세 자리
 *
 * 데이터는 가짜 응답 계층(fakeServer.ts, fetch 대역)이 api-conventions 목록 응답 형태로 준다. 백엔드가 없어도 열린다.
 * 위쪽 `개발용 응답 시나리오`에서 지연·빈 결과·검색 0건·오류(500·네트워크)·느린 재조회를 바꿔 본다.
 */
import { QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useId, useMemo, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useParams } from 'react-router';
import { createApiClient, type ApiClient } from '../../api/client';
import { describeError } from '../../api/errorCatalog';
import { createQueryClient } from '../../api/query';
import { DataGrid } from '../../list/DataGrid';
import { DropFilter, FilterBar, FilterSlot, ListHead, Pager, RefreshButton, SearchInput, SegmentFilter } from '../../list/ListParts';
import { useListView } from '../../list/useListView';
import { useRecordNav } from '../../list/useRecordNav';
import { RecordHeader } from '../../shell/RecordHeader';
import { LiveAnnouncer } from '../../ui/states';
import { useToast } from '../../ui/toast';
import {
  ACCT_CATEGORY,
  ACCT_COLUMNS,
  ACCT_STATUS,
  OPP_COLUMNS,
  OPP_STATUS,
  OWNERS,
  SCOPES,
  accountList,
  defaultSortForStatus,
  opportunityList,
} from './defs';
import { createFakeListServer, SCENARIOS, type FakeListServer, type Scenario } from './fakeServer';
import { STAGES, type OpportunityItem } from './fixtures';

interface DevCtx {
  api: ApiClient;
  server: FakeListServer;
  scenario: Scenario;
  setScenario: (s: Scenario) => void;
}
const Ctx = createContext<DevCtx | null>(null);
function useDev(): DevCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('DevListApp 밖입니다.');
  return c;
}

const SCENARIO_KEY = 'chz-crm-dev-scenario';
function initialScenario(): Scenario {
  try {
    const v = sessionStorage.getItem(SCENARIO_KEY) as Scenario | null;
    if (v && SCENARIOS.some((s) => s.value === v)) return v;
  } catch {
    /* 무시 */
  }
  return 'normal';
}

/** 예시 전체: 가짜 서버 + API 클라이언트 + 이 예시만의 QueryClient(앱 캐시와 섞이지 않게) */
export function DevListApp({ server: injected }: { server?: FakeListServer }) {
  const [scenario, setScenarioState] = useState<Scenario>(initialScenario);
  const [env] = useState(() => {
    // 테스트는 가짜 서버를 넣는다(지연 0·응답 붙잡기)
    const server = injected ?? createFakeListServer({ initialScenario: initialScenario() });
    return { server, api: createApiClient({ fetch: server.fetch, getCsrfToken: () => 'dev-csrf' }), qc: createQueryClient() };
  });
  const value = useMemo<DevCtx>(
    () => ({
      api: env.api,
      server: env.server,
      scenario,
      setScenario: (s) => {
        env.server.setScenario(s);
        setScenarioState(s);
        try {
          sessionStorage.setItem(SCENARIO_KEY, s);
        } catch {
          /* 무시 */
        }
      },
    }),
    [env, scenario],
  );
  return (
    <QueryClientProvider client={env.qc}>
      <Ctx.Provider value={value}>
        <Routes>
          <Route index element={<Navigate to="opportunities" replace />} />
          <Route path="opportunities" element={<OpportunityListPage />} />
          <Route path="opportunities/:id" element={<DetailPage kind="opportunity" />} />
          <Route path="accounts" element={<AccountListPage />} />
          <Route path="accounts/:id" element={<DetailPage kind="account" />} />
        </Routes>
      </Ctx.Provider>
    </QueryClientProvider>
  );
}

/** 개발용 패널: 응답 시나리오, 예시 목록 이동, 성공 토스트 */
function DevPanel() {
  const { scenario, setScenario } = useDev();
  const qc = useQueryClient();
  const toast = useToast();
  const id = useId();
  return (
    <section className="p-card c-devpanel" data-dev-only="" aria-label="개발용 예시 설정">
      <b>개발용 예시</b>
      <nav className="c-segnav" aria-label="예시 목록">
        {/* NavLink가 현재 목록에 aria-current="page"를 붙인다 */}
        <NavLink to="/dev/list/opportunities">영업기회</NavLink>
        <NavLink to="/dev/list/accounts">고객사</NavLink>
      </nav>
      <label htmlFor={id}>응답 시나리오</label>
      <select
        id={id}
        className="p-select"
        value={scenario}
        aria-describedby={`${id}-hint`}
        onChange={(e) => {
          // 바로 다시 조회하지 않는다 — 오류를 본 뒤 시나리오를 바꾸고 `다시 시도`를 눌러 복구 흐름(QA D04)을 볼 수 있게
          setScenario(e.target.value as Scenario);
          qc.getQueryCache().getAll().forEach((q) => void qc.invalidateQueries({ queryKey: q.queryKey, refetchType: 'none' }));
        }}
      >
        {SCENARIOS.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
      <span className="p-hint" id={`${id}-hint`}>
        다음 조회(↻ 새로고침·다시 시도·조건 변경)부터 적용
      </span>
      <span className="c-spacer" />
      <button className="p-btn" type="button" onClick={() => toast('세림전자를 등록했습니다.')}>
        성공 토스트 보기
      </button>
    </section>
  );
}

const OPP_TEXTS = { loadingText: '영업기회를 불러오는 중입니다.', emptyTitle: '등록된 영업기회가 없습니다.', noResultsTitle: '조건에 맞는 영업기회가 없습니다.' };

function OpportunityListPage() {
  const { api } = useDev();
  const v = useListView(opportunityList, api, OPP_TEXTS);
  const toast = useToast();
  const qc = useQueryClient();
  const status = v.state.filters.status;
  const columns = OPP_COLUMNS[status] ?? OPP_COLUMNS.open!;

  // 행 `⋯` → 단계 이동: 목록 항목의 version으로 If-Match(FE-03b prepareAction), 성공하면 목록 다시 조회 + 토스트
  const move = async (o: OpportunityItem, stage: (typeof STAGES)[number]) => {
    try {
      await api.prepareAction(`/opportunities/${encodeURIComponent(o.id)}/actions/move-stage`, o, { stageId: stage.id }).send();
      await qc.invalidateQueries({ queryKey: ['opportunities', 'list'] });
      toast(`'${o.name}' 기회를 '${stage.name}' 단계로 이동했습니다.`);
    } catch (e) {
      window.alert(describeError(e).message); // 예시 화면 — 오류 배너는 FE-03d
    }
  };
  const rowMenu =
    status === 'open'
      ? (o: OpportunityItem) => [
          ...STAGES.filter((s) => s.id !== o.stage.id).map((s) => ({ label: `${s.name}(으)로 이동`, onSelect: () => void move(o, s) })),
          { label: '실패 처리', danger: true, disabled: true, onSelect: () => {} },
        ]
      : undefined;

  return (
    <div className="c-page c-fill2">
      <DevPanel />
      <section className="p-card c-gridcard" aria-labelledby="pgTitle">
        <ListHead
          title="영업기회"
          titleId="pgTitle"
          count={v.total}
          busy={v.status === 'refetching'}
          views={[{ label: '테이블', current: true }, { label: 'Kanban', title: 'Kanban 보드는 이후 작업(P1)' }]}
          primary={
            <button className="p-btn primary" type="button" title="신규 영업기회 모달은 FE-03e">
              ＋ 신규 영업기회
            </button>
          }
        />
        <FilterBar>
          <SegmentFilter name="status" label="상태" options={OPP_STATUS} value={status} onChange={(x) => v.update({ filters: { status: x }, sort: defaultSortForStatus(x) })} />
          <SegmentFilter name="scope" label="범위" options={SCOPES} value={v.state.filters.scope} onChange={(x) => v.setFilter('scope', x)} />
          <SearchInput value={v.state.q} onCommit={v.setQ} label="영업기회 검색" placeholder="기회명, 고객사, 번호로 검색" />
          <DropFilter name="owner" label="담당자" options={OWNERS} value={v.state.filters.owner} onChange={(x) => v.setFilter('owner', x)} />
          <FilterSlot label="예상 수주일" dropdown title="기간 필터(달력)는 이후 작업" />
          <FilterSlot label="▼ 필터" title="상세 필터는 이후 작업" />
          <span className="c-spacer" />
          <RefreshButton onRefresh={v.refresh} />
        </FilterBar>
        <DataGrid
          region="opportunity-list"
          labelledBy="pgTitle"
          describedBy="pagerText"
          columns={columns}
          rows={v.items}
          getRowId={opportunityList.getId}
          rowTarget={v.rowTarget}
          onRowOpen={v.onRowOpen}
          rowMenu={rowMenu}
          rowMenuLabel={(o) => `${o.name} 빠른 행위`}
          sort={v.state.sort}
          onSortChange={v.setSort}
          status={v.status}
          error={v.error}
          selectedId={v.selectedId}
          containerRef={v.containerRef}
          views={{
            loadingText: OPP_TEXTS.loadingText,
            empty: { title: OPP_TEXTS.emptyTitle, hint: 'Lead를 전환하거나 신규 영업기회를 등록해보세요.' },
            noResults: { title: OPP_TEXTS.noResultsTitle, onReset: v.reset },
            onRetry: v.refresh,
          }}
        />
        <Pager total={v.total} page={v.state.page} pageSize={v.pageSize} onPage={v.setPage} textId="pagerText" />
        <LiveAnnouncer text={v.announce} />
      </section>
    </div>
  );
}

const ACCT_TEXTS = { loadingText: '고객사를 불러오는 중입니다.', emptyTitle: '등록된 고객사가 없습니다.', noResultsTitle: '조건에 맞는 고객사가 없습니다.' };

function AccountListPage() {
  const { api } = useDev();
  const v = useListView(accountList, api, ACCT_TEXTS);
  return (
    <div className="c-page c-fill2">
      <DevPanel />
      <section className="p-card c-gridcard" aria-labelledby="pgTitle">
        <ListHead
          title="고객사"
          titleId="pgTitle"
          count={v.total}
          busy={v.status === 'refetching'}
          primary={
            <button className="p-btn primary" type="button" title="신규 고객사 모달은 FE-03e">
              ＋ 신규 고객사
            </button>
          }
        />
        <FilterBar>
          <SearchInput value={v.state.q} onCommit={v.setQ} label="고객사 검색" placeholder="고객 코드, 표시명, 도메인으로 검색" />
          <SegmentFilter name="status" label="활성 여부" options={ACCT_STATUS} value={v.state.filters.status} onChange={(x) => v.setFilter('status', x)} />
          <DropFilter name="category" label="분류" options={ACCT_CATEGORY} value={v.state.filters.category} onChange={(x) => v.setFilter('category', x)} />
          <FilterSlot label="▼ 필터" title="상세 필터는 이후 작업" />
          <span className="c-spacer" />
          <RefreshButton onRefresh={v.refresh} />
        </FilterBar>
        <DataGrid
          region="account-list"
          labelledBy="pgTitle"
          describedBy="pagerText"
          columns={ACCT_COLUMNS}
          rows={v.items}
          getRowId={accountList.getId}
          rowTarget={v.rowTarget}
          onRowOpen={v.onRowOpen}
          sort={v.state.sort}
          onSortChange={v.setSort}
          status={v.status}
          error={v.error}
          selectedId={v.selectedId}
          containerRef={v.containerRef}
          views={{
            loadingText: ACCT_TEXTS.loadingText,
            empty: { title: ACCT_TEXTS.emptyTitle, hint: '상단의 신규 고객사 버튼으로 등록해보세요.' },
            noResults: {
              title: ACCT_TEXTS.noResultsTitle,
              onReset: v.reset,
              cta: (
                <div className="c-cta-bar">
                  <span className="p-hint">찾는 고객사가 없나요?</span>
                  <span className="c-spacer" />
                  <button className="p-btn outline" type="button" title="신규 고객사 모달은 FE-03e">
                    ＋ 신규 고객사 등록
                  </button>
                </div>
              ),
            },
            onRetry: v.refresh,
          }}
        />
        <Pager total={v.total} page={v.state.page} pageSize={v.pageSize} onPage={v.setPage} textId="pagerText" />
        <LiveAnnouncer text={v.announce} />
      </section>
    </div>
  );
}

/** 상세 자리: 레코드 헤더 첫 줄(브레드크럼 + 이전·다음)만. 헤더 나머지·탭·관련 패널은 FE-03d */
function DetailPage({ kind }: { kind: 'opportunity' | 'account' }) {
  const { server } = useDev();
  const { id = '' } = useParams();
  const o = kind === 'opportunity' ? server.opportunities.find((x) => x.id === id) : undefined;
  const a = kind === 'account' ? server.accounts.find((x) => x.id === id) : undefined;
  // 브레드크럼 현재 항목: `<번호> <이름>`(FE-03a 인계)
  const label = o ? `${o.number} ${o.name}` : a ? `${a.accountNumber} ${a.name}` : id;
  const noun = kind === 'opportunity' ? '영업기회' : '고객사';
  return (
    <div className="c-page">
      {kind === 'opportunity' ? <OppHeader id={id} label={label} /> : <AcctHeader id={id} label={label} />}
      <section className="p-card c-page-state" data-dev-only="">
        <div className="p-empty">
          <b>{label}</b>
          <span>{noun} 상세의 헤더 나머지(이름·핵심 필드·액션·진행 바)·탭·관련 패널은 FE-03d에서 만듭니다.</span>
        </div>
      </section>
    </div>
  );
}

function OppHeader({ id, label }: { id: string; label: string }) {
  const { api } = useDev();
  const r = useRecordNav(opportunityList, api, id);
  return <RecordHeader crumbs={[{ label: '영업기회', to: r.listTo }, { label }]} recordNav={{ noun: '영업기회', state: r.nav, notice: r.notice }} />;
}

function AcctHeader({ id, label }: { id: string; label: string }) {
  const { api } = useDev();
  const r = useRecordNav(accountList, api, id);
  return <RecordHeader crumbs={[{ label: '고객사', to: r.listTo }, { label }]} recordNav={{ noun: '고객사', state: r.nav, notice: r.notice }} />;
}
