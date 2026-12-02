"""security_event 이메일 원문 제거: email_attempted → email_hmac + email_masked (F-06b, Architect 2026-12-01).

- 새 컬럼 `email_hmac`(String 64, `login_throttle` 키와 같은 HMAC-SHA256 16진·같은 정규화),
  `email_masked`(String 320, 로컬부 앞 2자 + `***` + `@도메인`). 둘 다 NULL 허용.
- **기존 행 변환**: `email_attempted`가 있는 행은 HMAC·마스킹으로 바꿔 채운 뒤 `email_attempted`를 지운다.
  `security_event`는 RLS 제외지만 여러 기업 행을 고치는 데이터 마이그레이션이고 추가 전용(런타임 역할 UPDATE 회수)
  이므로 rules §11대로 `SET ROLE` 없이 부트스트랩 관리자로 채운다. DDL은 `crm_owner`(`run_as_owner()`).
- HMAC 비밀 키는 API와 같은 환경 변수 `CRM_LOGIN_THROTTLE_KEY`에서 읽는다. **변환할 행이 있을 때만** 필요하고,
  그때 키가 없거나 32자 미만이면 실패한다(원문을 남기거나 다른 키로 바꾸지 않는다). 값은 메시지에 넣지 않는다.
- 정규화·HMAC·마스킹은 이후 앱 코드 변경에 흔들리지 않게 여기 고정한다
  (앱: `iam.domain.auth.normalize_email`·`mask_email`, `iam.application.tokens.login_key`; 테스트가 같음을 검사).
- forward-only (rules §11). 원문은 되살릴 수 없다.

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-02
"""

import hashlib
import hmac
import os
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from chz_crm.shared.migration_ops import run_as_owner

revision: str = "0009"
down_revision: str | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

KEY_ENV = "CRM_LOGIN_THROTTLE_KEY"
MIN_KEY_LENGTH = 32


def _normalize(email: str) -> str:
    return email.strip().lower()


def _hmac(secret: str, normalized: str) -> str:
    return hmac.new(secret.encode(), normalized.encode(), hashlib.sha256).hexdigest()


def _mask(normalized: str) -> str:
    local, at, domain = normalized.rpartition("@")
    if not at:
        return normalized[:2] + "***"
    return f"{local[:2]}***@{domain}"


def _secret() -> str:
    value = os.environ.get(KEY_ENV, "")
    if len(value) < MIN_KEY_LENGTH:
        raise RuntimeError(
            f"0009: security_event.email_attempted 기존 행을 HMAC으로 바꾸려면 {KEY_ENV}"
            f"(API와 같은 값, {MIN_KEY_LENGTH}자 이상)가 필요하다"
        )
    return value


def _require_rls_bypass() -> None:
    bypass = (
        op.get_bind()
        .execute(
            sa.text("SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user")
        )
        .scalar_one()
    )
    if not bypass:
        raise RuntimeError(
            "0009는 부트스트랩 관리자(슈퍼유저)로 실행한다: 여러 기업의 security_event 행을 고친다(rules §11)"
        )


def upgrade() -> None:
    run_as_owner()
    op.add_column("security_event", sa.Column("email_hmac", sa.String(64), nullable=True))
    op.add_column("security_event", sa.Column("email_masked", sa.String(320), nullable=True))

    # 채우기: SET ROLE 없이 부트스트랩 관리자 (0006과 같은 경로)
    op.execute("RESET ROLE")
    _require_rls_bypass()
    bind = op.get_bind()
    sql = "SELECT id, email_attempted FROM security_event WHERE email_attempted IS NOT NULL"
    rows = bind.execute(sa.text(sql)).all()
    if rows:
        secret = _secret()
        bind.execute(
            sa.text(
                "UPDATE security_event SET email_hmac = :h, email_masked = :m,"
                " email_attempted = NULL WHERE id = :i"
            ),
            [
                {"i": row_id, "h": _hmac(secret, n), "m": _mask(n)[:320]}
                for row_id, email in rows
                for n in [_normalize(email)]
            ],
        )

    run_as_owner()
    op.drop_column("security_event", "email_attempted")


def downgrade() -> None:
    raise NotImplementedError("forward-only (rules §11)")
