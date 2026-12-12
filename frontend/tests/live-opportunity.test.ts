/**
 * 실제 백엔드 — 영업기회 (V3-FE, 계약 71d648d = V3-BE 최종 240cd4a). ci.sh live 단계가 돌린다(live-backend.test.ts와 같이).
 * 역할별 시드: 영업 담당자(sales-rep)·영업 관리자(sales-manager) = `CRM_LIVE_DEV_PASSWORD`, 운영 관리자 = `CRM_LIVE_ADMIN_*`(영업기회 권한 없음).
 *
 *   CRM_LIVE_API=… CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_ADMIN_PASSWORD=… CRM_LIVE_DEV_PASSWORD=… npx vitest run tests/live-opportunity.test.ts
 *
 * 반복 실행 가능: 실행마다 고유한 고객·기회 이름을 만들고, 결과는 그 이름·id로만 판정한다(남의 데이터 건수에 기대지 않음).
 * 만들 수 없어 대조하지 않은 것: 성공(Won — 견적 수락의 결과), 직전 단계가 비활성일 때의 `targetStageId` 필수(파이프라인 설정 API 없음).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../src/api';
import type { OpportunityDetail, OpportunityItem, PageOpportunityItem, PipelineStageList, StageHistoryList, StageSummaryOut } from '../src/api/generated';
import { liveSignIn } from './helpers/liveClient';

const base = process.env.CRM_LIVE_API;
const adminEmail = process.env.CRM_LIVE_ADMIN_EMAIL;
const adminPassword = process.env.CRM_LIVE_ADMIN_PASSWORD;
const devPassword = process.env.CRM_LIVE_DEV_PASSWORD;
const repEmail = process.env.CRM_LIVE_REP_EMAIL ?? 'sales-rep@example.invalid';
const managerEmail = process.env.CRM_LIVE_MANAGER_EMAIL ?? 'sales-manager@example.invalid';

type Client = Awaited<ReturnType<typeof liveSignIn>>;
interface Code {
  id: string;
  code: string;
  label: string;
  requiresNote: boolean;
}
interface Member {
  userId: string;
  roles: { code: string }[];
}

async function failure(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error('실패해야 하는데 성공했습니다');
}
const fields = (e: ApiError) => (e.problem.body?.errors ?? []).map((x: { field: string; code: string }) => `${x.field}:${x.code}`);

describe.skipIf(!base || !adminEmail || !adminPassword || !devPassword)('실제 백엔드 — 영업기회 (V3-FE)', () => {
  const tag = `V3L${Date.now().toString(36)}`;
  let rep: Client;
  let mgr: Client;
  let admin: Client;
  let stages: PipelineStageList['items'];
  let open: PipelineStageList['items'];
  let reasons: Code[];
  let accountId: string;
  let otherAccountId: string;
  let otherContactId: string;
  let a: OpportunityDetail; // 라이브 기회 A — 전 단계 시험의 주인공
  let b: OpportunityDetail; // 라이브 기회 B — 실패·재개 시험

  const get = <T>(c: Client, path: string, query?: Record<string, string | string[]>) => c.api.get<T>(path, { query });
  const act = (c: Client, o: { id: string; version: number }, verb: string, body: unknown) => c.api.prepareAction<OpportunityDetail>(`/opportunities/${o.id}/actions/${verb}`, o, body).send();
  const detail = async (c: Client, id: string) => (await get<OpportunityDetail>(c, `/opportunities/${id}`)).data;

  // 준비(로그인·데이터 생성 호출 여러 개)는 시험 본문 5초 제한이 아니라 훅에서 한다 — 같은 컨테이너에서 파일들이 병렬로 돌아 무부하에서도 2~4.4초가 걸렸다(docs/test-load-stability.md)
  beforeAll(async () => {
    rep = await liveSignIn(base!, repEmail, devPassword!);
    mgr = await liveSignIn(base!, managerEmail, devPassword!);
    admin = await liveSignIn(base!, adminEmail!, adminPassword!);
    // 고객·담당자 준비(영업 담당자 소유)
    accountId = (await rep.api.prepareCreate<{ id: string }>('/accounts', { name: `${tag} 고객` }).send()).data.id;
    otherAccountId = (await rep.api.prepareCreate<{ id: string }>('/accounts', { name: `${tag} 다른 고객` }).send()).data.id;
    otherContactId = (await rep.api.prepareCreate<{ id: string }>('/contacts', { accountId: otherAccountId, name: `${tag} 담당자` }).send()).data.id;
  }, 30_000);

  it('준비 + 단계 목록: 인증만(401), 정렬 순서·범주, 진행 단계 3개 + 수주 + 실주 / 실패 사유 6종(OTHER만 메모 필수)', async () => {
    const anon = (await import('./helpers/liveClient')).liveClient(base!);
    expect((await failure(anon.api.get('/pipeline-stages'))).problem.status).toBe(401);
    stages = (await get<PipelineStageList>(rep, '/pipeline-stages')).data.items;
    expect(stages.map((s) => s.stageKey)).toEqual(['QUALIFICATION', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST']);
    expect(stages.map((s) => s.category)).toEqual(['OPEN', 'OPEN', 'OPEN', 'WON', 'LOST']);
    expect(stages.every((s) => s.isActive && typeof s.label === 'string' && s.label.length > 0)).toBe(true);
    expect(stages.map((s) => s.sortOrder)).toEqual([...stages.map((s) => s.sortOrder)].sort((x, y) => x - y));
    open = stages.filter((s) => s.category === 'OPEN');
    reasons = (await get<{ items: Code[] }>(rep, '/lookups/code-sets/LOSS_REASON/values')).data.items;
    expect(reasons.map((r) => r.code)).toEqual(['PRICE', 'COMPETITOR', 'HOLD', 'MISMATCH', 'NO_RESPONSE', 'OTHER']);
    expect(reasons.filter((r) => r.requiresNote).map((r) => r.code)).toEqual(['OTHER']);
  });

  it('등록: 201 + Location + ETag(= version), 첫 진행 단계·OPEN·소유자 = 나 / 422 필드 경로(금액 자릿수·날짜 형식·통화·필수) / 다른 고객의 담당자 409', async () => {
    const res = await rep.api.prepareCreate<OpportunityDetail>('/opportunities', {
      name: `${tag} 기회 A`,
      accountId,
      expectedAmount: { currency: 'KRW', amount: '85000000' },
      expectedCloseDate: '2099-12-20',
    }).send();
    expect(res.status).toBe(201);
    expect(res.etag).toBe(`"${res.data.version}"`);
    a = res.data;
    expect(a).toMatchObject({ status: 'OPEN', name: `${tag} 기회 A`, expectedAmount: { currency: 'KRW', amount: '85000000' }, expectedCloseDate: '2099-12-20' });
    expect(a.stage.id).toBe(open[0]!.id);
    expect(a.opportunityNumber).toMatch(/^O-\d{4}-\d+$/);
    expect(a.account.id).toBe(accountId);
    b = (await rep.api.prepareCreate<OpportunityDetail>('/opportunities', { name: `${tag} 기회 B`, accountId, expectedAmount: { currency: 'KRW', amount: '12000000' } }).send()).data;
    expect(b.expectedCloseDate).toBeNull();
  });

  it('등록 오류: 422 필드 경로(금액 자릿수·날짜 형식·통화·필수) / 다른 고객의 담당자 409 CONTACT_NOT_IN_ACCOUNT', async () => {

    const e1 = await failure(rep.api.prepareCreate('/opportunities', { name: ' ', accountId, expectedAmount: { currency: 'KRW', amount: '10.5' }, expectedCloseDate: '2026-13-01' }).send());
    expect(e1.problem).toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });
    expect(fields(e1)).toEqual(expect.arrayContaining(['expectedAmount.amount:DECIMAL_SCALE_EXCEEDED', 'expectedCloseDate:INVALID_FORMAT']));
    const e2 = await failure(rep.api.prepareCreate('/opportunities', { name: 'x', accountId, expectedAmount: { currency: 'USD', amount: '10' } }).send());
    expect(fields(e2)).toEqual(['expectedAmount.currency:INVALID_CHOICE']); // 기업 기준 통화만
    const e3 = await failure(rep.api.prepareCreate('/opportunities', { name: 'x' }).send());
    expect(fields(e3)).toEqual(['accountId:REQUIRED']);
    const e4 = await failure(rep.api.prepareCreate('/opportunities', { name: 'x', accountId, primaryContactId: otherContactId }).send());
    expect(e4.problem).toMatchObject({ status: 409, code: 'CONTACT_NOT_IN_ACCOUNT' });
  });

  it('목록: Page 형태·version·검색(q)·상태/단계/소유자 필터·정렬, 허용 밖 정렬 400 INVALID_SORT, 200 초과 pageSize 400 / 운영 관리자 403', async () => {
    const page = (await get<PageOpportunityItem>(rep, '/opportunities', { q: tag, sort: '-expectedAmount' })).data;
    expect(Object.keys(page).sort()).toEqual(['items', 'page', 'pageSize', 'total']);
    expect(page.items.map((o) => o.name)).toEqual([`${tag} 기회 A`, `${tag} 기회 B`]); // 금액 내림차순(Decimal 문자열 정렬은 서버)
    expect(page.items[0]).toMatchObject({ id: a.id, version: a.version, status: 'OPEN' });
    const byStage = (await get<PageOpportunityItem>(rep, '/opportunities', { q: tag, status: 'OPEN', stageId: open[0]!.id })).data;
    expect(byStage.total).toBe(2);
    expect((await get<PageOpportunityItem>(rep, '/opportunities', { q: tag, stageId: open[1]!.id })).data.total).toBe(0);
  });

  it('목록: 소유자·상태 필터, 정렬·pageSize', async () => {
    const me = (await get<{ user: { id: string } }>(rep, '/auth/me')).data.user.id;
    expect((await get<PageOpportunityItem>(rep, '/opportunities', { q: tag, ownerUserId: me })).data.total).toBe(2);
    expect((await get<PageOpportunityItem>(rep, '/opportunities', { q: tag, status: 'LOST' })).data.total).toBe(0);
    const asc = (await get<PageOpportunityItem>(rep, '/opportunities', { q: tag, sort: 'name', pageSize: '1' })).data;
    expect(asc.items).toHaveLength(1);
    expect(asc.total).toBe(2);
  });

  it('목록: 허용 밖 정렬 400 INVALID_SORT, 200 초과 pageSize 400, 운영 관리자 403', async () => {
    expect((await failure(get(rep, '/opportunities', { sort: 'stage' }))).problem).toMatchObject({ status: 400, code: 'INVALID_SORT' });
    expect((await failure(get(rep, '/opportunities', { pageSize: '500' }))).problem).toMatchObject({ status: 400, code: 'PAGE_SIZE_EXCEEDED' });
    expect((await failure(get(admin, '/opportunities'))).problem.status).toBe(403); // 운영 관리자는 영업기회 권한이 없다
  });

  it('stage-summary: 목록과 같은 필터에서 건수·합계 일치(status=OPEN이면 진행 단계만, 기회 없는 단계도 0), 합계 = 금액 문자열', async () => {
    const sum = (await get<StageSummaryOut>(rep, '/opportunities/stage-summary', { q: tag, status: 'OPEN' })).data;
    expect(sum.currency).toBe('KRW');
    // 상태 필터에 해당하는 범주의 단계만 온다(OPEN → 진행 단계 3개). 기회 없는 단계는 0
    expect(sum.items.map((i) => i.stage.stageKey)).toEqual(['QUALIFICATION', 'PROPOSAL', 'NEGOTIATION']);
    expect(sum.items.map((i) => i.count)).toEqual([2, 0, 0]);
    expect(sum.items[0]!.expectedAmount).toEqual({ currency: 'KRW', amount: '97000000' });
    expect(sum.items[1]!.expectedAmount.amount).toBe('0');
    const list = (await get<PageOpportunityItem>(rep, '/opportunities', { q: tag, status: 'OPEN' })).data;
    expect(sum.total).toBe(list.total);
    expect(sum.items.reduce((t, i) => t + i.count, 0)).toBe(list.total);
    // 소유자 필터도 같은 정의
    const none = (await get<StageSummaryOut>(rep, '/opportunities/stage-summary', { q: tag, status: 'OPEN', ownerUserId: '00000000-0000-4000-8000-000000000000' })).data;
    expect(none.total).toBe(0);
  });

  it('단건: ETag = version, availableActions — 영업 담당자(update·change-stage·lose만) / 영업 관리자(+ reopen enabled:false INVALID_STATE_TRANSITION, transfer) / 없는 id 404', async () => {
    const res = await get<OpportunityDetail>(rep, `/opportunities/${a.id}`);
    expect(res.etag).toBe(`"${res.data.version}"`);
    expect(res.data.availableActions).toEqual([
      { action: 'update', enabled: true, reasonCode: null },
      { action: 'change-stage', enabled: true, reasonCode: null },
      { action: 'lose', enabled: true, reasonCode: null },
      // V4-BE-b(235b84c): 단건 끝에 활동 기록·Task 추가(권한이 있을 때)
      { action: 'log-activity', enabled: true, reasonCode: null },
      { action: 'add-task', enabled: true, reasonCode: null },
      // V6-BE C-08(0bdddeb): 진행 중이고 계보가 없으면 enabled(견적 작성 권한이 있을 때만 항목이 있다)
      { action: 'create-quotation', enabled: true, reasonCode: null },
    ]);
    const m = (await detail(mgr, a.id)).availableActions;
    expect(m.map((x) => x.action)).toEqual(['update', 'change-stage', 'lose', 'reopen', 'transfer', 'log-activity', 'add-task', 'create-quotation']);
    expect(m.find((x) => x.action === 'reopen')).toEqual({ action: 'reopen', enabled: false, reasonCode: 'INVALID_STATE_TRANSITION' });
    expect(m.find((x) => x.action === 'transfer')).toEqual({ action: 'transfer', enabled: true, reasonCode: null });
    expect((await failure(get(rep, '/opportunities/00000000-0000-4000-8000-000000000000'))).problem.status).toBe(404);
    expect(res.data.relatedCounts).toEqual({ activities: 0, openTasks: 0, quotations: 0 }); // 활동·Task는 V4(2a1fedd)부터, 견적 건수는 V6 C-08(0bdddeb)부터 숫자
  });

  it('수정: 옛 version → 412 VERSION_CONFLICT + currentVersion / 200 version+1·ETag / 바꾼 필드만 / null로 지우기 / 통화 제약 422', async () => {
    const stale = await failure(rep.api.patch(`/opportunities/${a.id}`, { version: a.version + 5 }, { name: 'zz' }));
    expect(stale.problem).toMatchObject({ status: 412, code: 'VERSION_CONFLICT', currentVersion: a.version });
    const ok = await rep.api.patch<OpportunityDetail>(`/opportunities/${a.id}`, a, { name: `${tag} 기회 A2`, expectedAmount: { currency: 'KRW', amount: '90000000' } });
    expect(ok.data).toMatchObject({ version: a.version + 1, name: `${tag} 기회 A2`, expectedAmount: { amount: '90000000' }, expectedCloseDate: '2099-12-20' });
    expect(ok.etag).toBe(`"${a.version + 1}"`);
    const cleared = await rep.api.patch<OpportunityDetail>(`/opportunities/${a.id}`, ok.data, { expectedCloseDate: null });
    expect(cleared.data.expectedCloseDate).toBeNull();
    const usd = await failure(rep.api.patch(`/opportunities/${a.id}`, cleared.data, { expectedAmount: { currency: 'USD', amount: '1' } }));
    expect(fields(usd)).toEqual(['expectedAmount.currency:INVALID_CHOICE']);
    a = cleared.data;
  });

  it('단계 이동: 건너뛰기 허용(자격 확인 → 협상) / 역행은 사유 필수(422 reason:REASON_REQUIRED, 공백도) / 수주·실주 지정 422 stageId:INVALID_CHOICE / 같은 단계 409', async () => {
    let r = await act(rep, a, 'change-stage', { stageId: open[2]!.id });
    expect(r.data.stage.stageKey).toBe('NEGOTIATION');
    a = r.data;
    expect(fields(await failure(act(rep, a, 'change-stage', { stageId: open[0]!.id })))).toEqual(['reason:REASON_REQUIRED']);
    expect(fields(await failure(act(rep, a, 'change-stage', { stageId: open[0]!.id, reason: '   ' })))).toEqual(['reason:REASON_REQUIRED']);
    r = await act(rep, a, 'change-stage', { stageId: open[0]!.id, reason: '요구사항 재확인' });
    expect(r.data.stage.stageKey).toBe('QUALIFICATION');
    a = r.data;
  });

  it('단계 이동(이어서): 수주·실주 지정 422 stageId:INVALID_CHOICE / 같은 단계 409 / 낡은 version 412', async () => {
    for (const s of stages.filter((x) => x.category !== 'OPEN')) {
      expect(fields(await failure(act(rep, a, 'change-stage', { stageId: s.id })))).toEqual(['stageId:INVALID_CHOICE']);
    }
    expect((await failure(act(rep, a, 'change-stage', { stageId: open[0]!.id }))).problem).toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
    const r = await act(rep, a, 'change-stage', { stageId: open[1]!.id });
    a = r.data;
    expect(a.stage.stageKey).toBe('PROPOSAL');
    expect((await failure(act(rep, { id: a.id, version: a.version - 1 }, 'change-stage', { stageId: open[2]!.id }))).problem.status).toBe(412);
  });

  it('실패 처리: 사유 필수(REQUIRED)·모르는 코드 422·OTHER는 메모 필수(note:NOTE_REQUIRED) / 200 → LOST·사유·종료일·직전 단계 / 종결 뒤 수정·이동·실패 409 / availableActions', async () => {
    const other = reasons.find((x) => x.code === 'OTHER')!;
    expect(fields(await failure(act(rep, b, 'lose', {})))).toEqual(['lossReasonCode:REQUIRED']);
    expect((await failure(act(rep, b, 'lose', { lossReasonCode: 'nope' }))).problem.status).toBe(422);
    expect(fields(await failure(act(rep, b, 'lose', { lossReasonCode: other.id })))).toEqual(['note:NOTE_REQUIRED']);
    const r = await act(rep, b, 'lose', { lossReasonCode: other.id, note: '고객 사정' });
    b = r.data;
    expect(b).toMatchObject({ status: 'LOST', stage: { category: 'LOST' }, lossReason: { code: 'OTHER' }, closeNote: '고객 사정', lastOpenStage: { stageKey: 'QUALIFICATION' } });
    expect(b.closedAt).toBeTruthy();
    expect(b.closedOwner?.id).toBe(b.owner.id);
  });

  it('종결 뒤: 수정·이동·실패는 409 INVALID_STATE_TRANSITION, availableActions(활동 기록만 가능), 목록 LOST 항목', async () => {
    const other = reasons.find((x) => x.code === 'OTHER')!;
    const blocked = [() => rep.api.patch(`/opportunities/${b.id}`, b, { name: 'q' }), () => act(rep, b, 'change-stage', { stageId: open[0]!.id }), () => act(rep, b, 'lose', { lossReasonCode: other.id, note: 'x' })];
    for (const p of blocked) {
      expect((await failure(p())).problem).toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
    }
    expect(b.availableActions.map((x) => [x.action, x.enabled, x.reasonCode])).toEqual([
      ['update', false, 'INVALID_STATE_TRANSITION'],
      ['change-stage', false, 'INVALID_STATE_TRANSITION'],
      ['lose', false, 'INVALID_STATE_TRANSITION'],
      ['log-activity', true, null], // 종결 대상에도 활동은 기록한다
      ['add-task', false, 'TASK_TARGET_CLOSED'], // 종결 대상에는 새 Task 불가
      ['create-quotation', false, 'INVALID_STATE_TRANSITION'], // 종결된 영업기회에는 새 견적 불가(V6 C-08)
    ]);
    const lost = (await get<PageOpportunityItem>(rep, '/opportunities', { q: tag, status: 'LOST' })).data.items[0] as OpportunityItem;
    expect(lost).toMatchObject({ id: b.id, lossReason: { code: 'OTHER' }, wonAmount: null });
    expect(lost.closedAt).toBeTruthy();
  });

  it('재개: 영업 담당자 403(availableActions에도 없음) / 영업 관리자 — 사유 없으면 422 reason:REASON_REQUIRED, 직전 단계와 다른 targetStageId 422 INVALID_CHOICE, 200 → 직전 단계로 OPEN / 진행 중 재개 409', async () => {
    expect((await failure(act(rep, b, 'reopen', { reason: 'x' }))).problem).toMatchObject({ status: 403, code: 'FORBIDDEN' });
    const m = await detail(mgr, b.id);
    expect(m.availableActions.find((x) => x.action === 'reopen')).toEqual({ action: 'reopen', enabled: true, reasonCode: null });
    expect(fields(await failure(act(mgr, m, 'reopen', {})))).toEqual(['reason:REASON_REQUIRED']);
    expect(fields(await failure(act(mgr, m, 'reopen', { reason: '재개', targetStageId: open[2]!.id })))).toEqual(['targetStageId:INVALID_CHOICE']);
    const r = await act(mgr, m, 'reopen', { reason: '예산 재확보' });
    expect(r.data).toMatchObject({ status: 'OPEN', stage: { stageKey: 'QUALIFICATION' }, lossReason: null, closedAt: null, closeNote: null });
    expect((await failure(act(mgr, r.data, 'reopen', { reason: '또' }))).problem).toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
    b = (await detail(rep, b.id)); // 영업 담당자가 다시 본다(소유자는 그대로)
    expect(b.status).toBe('OPEN');
  });

  it('이관: 영업 담당자·운영 관리자 403 / 비활성·모르는 사용자 409 INACTIVE_ASSIGNEE / 영업 관리자 200 → 새 소유자 + 이력 / 이전 소유자(영업 담당자)는 404·목록에서 사라짐', async () => {
    const members = (await get<{ items: Member[] }>(rep, '/lookups/assignable-members')).data.items;
    const mgrId = members.find((x) => x.roles.some((r) => r.code === 'SALES_MANAGER'))!.userId;
    const cur = await detail(mgr, a.id);
    expect((await failure(act(rep, cur, 'transfer', { ownerUserId: mgrId }))).problem.status).toBe(403);
    expect((await failure(act(admin, cur, 'transfer', { ownerUserId: mgrId }))).problem.status).toBe(403);
    expect((await failure(act(mgr, cur, 'transfer', { ownerUserId: '00000000-0000-4000-8000-000000000000' }))).problem).toMatchObject({ status: 409, code: 'INACTIVE_ASSIGNEE' });
  });

  it('이관(이어서): 영업 관리자 200 → 새 소유자 + version+1 / 이전 소유자(영업 담당자)는 404·목록에서 사라짐 / 영업 관리자는 전체', async () => {
    const members = (await get<{ items: Member[] }>(rep, '/lookups/assignable-members')).data.items;
    const mgrId = members.find((x) => x.roles.some((r) => r.code === 'SALES_MANAGER'))!.userId;
    const cur = await detail(mgr, a.id);
    const r = await act(mgr, cur, 'transfer', { ownerUserId: mgrId });
    expect(r.data.owner.id).toBe(mgrId);
    expect(r.data.version).toBe(cur.version + 1);
    expect((await failure(get(rep, `/opportunities/${a.id}`))).problem.status).toBe(404); // 영업 담당자는 자기 소유만
    expect((await get<PageOpportunityItem>(rep, '/opportunities', { q: tag })).data.items.map((o) => o.id)).toEqual([b.id]);
    expect((await get<PageOpportunityItem>(mgr, '/opportunities', { q: tag })).data.total).toBe(2); // 영업 관리자는 전체
    a = r.data;
  });

  it('단계 이력: 시각 오름차순·전이 종류(ADVANCE·REGRESS·LOSE·REOPEN·TRANSFER)·사유·실패 사유 / 조회만으로는 이력이 늘지 않는다', async () => {
    const h = async (c: Client, id: string) => (await get<StageHistoryList>(c, `/opportunities/${id}/stage-history`)).data.items;
    const ha = await h(mgr, a.id);
    expect(ha.map((e) => e.transition)).toEqual(['ADVANCE', 'REGRESS', 'ADVANCE', 'TRANSFER']);
    expect(ha[1]).toMatchObject({ reason: '요구사항 재확인', fromStage: { stageKey: 'NEGOTIATION' }, toStage: { stageKey: 'QUALIFICATION' } });
    expect(ha.map((e) => e.changedAt)).toEqual([...ha.map((e) => e.changedAt)].sort());
    expect(ha[3]!.owner.id).toBe(a.owner.id);
    const hb = await h(rep, b.id);
    expect(hb.map((e) => e.transition)).toEqual(['LOSE', 'REOPEN']);
    expect(hb[0]).toMatchObject({ toStatus: 'LOST', reason: '고객 사정', lossReason: { code: 'OTHER' } });
    expect(hb[1]).toMatchObject({ fromStatus: 'LOST', toStatus: 'OPEN', reason: '예산 재확보' });
    expect((await h(rep, b.id)).length).toBe(2);
    expect((await failure(get(rep, `/opportunities/${a.id}/stage-history`))).problem.status).toBe(404); // 범위 밖
  });
});
