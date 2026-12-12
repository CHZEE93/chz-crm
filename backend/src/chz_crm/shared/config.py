"""설정. 환경 변수로만 받는다 (architecture §7, 12-factor). `.env` 파일을 읽지 않는다.

모든 변수는 `CRM_` 접두사를 쓴다. 예시는 저장소 루트의 `.env.example`.
"""

from __future__ import annotations

import hashlib
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import URL


def _advisory_key(name: str) -> int:
    """고정 이름에서 결정적인 signed bigint advisory lock 키를 만든다."""
    return int.from_bytes(hashlib.sha256(name.encode()).digest()[:8], "big", signed=True)


#: Worker 리더 잠금 키 (rules §9 T-4, 이름 `crm_worker_leader`).
WORKER_LEADER_LOCK_KEY: int = _advisory_key("crm_worker_leader")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="CRM_", extra="ignore", frozen=True)

    env: Literal["dev", "test", "prod"] = "dev"
    log_level: str = "INFO"
    #: `/docs`·`/redoc`·`/openapi.json` 노출. 비우면 env가 prod가 아닐 때만 켠다(운영 기본 꺼짐). 명시하면 그 값.
    #: OpenAPI 스냅샷 생성·검사(openapi_check)는 이 값과 무관하다.
    docs_enabled: bool | None = None
    #: PostgreSQL `application_name`. 풀 구분(주 풀은 그대로, 보조 풀은 `-aux`)과 관측에 쓴다.
    app_name: str = "crm-api"

    db_host: str
    db_port: int = 5432
    db_name: str
    #: 런타임 접속 역할. F-02 이후 api = crm_app, worker = crm_worker.
    db_user: str
    db_password: SecretStr
    #: 마이그레이션 역할. F-02 이후 crm_owner. 비우면 런타임 역할을 쓴다.
    db_migration_user: str | None = None
    db_migration_password: SecretStr | None = None
    db_connect_timeout_seconds: int = Field(default=5, ge=1)

    # 주 풀
    db_pool_size: int = Field(default=10, ge=1)
    db_pool_max_overflow: int = Field(default=5, ge=0)
    db_pool_timeout_seconds: float = Field(default=10.0, gt=0)
    # 보조 풀 (rules §5 T-2): security_event 독립 트랜잭션, 채번 사전 할당 전용. 작게.
    db_aux_pool_size: int = Field(default=3, ge=1, le=5)
    db_aux_pool_max_overflow: int = Field(default=0, ge=0)
    db_aux_pool_timeout_seconds: float = Field(default=5.0, gt=0)
    #: 보안 이벤트 기록이 연속 이 횟수 이상 실패하면 CRITICAL 구조화 로그로 운영 경보 대상 표시 (F-06)
    security_event_alert_after_failures: int = Field(default=3, ge=1)

    # Worker (rules §9)
    worker_poll_interval_seconds: float = Field(default=1.0, gt=0)
    worker_leader_retry_seconds: float = Field(default=5.0, gt=0)
    #: 리더 잠금을 잃은 인스턴스가 다시 시도하기 전 기다리는 시간. 대기 중인 다른 인스턴스가 먼저 잡게 한다.
    worker_leader_lost_cooldown_seconds: float = Field(default=10.0, ge=0)
    worker_leader_lock_key: int = WORKER_LEADER_LOCK_KEY

    # 전송 멱등 (rules §7 T-3)
    #: 같은 키의 앞 요청을 기다리는 상한. 멱등 행 삽입 구간에만 적용(M-3). 넘으면 409 IDEMPOTENCY_IN_PROGRESS.
    idempotency_lock_timeout_ms: int = Field(default=5000, ge=1)
    #: 멱등 기록 보존 시간 (data-model §3.4: 24시간)
    idempotency_retention_hours: int = Field(default=24, ge=1)
    #: Worker 만료 기록 정리 주기(기본 1일), 배치 크기, 한 번에 도는 최대 배치 수
    idempotency_purge_interval_seconds: float = Field(default=86400.0, gt=0)
    idempotency_purge_batch_size: int = Field(default=500, ge=1, le=10000)
    idempotency_purge_max_batches: int = Field(default=100, ge=1)

    # ERP 연동 전달 (integration-contract §5.0·§6, owner-decisions B-3, V7 C-11).
    # 자동 재시도 횟수(3)는 오너 결정 — 설정 아님.
    #: ERP 어댑터: `mock`(MVP·개발·테스트) | `http`(실 ERP — 미구현, 고르면 Worker가 시작하지 않는다)
    erp_adapter: Literal["mock", "http"] = "mock"
    #: Mock 시나리오(integration-contract §6): ACCEPT(기본, 매핑 검사) · ACCEPT_THEN_LOSE_RESPONSE · FAIL_N_TIMES:<n> ·
    #: UNMAPPED_ITEM · UOM_MISMATCH · AMOUNT_MISMATCH · REJECT · CRASH_DURING_PROCESSING. 형식 오류면 시작하지 않는다
    erp_mock_scenario: str = "ACCEPT"
    #: 자동 재시도 지연(초) — 1·2·3번째 실패 뒤. 예: CRM_INTEGRATION_RETRY_BACKOFF_SECONDS='[60,300,900]'
    integration_retry_backoff_seconds: tuple[int, int, int] = (60, 300, 900)
    #: 재시도 지연에 더하는 무작위 지터 상한(초, 0~이 값)
    integration_retry_jitter_seconds: int = Field(default=30, ge=0)
    #: 점유 만료(초): PROCESSING이 이 시간을 넘으면 Worker가 회수한다(CLAIM_EXPIRED)
    integration_claim_timeout_seconds: int = Field(default=300, ge=1)
    #: 한 번의 폴링에서 처리하는 최대 건수(수주 요청·알림 이벤트 각각)
    integration_batch_size: int = Field(default=20, ge=1, le=500)

    # 인증·세션 (ADR-012, owner-decisions §6). 모두 설정 값.
    #: 유휴 만료(분). 마지막 활동 뒤 이 시간이 지나면 401 SESSION_EXPIRED (DE-1: 30분)
    session_idle_timeout_minutes: int = Field(default=30, ge=1)
    #: 절대 만료(시간). 발급 뒤 활동과 무관하게 만료 (12시간, 유휴와 먼저 닿는 쪽)
    session_absolute_timeout_hours: int = Field(default=12, ge=1)
    #: 세션 쿠키 이름. 쿠키는 HttpOnly·Secure·SameSite=Lax, Path=/
    session_cookie_name: str = Field(default="crm_session", pattern=r"^[A-Za-z0-9_-]{1,64}$")
    #: 같은 계정 연속 실패 허용 횟수. 이 횟수에 닿으면 잠근다 (20회)
    login_max_failures: int = Field(default=20, ge=1)
    #: 계정 잠금 시간(초) (1분)
    login_lock_seconds: int = Field(default=60, ge=1)
    #: 잠기지 않은 부분 실패 행을 마지막 실패 후 이 시간(시간)이 지나면 지운다 (24시간)
    login_throttle_stale_hours: int = Field(default=24, ge=1)
    #: 로그인 시도 한 번에 지우는 login_throttle 행 최대 건수
    login_throttle_purge_batch: int = Field(default=100, ge=1)
    #: 같은 IP의 로그인 시도 허용 횟수(창마다). 넘으면 429 RATE_LIMITED (분당 20회)
    login_ip_max_attempts: int = Field(default=20, ge=1)
    login_ip_window_seconds: int = Field(default=60, ge=1)
    #: 리버스 프록시가 넣는 클라이언트 IP 헤더(예: X-Real-IP). 비우면 TCP 연결 주소를 쓴다.
    #: 프록시가 이 헤더를 항상 덮어쓰는 배치에서만 설정한다(클라이언트가 위조할 수 있으므로).
    auth_client_ip_header: str | None = None
    #: 로그인 실패 제한 키(정규화 이메일의 HMAC-SHA256) 비밀 키. API는 없으면 시작하지 않는다(32자 이상).
    #: 값은 환경 변수로만 받고 로그·응답에 내보내지 않는다. 바꾸면 진행 중인 실패 횟수·잠금이 초기화된다.
    login_throttle_key: SecretStr | None = None
    #: 로그인 POST의 허용 출처(Origin, 없으면 Referer의 출처). 비우면 요청 자신의 출처(scheme://host)만 허용.
    #: 예: CRM_AUTH_ALLOWED_ORIGINS='["https://crm.example.com"]'
    auth_allowed_origins: list[str] = Field(default_factory=list)

    def docs_on(self) -> bool:
        """문서 경로를 열지 여부. 명시 값이 있으면 그 값, 없으면 prod 이외에서만 켠다."""
        return self.docs_enabled if self.docs_enabled is not None else self.env != "prod"

    def database_url(self) -> URL:
        """런타임 역할 접속 URL."""
        return URL.create(
            "postgresql+psycopg",
            username=self.db_user,
            password=self.db_password.get_secret_value(),
            host=self.db_host,
            port=self.db_port,
            database=self.db_name,
        )

    def migration_database_url(self) -> URL:
        """마이그레이션 역할 접속 URL."""
        user = self.db_migration_user or self.db_user
        secret = self.db_migration_password or self.db_password
        return URL.create(
            "postgresql+psycopg",
            username=user,
            password=secret.get_secret_value(),
            host=self.db_host,
            port=self.db_port,
            database=self.db_name,
        )
