/** api-conventions §3.2 권한 표 읽기(FE-04 테스트 공용). 원천: ../docs/architecture/api-conventions.md */
import { readFileSync } from 'node:fs';
import type { RoleKey } from '../../src/auth/user';
import { API_DOC } from '../../scripts/contract-codes.mjs';

export const ROLES: readonly RoleKey[] = ['SALES_REP', 'SALES_MANAGER', 'ADMIN', 'INTEGRATION_OPERATOR'];

export interface PermissionRow {
  permissions: string[];
  /** 역할 → 칸 원문(`O`·`C`·`S`·`O + S`·빈칸) */
  cells: Record<RoleKey, string>;
}

export function parsePermissionTable(): PermissionRow[] {
  const md = readFileSync(API_DOC, 'utf8').replace(/\r\n/g, '\n');
  const start = md.indexOf('### 3.2 권한 목록과 기본 역할');
  if (start < 0) throw new Error('문서 §3.2 절을 찾지 못했습니다');
  const end = md.indexOf('\n## 4.', start);
  const rows: PermissionRow[] = [];
  for (const line of md.slice(start, end).split('\n')) {
    if (!line.startsWith('| ') || line.startsWith('| 권한') || line.startsWith('|---')) continue;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length !== 6) continue;
    const permissions = [...cells[0]!.matchAll(/[a-z][a-z_]*(?:\.[a-z_]+)+/g)].map((m) => m[0]);
    rows.push({ permissions, cells: { SALES_REP: cells[2]!, SALES_MANAGER: cells[3]!, ADMIN: cells[4]!, INTEGRATION_OPERATOR: cells[5]! } });
  }
  return rows;
}

/** 문서 칸 → `/auth/me` permissions[] 행(영업 담당자 "O + S"는 OWN·FULL + COMPANY·SUMMARY 두 행) */
export function grantsFor(role: RoleKey, rows = parsePermissionTable()) {
  const out: { permission: string; scope: 'OWN' | 'COMPANY'; accessLevel: 'FULL' | 'SUMMARY' }[] = [];
  for (const r of rows) {
    const cell = r.cells[role];
    for (const permission of r.permissions) {
      if (cell === 'O') out.push({ permission, scope: 'OWN', accessLevel: 'FULL' });
      else if (cell === 'C') out.push({ permission, scope: 'COMPANY', accessLevel: 'FULL' });
      else if (cell === 'S') out.push({ permission, scope: 'COMPANY', accessLevel: 'SUMMARY' });
      else if (cell === 'O + S') out.push({ permission, scope: 'OWN', accessLevel: 'FULL' }, { permission, scope: 'COMPANY', accessLevel: 'SUMMARY' });
      else if (cell !== '') throw new Error(`알 수 없는 칸: ${r.permissions[0]} ${role} "${cell}"`);
    }
  }
  return out;
}
