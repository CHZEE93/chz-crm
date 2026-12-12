/**
 * 사용자·역할 (V9-FE, screen-spec §9.6) — FE-03c 목록 뷰. `/admin/users`, 영역 이름 `user-list`(목록) · `user-detail`(서랍).
 * 조건(상태·역할·검색어·정렬·페이지)은 URL이 원천이다. 행을 누르면 목록 조건 옆 `?user=<id>` 서랍(Task 목록과 같은 방식).
 * 서랍 푸터의 행위는 서버 단건 `availableActions`로 그린다(목록 항목에는 없다): 이름 수정 · 역할 변경 · 비활성 · 재활성.
 * `enabled:false`(자기 자신·마지막 관리자)는 버튼 단계에서 비활성 + 사유. 삭제는 없다 — 비활성만.
 * 주 버튼 `＋ 사용자 등록`은 `admin.user.manage`가 있을 때만(화면 권한과 같다).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { describeError } from '../api/errorCatalog';
import { isApiErrorOf } from '../api/problem';
import { detailQuery, refetchAfterVersionConflict } from '../api/query';
import { useCompanySettings } from '../auth/UserContext';
import { useApi } from '../customer/api';
import { HeaderActions, resolveActions, type ActionSpec } from '../detail/actions';
import { Drawer } from '../detail/Drawer';
import { HeaderError } from '../detail/parts';
import { ConfirmDialog, useModalFlow } from '../forms';
import { DataGrid, type GridColumn } from '../list/DataGrid';
import { DropFilter, FilterBar, ListHead, Pager, RefreshButton, SearchInput, SegmentFilter } from '../list/ListParts';
import { useListView } from '../list/useListView';
import { ForbiddenState } from '../pages/states';
import { focusableIn } from '../ui/focus';
import { ErrorContent, LiveAnnouncer, LoadingBox } from '../ui/states';
import { useToast } from '../ui/toast';
import { useSettleFocus } from '../ui/useSettleFocus';
import { DASH, formatInstant } from './format';
import { UserCreateModal, UserRenameModal, UserRolesModal, useRoleChoices } from './UserForm';
import { ROLE_FILTER_OPTIONS, STATUS_LABEL, STATUS_OPTIONS, USER_LIST_PATH, USER_RESOURCE, prepareSetUserActive, roleName, userList, type AdminUser, type AdminUserDetail, type RoleChoice } from './users';

const TEXTS = { loadingText: '사용자를 불러오는 중입니다.', emptyTitle: '등록된 사용자가 없습니다.', noResultsTitle: '조건에 맞는 사용자가 없습니다.' };

export function userColumns(o: { timezone?: string; roles?: readonly RoleChoice[] }): GridColumn<AdminUser>[] {
  return [
    { id: 'displayName', header: '표시명', sortable: true, cell: (u, ctx) => ctx.link(u.displayName) },
    { id: 'email', header: '이메일', sortable: true, cell: (u) => u.email },
    { id: 'roles', header: '역할', hideSm: true, cell: (u) => (u.roles.length ? u.roles.map((c) => roleName(c, o.roles)).join(', ') : DASH) },
    { id: 'status', header: '상태', cell: (u) => <span className={`p-chip ${u.status === 'ACTIVE' ? 'success' : 'gray'}`}>{STATUS_LABEL[u.status]}</span> },
    { id: 'lastLoginAt', header: '마지막 로그인', hideSm: true, cell: (u) => formatInstant(u.lastLoginAt, o.timezone) },
  ];
}

export function UserListPage() {
  const api = useApi();
  const v = useListView(userList, api, TEXTS);
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const timezone = useCompanySettings()?.timezone;
  const roles = useRoleChoices(api);
  const flow = useModalFlow<'create'>();
  const [sp] = useSearchParams();
  const openId = sp.get('user');

  const withUser = (id: string) => {
    const s = new URLSearchParams(v.search);
    s.set('user', id);
    return `?${s.toString()}`;
  };
  const closeDrawer = () => {
    const s = new URLSearchParams(v.search);
    s.delete('user');
    const t = s.toString();
    void navigate({ pathname: USER_LIST_PATH, search: t ? `?${t}` : '' }, { replace: true });
  };

  const columns = userColumns({ timezone, roles: roles.data });
  return (
    <div className="c-page c-fill">
      <section className="p-card c-gridcard" aria-labelledby="pgTitle">
        <ListHead
          title="사용자"
          titleId="pgTitle"
          count={v.total}
          busy={v.status === 'refetching'}
          primary={
            <button className="p-btn primary" type="button" onClick={() => flow.open('create')} data-action="new-user" data-focus-key="new-user">
              ＋ 사용자 등록
            </button>
          }
        />
        <FilterBar>
          <SearchInput value={v.state.q} onCommit={v.setQ} label="사용자 검색" placeholder="표시명 또는 이메일로 검색" />
          <SegmentFilter name="status" label="상태" options={STATUS_OPTIONS} value={v.state.filters.status} onChange={(x) => v.setFilter('status', x)} />
          <DropFilter name="role" label="역할" options={ROLE_FILTER_OPTIONS} value={v.state.filters.role} onChange={(x) => v.setFilter('role', x)} />
          <span className="c-spacer" />
          <RefreshButton onRefresh={v.refresh} />
        </FilterBar>
        <DataGrid
          region="user-list"
          labelledBy="pgTitle"
          describedBy="pagerText"
          columns={columns}
          rows={v.items}
          getRowId={userList.getId}
          rowTarget={(row) => ({ to: `${USER_LIST_PATH}${withUser(row.id)}` })}
          onRowOpen={v.onRowOpen}
          sort={v.state.sort}
          onSortChange={v.setSort}
          status={v.status}
          error={v.error}
          selectedId={openId ?? v.selectedId}
          containerRef={v.containerRef}
          views={{
            loadingText: TEXTS.loadingText,
            empty: { title: TEXTS.emptyTitle, hint: '상단의 사용자 등록 버튼으로 등록해보세요.' },
            noResults: { title: TEXTS.noResultsTitle, onReset: v.reset },
            onRetry: v.refresh,
          }}
        />
        <Pager total={v.total} page={v.state.page} pageSize={v.pageSize} onPage={v.setPage} textId="pagerText" />
        <LiveAnnouncer text={v.announce} />
      </section>
      {openId && <UserDrawer key={openId} id={openId} roles={roles.data} timezone={timezone} onClose={closeDrawer} />}
      {flow.key === 'create' && (
        <UserCreateModal
          api={api}
          returnFocus={flow.returnFocus}
          onClose={flow.close}
          onSaved={(saved) => {
            void qc.invalidateQueries({ queryKey: [USER_RESOURCE] });
            flow.close();
            toast(`'${saved.displayName}' 사용자를 등록했습니다.`);
            void navigate({ pathname: USER_LIST_PATH, search: withUser(saved.id) });
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 서랍

const SPECS: readonly ActionSpec[] = [
  { action: 'update', label: '이름 수정', placement: 'secondary' },
  { action: 'assign-roles', label: '역할 변경', placement: 'secondary' },
  { action: 'deactivate', label: '비활성', placement: 'secondary', danger: true },
  { action: 'reactivate', label: '재활성', placement: 'primary' },
];

type Flow = 'rename' | 'roles' | 'toggle';

/** 행위 뒤 초점: 푸터에 남은 활성 행위, 없으면 서랍 제목 */
function drawerNextTarget(): HTMLElement | null {
  const footer = document.querySelector<HTMLElement>('.c-drawer-f');
  const action = footer ? focusableIn(footer).find((el) => el.getAttribute('aria-disabled') !== 'true') : undefined;
  if (action) return action;
  const title = document.querySelector<HTMLElement>('.c-drawer-h h2');
  title?.setAttribute('tabindex', '-1');
  return title;
}

function UserDrawer({ id, roles, timezone, onClose }: { id: string; roles?: readonly RoleChoice[]; timezone?: string; onClose: () => void }) {
  const api = useApi();
  const q = useQuery({ ...detailQuery<AdminUserDetail>(api, USER_RESOURCE, id) });
  const u = q.data?.data;
  if (!u) {
    if (isApiErrorOf(q.error, 'forbidden')) {
      return (
        <Drawer title="사용자" onClose={onClose} region="user-detail">
          <ForbiddenState traceId={describeError(q.error).traceId ?? undefined} />
        </Drawer>
      );
    }
    const notFound = isApiErrorOf(q.error, 'notFound');
    return (
      <Drawer title="사용자" onClose={onClose} region="user-detail">
        {q.isError ? (
          notFound ? (
            <div className="p-empty" data-state="error" role="alert">
              <b>사용자를 찾을 수 없습니다.</b>
              <span>삭제되었거나 접근할 수 없습니다.{describeError(q.error).traceId ? ` (요청 참조 ${describeError(q.error).traceId})` : ''}</span>
            </div>
          ) : (
            <ErrorContent error={q.error} title="사용자를 불러오지 못했습니다." onRetry={() => void q.refetch()} />
          )
        ) : (
          <LoadingBox text="사용자를 불러오고 있습니다…" />
        )}
      </Drawer>
    );
  }
  return <Loaded u={u} roles={roles} timezone={timezone} onClose={onClose} />;
}

function Loaded({ u, roles, timezone, onClose }: { u: AdminUserDetail; roles?: readonly RoleChoice[]; timezone?: string; onClose: () => void }) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const flow = useModalFlow<Flow>();
  const settle = useSettleFocus({ open: flow.key !== null, version: u.version, find: drawerNextTarget });
  const [busy, setBusy] = useState(false);
  const [toggleError, setToggleError] = useState<unknown>(null);
  const [headerError, setHeaderError] = useState<unknown>(null);

  // 이미 그 상태라 의미 없는 전환(활성 사용자의 재활성 등)은 서버가 INVALID_STATE_TRANSITION으로 비활성 표기한다 — 버튼으로 그리지 않는다
  const actions = resolveActions(
    SPECS,
    u.availableActions.filter((a) => !(a.enabled === false && a.reasonCode === 'INVALID_STATE_TRANSITION')),
  );
  const refresh = () => qc.invalidateQueries({ queryKey: [USER_RESOURCE] });
  const refetchDetail = async () => (await qc.fetchQuery({ ...detailQuery<AdminUserDetail>(api, USER_RESOURCE, u.id), staleTime: 0 })).data;

  const toggle = async () => {
    const next = u.status !== 'ACTIVE';
    setBusy(true);
    setToggleError(null);
    try {
      await prepareSetUserActive(api, u, next).send();
      await refresh();
      settle();
      flow.closeSettled();
      toast(next ? `'${u.displayName}' 사용자를 활성으로 바꿨습니다.` : `'${u.displayName}' 사용자를 비활성으로 바꿨습니다.`);
    } catch (e) {
      if (isApiErrorOf(e, 'versionConflict')) {
        setToggleError(e);
      } else {
        // 마지막 관리자·자기 자신(409)·권한 등은 창을 내리고 서랍에 같은 문구로 알린다
        flow.close();
        setHeaderError(e);
        void refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const reloadAfterConflict = async () => {
    await refetchAfterVersionConflict<AdminUserDetail>(qc, toggleError, USER_RESOURCE, u.id);
    setToggleError(null);
  };

  const saved = (msg: string) => {
    void refresh();
    flow.close();
    toast(msg);
  };
  const active = u.status === 'ACTIVE';
  return (
    <>
      <Drawer
        title={u.displayName}
        region="user-detail"
        onClose={onClose}
        status={<span className={`p-chip ${active ? 'success' : 'gray'}`}>{STATUS_LABEL[u.status]}</span>}
        footer={
          <HeaderActions
            actions={actions}
            onAction={(a) => {
              setHeaderError(null);
              flow.open(a.action === 'update' ? 'rename' : a.action === 'assign-roles' ? 'roles' : 'toggle');
            }}
          />
        }
      >
        {headerError !== null && <HeaderError error={headerError} region="user-detail" onAction={() => { setHeaderError(null); void refresh(); }} onDismiss={() => setHeaderError(null)} />}
        <dl className="c-kv c-narrow">
          <dt>이메일</dt>
          <dd data-slot="email">{u.email}</dd>
          <dt>역할</dt>
          <dd data-slot="roles">{u.roles.length ? u.roles.map((c) => roleName(c, roles)).join(', ') : DASH}</dd>
          <dt>마지막 로그인</dt>
          <dd data-slot="last-login">{formatInstant(u.lastLoginAt, timezone)}</dd>
          <dt>등록일</dt>
          <dd data-slot="created">{formatInstant(u.createdAt, timezone)}</dd>
          {u.deactivatedAt && (
            <>
              <dt>비활성 일시</dt>
              <dd data-slot="deactivated">{formatInstant(u.deactivatedAt, timezone)}</dd>
            </>
          )}
        </dl>
      </Drawer>
      {flow.key === 'rename' && (
        <UserRenameModal
          api={api}
          user={u}
          reload={async () => {
            await qc.invalidateQueries({ queryKey: [USER_RESOURCE, 'list'] });
            return refetchDetail();
          }}
          onClose={flow.close}
          returnFocus={flow.returnFocus}
          onSaved={(s) => saved(`'${s.displayName}' 사용자를 수정했습니다.`)}
        />
      )}
      {flow.key === 'roles' && (
        <UserRolesModal
          api={api}
          user={u}
          reload={async () => {
            await qc.invalidateQueries({ queryKey: [USER_RESOURCE, 'list'] });
            return refetchDetail();
          }}
          onClose={flow.close}
          returnFocus={flow.returnFocus}
          onSaved={(s) => saved(`'${s.displayName}' 사용자의 역할을 바꿨습니다. 해당 사용자는 다시 로그인해야 합니다.`)}
        />
      )}
      {flow.key === 'toggle' && (
        <ConfirmDialog
          title={active ? `'${u.displayName}' 사용자를 비활성으로 바꿉니다.` : `'${u.displayName}' 사용자를 활성으로 바꿉니다.`}
          icon={active}
          body={active ? '비활성으로 바꾸면 이 사용자는 즉시 로그아웃되고 다시 로그인할 수 없습니다. 언제든 다시 활성으로 바꿀 수 있습니다.' : '활성으로 바꾸면 이 사용자가 다시 로그인할 수 있습니다.'}
          confirmLabel={active ? '비활성으로 바꾸기' : '활성으로 바꾸기'}
          pendingLabel="처리 중…"
          busy={busy}
          error={toggleError}
          onReload={() => void reloadAfterConflict()}
          onConfirm={() => void toggle()}
          onCancel={() => {
            setToggleError(null);
            flow.close();
          }}
          returnFocus={flow.returnFocus}
          actions={{ confirm: 'toggle-confirm', cancel: 'toggle-cancel' }}
        />
      )}
    </>
  );
}
