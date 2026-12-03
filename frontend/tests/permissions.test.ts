/**
 * FE-04 권한 문자열 동기화 — api-conventions §3.2 표(PM 확정, 서버 시드 F-05와 같은 원천)와 어긋나면 실패한다.
 *  - 화면의 확정 목록(PERMISSION_CATALOG) = 문서 표의 권한 열 (OpenAPI의 permission은 열거형이 아니라 일반 문자열이라 문서가 기준)
 *  - 메뉴·경로가 쓰는 권한(PERM)은 모두 그 목록 안에 있다
 *  - 가짜 사용자(개발 전용 하네스)의 권한 = 문서 역할 열과 맞다: 가진 것은 문서가 FULL로 준 것, 문서가 FULL로 준 메뉴 권한은 빠지지 않음
 * 원천 파일은 ../docs/architecture/api-conventions.md (scripts/ci.sh가 프론트 이미지에 같은 상대 경로로 넣는다).
 */
import { describe, expect, it } from 'vitest';
import { PERMISSION_CATALOG } from '../src/auth/permissionCatalog';
import { FAKE_USERS } from '../src/auth/fakeUsers';
import { PERM, type RoleKey } from '../src/auth/user';
import { ROLES, parsePermissionTable } from './helpers/permissionTable';

const rows = parsePermissionTable();
const docPermissions = rows.flatMap((r) => r.permissions);
/** 문서가 이 역할에게 FULL(자기 소유 O·기업 전체 C)로 주는지. `S`(요약)만이면 false */
const grantsFull = (role: RoleKey, permission: string) => {
  const row = rows.find((r) => r.permissions.includes(permission));
  return !!row && /[OC]/.test(row.cells[role]);
};
const grantsAny = (role: RoleKey, permission: string) => {
  const row = rows.find((r) => r.permissions.includes(permission));
  return !!row && row.cells[role] !== '';
};

describe('권한 문자열 ↔ api-conventions §3.2', () => {
  it('문서 표를 읽었다(권한 54개 안팎, 중복 없음)', () => {
    expect(docPermissions.length).toBeGreaterThan(40);
    expect(new Set(docPermissions).size).toBe(docPermissions.length);
  });

  it('확정 목록(PERMISSION_CATALOG) = 문서 표의 권한 열', () => {
    expect([...PERMISSION_CATALOG].sort()).toEqual([...docPermissions].sort());
  });

  it('메뉴·경로가 쓰는 권한(PERM)은 모두 확정 목록에 있다', () => {
    const known = new Set<string>(PERMISSION_CATALOG);
    const unknown = Object.entries(PERM).filter(([, v]) => !known.has(v));
    expect(unknown, '문서에 없는 권한 문자열').toEqual([]);
  });

  it('가짜 사용자(개발 하네스)가 가진 권한은 문서가 그 역할에 FULL로 준 것뿐이다', () => {
    for (const role of ROLES) {
      const wrong = FAKE_USERS[role].permissions.filter((p) => !grantsFull(role, p));
      expect(wrong, `${role}이 가진 문서에 없는/요약뿐인 권한`).toEqual([]);
    }
  });

  it('문서가 FULL로 주는 메뉴 권한(PERM)은 가짜 사용자에서 빠지지 않는다', () => {
    for (const role of ROLES) {
      const missing = Object.values(PERM).filter((p) => grantsFull(role, p) && !FAKE_USERS[role].permissions.includes(p));
      expect(missing, `${role}에 빠진 메뉴 권한`).toEqual([]);
    }
  });

  it('상품 조회(catalog.read)는 모든 역할에 있다 — 연동 운영자 포함(읽기 전용 메뉴, PM 결정)', () => {
    for (const role of ROLES) {
      expect(grantsAny(role, 'catalog.read'), role).toBe(true);
      expect(FAKE_USERS[role].permissions, role).toContain(PERM.catalogRead);
    }
  });

  it('연동 운영자의 고객·담당자 조회는 요약(S)뿐 → 목록 메뉴를 열지 않는다', () => {
    expect(rows.find((r) => r.permissions.includes('account.read'))!.cells.INTEGRATION_OPERATOR).toBe('S');
    expect(FAKE_USERS.INTEGRATION_OPERATOR.permissions).not.toContain('account.read');
  });
});
