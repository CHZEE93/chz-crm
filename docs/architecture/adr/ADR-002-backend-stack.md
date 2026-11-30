# ADR-002: 백엔드 스택 — Python + FastAPI + SQLAlchemy 2(동기) + Alembic + Pydantic

- 상태: **Accepted · 2026-11-30 (오너 결정 반영)** · 제안 2026-11-29 · 오너 결정 D-2
- v1.0.2 · 2026-11-30 · F-01 기술 사실 확인 반영 — 버전 고정표, 패키지 관리 도구 uv 확정. 아래 "v1.0.2" 절.
- [미확인] 아래 평가표의 프레임워크 특성은 기억 기반이며 공식 문서로 재확인하지 않았다. 버전은 F-01에서 고정했다(아래 "v1.0.2").

## 맥락
- [사실] master-prompt §7 후보: Python, FastAPI, SQLAlchemy, Alembic. 평가 기준: 목적, 생산성, 학습 효과, ERP·MES·WMS 확장성, 유지보수성.
- 핵심 요구: 정확한 십진 연산, 상태 머신·트랜잭션 정합성, 명시적 계층, OpenAPI 계약, 테스트 용이성.

## 평가

| 기준 | FastAPI + SQLAlchemy | Django + DRF | NestJS (TS) | Spring Boot (Java/Kotlin) |
|---|---|---|---|---|
| 목적 적합(업무 앱) | 좋음 (조립 필요) | 매우 좋음 (인증·관리자·ORM 내장) | 좋음 | 매우 좋음 |
| 생산성(MVP) | 중상 — 인증·권한·관리 화면 직접 구현 | 상 | 중상 | 중 |
| 학습 효과(구조 이해) | **상** — 계층·트랜잭션·Unit of Work를 명시적으로 다룸 | 중 — 관례가 많이 숨김 | 상 | 상(러닝 커브 큼) |
| 확장성(ERP 등) | 상 — 모듈·Port 구조를 자유롭게 설계 | 중상 — 앱 단위 구조, Active Record 결합 | 상 | 상 |
| 십진 연산 | Python `Decimal` 표준 | 동일 | JS는 별도 라이브러리 필요 | `BigDecimal` |
| 계약(OpenAPI) | 자동 생성(Pydantic) | 추가 패키지 | 데코레이터 기반 | springdoc 등 |
| 프론트와 언어 통일 | × | × | ○ | × |

## 결정
**FastAPI + SQLAlchemy 2.x(ORM, 동기 세션) + Alembic + Pydantic v2**, Python 패키지 관리는 착수 시 결정(uv/poetry 등) → F-01에서 **uv**로 결정(아래 "v1.0.2").
- **동기 SQLAlchemy** 사용 (Backend C-8 동의): FastAPI 동기 엔드포인트(스레드풀)로 MVP 부하에 충분, async의 관계 로딩 함정·학습 비용 회피.
- 인증·권한·감사 등 Django가 주는 기능은 shared 모듈로 직접 구현 — 범위가 작고 설계 학습 가치가 있음.

## 대안과 기각 이유
- **Django(+DRF)**: 가장 강력한 대안. 생산성은 더 높을 수 있으나 ORM이 모델에 비즈니스 로직을 모으는 경향, 명시적 Unit of Work·Port 구조를 세우기 덜 자연스러움. **오너가 MVP 속도를 최우선하면 Django가 합리적** — 쟁점으로 남김.
- **NestJS**: 프론트와 언어 통일 장점. 그러나 십진 연산을 라이브러리에 의존, 후보 목록 밖.
- **Spring Boot**: ERP급 시스템에 검증됨. 러닝 커브·보일러플레이트가 MVP·학습 목적에 과함.

## 결과
- (+) 명시적 구조, 정확한 Decimal, OpenAPI 자동 계약.
- (−) 인증·관리 기능 직접 구현 비용(PHASE 2 Foundation 작업 증가).
- (−) 프론트(TS)와 언어 이원화 → OpenAPI 타입 생성으로 완화.

## v1.0
- 오너 승인(D-2). Django 대안 쟁점은 종결. 버전 고정은 F-01 첫 작업.

## v1.0.2 (2026-11-30, F-01 기술 사실 확인 반영)

[사실] F-01 고정 버전(확인일 2026-11-30, 출처: tech-facts-verification.md §2 (8362723), 잠금 파일 `backend/uv.lock`):

| 구성 | 고정 버전 |
|---|---|
| Python | 3.14 (이미지 `python:3.14-slim`, 실측 3.14.10) |
| PostgreSQL | 18.7 (이미지 `postgres:18.7`) |
| FastAPI | 0.165.0 |
| SQLAlchemy | 2.1.9 (동기 세션, 위 결정 유지) |
| psycopg (+binary) | 3.3.9 (`postgresql+psycopg` 드라이버) |
| Alembic | 1.20.1 |
| Pydantic | 2.14.4 |
| 패키지 관리 | **uv 0.13.10** — 해시가 든 단일 잠금 파일로 로컬·이미지·CI 설치를 같게(`uv sync --frozen`) |

- 최신(Python 3.15, PostgreSQL 19) 대신 고른 근거: 확인일 기준 3.15는 출시 7주, PostgreSQL 19.0은 출시 11일로 바이너리 휠·운영 안정성 확인 전이고, 3.14·18은 지원 기간(각 2030-10, 2030-11)이 충분하며 필요한 기능(`uuid.uuid7()`, `uuidv7()`)을 이미 갖췄다.
- 그 밖의 잠금 버전(Starlette, Uvicorn, pydantic-settings, pytest, ruff, mypy 등)은 확인서 §2 표를 따른다.
