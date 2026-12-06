/**
 * 활동·Task 결합 가짜 응답 묶음 — **개발 전용**. 고객·Lead·영업기회 가짜 응답(`base`) 위에 Task 가짜 응답(`/tasks*`)을 경로로 얹고,
 * 단건 응답(고객사·Lead·영업기회 상세)의 `relatedCounts.openTasks`를 열린 Task 수로 채운다. 활동 계층(`createFakeActivityServer`)은 이 묶음을 다시 감싼다.
 * 화면 시험과 브라우저 확인(activity-check·task-check 후속)이 같은 묶음을 쓴다. 실서버 대조 아님.
 */
import { createFakeTaskServer, type FakeTaskServer, type TaskViewerRole } from '../task/fakeTaskServer';
import { createFakeActivityServer, type ActivityRole, type FakeActivity, type FakeActivityServer } from './fakeActivityServer';

const COUNTED: [RegExp, 'accountId' | 'leadId' | 'opportunityId'][] = [
  [/^\/accounts\/([^/]+)$/, 'accountId'],
  [/^\/leads\/([^/]+)$/, 'leadId'],
  [/^\/opportunities\/([^/]+)$/, 'opportunityId'],
];

export interface WithTasks {
  fetch: typeof fetch;
  tasks: FakeTaskServer;
}

export function withTasks(base: { fetch: typeof fetch }, role: TaskViewerRole = 'rep', tasks?: FakeTaskServer): WithTasks {
  const taskServer = tasks ?? createFakeTaskServer({ role });
  const openFor = (key: 'accountId' | 'leadId' | 'opportunityId', id: string) =>
    taskServer.tasks.filter((t) => t.status === 'OPEN' && (key === 'accountId' ? t.account?.id : key === 'leadId' ? t.lead?.id : t.opportunity?.id) === id).length;
  const f = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input), 'http://fake.invalid').pathname.replace(/^\/api\/v1/, '');
    if (/^\/tasks(\/|$)/.test(path)) return taskServer.fetch(input, init);
    const res = await base.fetch(input, init);
    const method = (init?.method ?? 'GET').toUpperCase();
    const hit = method === 'GET' && res.ok ? COUNTED.find(([re]) => re.test(path)) : undefined;
    if (!hit) return res;
    const text = await res.text();
    try {
      const data = JSON.parse(text) as { relatedCounts?: { openTasks?: number | null } };
      if (data.relatedCounts && 'openTasks' in data.relatedCounts) {
        data.relatedCounts.openTasks = openFor(hit[1], decodeURIComponent(hit[0].exec(path)![1]!));
        return new Response(JSON.stringify(data), { status: res.status, headers: res.headers });
      }
    } catch {
      /* JSON이 아니면 그대로 */
    }
    return new Response(text, { status: res.status, headers: res.headers });
  }) as typeof fetch;
  return { fetch: f, tasks: taskServer };
}

/** 활동 + Task 계층을 한 번에 얹는다. 반환 객체는 활동 서버이고 `taskServer`로 Task 기록·실패 주입에 닿는다 */
export function createCombined(base: { fetch: typeof fetch }, opts: { role?: ActivityRole; activities?: FakeActivity[]; tasks?: FakeTaskServer } = {}): FakeActivityServer & { taskServer: FakeTaskServer } {
  const role = opts.role ?? 'rep';
  const t = withTasks(base, role, opts.tasks);
  const a = createFakeActivityServer({ fetch: t.fetch }, { role, activities: opts.activities });
  return Object.assign(a, { taskServer: t.tasks });
}
