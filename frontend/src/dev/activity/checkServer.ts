/**
 * 브라우저 확인(scripts/activity-check.mjs) 전용 가짜 응답 묶음 — **개발 전용**. 영업기회 계층(고객·담당자·조회 포함)과 Lead 계층을 경로로 나누고,
 * 그 위에 Task 계층과 활동 계층(고정 시각)을 씌운다. 앱 번들에는 들어가지 않는다(Node용으로 따로 묶어 Playwright route에서 호출).
 */
import { createFakeLeadServer } from '../lead/fakeLeadServer';
import { createFakeOpportunityServer } from '../opportunity/fakeOpportunityServer';
import { createCombined } from './composite';
import { seedActivities, type ActivityRole, type FakeActivity } from './fakeActivityServer';

export { seedActivities };
export type { FakeActivity };

export function createCheckServer(role: ActivityRole = 'rep', activities?: FakeActivity[]) {
  const opp = createFakeOpportunityServer({ role });
  const lead = createFakeLeadServer({ role });
  const routed = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://fake.invalid').pathname.replace(/^\/api\/v1/, '');
    return /^\/leads(\/|$)/.test(path) ? lead.fetch(input, init) : opp.fetch(input, init);
  }) as typeof fetch;
  return createCombined({ fetch: routed }, { role, activities });
}
