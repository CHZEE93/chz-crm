/**
 * 활동·Task 결합 가짜 응답 묶음 — **개발 전용**. 고객·Lead·영업기회 가짜 응답(`base`) 위에 Task 가짜 응답(`/tasks*`)을 경로로 얹고,
 * 단건 응답(고객사·Lead·영업기회 상세)의 `relatedCounts.openTasks`를 열린 Task 수로 채운다. 활동 계층(`createFakeActivityServer`)은 이 묶음을 다시 감싼다.
 * 화면 시험과 브라우저 확인(activity-check·task-check 후속)이 같은 묶음을 쓴다. 실서버 대조 아님.
 */
import { createFakeTaskServer, type FakeTaskServer, type TaskViewerRole } from '../task/fakeTaskServer';
import { createFakeActivityServer, type ActivityRole, type FakeActivity, type FakeActivityServer } from './fakeActivityServer';

/** 단건 응답에 `log-activity`·`add-task`를 더한다(계약 235b84c — 표: 고객·담당자·Lead·영업기회). 권한이 없으면 항목 자체가 없다 */
export interface ActionPerms {
  /** `activity.create` — false면 `log-activity`가 없다 */
  activity: boolean;
  /** `task.create` — false면 `add-task`가 없다 */
  task: boolean;
}

type A = { action: string; enabled: boolean; reasonCode: string | null };
const act = (action: string, reasonCode: string | null = null): A => ({ action, enabled: reasonCode === null, reasonCode });

/** 표대로의 두 행위. `accountArchived`는 영업기회의 고객이 보관인지(영업기회는 고객 보관이 종결보다 우선) */
export function recordActions(kind: 'accounts' | 'contacts' | 'leads' | 'opportunities', data: Record<string, unknown>, perms: ActionPerms, accountArchived: boolean): A[] {
  const out: A[] = [];
  const archivedCode = accountArchived ? 'ACCOUNT_ARCHIVED' : null;
  if (kind === 'accounts') {
    const code = data.status === 'ARCHIVED' ? 'ACCOUNT_ARCHIVED' : null;
    if (perms.activity) out.push(act('log-activity', code));
    if (perms.task) out.push(act('add-task', code));
  } else if (kind === 'contacts') {
    const code = accountArchived ? 'ACCOUNT_ARCHIVED' : data.status === 'INACTIVE' ? 'CONTACT_NOT_IN_ACCOUNT' : null;
    if (perms.activity) out.push(act('log-activity', code)); // 담당자에는 add-task가 없다
  } else if (kind === 'leads') {
    const closed = data.status === 'CONVERTED' || data.status === 'DISQUALIFIED';
    if (perms.activity) out.push(act('log-activity'));
    if (perms.task) out.push(act('add-task', closed ? 'TASK_TARGET_CLOSED' : null));
  } else {
    const closed = data.status === 'WON' || data.status === 'LOST';
    if (perms.activity) out.push(act('log-activity', archivedCode));
    if (perms.task) out.push(act('add-task', archivedCode ?? (closed ? 'TASK_TARGET_CLOSED' : null)));
  }
  return out;
}

const COUNTED: [RegExp, 'accountId' | 'leadId' | 'opportunityId'][] = [
  [/^\/accounts\/([^/]+)$/, 'accountId'],
  [/^\/leads\/([^/]+)$/, 'leadId'],
  [/^\/opportunities\/([^/]+)$/, 'opportunityId'],
];

export interface WithTasks {
  fetch: typeof fetch;
  tasks: FakeTaskServer;
}

export function withTasks(base: { fetch: typeof fetch }, role: TaskViewerRole = 'rep', tasks?: FakeTaskServer, perms: ActionPerms = { activity: true, task: true }): WithTasks {
  const taskServer = tasks ?? createFakeTaskServer({ role });
  const openFor = (key: 'accountId' | 'leadId' | 'opportunityId', id: string) =>
    taskServer.tasks.filter((t) => t.status === 'OPEN' && (key === 'accountId' ? t.account?.id : key === 'leadId' ? t.lead?.id : t.opportunity?.id) === id).length;
  const f = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input), 'http://fake.invalid').pathname.replace(/^\/api\/v1/, '');
    if (/^\/tasks(\/|$)/.test(path)) return taskServer.fetch(input, init);
    const res = await base.fetch(input, init);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method !== 'GET' || !res.ok) return res;
    const m = /^\/(accounts|contacts|leads|opportunities)\/([^/]+)$/.exec(path);
    if (!m) return res;
    const kind = m[1] as 'accounts' | 'contacts' | 'leads' | 'opportunities';
    const text = await res.text();
    try {
      const data = JSON.parse(text) as Record<string, unknown> & { availableActions?: A[]; relatedCounts?: { openTasks?: number | null }; account?: { id: string }; accessLevel?: string };
      if (!Array.isArray(data.availableActions)) return new Response(text, { status: res.status, headers: res.headers });
      const hit = COUNTED.find(([re]) => re.test(path));
      if (hit && data.relatedCounts && 'openTasks' in data.relatedCounts) data.relatedCounts.openTasks = openFor(hit[1], decodeURIComponent(hit[0].exec(path)![1]!));
      // 담당자·영업기회의 고객이 보관인지(영업기회는 담당자의 `update` 사유가 아니라 고객 상태를 직접 본다)
      let archived = false;
      if ((kind === 'contacts' || kind === 'opportunities') && data.account?.id) {
        const ar = await base.fetch(`/api/v1/accounts/${data.account.id}`, { method: 'GET' });
        archived = ar.ok && ((await ar.json()) as { status?: string }).status === 'ARCHIVED';
      }
      if (data.accessLevel !== 'SUMMARY') data.availableActions = [...data.availableActions, ...recordActions(kind, data, perms, archived)];
      return new Response(JSON.stringify(data), { status: res.status, headers: res.headers });
    } catch {
      return new Response(text, { status: res.status, headers: res.headers });
    }
  }) as typeof fetch;
  return { fetch: f, tasks: taskServer };
}

/** 활동 + Task 계층을 한 번에 얹는다. 반환 객체는 활동 서버이고 `taskServer`로 Task 기록·실패 주입에 닿는다 */
export function createCombined(base: { fetch: typeof fetch }, opts: { role?: ActivityRole; activities?: FakeActivity[]; tasks?: FakeTaskServer; perms?: Partial<ActionPerms> } = {}): FakeActivityServer & { taskServer: FakeTaskServer } {
  const role = opts.role ?? 'rep';
  const t = withTasks(base, role, opts.tasks, { activity: true, task: true, ...opts.perms });
  const a = createFakeActivityServer({ fetch: t.fetch }, { role, activities: opts.activities });
  return Object.assign(a, { taskServer: t.tasks });
}
