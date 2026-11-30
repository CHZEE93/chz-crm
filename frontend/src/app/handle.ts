/** 경로 handle — 상단바 제목과 화면 정의를 실어 나른다 */
import { useMatches } from 'react-router';
import type { ScreenDef } from './screens';

export interface RouteHandle {
  title: string;
  screen?: ScreenDef;
}

/** 가장 안쪽의 제목 있는 경로 handle */
export function useCurrentHandle(): RouteHandle | undefined {
  const matches = useMatches();
  for (let i = matches.length - 1; i >= 0; i--) {
    const h = matches[i]!.handle as RouteHandle | undefined;
    if (h?.title) return h;
  }
  return undefined;
}
