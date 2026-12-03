/**
 * 세션 부트스트랩·로그인·로그아웃·세션 만료 상태 (FE-04, api-conventions §9, screen-spec §10).
 *
 *  - 앱 시작: `GET /auth/me` → 사용자·기업·권한·기업 설정·단계 목록·CSRF 토큰. 401이면 미인증(→ /login), 그 밖의 실패는 오류 상태(다시 시도).
 *  - 세션 만료: 인증된 상태에서 API 클라이언트가 401 신호(api/session.ts)를 내면 `expired`가 켜지고 현재 화면 위에 로그인 모달
 *    (SessionExpiredModal)이 뜬다. 화면·입력은 그대로 둔다. 실패한 원 요청은 자동 재전송하지 않는다(변경 요청 자동 재시도 금지).
 *  - 다시 로그인해 **같은 사용자**면 화면을 그대로 이어 간다. **다른 사용자**면 이전 사용자의 캐시를 비우고 홈으로 보낸다(호출부가 `userChanged`로).
 *  - 로그아웃: 서버 세션 종료 요청(실패해도 계속) → CSRF 토큰·TanStack Query 캐시·사용자 상태 정리 → 미인증(→ /login).
 */
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isApiError, onSessionExpired, setCsrfToken } from '../api';
import { fetchMe, postLogin, postLogout, type AuthSession } from './me';

/**
 * 개발 전용: `VITE_CRM_FAKE_AUTH=1 npm run dev`이면 `/auth/me` 대신 가짜 사용자로 시작한다(백엔드 없이 /dev 예시 열기).
 * 조건식을 이 자리에 그대로 둬야 운영 빌드에서 상수로 접혀 devOffline(가짜 사용자 데이터)째 빠진다.
 */
const OFFLINE_DEV = (import.meta.env.DEV || import.meta.env.MODE === 'devtools') && import.meta.env.VITE_CRM_FAKE_AUTH === '1';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'error';

export interface AuthContextValue {
  status: AuthStatus;
  session: AuthSession | null;
  /** 세션이 끝나 로그인 모달이 떠야 하는 상태(인증됐던 화면 위) */
  expired: boolean;
  /** 부트스트랩 실패 원인(status === 'error') */
  error: unknown;
  /** 사용자가 직접 로그아웃했다 — 다음 로그인에서 이전 화면으로 돌려보내지 않는다(다른 사람이 로그인할 수 있다) */
  loggedOut: boolean;
  /** 실패하면 ApiError를 던진다(401 자격 증명 오류·429·네트워크 …). 비밀번호는 보관하지 않는다 */
  login: (email: string, password: string) => Promise<{ userChanged: boolean; session: AuthSession }>;
  logout: () => Promise<void>;
  /** 부트스트랩 다시 시도 */
  retry: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [session, setSession] = useState<AuthSession | null>(null);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [loggedOut, setLoggedOut] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const statusRef = useRef(status);
  const sessionRef = useRef(session);
  useEffect(() => {
    statusRef.current = status;
    sessionRef.current = session;
  });

  // 부트스트랩
  useEffect(() => {
    const ctl = new AbortController();
    void (async () => {
      try {
        const s = OFFLINE_DEV ? (await import('./devOffline')).offlineSession() : await fetchMe(ctl.signal);
        if (ctl.signal.aborted) return;
        setSession(s);
        setStatus('authenticated');
      } catch (e) {
        if (ctl.signal.aborted) return;
        if (isApiError(e) && e.kind === 'unauthenticated') {
          setStatus('unauthenticated');
        } else {
          setError(e);
          setStatus('error');
        }
      }
    })();
    return () => ctl.abort();
  }, [attempt]);

  // 세션 만료 신호: 인증됐던 화면에서만 모달을 띄운다(부트스트랩·로그인 화면의 401은 해당 화면이 처리)
  useEffect(
    () =>
      onSessionExpired(() => {
        if (statusRef.current === 'authenticated') setExpired(true);
      }),
    [],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const s = await postLogin(email, password);
      const prev = sessionRef.current;
      const userChanged = !!prev && prev.user.id !== s.user.id;
      if (userChanged) await qc.cancelQueries();
      if (userChanged) qc.clear(); // 다른 사용자의 데이터가 남지 않게
      setSession(s);
      setStatus('authenticated');
      setExpired(false);
      setError(null);
      setLoggedOut(false);
      return { userChanged, session: s };
    },
    [qc],
  );

  const logout = useCallback(async () => {
    try {
      await postLogout();
    } catch {
      // 이미 만료됐거나 연결이 안 돼도 이 브라우저의 상태는 정리한다(서버 세션은 유휴·절대 만료로 끝난다)
    }
    setCsrfToken(null);
    await qc.cancelQueries();
    qc.clear();
    setSession(null);
    setExpired(false);
    setLoggedOut(true);
    setStatus('unauthenticated');
  }, [qc]);

  const retry = useCallback(() => {
    setStatus('loading');
    setError(null);
    setAttempt((n) => n + 1);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ status, session, expired, error, loggedOut, login, logout, retry }),
    [status, session, expired, error, loggedOut, login, logout, retry],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** AuthProvider가 없는 하네스(화면 테스트·개발 예시)에서는 null — 셸의 로그아웃 버튼이 비활성이 된다 */
export function useAuthOptional(): AuthContextValue | null {
  return useContext(AuthContext);
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('AuthProvider 밖에서 인증 상태를 읽었습니다.');
  return ctx;
}
