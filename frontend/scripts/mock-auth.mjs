// 브라우저 확인 스크립트용 `/auth/me` 대역 (FE-04).
// 앱은 시작할 때 `/auth/me`로 사용자·권한을 받는다(셸 경로 전체가 RequireAuth 아래). 정적 서버(vite preview)에는 백엔드가 없어
// Playwright의 route로 같은 형태(MeOut)의 응답을 돌려준다. 실제 백엔드 대조는 tests/live-backend.test.ts(ci.sh live).
// 권한 묶음은 api-conventions §3.2·ui-sitemap §2.3의 메뉴 노출에 필요한 것만(역할 4종).

const COMPANY = { id: '0192a8f0-0000-7000-8000-000000000001', name: '데모 기업(가상)' };
const SALES_COMMON = ['task.read', 'report.read', 'lead.read', 'lead.create', 'opportunity.read', 'opportunity.create', 'opportunity.update', 'opportunity.change_stage', 'opportunity.lose', 'account.read', 'account.create', 'contact.read', 'contact.create', 'activity.read', 'activity.create', 'task.create', 'task.complete', 'quotation.read', 'quotation.create', 'catalog.read'];
const FULL = {
  SALES_REP: SALES_COMMON,
  SALES_MANAGER: [...SALES_COMMON, 'quotation.approve', 'task.reassign'],
  ADMIN: ['account.read', 'account.create', 'contact.read', 'contact.create', 'catalog.read', 'catalog.manage', 'admin.user.manage', 'admin.role.manage', 'admin.company.manage', 'admin.code.manage', 'admin.pipeline.manage', 'audit.read'],
  INTEGRATION_OPERATOR: ['integration.read', 'integration.retry', 'integration.mapping.manage', 'catalog.read'],
};
// 고객사·담당자 확인(customer-check)의 가짜 구성원 목록과 같은 id — 소유자 기본값이 선택지와 겹치게
const ID = { SALES_REP: 'u-eunsol', SALES_MANAGER: 'u-manager', ADMIN: 'u-admin' };
const NAME = { SALES_REP: '지은솔', SALES_MANAGER: '한도윤', ADMIN: '서하린', INTEGRATION_OPERATOR: '문재희' };

export function meFor(role = 'SALES_REP', csrfToken = 'check-csrf-1') {
  return {
    user: { id: ID[role] ?? `check-${role}`, email: `${role.toLowerCase()}@example.invalid`, displayName: NAME[role] },
    company: COMPANY,
    roles: [role],
    permissions: FULL[role].map((permission) => ({ permission, scope: 'COMPANY', accessLevel: 'FULL' })),
    companySettings: { baseCurrency: 'KRW', currencyMinorUnit: 0, timezone: 'Asia/Seoul', locale: 'ko-KR' },
    stages: [
      { stageKey: 'PROSPECT', label: '발굴', category: 'OPEN', allowsQuoteSend: false, sortOrder: 10 },
      { stageKey: 'PROPOSAL', label: '제안', category: 'OPEN', allowsQuoteSend: true, sortOrder: 20 },
    ],
    csrfToken,
  };
}

// 오류(4xx)는 서버처럼 problem+json — 앱이 오류 종류(401 → unauthenticated 등)를 이 형식으로 알아본다
const json = (status, body, headers = {}) => ({ status, contentType: status >= 400 ? 'application/problem+json' : 'application/json', headers, body: JSON.stringify(body) });

/** 컨텍스트의 `/api/v1/auth/*`를 대신 답한다. 기본: 로그인된 상태(GET me → 200). 반환 객체로 상태를 바꾼다. */
export async function mockAuth(ctx, { role = 'SALES_REP' } = {}) {
  /** loginMode: ok | bad(401) | lock(429, 잠금) | ip(429, IP 제한) */
  const state = { role, authenticated: true, loginMode: 'ok', retryAfter: 45, calls: [] };
  // 고객사·담당자 목록(V1-FE)은 실제 화면이라 `/accounts`·`/contacts`를 열면 목록을 조회한다. 정적 서버(vite preview)에는 백엔드가 없어
  // 셸·로그인·테마 확인에는 빈 목록 응답을 준다(목록 화면 자체의 확인은 scripts/customer-check.mjs — 거기서 이 응답을 덮어쓴다).
  await ctx.route(/\/api\/v1\/(accounts|contacts|leads)(\?|$)/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], page: 1, pageSize: 50, total: 0 }) }),
  );
  // 영업기회(V3-FE)도 같은 이유로 빈 응답을 준다(화면 확인은 scripts/opportunity-check.mjs가 이 응답을 덮어쓴다).
  await ctx.route(/\/api\/v1\/opportunities(\?|$)/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], page: 1, pageSize: 50, total: 0 }) }),
  );
  // Task(V4)도 — 고객사·Lead·영업기회 상세의 `열린 Task` 패널이 목록을 조회한다. 빈 목록으로 답한다(Task 화면 확인은 task-check, 패널은 activity-check가 이 응답을 덮어쓴다).
  await ctx.route(/\/api\/v1\/tasks(\?|$)/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], page: 1, pageSize: 5, total: 0 }) }),
  );
  // 조회(lookups: 구성원·코드값)도 — 목록 필터(`담당자 ⌄`·`분류 ⌄`)가 화면을 열 때 부른다. 빈 선택지로 답한다.
  await ctx.route(/\/api\/v1\/lookups\//, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [] }) }));
  // 대시보드(V8-FE)도 — 셸 확인이 메뉴 경로를 모두 열 때 집계 4종을 조회한다. 빈 집계로 답한다(화면 확인은 scripts/dashboard-check.mjs가 이 응답을 덮어쓴다).
  await ctx.route(/\/api\/v1\/reports\/(pipeline-summary|close-performance|owner-performance|quotation-summary)(\?|$)/, (route) => {
    const key = new URL(route.request().url()).pathname.split('/').pop();
    const head = { asOf: '2026-12-09T05:05:00.000Z', definition: '빈 집계(점검용 대역)', periodFrom: null, periodTo: null };
    const bodies = {
      'pipeline-summary': { ...head, stages: [], totalCount: 0, totalAmounts: [] },
      'close-performance': { ...head, won: { count: 0, amounts: [] }, lost: { count: 0, amounts: [] }, successRate: null, lostReasons: [] },
      'owner-performance': { ...head, owners: [] },
      'quotation-summary': { ...head, statuses: [], totalCount: 0 },
    };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bodies[key]) });
  });
  // ERP 연동 요청(V7-FE)도 — 셸 확인이 메뉴 경로를 모두 열 때 `/admin/integrations`가 목록(cursor)을 조회한다. 빈 목록으로 답한다(화면 확인은 scripts/integration-check.mjs가 이 응답을 덮어쓴다).
  await ctx.route(/\/api\/v1\/integration\/requests\/summary(\?|$)/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ total: 0, byStatus: ['PENDING', 'PROCESSING', 'SUCCEEDED', 'RETRYABLE_FAILURE', 'ACTION_REQUIRED'].map((status) => ({ status, count: 0 })) }) }),
  );
  await ctx.route(/\/api\/v1\/integration\/requests(\?|$)/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], nextCursor: null }) }));

  // 시스템 관리(V9-FE)도 — 셸 확인이 메뉴 경로를 모두 열 때 관리 조회를 부른다. 빈 응답(기업 설정만 가상 한 건)으로 답한다(화면 확인은 scripts/admin-check.mjs가 이 응답을 덮어쓴다).
  await ctx.route(/\/api\/v1\/(admin\/(users|roles|company|code-sets)|audit-logs)(\?|$)/, (route) => {
    const p = new URL(route.request().url()).pathname;
    const body = p.endsWith('/admin/users')
      ? { items: [], page: 1, pageSize: 50, total: 0 }
      : p.endsWith('/audit-logs')
        ? { items: [], nextCursor: null }
        : p.endsWith('/admin/company')
          ? { id: COMPANY.id, name: COMPANY.name, baseCurrency: 'KRW', baseCurrencyMinorUnit: 0, timezone: 'Asia/Seoul', locale: 'ko-KR', settings: {}, version: 1, availableActions: [] }
          : { items: [] };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await ctx.route(/\/api\/v1\/pipeline-stages(\?|$)/,(route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [] }) }));
  await ctx.route(/\/api\/v1\/opportunities\/stage-summary(\?|$)/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ currency: 'KRW', items: [], total: 0 }) }),
  );
  await ctx.route('**/api/v1/auth/**', async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    state.calls.push(`${req.method()} ${p}`);
    if (p.endsWith('/auth/me')) {
      return route.fulfill(state.authenticated ? json(200, meFor(state.role)) : json(401, problem(401, 'UNAUTHENTICATED')));
    }
    if (p.endsWith('/auth/login')) {
      if (state.loginMode === 'bad') return route.fulfill(json(401, problem(401, 'UNAUTHENTICATED', '이메일 또는 비밀번호가 올바르지 않습니다.')));
      if (state.loginMode === 'lock') return route.fulfill(json(429, problem(429, 'ACCOUNT_LOCKED', '로그인 시도가 많아 잠시 잠겼습니다.'), { 'Retry-After': String(state.retryAfter) }));
      if (state.loginMode === 'ip') return route.fulfill(json(429, problem(429, 'RATE_LIMITED', '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.'), { 'Retry-After': String(state.retryAfter) }));
      state.authenticated = true;
      return route.fulfill(json(200, meFor(state.role, 'check-csrf-2')));
    }
    if (p.endsWith('/auth/logout')) {
      state.authenticated = false;
      return route.fulfill({ status: 204 });
    }
    return route.fulfill(json(404, problem(404, 'NOT_FOUND')));
  });
  return state;
}

export function problem(status, code, detail = null, extra = {}) {
  return { type: 'about:blank', title: 'T', status, code, detail, traceId: '4bf92f3577b34da6a3ce929d0e0e4736', errors: [], nextAction: null, related: [], ...extra };
}
export { json as jsonResponse };
