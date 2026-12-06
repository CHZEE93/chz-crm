/** 견적 실제 화면(V6-FE-a) — 라우터가 `screens.ts`의 경로로 고른다(app/routes.tsx) */
import type { ComponentType } from 'react';
import { QuotationDetailPage } from './QuotationDetailPage';
import { QuotationListPage } from './QuotationListPage';

export const QUOTATION_SCREENS: Readonly<Record<string, ComponentType>> = {
  quotes: QuotationListPage,
  'quotes/:lineageId': QuotationDetailPage,
};
