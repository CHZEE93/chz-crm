/**
 * 오프라인 개발 세션 — **개발 전용**. 백엔드 없이 `npm run dev`로 `/dev/…` 예시 화면을 열 때(FE-03c~e README 방식)
 * `/auth/me` 대신 가짜 사용자(fakeUsers.ts)로 세션을 만든다. 켜는 법: `VITE_CRM_FAKE_AUTH=1 npm run dev`.
 * AuthProvider가 `import.meta.env.DEV || MODE === 'devtools'`일 때만 동적 import한다 — 운영 빌드에서는 상수로 접혀 이 파일째 빠진다
 * (scripts/check-dev-only.mjs가 '오프라인 개발 세션' 문구와 가짜 사용자 데이터가 dist에 없는지 확인).
 */
import type { AuthSession } from './me';
import { DEFAULT_FAKE_ROLE, FAKE_USERS } from './fakeUsers';

export function offlineSession(): AuthSession {
  return {
    user: FAKE_USERS[DEFAULT_FAKE_ROLE],
    settings: { baseCurrency: 'KRW', currencyMinorUnit: 0, timezone: 'Asia/Seoul', locale: 'ko-KR' },
    stages: [],
    offline: true,
    csrfToken: 'offline-dev-session', // 오프라인 개발 세션 — 서버가 없으니 값은 의미 없다
  };
}
