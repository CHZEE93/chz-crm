/**
 * 실제 백엔드 — 조회(lookups)·소유자 이관·분류·담당자 비활성화/재활성 (V1-FE-b). **초안 — 건너뜀(`describe.skip`)**.
 * 이 단위는 Backend 구현이 진행 중인 커밋(e87e3b9)에서 만들어 실서버 대조를 하지 않았다. Backend 최종 HEAD 알림 뒤 코디네이터가 별도 작업으로 연다:
 * `describe.skip` → `describe.skipIf(...)`로 바꾸고 환경 변수가 없으면 건너뛰게 한다(수동 실행은 live-customer-rep.test.ts와 같은 방식).
 *
 *   CRM_LIVE_API=… CRM_LIVE_MANAGER_EMAIL=… CRM_LIVE_REP_EMAIL=… CRM_LIVE_USER_PASSWORD=… npx vitest run tests/live-customer-lookups.test.ts
 *
 * 대조할 것(계약 379156b/e87e3b9 기준):
 *  1. GET /lookups/assignable-members — 로그인만 하면 4개 역할 모두 읽는다(lookup.read 없음), `{items:[{userId, displayName, roles:[{code,name}]}]}`
 *  2. GET /lookups/code-sets/ACCOUNT_CLASS/values — `{id, code, label, sortOrder, requiresNote}`, 없는 코드셋은 404
 *  3. 등록의 ownerUserId·classificationCode(코드값 id) / PATCH classificationCode(null 허용) / 목록 classificationCode 필터
 *  4. 이관: 영업 관리자 transfer → 200 + 새 소유자·version 증가, 비활성 사용자는 409 INACTIVE_ASSIGNEE, 영업 담당자는 availableActions에 transfer가 없다
 *  5. 담당자 deactivate/reactivate: 사유 없음 422 REASON_REQUIRED, If-Match 필수, 비활성 담당자 PATCH는 409 INVALID_STATE_TRANSITION,
 *     대표 담당자 비활성화 시 고객의 primaryContact 해제(고객 version 증가), 보관 고객 아래는 409 ACCOUNT_ARCHIVED
 *  6. 이관 뒤 접근 수준 SUMMARY 전환(영업 담당자가 다른 담당자에게 넘긴 뒤 단건 조회)
 */
import { describe, it } from 'vitest';

describe.skip('실제 백엔드 — 조회·이관·분류·담당자 비활성화 (V1-FE-b 초안, 실서버 대조 미실행)', () => {
  it('조회 두 종: 로그인만으로 200, 없는 코드셋 404', () => {});
  it('분류·소유자 지정 등록, 분류 필터', () => {});
  it('이관: 영업 관리자 200 / 비활성 사용자 409 INACTIVE_ASSIGNEE', () => {});
  it('담당자 비활성화·재활성: 사유 필수·If-Match·대표 담당자 해제', () => {});
});
