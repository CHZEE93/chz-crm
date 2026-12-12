/**
 * 사용자 등록·이름 수정·역할 변경 모달 (V9-FE, screen-spec §9.6 `등록·수정 모달`).
 *
 *   create  POST(새 멱등 키). 이메일*·표시명*·초기 비밀번호*(12자 이상)·역할*. 중복 이메일은 409 EMAIL_ALREADY_REGISTERED →
 *           이메일 칸 아래 서버 문구(모달은 그대로, 입력 유지). 비밀번호는 보낼 때 폼 값에서 즉시 비운다.
 *   rename  PATCH(If-Match). 표시명만 — 상태·역할은 PATCH로 바꾸지 않는다.
 *   roles   PUT(전체 교체). 성공하면 대상 사용자의 세션이 폐기된다 — 모달 안내에 알린다.
 *
 * 비밀번호: `type=password` · `autocomplete=new-password`, 콘솔·URL·저장소에 남기지 않는다.
 */
import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useRef } from 'react';
import type { ApiClient } from '../api/client';
import type { RoleCode } from '../api/generated';
import { FieldShell, ModalForm, TextField, useAppForm, useField } from '../forms';
import type { FocusTarget } from '../ui/focus';
import { ErrorContent } from '../ui/states';
import { MIN_PASSWORD_LENGTH, ROLES_RESOURCE, listRoles, prepareAssignRoles, prepareCreateUser, prepareRenameUser, roleName, type AdminUser, type AdminUserDetail, type RoleChoice } from './users';

export function useRoleChoices(api: ApiClient) {
  return useQuery<RoleChoice[]>({ queryKey: [ROLES_RESOURCE, 'choices'], queryFn: ({ signal }) => listRoles(api, signal), staleTime: 5 * 60_000 });
}

/** 역할 선택(체크 묶음) — 고정 4종은 서버 `/admin/roles`에서 받는다. 조회 실패 시 오류 + 다시 시도 */
function RolePicker({ api, name, disabled }: { api: ApiClient; name: string; disabled?: boolean }) {
  const q = useRoleChoices(api);
  const f = useField({ name, label: '역할', required: true, disabled });
  const value = (f.value as RoleCode[] | undefined) ?? [];
  const toggle = (code: RoleCode, on: boolean) => f.onChange(on ? [...value.filter((c) => c !== code), code] : value.filter((c) => c !== code));
  return (
    <FieldShell id={f.id} label="역할" required hint="한 가지 이상 선택해주세요." hintId={f.hintId} error={f.error} errId={f.errId} name={name} group>
      <div role="group" aria-labelledby={`${f.id}-label`} aria-describedby={f.describedBy} data-region="role-picker" data-state={q.isError ? 'error' : q.isPending ? 'loading' : undefined}>
        {q.isPending && <span className="p-hint">역할 목록을 불러오고 있습니다…</span>}
        {q.isError && <ErrorContent error={q.error} title="역할 목록을 불러오지 못했습니다." onRetry={() => void q.refetch()} />}
        {q.data?.map((r) => (
          <label key={r.code} className="c-cbx" data-role={r.code}>
            <input type="checkbox" checked={value.includes(r.code)} disabled={disabled} onChange={(e) => toggle(r.code, e.target.checked)} />
            <span>{r.name}</span>
          </label>
        ))}
      </div>
    </FieldShell>
  );
}

interface CommonProps {
  api: ApiClient;
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  /** 저장 성공 — 호출부가 토스트·재조회·모달 닫기 */
  onSaved: (saved: AdminUserDetail) => void;
}

// ---------------------------------------------------------------- 등록

interface CreateValues {
  email: string;
  displayName: string;
  password: string;
  roles: RoleCode[];
}

export function UserCreateModal({ api, onClose, returnFocus, onSaved }: CommonProps) {
  const clearPassword = useRef<() => void>(() => {});
  const form = useAppForm<CreateValues, AdminUserDetail>({
    defaultValues: { email: '', displayName: '', password: '', roles: [] },
    prepare: (v) => {
      const sub = prepareCreateUser(api, { email: v.email.trim(), displayName: v.displayName.trim(), password: v.password, roles: v.roles });
      // 본문은 Submission에 고정됐다 — 폼에 남은 비밀번호는 제출 즉시 비운다(오류가 나도 다시 입력받는다)
      clearPassword.current();
      return sub;
    },
    onSuccess: (res) => onSaved(res.data),
    fieldForCode: { EMAIL_ALREADY_REGISTERED: 'email' },
  });
  useLayoutEffect(() => {
    clearPassword.current = () => form.methods.setValue('password', '', { shouldDirty: false });
  });
  return (
    <ModalForm form={form} title="사용자를 등록합니다." submitLabel="등록" pendingLabel="등록 중…" onClose={onClose} returnFocus={returnFocus}>
      <TextField name="email" label="이메일" required type="email" inputMode="email" maxLength={254} autoFocus hint="로그인에 쓰는 주소입니다. 등록 후에는 바꿀 수 없습니다." />
      <TextField name="displayName" label="표시명" required maxLength={100} />
      <TextField
        name="password"
        label="초기 비밀번호"
        required
        type="password"
        autoComplete="new-password"
        maxLength={128}
        hint={`${MIN_PASSWORD_LENGTH}자 이상. 사용자에게 직접 전달해주세요. 화면과 기록에 남지 않습니다.`}
        validate={(v) => (typeof v === 'string' && v.length < MIN_PASSWORD_LENGTH ? `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.` : null)}
      />
      <RolePicker api={api} name="roles" />
    </ModalForm>
  );
}

// ---------------------------------------------------------------- 이름 수정

export function UserRenameModal({ api, user, reload, onClose, returnFocus, onSaved }: CommonProps & { user: AdminUser; reload: () => Promise<AdminUser | undefined> }) {
  const latest = useRef<AdminUser>(user);
  const form = useAppForm<{ displayName: string }, AdminUserDetail>({
    defaultValues: { displayName: user.displayName },
    prepare: (v) => prepareRenameUser(api, latest.current, v.displayName.trim()),
    onSuccess: (res) => onSaved(res.data),
    onReload: async () => {
      const fresh = await reload();
      if (fresh) latest.current = fresh;
    },
  });
  return (
    <ModalForm form={form} title="사용자 이름을 수정합니다." submitLabel="저장" pendingLabel="저장 중…" onClose={onClose} returnFocus={returnFocus} blockedReason={!form.dirty ? '변경한 내용이 없습니다.' : null}>
      <TextField name="displayName" label="표시명" required maxLength={100} autoFocus />
    </ModalForm>
  );
}

// ---------------------------------------------------------------- 역할 변경

export function UserRolesModal({ api, user, reload, onClose, returnFocus, onSaved }: CommonProps & { user: AdminUser; reload: () => Promise<AdminUser | undefined> }) {
  const latest = useRef<AdminUser>(user);
  const choices = useRoleChoices(api);
  const form = useAppForm<{ roles: RoleCode[] }, AdminUserDetail>({
    defaultValues: { roles: [...user.roles] },
    prepare: (v) => prepareAssignRoles(api, latest.current, v.roles),
    onSuccess: (res) => onSaved(res.data),
    onReload: async () => {
      const fresh = await reload();
      if (fresh) latest.current = fresh;
    },
  });
  const current = user.roles.map((c) => roleName(c, choices.data)).join(', ');
  const same = [...(form.methods.watch('roles') ?? [])].sort().join() === [...user.roles].sort().join();
  return (
    <ModalForm
      form={form}
      title={`'${user.displayName}'의 역할을 변경합니다.`}
      icon
      submitLabel="역할 변경"
      pendingLabel="변경 중…"
      onClose={onClose}
      returnFocus={returnFocus}
      blockedReason={same ? '변경한 내용이 없습니다.' : null}
      intro={
        <>
          <span className="p-hint" data-slot="roles-session-notice">
            역할을 바꾸면 이 사용자의 로그인 세션이 모두 종료되어 다시 로그인해야 합니다.
          </span>
          <span className="p-hint">현재 역할: {current || '없음'}</span>
        </>
      }
    >
      <RolePicker api={api} name="roles" />
    </ModalForm>
  );
}
