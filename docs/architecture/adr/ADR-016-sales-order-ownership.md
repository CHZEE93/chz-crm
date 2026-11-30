# ADR-016: 판매주문(Sales Order)은 ERP 소유, CRM은 수락 시 요청 발행

- 상태: **Accepted · 2026-11-30 (오너 결정 반영)** · 제안 2026-11-29 · 오너 결정 D-7

## 맥락
- [사실] master-prompt §6: 공식 수주는 ERP 소유 방향 우선 검토, CRM은 수락 견적 기반 수주 생성 요청 발행. CRM 내 구매·생산·원가 중복 구현 금지.
- `[DE D6]`: 수락 트랜잭션에서 Won + `SalesOrderRequested` 영속 요청 원자 저장, 응답 실패가 수락/Won을 되돌리지 않음. `[DE F2]` Won 금액(수락 공급가액)은 ERP 공식 주문 금액과 별개.

## 결정
- CRM에는 Sales Order 엔터티를 두지 않는다. `integration_request(SALES_ORDER)`와 외부 주문 참조(`external_order_ref`, `external_ref` SALES_ORDER)만 보관.
- 수락 시 자동 요청 생성(별도 버튼 없음), 수락 버전당 1건, 실패 시 같은 요청 재시도·재개.
- CRM 실적(Won 금액)과 ERP 매출은 별개 지표로 정의.
- 수락 후 정정·주문 취소는 운영 예외로 MVP 밖(`crm.sales_order.request_cancelled`는 확장).

## 대안
- CRM이 수주를 생성하고 ERP로 전달: 공식 주문 소유가 이원화, ERP의 여신·재고 확인 이전에 "주문"이 생김.

## 결과
- (+) 소유권 명확, ERP 독립 설계 가능.
- (−) ERP 없는 MVP에서는 Mock 주문만 존재 → 화면에 "모의 주문" 표시 `[DE mvp-scope]`.

## v0.3 변경
- 수주 요청의 전달 경로는 `integration_request` 하나(Outbox에 `crm.sales_order.requested`를 넣지 않음, V-16). `event_id`는 생성 시 고정.
- 수락 기록은 실제 수락 시각(사용자 입력)과 서버 기록 시각을 모두 저장. 기회 `closed_at`·기간 집계는 서버 기록 시각.
