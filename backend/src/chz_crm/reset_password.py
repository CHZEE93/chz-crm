"""관리자 비밀번호 재설정 명령 (P3-0b). composition root 계층(`provisioning`과 같은 자리) — `migrate` 서비스에서 실행한다.

    docker compose run --rm -e CRM_RESET_PASSWORD -e CRM_LOGIN_THROTTLE_KEY \
      migrate python -m chz_crm.reset_password --email user@example.invalid

- 대상: `--email`(정규화·대소문자 무시). 기업 지정은 필요 없다(이메일은 전역 유일).
- 새 비밀번호: 환경 변수 `CRM_RESET_PASSWORD`(필수, 12자 이상)에서만 받는다. 인자·로그·출력에 나오지 않는다.
  실패 제한 키(`CRM_LOGIN_THROTTLE_KEY`, 32자 이상)도 필요하다(그 사용자의 로그인 잠금을 풀기 위해).
- 대상이 없으면 아무것도 바꾸지 않고 종료 코드 1. 시스템 사용자는 거부(종료 코드 1). 성공은 0.
- 한 트랜잭션: 비밀번호 해시 교체 → 그 사용자의 모든 세션 무효화 → 로그인 실패·잠금 해제 → 보안 이벤트
  `PASSWORD_RESET`(대상·행위자=시스템 사용자, 비밀번호·이메일 원문 없음). 업무 감사 로그(`audit_log`)는 쓰지 않는다
  (기업 업무 행위가 아니라 계정 보안 행위라 `security_event`가 소관 — 설계 판단, 보고).
- DB 접속은 `migrate` 서비스와 같은 부트스트랩 자격 증명이다.
"""

from __future__ import annotations

import argparse
import logging
import sys
from collections.abc import Sequence

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from chz_crm.composition import build_hook_registry
from chz_crm.modules.iam import public as iam
from chz_crm.modules.iam.domain.auth import mask_email, normalize_email
from chz_crm.shared.clock import Clock, SystemClock
from chz_crm.shared.config import Settings
from chz_crm.shared.migration_ops import assume_owner_role

logger = logging.getLogger("chz_crm.reset_password")

MIN_PASSWORD_LENGTH = 12


class ResetSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="CRM_RESET_", extra="ignore", frozen=True)

    password: SecretStr = Field(min_length=MIN_PASSWORD_LENGTH, max_length=1024)


def main(argv: Sequence[str] | None = None, clock: Clock | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    parser = argparse.ArgumentParser(prog="chz_crm.reset_password", description=__doc__)
    parser.add_argument(
        "--email", required=True, help="재설정할 사용자 이메일(비밀번호는 CRM_RESET_PASSWORD)"
    )
    args = parser.parse_args(argv)
    try:
        reset = ResetSettings()
    except Exception:  # noqa: BLE001 - 검증 오류 본문에 입력 값이 들어갈 수 있어 사유만 알린다
        logger.error("CRM_RESET_PASSWORD가 없거나 %d자 미만이다 — 중단", MIN_PASSWORD_LENGTH)
        return 2
    settings = Settings()
    engine = create_engine(settings.migration_database_url(), poolclass=NullPool)
    now = (clock or SystemClock()).now()
    hooks = build_hook_registry(settings)
    masked = mask_email(normalize_email(args.email))
    try:
        with engine.begin() as conn:
            assume_owner_role(conn)
            actor = iam.ensure_system_user(conn, now=now)
            session = Session(bind=conn)
            try:
                result = iam.reset_password_by_email(
                    session,
                    hooks,
                    email=args.email,
                    new_password=reset.password.get_secret_value(),
                    now=now,
                    actor_user_id=actor,
                    settings=settings,
                )
            finally:
                session.close()
    except iam.PasswordResetRefused:
        logger.error("시스템 사용자는 재설정할 수 없다: %s", masked)
        return 1
    finally:
        engine.dispose()
    if result is None:
        logger.error("대상 사용자가 없다: %s — 변경 없음", masked)
        return 1
    logger.info(
        "비밀번호 재설정: %s (user_id=%s) — 세션 %d개 무효화, 로그인 잠금 %s",
        masked,
        result.user_id,
        result.revoked_sessions,
        "해제" if result.lock_cleared else "없었음",
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
