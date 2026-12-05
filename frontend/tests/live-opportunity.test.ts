/**
 * 실제 백엔드 — 영업기회 목록·Kanban·상세·단계 이동·실패·재개·이관 (V3-FE). **초안 — 건너뜀(`describe.skip`)**.
 * 이 단위는 Backend 구현이 진행 중인 계약 커밋(71d648d)에서 만들어 실서버 대조를 하지 않았다. Backend 최종 HEAD 알림 뒤 코디네이터가 별도 작업으로 연다:
 * `describe.skip` → `describe.skipIf(...)`로 바꾸고 환경 변수가 없으면 건너뛰게 한다(수동 실행은 live-customer-rep.test.ts와 같은 방식).
 *
 *   CRM_LIVE_API=… CRM_LIVE_MANAGER_EMAIL=… CRM_LIVE_REP_EMAIL=… CRM_LIVE_USER_PASSWORD=… npx vitest run tests/live-opportunity.test.ts
 *
 * 대조할 것(계약 71d648d 기준):
 *  1. GET /pipeline-stages — 인증만, 정렬 순(`sortOrder`), 진행 3 + 성공 + 실패, `isActive`
 *  2. GET /opportunities — 필터 status·stageId·ownerUserId·q, 정렬 허용값(허용 밖은 400 INVALID_SORT), Page 형태, 영업 담당자는 자기 소유만
 *  3. GET /opportunities/stage-summary — 목록과 같은 필터·같은 범위, 건수 합 = 목록 total, 기회 없는 활성 단계도 0으로
 *  4. 등록 201 + Location + ETag(If-Match 없음), 금액 Money 문자열(자릿수 초과 422 필드 경로 `expectedAmount.amount`), 보관 고객 409 ACCOUNT_ARCHIVED, 다른 고객의 담당자 409 CONTACT_NOT_IN_ACCOUNT
 *  5. PATCH If-Match 필수(428/412), 종결된 기회는 409 INVALID_STATE_TRANSITION
 *  6. change-stage: 역행 사유 필수(422 REASON_REQUIRED, 필드 `reason`), 성공·실패 단계 지정은 422 INVALID_CHOICE, 이력 한 줄 추가
 *  7. lose: `LOSS_REASON` 코드값 id, requiresNote 사유는 메모 필수(NOTE_REQUIRED, 필드 `note`), withdrawQuotation 없이 200
 *  8. reopen: 영업 관리자만(영업 담당자는 availableActions에 없음·403), 직전 단계가 활성이면 그 단계로, 비활성이면 targetStageId 필수(REQUIRED)
 *  9. transfer: 영업 관리자 200 + 새 소유자, 비활성 사용자 409 INACTIVE_ASSIGNEE, 종결 기회도 가능
 * 10. GET /opportunities/{id}/stage-history — 시각 오름차순, 전이 종류(ADVANCE·REGRESS·LOSE·REOPEN·TRANSFER), 조회만으로는 이력이 생기지 않는다
 * 11. 고객 보관 시 ACCOUNT_HAS_OPEN_WORK의 related[] = 영업기회 링크(/opportunities/:id)
 */
import { describe, it } from 'vitest';

describe.skip('실제 백엔드 — 영업기회 (V3-FE 초안, 실서버 대조 미실행)', () => {
  it('단계 목록·목록 필터·정렬·단계 요약(건수 합 = total)', () => {});
  it('등록·수정: Money 문자열, 409/412/428', () => {});
  it('단계 이동: 역행 사유·성공/실패 지정 거부·이력', () => {});
  it('실패 처리: LOSS_REASON·메모 필수 / 재개: 영업 관리자·직전 단계·targetStageId', () => {});
  it('이관: 영업 관리자·INACTIVE_ASSIGNEE', () => {});
});
