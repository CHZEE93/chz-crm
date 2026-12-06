/**
 * 화면이 쓰는 "지금" — 테스트·점검 스크립트가 시각을 고정해 주입한다(현재 날짜에 의존하지 않게).
 * 서버가 계산해 주는 값(`effectiveStatus` 등)은 이것으로 다시 판단하지 않는다. 이 시각은 `유효기간 경과` 같은 **사전 안내**에만 쓴다.
 */
import { createContext, useContext } from 'react';

export const NowContext = createContext<() => Date>(() => new Date());

export function useNow(): Date {
  return useContext(NowContext)();
}
