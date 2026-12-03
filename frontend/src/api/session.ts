/**
 * 세션 만료 신호 (screen-spec §10: 401 → 현재 화면 위에 로그인 모달, 입력 유지).
 *
 * 로그인 모달은 FE-04 소관이다. FE-03b는 신호만 낸다: API 클라이언트가 401을 받을 때마다
 * `notifySessionExpired`를 부르고, FE-04는 `onSessionExpired`로 구독해 모달을 띄운다.
 * 401 요청 자체는 그대로 실패(ApiError kind 'unauthenticated')로 끝난다 — 재로그인 뒤 다시 보낼지는 호출부가 정한다.
 */
import type { ApiError } from './problem';

export type SessionExpiredListener = (error: ApiError) => void;

const listeners = new Set<SessionExpiredListener>();

/** 구독. 반환 함수로 해제한다 */
export function onSessionExpired(listener: SessionExpiredListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifySessionExpired(error: ApiError): void {
  for (const l of [...listeners]) {
    try {
      l(error);
    } catch (e) {
      // 구독자 오류가 요청 처리를 깨뜨리지 않게 한다
      console.error('[session] 세션 만료 구독자 오류', e);
    }
  }
}
