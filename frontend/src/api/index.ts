/** API 공통 진입점 (FE-03b). 생성 타입은 './generated'. */
export * from './client';
export * from './problem';
export * from './list';
export * from './decimal';
export * from './calculate';
export * from './errorCatalog';
export * from './query';
export * from './session';

import { createApiClient } from './client';

let csrfToken: string | null = null;

/** CSRF 토큰 설정 — FE-04가 `/auth/me`·로그인 응답으로 부른다(로그아웃 시 null) */
export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

/** 앱 전역 클라이언트 */
export const api = createApiClient({ getCsrfToken: () => csrfToken });
