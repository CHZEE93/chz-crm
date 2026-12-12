/**
 * 실제 백엔드 — 대시보드 단계 건수 = 영업기회 목록 total (V8-FE). **순차 그룹**: ci.sh live 단계가 다른 live 파일이 모두 끝난 뒤 이 파일만 혼자 돌린다(LIVE_SERIAL_TEST_FILE).
 *
 * 왜 따로 도는가: 이 대조는 전역(기업 범위) 건수 두 개 — 집계와 목록 total — 가 같은 시점의 값이어야 한다. 다른 live 파일이 동시에 영업기회를 만들면
 * 두 읽기 사이에 건수가 달라져 단언이 어긋난다(재시도로 덮지 않고 원인인 동시 쓰기를 없앤다 — frontend/docs/test-load-stability.md).
 * 전역 건수·total에 기대는 대조를 더할 때는 이 파일에 둔다(다른 파일에는 두지 않는다: 자기 태그·자기 고객으로 좁힐 수 있으면 좁힌다).
 *
 * 로그인은 `liveSignIn`의 세션 공유(추가 로그인 없음). 읽기 전용이라 데이터를 만들지 않는다.
 *
 *   CRM_LIVE_API=… CRM_LIVE_DEV_PASSWORD=… npx vitest run tests/live-serial-dashboard.test.ts   (다른 live 파일과 동시에 돌리지 않는다)
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { PageOpportunityItem, PipelineSummary } from '../src/api/generated';
import { liveSignIn } from './helpers/liveClient';

const base = process.env.CRM_LIVE_API;
const devPassword = process.env.CRM_LIVE_DEV_PASSWORD;
const repEmail = process.env.CRM_LIVE_REP_EMAIL ?? 'sales-rep@example.invalid';
const managerEmail = process.env.CRM_LIVE_MANAGER_EMAIL ?? 'sales-manager@example.invalid';

type Client = Awaited<ReturnType<typeof liveSignIn>>;

describe.skipIf(!base || !devPassword)('실제 백엔드 — 대시보드 건수 대조 (V8-FE, 순차 그룹)', () => {
  let rep: Client;
  let mgr: Client;

  beforeAll(async () => {
    rep = await liveSignIn(base!, repEmail, devPassword!);
    mgr = await liveSignIn(base!, managerEmail, devPassword!);
  }, 30_000);

  it('단계별 건수는 영업기회 목록(진행 중, 같은 단계)의 total과 같은 정의 — 기간 없음, 영업 담당자는 자기 범위(OWN)', async () => {
    for (const c of [mgr, rep]) {
      const p = (await c.api.get<PipelineSummary>('/reports/pipeline-summary')).data;
      for (const s of p.stages.filter((x) => x.count > 0).slice(0, 4)) {
        const page = (await c.api.get<PageOpportunityItem>('/opportunities', { query: { status: 'OPEN', stageId: s.stageId, pageSize: 1 } })).data;
        expect(page.total, `${s.label}`).toBe(s.count);
      }
    }
  });
});
