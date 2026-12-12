/** 시스템 관리 실제 화면(V9-FE) — 라우터가 `screens.ts`의 경로로 고른다(app/routes.tsx) */
import type { ComponentType } from 'react';
import { AuditLogPage } from './AuditLogPage';
import { CodesPage } from './CodesPage';
import { CompanyPage } from './CompanyPage';
import { UserListPage } from './UserListPage';

export const ADMIN_SCREENS: Readonly<Record<string, ComponentType>> = {
  'admin/users': UserListPage,
  'admin/company': CompanyPage,
  'admin/codes': CodesPage,
  'admin/audit-log': AuditLogPage,
};
