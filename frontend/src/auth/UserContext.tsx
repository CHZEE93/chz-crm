/**
 * 현재 사용자 주입 지점. 셸·메뉴·경로 가드는 이 컨텍스트의 권한 목록만 본다.
 * FE-03a: 고정 가짜 사용자를 넣는다. FE-04: `/auth/me` 결과를 넣고 세션 만료(401)를 처리한다.
 * setUser는 개발 전용 가짜 사용자 전환 장치(DevUserSwitch)만 쓴다.
 */
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { CurrentUser } from './user';

interface UserContextValue {
  user: CurrentUser;
  setUser: (u: CurrentUser) => void;
}

const UserContext = createContext<UserContextValue | null>(null);

export function UserProvider({ initialUser, children }: { initialUser: CurrentUser; children: ReactNode }) {
  const [user, setUser] = useState(initialUser);
  const value = useMemo(() => ({ user, setUser }), [user]);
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
