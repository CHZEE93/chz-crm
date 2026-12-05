/**
 * 현재 사용자 주입 지점. 셸·메뉴·경로 가드는 이 컨텍스트의 권한 목록만 본다.
 * FE-04: 운영 경로에서는 AuthProvider(`/auth/me`)가 이 값을 채운다. 화면 사용자는 실제 세션과 항상 같아야 하므로
 * 실제 세션 아래(RequireAuth가 `allowSwitch={false}`)에서는 `setUser`가 null이다. 서버 없는 개발 맥락(오프라인 개발 세션·/dev 예시·화면 테스트 하네스)에서만
 * 함수가 주어진다(DevUserSwitch — 운영 빌드에는 호출부가 없다).
 * 회사 설정(`useCompanySettings`)·단계 목록(`useStages`)도 `/auth/me`에서 온다. 테스트·가짜 사용자 하네스는 생략할 수 있다.
 */
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { CompanySettings, CurrentUser, Stage } from './user';

interface UserContextValue {
  user: CurrentUser;
  /** null이면 화면 사용자를 바꿀 수 없다(실제 세션) */
  setUser: ((u: CurrentUser) => void) | null;
  settings: CompanySettings | null;
  stages: readonly Stage[];
}

const UserContext = createContext<UserContextValue | null>(null);

const NO_STAGES: readonly Stage[] = [];

export function UserProvider({
  initialUser,
  settings = null,
  stages = NO_STAGES,
  allowSwitch = true,
  children,
}: {
  initialUser: CurrentUser;
  settings?: CompanySettings | null;
  stages?: readonly Stage[];
  /** 기본 true(하네스). 실제 세션 경로(RequireAuth)는 오프라인 개발 세션일 때만 true */
  allowSwitch?: boolean;
  children: ReactNode;
}) {
  const [user, setUserState] = useState(initialUser);
  // `/auth/me`를 다시 받아 값이 바뀌면(재로그인 등) 그 값이 이긴다. 렌더 중 맞추는 방식(React 문서의 파생 상태 규칙)
  const [seen, setSeen] = useState(initialUser);
  if (seen !== initialUser) {
    setSeen(initialUser);
    setUserState(initialUser);
  }
  const value = useMemo(
    () => ({ user, setUser: allowSwitch ? setUserState : null, settings, stages }),
    [user, allowSwitch, settings, stages],
  );
  return <UserContext.Provider value={value}>{children}</UserContext.Provider>;
}

export function useUserContext(): UserContextValue {
  const ctx = useContext(UserContext);
  if (!ctx) throw new Error('UserProvider 밖에서 사용자 정보를 읽었습니다.');
  return ctx;
}

export function useCurrentUser(): CurrentUser {
  return useUserContext().user;
}

/** 기업 설정 요약(`/auth/me`). 가짜 사용자 하네스에서는 null */
export function useCompanySettings(): CompanySettings | null {
  return useUserContext().settings;
}

/** 파이프라인 단계 목록(`/auth/me`, sortOrder 순). 가짜 사용자 하네스에서는 빈 목록 */
export function useStages(): readonly Stage[] {
  return useUserContext().stages;
}
