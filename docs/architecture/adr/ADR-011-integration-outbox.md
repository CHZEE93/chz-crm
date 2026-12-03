# ADR-011: ERP 연동 — 수주 요청 큐 + Outbox + DB 폴링 Worker(단일) + Mock Adapter

- 상태: **Accepted · 2026-11-30 (오너 결정 반영)** · 제안 2026-11-29 (v0.3 개정: 전달 경로 단일화, 스냅샷/매핑 분리, 점유 만료 복구, 재시도 3회, Worker 단일 인스턴스)
- v1.0.2 · 2026-11-30 · F-01 기술 사실 확인 반영 — Outbox 처리 순서를 rules §9와 같게 수정, 리더 잠금 세션 수명 확인·상실 시 10초 쿨다운. 근거: tech-facts-verification.md §3.1·§3.6 (8362723), F-01 구현 be72aac.

## 맥락
- [사실] master-prompt §6: REST 또는 이벤트, Mock Adapter 또는 영속 연동 요청 기록, 이벤트 ID·중복 방지·재시도·처리 상태·오류 추적. §7 불필요한 분산 복잡도 회피.
- `[DE D6, 인수 기준 D/E]`: 수락·Won·요청 원자 저장, 상태 Pending→Processing→Succeeded/RetryableFailure/ActionRequired, 응답 유실 시 같은 키 조회, 수락 스냅샷·금액 유지하고 수정 가능한 최신 매핑만 재확인, 자동 재시도 3회 권장.
- Backend V-16~V-19: 이중 전달 경로, 불변 스냅샷과 매핑 수정의 모순, PROCESSING 고착, 다중 Worker 순서 문제.

## 결정
- **수주 요청**: `integration_request`가 유일한 전달 큐이자 업무 상태. 상업 스냅샷(불변·해시) + 전달 시점에 조회하는 매핑. `event_id` 고정. 시도 이력 `integration_attempt`(사용한 매핑 포함).
- **알림성 이벤트**(`crm.customer.*`, `crm.quotation.accepted`): `outbox_event`. `crm.sales_order.requested`는 넣지 않는다.
- 둘 다 업무 변경과 같은 트랜잭션에서 기록.
- **Worker는 MVP에서 단일 인스턴스**(Compose 서비스 1개). Outbox는 **같은 aggregate 안은 `aggregate_version` 순, aggregate 사이는 `(occurred_at, id)` 순**으로 처리해 aggregate 순서를 보장한다(v1.0.2: UUIDv7 단조성은 프로세스 간 보장되지 않으므로 `id` 순을 처리 순서로 쓰지 않는다 — tech-facts-verification.md §3.1 (8362723), transaction-and-consistency-rules §9). 점유는 `FOR UPDATE SKIP LOCKED` + `claim_expires_at` — 점유가 만료되면 RETRYABLE_FAILURE로 회수하고 다음 시도는 `lookup`부터. 다중 Worker·aggregate별 순서 보장은 실 ERP 연결 시.
- 자동 재시도 최초 실패 후 3회(오너 결정 B-3), 소진 시 ACTION_REQUIRED. 수동 재시도는 연동 운영자.
- P0 매핑 등록·정정 API + 같은 요청 재시도(integration-contract §5.3).
- 전달: `ErpPort.deliver` / `ErpPort.lookup`. MVP 구현체 `MockErpAdapter`(키당 모의 주문 1건, 응답 유실·N회 실패·미매핑·단위·금액 불일치·거부·Worker 중단 시나리오).
- 보장: at-least-once + 수신 측 `idempotencyKey` 멱등, 충돌 판정은 상업 스냅샷 해시로만.
- 메시지 브로커·Celery·Redis 미도입.

## 대안
- 수주 요청도 Outbox로: ACTION_REQUIRED·재개 같은 업무 상태를 표현하기 어렵고 이중 상태가 생김.
- 커밋 후 직접 HTTP 호출: 유실·중복.
- Kafka/RabbitMQ: MVP에 과함.
- API 프로세스 내 백그라운드 스레드: 재시작·다중 인스턴스에서 위험.

## 결과
- (+) 원자성, 조치 필요·재개 흐름 추적, 실 ERP로 Adapter만 교체.
- (−) Worker 단일 인스턴스는 가용성 제약(중단 시 전달 지연) — MVP 허용 [가정]. 폴링 지연 수 초.
- 상세 계약: integration-contract.md.

## v1.0 변경 (Backend 3차 T-4)
- Worker 단일 인스턴스를 **DB advisory lock(리더 잠금)으로 강제**한다. 잠금을 쥔 인스턴스만 폴링하고, 나머지는 대기 후 재시도. 리더 잠금은 풀 밖 전용 커넥션으로 — F-01에서 확인됨 [사실]: 세션 수준 advisory lock은 커밋·롤백으로 풀리지 않고 풀 반환 뒤에도 남는다(tech-facts-verification.md §3.6 (8362723)). 매 폴링 전 `pg_locks`로 보유를 확인하고, **리더 잠금을 잃으면 쿨다운(기본 10초) 뒤 재시도**한다(v1.0.2, be72aac 구현과 일치). 상세: transaction-and-consistency-rules §9.
