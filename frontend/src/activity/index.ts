/** 활동 실제 화면(V4-FE-a) — 라우터가 `screens.ts`의 경로로 고른다(app/routes.tsx). 상세 화면의 `활동` 탭은 `ActivityTab`을 가져다 쓴다 */
import type { ComponentType } from 'react';
import { ActivityListPage } from './ActivityListPage';

export const ACTIVITY_SCREENS: Readonly<Record<string, ComponentType>> = {
  activities: ActivityListPage,
};

export { ActivityTab } from './ActivityTab';
