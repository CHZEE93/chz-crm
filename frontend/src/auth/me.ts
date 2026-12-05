/**
 * `/auth/me`·로그인 응답 → 화면용 세션 (FE-04, api-conventions §9). 생성 타입은 api/generated(MeOut).
 * 비밀번호는 로그인 요청 본문에만 있고 이 모듈 밖에 남기지 않는다(상태·로그·오류 보고에 넣지 않음).
 */
import { api, setCsrfToken } from '../api';
import type { MeOut } from '../api/generated';
import type { CompanySettings, CurrentUser, PermissionGrant, Stage } from './user';

export interface AuthSession {
  user: CurrentUser;
  settings: CompanySettings;
  stages: readonly Stage[];
  csrfToken: string;
  /** 오프라인 개발 세션(서버 없음, 가짜 사용자)만 true — 이때만 화면 사용자 전환이 허용된다 */
  offline?: true;
}

/** 아바타 글자: 한글 이름은 성을 뺀 뒤 두 글자, 그 밖은 앞 두 글자 */
export function initialsOf(displayName: string): string {
  const name = displayName.trim();
  if (!name) return '?';
  const chars = [...name];
  if (/^[가-힣]+$/.test(name)) return chars.length >= 3 ? chars.slice(1, 3).join('') : chars.slice(-2).join('');
  return chars.slice(0, 2).join('').toUpperCase();
}

export function sessionFromMe(me: MeOut): AuthSession {
  const grants: PermissionGrant[] = me.permissions.map((p) => ({ permission: p.permission, scope: p.scope, accessLevel: p.accessLevel }));
  // 메뉴·화면을 여는 권한은 FULL 행이 있는 것만(SUMMARY뿐이면 목록 화면 없음 — ui-sitemap §2.3)
  const full = [...new Set(grants.filter((g) => g.accessLevel === 'FULL').map((g) => g.permission))];
  return {
    user: {
      id: me.user.id,
      name: me.user.displayName,
      initials: initialsOf(me.user.displayName),
      email: me.user.email,
      companyName: me.company.name,
      roles: [...me.roles],
      permissions: full,
      grants,
    },
    settings: {
      baseCurrency: me.companySettings.baseCurrency,
      currencyMinorUnit: me.companySettings.currencyMinorUnit,
      timezone: me.companySettings.timezone,
      locale: me.companySettings.locale,
    },
    stages: [...me.stages].sort((a, b) => a.sortOrder - b.sortOrder).map((s) => ({ ...s })),
    csrfToken: me.csrfToken,
  };
}

/** 세션을 받으면 CSRF 토큰을 API 클라이언트에 건다(상태 변경 요청의 `X-CSRF-Token`) */
function adopt(me: MeOut): AuthSession {
  const s = sessionFromMe(me);
  setCsrfToken(s.csrfToken);
  return s;
}

export async function fetchMe(signal?: AbortSignal): Promise<AuthSession> {
  const res = await api.get<MeOut>('/auth/me', { signal });
  return adopt(res.data);
}

export async function postLogin(email: string, password: string): Promise<AuthSession> {
  const res = await api.post<MeOut>('/auth/login', { email, password });
  return adopt(res.data);
}

/** 서버 세션 종료. 실패해도(만료·네트워크) 호출부가 화면 상태는 정리한다 */
export async function postLogout(): Promise<void> {
  try {
    await api.post('/auth/logout', undefined);
  } finally {
    setCsrfToken(null);
  }
}
