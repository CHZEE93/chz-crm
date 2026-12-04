/** 고객사·담당자 실제 화면(V1-FE) — 라우터가 `screens.ts`의 경로로 고른다(app/routes.tsx) */
import type { ComponentType } from 'react';
import { AccountDetailPage } from './AccountDetailPage';
import { AccountListPage, ContactListPage } from './ListPages';
import { ContactDetailPage } from './ContactDetailPage';

export const CUSTOMER_SCREENS: Readonly<Record<string, ComponentType>> = {
  accounts: AccountListPage,
  'accounts/:id': AccountDetailPage,
  contacts: ContactListPage,
  'contacts/:id': ContactDetailPage,
};

export { ApiProvider, useApi } from './api';
