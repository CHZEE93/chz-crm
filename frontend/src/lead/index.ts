/** Lead 실제 화면(V2-FE) — 라우터가 `screens.ts`의 경로로 고른다(app/routes.tsx) */
import type { ComponentType } from 'react';
import { LeadDetailPage } from './LeadDetailPage';
import { LeadListPage } from './LeadListPage';

export const LEAD_SCREENS: Readonly<Record<string, ComponentType>> = {
  leads: LeadListPage,
  'leads/:id': LeadDetailPage,
};
