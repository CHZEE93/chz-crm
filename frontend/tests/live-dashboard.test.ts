/**
 * 실제 백엔드 — 대시보드 집계 4종 (V8-FE, 계약 2333c5c = V8-BE C-13). ci.sh live 단계가 돌린다.
 * 역할: 영업 관리자(sales-manager) · 영업 담당자(sales-rep) = `CRM_LIVE_DEV_PASSWORD`, 운영 관리자 = `CRM_LIVE_ADMIN_*`(report.read 없음 → 403).
 * 로그인은 `liveSignIn`의 세션 공유(추가 로그인 없음). 읽기 전용이라 데이터를 만들지 않는다 — 값 자체가 아니라 응답 모양·권한 범위·목록과의 같은 정의를 대조한다.
 *
 *   CRM_LIVE_API=… CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_ADMIN_PASSWORD=… CRM_LIVE_DEV_PASSWORD=… npx vitest run tests/live-dashboard.test.ts
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { CloseSummary, OwnerSummary, PageOpportunityItem, PipelineSummary, QuotationSummary } from '../src/api/generated';
import { liveSignIn } from './helpers/liveClient';
import { failure } from './helpers/liveRecords';

const base = process.env.CRM_LIVE_API;
const adminEmail = process.env.CRM_LIVE_ADMIN_EMAIL;
const adminPassword = process.env.CRM_LIVE_ADMIN_PASSWORD;
const devPassword = process.env.CRM_LIVE_DEV_PASSWORD;
const repEmail = process.env.CRM_LIVE_REP_EMAIL ?? 'sales-rep@example.invalid';
const managerEmail = process.env.CRM_LIVE_MANAGER_EMAIL ?? 'sales-manager@example.invalid';

type Client = Awaited<ReturnType<typeof liveSignIn>>;
const isMoneyList = (v: unknown) => Array.isArray(v) && v.every((m) => typeof m.currency === 'string' && typeof m.amount === 'string');

describe.skipIf(!base || !adminEmail || !adminPassword || !devPassword)('실제 백엔드 — 대시보드 집계 (V8-FE)', () => {
  let rep: Client;
  let mgr: Client;
  let admin: Client;

  beforeAll(async () => {
    admin = await liveSignIn(base!, adminEmail!, adminPassword!);
    rep = await liveSignIn(base!, repEmail, devPassword!);
    mgr = await liveSignIn(base!, managerEmail, devPassword!);
  }, 60_000);

  const get = <T>(c: Client, key: string, query: Record<string, string> = {}) => c.api.get<T>(`/reports/${key}`, { query });

  it('영업 관리자: 네 응답의 모양(머리·통화별 금액 배열·성공률 문자열|null·모든 견적 상태)과 기간 파라미터', async () => {
    const from = '2020-01-01';
    const to = '2099-12-31';
    const p = (await get<PipelineSummary>(mgr, 'pipeline-summary', { from, to })).data;
    expect(p.periodFrom).toBe(from);
    expect(p.periodTo).toBe(to);
    expect(typeof p.asOf).toBe('string');
    expect(typeof p.definition).toBe('string');
    expect(isMoneyList(p.totalAmounts)).toBe(true);
    for (const s of p.stages) {
      expect(typeof s.label).toBe('string');
      expect(typeof s.count).toBe('number');
      expect(isMoneyList(s.amounts)).toBe(true);
    }
    const c = (await get<CloseSummary>(mgr, 'close-performance', { from, to })).data;
    expect(isMoneyList(c.won.amounts)).toBe(true);
    expect(c.successRate === null || /^\d+\.\d{4}$/.test(c.successRate)).toBe(true);
    if (c.won.count + c.lost.count === 0) expect(c.successRate).toBeNull();
    expect(Array.isArray(c.lostReasons)).toBe(true);
    const o = (await get<OwnerSummary>(mgr, 'owner-performance', { from, to })).data;
    for (const row of o.owners) {
      expect(typeof row.user.name).toBe('string');
      expect(isMoneyList(row.wonAmounts)).toBe(true);
    }
    const q = (await get<QuotationSummary>(mgr, 'quotation-summary')).data;
    expect(q.statuses.length).toBeGreaterThan(0);
    expect(q.statuses.every((s) => typeof s.status === 'string' && typeof s.count === 'number')).toBe(true);
    // 기간 없는 조회도 된다(기간 둘 다 선택)
    const all = (await get<PipelineSummary>(mgr, 'pipeline-summary')).data;
    expect(all.periodFrom ?? null).toBeNull();
  }, 60_000);

  it('단계별 건수는 영업기회 목록(진행 중, 같은 단계)의 total과 같은 정의 — 기간 없음, 영업 담당자는 자기 범위(OWN)', async () => {
    for (const c of [mgr, rep]) {
      // 같은 실행의 다른 live 파일이 동시에 영업기회를 만들므로, 집계 → 목록 → 집계 사이에 집계가 변하지 않았을 때(= 같은 시점의 값)만 비교한다.
      // 마지막 시도에서도 변했으면 그대로 비교해 실패시킨다(건수가 계속 어긋나는 결함은 가려지지 않는다).
      const key = (p: PipelineSummary) => p.stages.map((x) => `${x.stageId}:${x.count}`).join();
      const stageIds = (await get<PipelineSummary>(c, 'pipeline-summary')).data.stages.filter((x) => x.count > 0).slice(0, 4).map((x) => x.stageId);
      const totalOf = async (stageId: string) => (await c.api.get<PageOpportunityItem>('/opportunities', { query: { status: 'OPEN', stageId, pageSize: 1 } })).data.total;
      for (let attempt = 0; attempt < 12; attempt += 1) {
        // 집계와 목록을 같이 보내 두 읽기 사이 간격을 줄이고, 끝에 집계를 한 번 더 읽어 그 사이 변했는지 확인한다
        const [before, ...totals] = await Promise.all([get<PipelineSummary>(c, 'pipeline-summary').then((r) => r.data), ...stageIds.map(totalOf)]);
        const after = (await get<PipelineSummary>(c, 'pipeline-summary')).data;
        if (key(before) !== key(after) && attempt < 11) continue; // 그 사이 다른 파일이 기회를 만들었다 — 다시 잰다
        stageIds.forEach((id, i) => {
          const s = before.stages.find((x) => x.stageId === id)!;
          expect(totals[i], `${s.label}`).toBe(s.count);
        });
        break;
      }
    }
  }, 60_000);

  it('오류·권한: 시작일 > 종료일 422(from 필드), 형식 오류 422, report.read 없는 운영 관리자 403', async () => {
    const e1 = await failure(get(mgr, 'pipeline-summary', { from: '2026-12-10', to: '2026-12-01' }));
    expect(e1.status).toBe(422);
    expect(e1.code).toBe('VALIDATION_ERROR');
    const e2 = await failure(get(mgr, 'close-performance', { from: '2026/12/01' }));
    expect(e2.status).toBe(422);
    const e3 = await failure(get(admin, 'quotation-summary'));
    expect(e3.status).toBe(403);
  }, 60_000);
});
