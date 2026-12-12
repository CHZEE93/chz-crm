/**
 * 라우터 경로 등록 (React Router 8, data mode — createBrowserRouter/RouterProvider).
 *
 *  /            앱 셸(AppShell) — 내비·상단바는 화면이 바뀌어도 유지
 *    (경로 없음) ScreenFrame — 화면 단위 오류 경계(ScreenErrorBoundary): 화면 렌더링 오류·404·403을 셸 안에서 안내(브레드크럼 없이)
 *      SCREENS  ui-sitemap §4 경로 → 지금은 자리 표시 화면(ScreenPage). 상세 경로는 레코드 헤더 첫 줄(브레드크럼 + 이전·다음) + 자리 표시
 *      DEV      개발 전용 예시(/dev/list/…) — 셸 안. 운영 빌드에는 들어가지 않는다
 *      *        없는 경로 → '찾을 수 없습니다' (없는 대상·범위 밖과 같은 화면)
 *  /login       로그인 화면(FE-04, 셸 밖)
 * 셸 경로 전체는 RequireAuth(FE-04)가 감싼다 — 세션 확인·미인증 시 /login·`/auth/me` 값 공급·세션 만료 모달
 *  /dev/check   FE-02 확인 페이지 — 개발 전용(개발 서버, devtools 모드 빌드). 운영 빌드에는 들어가지 않는다
 *  /dev/list/…  FE-03c 목록 뷰 예시(셸 안) — 개발 전용, 같은 조건
 *  /dev/forms   FE-03e 폼·모달 예시(셸 안) — 개발 전용, 같은 조건
 */
import type { ReactNode } from 'react';
import {
  Navigate,
  Outlet,
  type Params,
  isRouteErrorResponse,
  useLocation,
  useParams,
  useRouteError,
  type RouteObject,
} from 'react-router';
import { isApiError } from '../api/problem';
import { LoginPage } from '../auth/LoginPage';
import { RequireAuth } from '../auth/RequireAuth';
import { useCurrentUser } from '../auth/UserContext';
import { canAny } from '../auth/user';
import {
  ApiErrorState,
  ForbiddenState,
  NotFoundState,
  PlaceholderScreen,
  RenderErrorState,
  SessionExpiredState,
} from '../pages/states';
import { SettingsScreen } from '../pages/SettingsScreen';
import { ProductDetailPage } from '../catalog/ProductDetailPage';
import { ProductListPage } from '../catalog/ProductListPage';
import { ACTIVITY_SCREENS } from '../activity';
import { ADMIN_SCREENS } from '../admin';
import { CUSTOMER_SCREENS } from '../customer';
import { LEAD_SCREENS } from '../lead';
import { OPPORTUNITY_SCREENS } from '../opportunity';
import { ApprovalInboxPage } from '../quotation-flow/ApprovalInboxPage';
import { QUOTATION_SCREENS } from '../quotation';
import { IntegrationListPage } from '../integration';
import { DashboardPage } from '../dashboard/DashboardPage';
import { TaskListPage } from '../task/TaskListPage';
import { AppShell } from '../shell/AppShell';
import { RecordHeader } from '../shell/RecordHeader';
import { listReturnHref, readListContext } from '../list/listContext';
import { useCurrentHandle, type RouteHandle } from './handle';
import { flattenMenu, visibleMenu } from './menu';
import { NOT_FOUND_TITLE, SCREENS, listPathFor, type ScreenDef } from './screens';

function ScreenPage() {
  const screen = useCurrentHandle()?.screen;
  const user = useCurrentUser();
  const params = useParams();
  if (!screen) throw new Error('화면 정의(handle.screen)가 없는 경로입니다.');
  if (!canAny(user, screen.perm)) {
    if (screen.redirectIfForbidden) {
      const first = flattenMenu(visibleMenu(user)).find((l) => l.to !== `/${screen.path}`);
      if (first) return <Navigate to={first.to} replace />;
    }
    return <ForbiddenState />;
  }
  const id = Object.entries(params).find(([k]) => k !== '*')?.[1];
  // 개인 환경설정은 FE-05에서 화면 테마만 둔 화면이다(다른 설정은 MVP 제외)
  if (screen.path === 'settings') return <SettingsScreen />;
  // 고객사·담당자(V1-FE): 자리 표시 대신 실제 화면. 아직 없는 화면은 아래 자리 표시
  // V5-FE 상품 카탈로그
  if (screen.path === 'products') return <ProductListPage />;
  if (screen.path === 'products/:id') return <ProductDetailPage />;
  // V8-FE 대시보드(집계 4종 조회)
  if (screen.path === 'dashboard') return <DashboardPage />;
  // V7-FE ERP 연동 요청(목록 뷰 + 서랍)
  if (screen.path === 'admin/integrations') return <IntegrationListPage />;
  // V4-FE-b Task 목록(서랍 상세)
  if (screen.path === 'tasks') return <TaskListPage />;
  // V6-FE-b 견적 승인함(목록 뷰 — 행을 열면 견적 화면)
  if (screen.path === 'quotes/approvals') return <ApprovalInboxPage />;
  // V3-FE 영업기회 · V2-FE Lead
  const Real = CUSTOMER_SCREENS[screen.path] ?? OPPORTUNITY_SCREENS[screen.path] ?? LEAD_SCREENS[screen.path] ?? ACTIVITY_SCREENS[screen.path] ?? QUOTATION_SCREENS[screen.path] ?? ADMIN_SCREENS[screen.path];
  if (Real) return <Real />;
  const placeholder = <PlaceholderScreen title={screen.title} detail={id ? `${screen.title} ${id} 화면은 이후 작업에서 만듭니다.` : undefined} />;
  if (!screen.crumbs) return placeholder;
  return (
    <DetailPlaceholder screen={screen} params={params} id={id}>
      {placeholder}
    </DetailPlaceholder>
  );
}

/**
 * 상세 경로의 자리 표시: 레코드 헤더 첫 줄(브레드크럼 + 이전·다음) + 화면 자리.
 * 목록에서 열었으면(기록 상태의 목록 맥락) 브레드크럼 목록 링크가 그 조건 + `#r=<id>`로 돌아간다.
 * 이전·다음은 목록 정의(조회)가 있는 화면만 연결된다(PHASE 3 화면이 useRecordNav로) — 자리 표시는 비활성.
 */
function DetailPlaceholder({ screen, params, id, children }: { screen: ScreenDef; params: Readonly<Params>; id?: string; children: ReactNode }) {
  const location = useLocation();
  const items = screen.crumbs!(params);
  const ctx = screen.listPath ? readListContext(location.state, screen.listPath) : null;
  const crumbs = ctx && id && items.length > 1 ? items.map((c, i) => (i === 0 ? { ...c, to: listReturnHref(ctx, id, c.to ?? '/') } : c)) : items;
  return (
    <div className="c-page">
      <RecordHeader crumbs={crumbs} recordNav={screen.recordNav} />
      {children}
    </div>
  );
}

/**
 * 화면 틀(오류 경계 자리). FE-03c부터 브레드크럼은 화면이 레코드 헤더(RecordHeader) 첫 줄에 직접 그린다 —
 * 레코드 이름·목록 맥락이 화면 데이터에 있기 때문이다. 권한 없음·오류 화면에는 없다(오류는 이 틀째 바뀐다).
 */
function ScreenFrame() {
  return <Outlet />;
}

function NotFoundPage() {
  const { pathname } = useLocation();
  return <NotFoundState listPath={listPathFor(pathname)} />;
}

/** 서버 오류 본문(api-conventions §6)의 traceId — 있으면 요청 참조로 보여 준다 */
function traceIdOf(data: unknown): string | undefined {
  if (data && typeof data === 'object' && 'traceId' in data && typeof data.traceId === 'string') return data.traceId;
  return undefined;
}

/**
 * 화면 단위 오류 경계: 셸은 그대로 두고 본문만 안내로 바꾼다.
 * loader·화면에서 API 클라이언트의 ApiError(api/problem.ts)를 그대로 던지면 여기서 처리한다(FE-03b):
 * 404·403 → 기존 화면, 401 → 세션 만료 안내(신호는 클라이언트가 이미 냄), 그 밖(500·409·412·네트워크…) → ApiErrorState.
 */
export function ScreenErrorBoundary() {
  const error = useRouteError();
  const { pathname } = useLocation();
  const screen = useCurrentHandle()?.screen;
  if (isApiError(error)) {
    const traceId = error.traceId ?? undefined;
    if (error.kind === 'notFound') return <NotFoundState listPath={listPathFor(pathname, screen)} traceId={traceId} />;
    if (error.kind === 'forbidden') return <ForbiddenState traceId={traceId} />;
    if (error.kind === 'unauthenticated') return <SessionExpiredState traceId={traceId} />;
    return <ApiErrorState error={error} />;
  }
  if (isRouteErrorResponse(error)) {
    const traceId = traceIdOf(error.data);
    if (error.status === 404) return <NotFoundState listPath={listPathFor(pathname, screen)} traceId={traceId} />;
    if (error.status === 403) return <ForbiddenState traceId={traceId} />;
    return <RenderErrorState traceId={traceId} />;
  }
  return <RenderErrorState />;
}

/** 셸 자체가 깨졌을 때(마지막 방어선) — 셸 없이 안내만 */
function RootErrorBoundary() {
  return (
    <main className="p-body">
      <RenderErrorState />
    </main>
  );
}

function screenRoute(s: ScreenDef): RouteObject {
  const handle: RouteHandle = { title: s.title, screen: s };
  return s.path === '' ? { index: true, Component: ScreenPage, handle } : { path: s.path, Component: ScreenPage, handle };
}

/**
 * 개발 전용 경로. 조건식을 이 자리에 그대로 둬야 운영 빌드에서 상수로 접혀 dynamic import째 빠진다
 * (scripts/check-dev-only.mjs가 dist에 확인 페이지가 없는지 검사).
 */
export const DEV_ROUTES: RouteObject[] =
  import.meta.env.DEV || import.meta.env.MODE === 'devtools'
    ? [
        {
          path: '/dev/check',
          handle: { title: 'FE-02 확인 페이지' } satisfies RouteHandle,
          lazy: async () => ({ Component: (await import('../check/CheckPage')).CheckPage }),
          // 처음 이 경로로 열 때 lazy 모듈을 받는 동안 그릴 것(없으면 React Router가 경고를 낸다)
          HydrateFallback: () => null,
        },
      ]
    : [];

/** 개발 전용 경로 중 셸 안에 두는 것(FE-03c 목록 뷰 예시). 같은 조건식 — 운영 빌드에서 빠진다 */
export const DEV_SHELL_ROUTES: RouteObject[] =
  import.meta.env.DEV || import.meta.env.MODE === 'devtools'
    ? [
        {
          path: 'dev/list/*',
          handle: { title: '목록 뷰 예시 (개발 전용)' } satisfies RouteHandle,
          lazy: async () => ({ Component: (await import('../dev/list/DevListApp')).DevListApp }),
          HydrateFallback: () => null,
        },
        {
          path: 'dev/quotation-flow',
          handle: { title: '견적 전이 예시 (개발 전용)' } satisfies RouteHandle,
          lazy: async () => ({ Component: (await import('../dev/quotation/DevQuotationFlowApp')).DevQuotationFlowApp }),
          HydrateFallback: () => null,
        },
        {
          path: 'dev/forms',
          handle: { title: '폼·모달 예시 (개발 전용)' } satisfies RouteHandle,
          lazy: async () => ({ Component: (await import('../dev/forms/DevFormsApp')).DevFormsApp }),
          HydrateFallback: () => null,
        },
        {
          path: 'dev/accept',
          handle: { title: '견적 수락 예시 (개발 전용)' } satisfies RouteHandle,
          lazy: async () => ({ Component: (await import('../dev/quotation-accept/DevAcceptApp')).DevAcceptApp }),
          HydrateFallback: () => null,
        },
      ]
    : [];

export interface BuildRoutesOptions {
  /**
   * 인증 게이트(RequireAuth) 포함 여부. 기본 true — 앱은 항상 게이트 아래에서 돈다.
   * false는 UserProvider를 직접 씌우는 화면 테스트·개발 예시 하네스 전용이다(main.tsx는 넘기지 않는다).
   */
  auth?: boolean;
}

export function buildRoutes(
  devRoutes: RouteObject[] = DEV_ROUTES,
  devShellRoutes: RouteObject[] = DEV_SHELL_ROUTES,
  { auth = true }: BuildRoutesOptions = {},
): RouteObject[] {
  const shell: RouteObject = {
    path: '/',
    Component: AppShell,
    ErrorBoundary: RootErrorBoundary,
    children: [
      {
        Component: ScreenFrame,
        ErrorBoundary: ScreenErrorBoundary,
        children: [...SCREENS.map(screenRoute), ...devShellRoutes, { path: '*', Component: NotFoundPage, handle: { title: NOT_FOUND_TITLE } }],
      },
    ],
  };
  return [
    auth ? { Component: RequireAuth, ErrorBoundary: RootErrorBoundary, children: [shell] } : shell,
    { path: '/login', Component: LoginPage, ErrorBoundary: RootErrorBoundary, handle: { title: '로그인' } satisfies RouteHandle },
    ...devRoutes,
  ];
}
