/** 영업기회 실제 화면(V3-FE) — 라우터가 `screens.ts`의 경로로 고른다(app/routes.tsx) */
import type { ComponentType } from 'react';
import { OpportunityDetailPage } from './OpportunityDetailPage';
import { OpportunityListPage } from './OpportunityListPage';

export const OPPORTUNITY_SCREENS: Readonly<Record<string, ComponentType>> = {
  opportunities: OpportunityListPage,
  'opportunities/:id': OpportunityDetailPage,
};
