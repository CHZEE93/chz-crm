/**
 * 현재 사용자 주입 지점. 셸·메뉴·경로 가드는 이 컨텍스트의 권한 목록만 본다.
 * FE-04: 운영 경로에서는 AuthProvider(`/auth/me`)가 이 값을 채운다. 개발 모드에서만 `setUser`로 가짜 사용자를 바꿀 수 있다
 * (DevUserSwitch — 운영 빌드에는 호출부가 없다).
 * 회사 설정(`useCompanySettings`)·단계 목록(`useStages`)도 `/auth/me`에서 온다. 테스트·가짜 사용자 하네스는 생략할 수 있다.
 */
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { CompanySettings, CurrentUser, Stage } from './user';

interface UserContextValue {
  user: CurrentUser;
  setUser: (u: CurrentUser) => void;
  settings: CompanySettings | null;
  stages: readonly Stage[];
}

const UserContext = createContext<UserContextValue | null>(null);

const NO_STAGES: readonly Stage[] = [];

export function UserProvider({
  initialUser,
  settings = null,
  stages = NO_STAGES,
  children,
}: {
  initialUser: CurrentUser;
  settings?: CompanySettings | null;
  stages?: readonly Stage[];
  children: ReactNode;
}) {
  const [user, setUser] = useState(initialUser);
  // `/auth/me`를 다시 받아 값이 바뀌면(재로그인 등) 그 값이 이긴다. 렌더 중 맞추는 방식(React 문서의 파생 상태 규칙)
  const [seen, setSeen] = useState(initialUser);
  if (seen !== initialUser) {
    setSeen(initialUser);
    setUser(initialUser);
  }
  const value = useMemo(() => ({ user, setUser, settings, stages }), [user, settings, stages]);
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
