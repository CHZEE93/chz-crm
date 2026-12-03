/**
 * 영업기회 상세 예시 화면 — **개발 전용** (FE-03d). `/dev/list/opportunities/:id`.
 *
 * 레코드 상세 공통 컴포넌트(`src/detail/`, `src/shell/RecordHeader.tsx`)를 조립한 예시다. PHASE 3의 영업기회 상세가 이 구성을 따른다:
 *   헤더(브레드크럼·이전/다음 · 이름·상태·액션 고정 줄 · 핵심 필드 · 오류 한 줄 · 단계 진행 바) + 탭 본문 + 관련 패널 320 + 서랍.
 * 데이터는 가짜 응답 계층(`fakeServer.ts`의 `GET /opportunities/:id`, `availableActions` 포함). 목업 `opportunity-detail.html`과 같은 구성.
 *
 * 단계 이동: 진행 바가 신호(`onRequestMove`) → 확인 창·사유 창(`StageMoveDialogs` — FE-03e 공통 `ConfirmDialog`) → `move-stage` 행위(If-Match = 상세 version,
 * 새 멱등 키) → 성공이면 다시 조회 + 토스트, 실패하면 헤더 아래 빨강 한 줄(사유 422는 창 안 사유 칸 아래). 입력이 필요한 행위 중
 * `활동 기록`·`실패 처리`·`고객 수락 기록`은 FE-03e 폼·모달 예시(`src/dev/forms/examples.tsx`, 가짜 폼 서버)를 연다. 나머지(수정·Task 추가 …)는 서랍 자리만 보여 준다.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ComponentProps } from 'react';
import { useModalFlow } from '../../forms';
import { AcceptModal, ActivityModal, DEMO_USER_OPTIONS, FailDialog } from '../forms/examples';
import { FormScenarioBar } from '../forms/demoEnv';
import { Link, useParams } from 'react-router';
import type { ApiClient } from '../../api/client';
import { formatMoney } from '../../api/decimal';
import { describeError } from '../../api/errorCatalog';
import { detailQuery } from '../../api/query';
import { isApiErrorOf } from '../../api/problem';
import { HeaderActions, PathActions, resolveActions, type ActionHandler, type ActionSpec, type ResolvedAction } from '../../detail/actions';
import { Drawer } from '../../detail/Drawer';
import { HeaderError, NarrowNote, OpenLink, AddButton, RecordColumns, RelatedPanel, RelatedSection, TaskRow, Timeline, type TimelineEntry } from '../../detail/parts';
import { StageBar, type StageDef, type StageMoveRequest } from '../../detail/StageBar';
import { StageMoveDialogs } from '../../detail/StageMoveDialogs';
import { TabPanel, Tabs, useTabIds, useTabParam, type TabDef } from '../../detail/Tabs';
import { useRecordNav } from '../../list/useRecordNav';
import { RecordHeader } from '../../shell/RecordHeader';
import { EmptyContent, ErrorContent, LoadingBox, StateRegion, stateAttrs } from '../../ui/states';
import { useToast } from '../../ui/toast';
import { Owner, opportunityList } from './defs';
import { TODAY, type ActivityEntry, type OpportunityDetail, type QuotationSummary, type TaskEntry } from './detailFixtures';

// ---------------------------------------------------------------- 행위 정의 (이 화면이 낼 수 있는 행위 — 보일지는 availableActions가 정한다)

const SPECS: readonly ActionSpec[] = [
  { action: 'logActivity', label: '활동 기록', placement: 'secondary' },
  { action: 'edit', label: '수정', placement: 'secondary' },
  { action: 'openAcceptedQuotation', label: '수락된 견적 보기', placement: 'secondary' },
  { action: 'acceptLatestQuotation', label: '고객 수락 기록', placement: 'primary' },
  { action: 'viewActivities', label: '활동 전체 보기', placement: 'more', local: true },
  { action: 'addTask', label: '＋ Task 추가', placement: 'more' },
  { action: 'createQuotation', label: '＋ 견적 작성', placement: 'more' },
  { action: 'reassign', label: '소유자 이관', placement: 'more' },
  { action: 'fail', label: '실패 처리', placement: 'path', danger: true },
];

const TABS_BASE: readonly TabDef[] = [
  { id: 'overview', label: '개요' },
  { id: 'activity', label: '활동' },
  { id: 'quote', label: '견적' },
  { id: 'log', label: '변경 이력' },
];

const dayMs = 86_400_000;
function relative(date: string): string {
  const d = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${TODAY}T00:00:00Z`)) / dayMs);
  return d === 0 ? '오늘' : d < 0 ? `${-d}일 전` : `${d}일 후`;
}
const won = (v: string, cur: string) => `${formatMoney(v, cur)}원`;
const toEntry = (a: ActivityEntry): TimelineEntry => ({ ...a, relative: relative(a.at) });

type Layer = { kind: 'task'; task: TaskEntry } | { kind: 'pending'; label: string };

const QUOTE_CHIP = { DRAFT: <span className="p-st wait">작성중</span>, SENT: <span className="p-st doing">발송됨</span>, ACCEPTED: <span className="p-chip success">수락됨</span>, WITHDRAWN: <span className="p-chip gray">철회됨</span> };

// ---------------------------------------------------------------- 화면

export function OpportunityDetailPage({ api }: { api: ApiClient }) {
  const { id = '' } = useParams();
  const q = useQuery({ ...detailQuery<OpportunityDetail>(api, 'opportunities', id) });
  const r = useRecordNav(opportunityList, api, id);
  const d = q.data?.data;
  const label = d ? `${d.number} ${d.name}` : id;
  const crumbs = [{ label: '영업기회', to: r.listTo }, { label }];
  const recordNav = { noun: '영업기회', state: r.nav, notice: r.notice };

  if (!d) {
    // 틀(브레드크럼)은 유지하고 본문 자리에 상태(screen-spec §5 상태 표)
    const notFound = isApiErrorOf(q.error, 'notFound');
    const kind = q.isError ? 'error' : 'loading';
    return (
      <div className="c-page" {...stateAttrs(kind, 'opportunity-detail')} data-dev-detail="">
        <RecordHeader crumbs={crumbs} recordNav={recordNav} />
        <section className="p-card">
          {kind === 'loading' ? (
            <LoadingBox text="영업기회를 불러오고 있습니다…" />
          ) : notFound ? (
            <div className="p-empty">
              <b>영업기회를 찾을 수 없습니다.</b>
              <span>삭제되었거나 접근할 수 없습니다.{describeError(q.error).traceId ? ` (요청 참조 ${describeError(q.error).traceId})` : ''}</span>
              <Link className="p-link" to={r.listTo}>
                목록으로
              </Link>
            </div>
          ) : (
            <ErrorContent error={q.error} title="영업기회를 불러오지 못했습니다." onRetry={() => void q.refetch()} />
          )}
        </section>
      </div>
    );
  }
  return <Loaded d={d} api={api} crumbs={crumbs} recordNav={recordNav} />;
}

function Loaded({ d, api, crumbs, recordNav }: { d: OpportunityDetail; api: ApiClient; crumbs: { label: string; to?: string }[]; recordNav: ComponentProps<typeof RecordHeader>['recordNav'] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const idPrefix = useTabIds();
  const tabs: TabDef[] = TABS_BASE.map((t) => (t.id === 'activity' ? { ...t, count: d.activityTotal } : t.id === 'quote' ? { ...t, count: d.quotation ? 1 : 0 } : t));
  const [tab, selectTab] = useTabParam(tabs);
  const [layer, setLayer] = useState<Layer | null>(null);
  const [move, setMove] = useState<StageMoveRequest | null>(null);
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<unknown>(null);
  const [moveDialogError, setMoveDialogError] = useState<unknown>(null);
  const formModal = useModalFlow<'activity' | 'accept' | 'fail'>();

  // 종결된 기회에는 `⋯`가 없다(목업) — 화면 이동용 `활동 전체 보기`는 진행 중일 때만
  const actions = resolveActions(d.status === 'OPEN' ? SPECS : SPECS.filter((s) => s.action !== 'viewActivities'), d.availableActions);
  const onAction: ActionHandler = (a: ResolvedAction) => {
    if (a.action === 'viewActivities') selectTab('activity');
    else if (a.action === 'logActivity') formModal.open('activity');
    else if (a.action === 'acceptLatestQuotation') formModal.open('accept');
    else if (a.action === 'fail') formModal.open('fail');
    else setLayer({ kind: 'pending', label: a.label.replace(/^＋ /, '') });
  };

  const stages: StageDef[] = d.stages.map((s) => ({ id: s.id, label: s.label, category: s.category, order: s.sortOrder }));
  const closed = d.status === 'OPEN' ? null : { outcome: d.status, closedAt: d.closedAt, reason: d.lostReason };
  const late = d.status === 'OPEN' && d.expectedCloseDate < TODAY;

  const confirmMove = async (req: StageMoveRequest, input: { reason?: string }) => {
    setMoving(true);
    setMoveError(null);
    setMoveDialogError(null);
    try {
      // If-Match = 지금 보고 있는 상세의 version, 멱등 키는 새로(FE-03b prepareAction)
      await api.prepareAction(`/opportunities/${encodeURIComponent(d.id)}/actions/move-stage`, d, { stageId: req.to.id, ...(input.reason ? { reason: input.reason } : {}) }).send();
      await qc.invalidateQueries({ queryKey: ['opportunities'] });
      setMove(null);
      toast(`'${req.to.label}' 단계로 이동했습니다.`);
    } catch (e) {
      if (isApiErrorOf(e, 'validation')) {
        setMoveDialogError(e); // 사유 거부(422) — 창을 열어 둔 채 사유 칸 아래에 표시
      } else {
        setMove(null);
        setMoveError(e);
      }
    } finally {
      setMoving(false);
    }
  };

  const status =
    d.status === 'WON' ? <span className="p-chip success">성공</span> : d.status === 'LOST' ? <span className="p-chip fail">실패</span> : <span className="p-st doing">{d.stage.name}</span>;
  const lead =
    d.status === 'WON' ? (
      <span className="p-hint">
        수락 공급가액 {won(d.acceptedAmount ?? '0', d.currency)} · 종료 {d.closedAt}
      </span>
    ) : d.status === 'LOST' ? (
      <span className="p-hint">재개는 영업 관리자만 할 수 있습니다.</span>
    ) : undefined;
  const titleId = 'rec-name';

  return (
    <div className="c-page" data-dev-detail="">
      <RecordHeader
        crumbs={crumbs}
        recordNav={recordNav}
        title={d.name}
        titleId={titleId}
        status={status}
        actions={<HeaderActions actions={actions} onAction={onAction} lead={lead} />}
        fields={[
          { label: '고객사', value: <Link to={`/dev/list/accounts/${encodeURIComponent(d.account.id)}`}>{d.account.name}</Link> },
          { label: '담당', value: <Owner p={d.owner} /> },
          { label: '예상 공급가액', value: won(d.expectedAmount, d.currency) },
          {
            label: '예상 수주일',
            value: (
              <>
                {d.expectedCloseDate}
                {late && (
                  <>
                    {' '}
                    <span className="p-st wait">지남</span>
                  </>
                )}
              </>
            ),
          },
          { label: '고객 담당자', value: d.contact.name },
          { label: '번호', value: d.number, hideSm: true },
        ]}
        error={moveError ? <HeaderError error={moveError} region="opportunity-detail" onAction={() => { setMoveError(null); void qc.invalidateQueries({ queryKey: ['opportunities'] }); }} onDismiss={() => setMoveError(null)} /> : undefined}
        path={<StageBar stages={stages} currentId={d.stage.id} closed={closed} busy={moving} onRequestMove={setMove} trailing={<PathActions actions={actions.path} onAction={onAction} />} />}
      >
        <RecordColumns
          mainLabel="영업기회 내용"
          main={
            <>
              <Tabs tabs={tabs} selectedId={tab} onSelect={selectTab} label="영업기회 내용" idPrefix={idPrefix} />
              <TabPanel idPrefix={idPrefix} id="overview" selected={tab === 'overview'}>
                <Overview d={d} onAll={() => selectTab('activity')} onLog={() => formModal.open('activity')} canLog={!!actions.secondary.find((a) => a.action === 'logActivity')} />
              </TabPanel>
              <TabPanel idPrefix={idPrefix} id="activity" selected={tab === 'activity'}>
                <ActivityTab d={d} canLog={!!actions.secondary.find((a) => a.action === 'logActivity')} onLog={() => formModal.open('activity')} />
              </TabPanel>
              <TabPanel idPrefix={idPrefix} id="quote" selected={tab === 'quote'}>
                <QuoteTab d={d} />
              </TabPanel>
              <TabPanel idPrefix={idPrefix} id="log" selected={tab === 'log'}>
                <section className="p-card" aria-labelledby="h-log">
                  <div className="p-card-h">
                    <h2 id="h-log">변경 이력</h2>
                    <span className="p-hint">조회만으로는 이력이 생기지 않습니다.</span>
                  </div>
                  <div className="c-tablewrap">
                    <table className="p-table">
                      <thead>
                        <tr>
                          <th scope="col">시각</th>
                          <th scope="col">변경</th>
                          <th scope="col">사용자</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.changeLog.map(([t, w, u], i) => (
                          <tr key={i}>
                            <td>{t}</td>
                            <td style={{ whiteSpace: 'normal' }}>{w}</td>
                            <td>{u}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </TabPanel>
            </>
          }
          related={<Related d={d} canAddTask={!!actions.more.find((a) => a.action === 'addTask' && a.enabled)} onTask={(t) => setLayer({ kind: 'task', task: t })} onAddTask={() => setLayer({ kind: 'pending', label: 'Task 추가' })} />}
        />
      </RecordHeader>

      <StageMoveDialogs request={move} busy={moving} error={moveDialogError} onConfirm={(req, input) => void confirmMove(req, input)} onCancel={() => { setMove(null); setMoveDialogError(null); }} />
      {formModal.key === 'activity' && (
        <ActivityModal
          opportunity={{ id: d.id, name: d.name }}
          contacts={d.account.contacts.map((c) => ({ value: c.name, label: `${c.name} ${c.title}` }))}
          assignees={DEMO_USER_OPTIONS}
          now={`${TODAY}T15:20`}
          onClose={formModal.close}
          returnFocus={formModal.returnFocus}
        />
      )}
      {formModal.key === 'accept' && d.quotation && (
        <AcceptModal
          quotation={{ id: d.quotation.number, version: d.version, number: d.quotation.number, revision: d.quotation.revision, supply: formatMoney(d.quotation.supplyAmount, d.currency), total: formatMoney(d.quotation.totalAmount, d.currency), validUntil: d.quotation.validUntil, sentAt: '2026-11-27T10:00' }}
          contacts={d.account.contacts.map((c) => ({ value: c.name, label: `${c.name} ${c.title}` }))}
          accountName={d.account.name}
          recorder={d.owner.name}
          now={`${TODAY}T18:00`}
          onClose={formModal.close}
          returnFocus={formModal.returnFocus}
        />
      )}
      {formModal.key === 'fail' && (
        <FailDialog
          opportunity={{ id: d.id, name: d.name, version: d.version }}
          quotation={
            d.quotation && d.quotation.status !== 'ACCEPTED'
              ? { number: d.quotation.number, revision: d.quotation.revision, statusLabel: d.quotation.status === 'SENT' ? '발송됨' : '작성중', draftRevisions: d.quotation.revisions.filter((r) => r.status === 'DRAFT' && r.revision !== d.quotation!.revision).map((r) => r.revision), canWithdraw: true }
              : null
          }
          onClose={formModal.close}
          returnFocus={formModal.returnFocus}
        />
      )}
      <FormScenarioBar />
      {layer?.kind === 'task' && (
        <Drawer
          title={layer.task.title}
          region="task-drawer"
          status={layer.task.late ? <span className="p-chip request">지연</span> : undefined}
          onClose={() => setLayer(null)}
        >
          <dl className="c-kv c-narrow">
            <dt>기한</dt>
            <dd>{layer.task.due}</dd>
            <dt>담당</dt>
            <dd>{layer.task.assignee}</dd>
            <dt>관련</dt>
            <dd>
              <span className="p-chip line">영업기회</span> {d.name}
            </dd>
          </dl>
          <section>
            <h3 className="p-label">Task 내용</h3>
            <p>{layer.task.body}</p>
          </section>
          <p className="p-hint">완료·취소 처리 입력(결과 메모·사유)은 FE-03e의 폼·모달에서 만듭니다.</p>
        </Drawer>
      )}
      {layer?.kind === 'pending' && (
        <Drawer title={layer.label} region="pending-drawer" onClose={() => setLayer(null)}>
          <EmptyContent icon={false} title={`'${layer.label}' 입력 화면은 FE-03e에서 만듭니다.`} hint="폼·모달 공통이 생기면 이 자리가 그 화면으로 바뀝니다." />
        </Drawer>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 탭 본문

function Overview({ d, onAll, onLog, canLog }: { d: OpportunityDetail; onAll: () => void; onLog: () => void; canLog: boolean }) {
  const recent = d.activities.slice(0, 3).map(toEntry);
  return (
    <>
      <section className="p-card" aria-labelledby="h-basic">
        <div className="p-card-h">
          <h2 id="h-basic">기본 정보</h2>
          <span className="p-spacer" />
          {d.availableActions.some((a) => a.action === 'edit' && a.enabled) && (
            <button className="p-link" type="button" data-focus-key="ov-edit">
              수정
            </button>
          )}
        </div>
        <dl className="c-kv c-cols2">
          <dt>기회명</dt>
          <dd>{d.name}</dd>
          <dt>번호</dt>
          <dd>{d.number}</dd>
          <dt>고객사</dt>
          <dd>
            {d.account.name} <span className="p-hint">{d.account.accountNumber}</span>
          </dd>
          <dt>고객 담당자</dt>
          <dd>
            {d.contact.name} · {d.contact.title}
          </dd>
          <dt>예상 공급가액</dt>
          <dd>{won(d.expectedAmount, d.currency)}</dd>
          <dt>예상 수주일</dt>
          <dd>
            {d.expectedCloseDate} <span className="p-hint">({relative(d.expectedCloseDate)})</span>
          </dd>
          <dt>소유자</dt>
          <dd>{d.owner.name}</dd>
          <dt>출처</dt>
          <dd>{d.source}</dd>
          <dt>요구사항</dt>
          <dd style={{ gridColumn: '2 / -1' }}>{d.requirement}</dd>
        </dl>
      </section>
      <section className="p-card" aria-labelledby="h-recent">
        <div className="p-card-h">
          <h2 id="h-recent">최근 활동</h2>
          <span className="p-count">{d.activityTotal}</span>
          <span className="p-spacer" />
          {canLog && (
            <button className="p-link" type="button" data-focus-key="ov-act" onClick={onLog}>
              활동 기록
            </button>
          )}
          <button className="p-link" type="button" onClick={onAll}>
            전체 보기
          </button>
        </div>
        {recent.length ? (
          <Timeline items={recent} />
        ) : (
          <StateRegion kind="empty" region="opportunity-activities">
            <EmptyContent title="기록된 활동이 없습니다." />
          </StateRegion>
        )}
      </section>
    </>
  );
}

function ActivityTab({ d, canLog, onLog }: { d: OpportunityDetail; canLog: boolean; onLog: () => void }) {
  return (
    <section className="p-card" aria-labelledby="h-acts">
      <div className="p-card-h">
        <h2 id="h-acts">활동</h2>
        <span className="p-count">{d.activityTotal}</span>
        <span className="p-hint">발생 시각 최신순</span>
        <span className="p-spacer" />
        {canLog && (
          <button className="p-btn outline" type="button" onClick={onLog} data-focus-key="tab-act">
            활동 기록
          </button>
        )}
      </div>
      {d.activities.length ? (
        <>
          <Timeline items={d.activities.map(toEntry)} />
          {d.activityTotal > d.activities.length && (
            <div style={{ padding: '0 14px 12px' }}>
              <button className="p-link" type="button">
                더 보기 ({d.activityTotal}건 중 {d.activities.length}건 표시)
              </button>
            </div>
          )}
        </>
      ) : (
        <StateRegion kind="empty" region="opportunity-activities">
          <EmptyContent title="기록된 활동이 없습니다." hint="활동을 기록하면 타임라인에 쌓입니다." />
        </StateRegion>
      )}
    </section>
  );
}

function QuoteTab({ d }: { d: OpportunityDetail }) {
  const qt = d.quotation;
  if (!qt) {
    return (
      <section className="p-card">
        <StateRegion kind="empty" region="opportunity-quotes">
          <EmptyContent title="작성된 견적이 없습니다." hint="견적을 작성하면 개정과 상태가 여기에 쌓입니다." />
        </StateRegion>
      </section>
    );
  }
  return (
    <section className="p-card" aria-labelledby="h-q">
      <div className="p-card-h">
        <h2 id="h-q">견적 {qt.number}</h2>
        <span className="p-count">개정 {qt.revision}</span>
        <span className="p-spacer" />
        <span className="p-hint">견적 문서 화면은 이후 작업</span>
      </div>
      <NarrowNote>견적 문서의 품목 편집은 더 넓은 화면에서 할 수 있습니다.</NarrowNote>
      <div className="c-tablewrap">
        <table className="p-table">
          <thead>
            <tr>
              <th scope="col">개정</th>
              <th scope="col">상태</th>
              <th scope="col">작성일</th>
              <th scope="col">유효기한</th>
              <th scope="col" className="num">
                공급가액
              </th>
              <th scope="col" className="num">
                합계
              </th>
            </tr>
          </thead>
          <tbody>
            {qt.revisions.map((rv) => (
              <tr key={rv.revision}>
                <td>
                  개정 {rv.revision} {rv.latest && <span className="p-hint">최신</span>}
                </td>
                <td>{QUOTE_CHIP[rv.status]}</td>
                <td>{rv.createdAt}</td>
                <td>{rv.validUntil}</td>
                <td className="num">{formatMoney(rv.supplyAmount, d.currency)}</td>
                <td className="num">{formatMoney(rv.totalAmount, d.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- 관련 패널 320

function Related({ d, canAddTask, onTask, onAddTask }: { d: OpportunityDetail; canAddTask: boolean; onTask: (t: TaskEntry) => void; onAddTask: () => void }) {
  const qt: QuotationSummary | null = d.quotation;
  const a = d.account;
  const accountTo = `/dev/list/accounts/${encodeURIComponent(a.id)}`;
  return (
    <RelatedPanel>
      <RelatedSection id="r-acct" title="고객사" action={<OpenLink to={accountTo} label={`고객사 ${a.name} 열기`} />}>
        <div className="c-rel-id">
          <b>{a.name}</b>
          <span className="p-hint">{a.accountNumber}</span>
          <span className="p-chip success">활성</span>
        </div>
        <dl className="c-kv c-narrow">
          <dt>분류</dt>
          <dd>{a.category}</dd>
          <dt>소유자</dt>
          <dd>{a.owner.name}</dd>
          <dt>대표 전화</dt>
          <dd>{a.phone}</dd>
        </dl>
        <span className="p-label" style={{ marginTop: 4 }}>
          담당자
        </span>
        {a.contacts.map((c) => (
          <div className="c-person" key={c.name}>
            <b>{c.name}</b>
            <span>
              {c.title} · {c.mobile}
            </span>
          </div>
        ))}
      </RelatedSection>
      <RelatedSection id="r-task" title="Task" count={d.tasks.length} action={canAddTask ? <AddButton onClick={onAddTask} label="Task 추가" focusKey="rel-add-task" /> : undefined}>
        {d.tasks.length ? (
          d.tasks.map((t) => <TaskRow key={t.id} title={t.title} due={t.due} late={t.late} today={t.due === TODAY} onOpen={() => onTask(t)} focusKey={`task-${t.id}`} />)
        ) : (
          <StateRegion kind="empty" region="opportunity-tasks" as="div">
            <span className="c-sub">예정된 Task가 없습니다.</span>
          </StateRegion>
        )}
      </RelatedSection>
      <RelatedSection id="r-q" title="견적" action={qt ? <OpenLink to={`/dev/list/opportunities/${encodeURIComponent(d.id)}?tab=quote`} label={`견적 ${qt.number} 열기`} /> : undefined}>
        {qt ? (
          <>
            <div className="c-rel-id">
              <b>
                {qt.number} 개정 {qt.revision}
              </b>
              {QUOTE_CHIP[qt.status]}
            </div>
            <dl className="c-kv c-narrow">
              <dt>공급가액</dt>
              <dd>{won(qt.supplyAmount, d.currency)}</dd>
              <dt>합계</dt>
              <dd>{won(qt.totalAmount, d.currency)}</dd>
              <dt>유효기한</dt>
              <dd>{qt.validUntil}</dd>
              <dt>ERP 요청</dt>
              <dd>{qt.erpRequest ? <span className="p-st wait">{qt.erpRequest}</span> : <span className="p-hint">—</span>}</dd>
            </dl>
          </>
        ) : (
          <StateRegion kind="empty" region="opportunity-quote-summary" as="div">
            <span className="c-sub">작성된 견적이 없습니다.</span>
          </StateRegion>
        )}
      </RelatedSection>
    </RelatedPanel>
  );
}
