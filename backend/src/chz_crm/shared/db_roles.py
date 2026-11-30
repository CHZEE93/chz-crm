"""DB 역할 3종 (rules §2).

| 역할 | 용도 | 비고 |
|---|---|---|
| `crm_owner` | 테이블 소유, 마이그레이션·시드 | 앱·Worker 런타임에서는 쓰지 않는다 |
| `crm_app` | API 프로세스 | 소유자 아님, SUPERUSER·BYPASSRLS 없음 |
| `crm_worker` | Worker 프로세스 | 소유자 아님, SUPERUSER·BYPASSRLS 없음 |

비밀번호는 환경 변수에서만 받는다(`CRM_DB_OWNER_PASSWORD`, `CRM_DB_APP_PASSWORD`,
`CRM_DB_WORKER_PASSWORD`). 역할은 클러스터 전역 객체라 마이그레이션(0002)이 없으면 만들고, 있으면
속성·비밀번호를 환경 변수 값으로 맞춘다.
"""

from __future__ import annotations

import os
from dataclasses import dataclass

OWNER_ROLE = "crm_owner"
APP_ROLE = "crm_app"
WORKER_ROLE = "crm_worker"

#: 런타임 역할(소유자 아님). RLS 정책(F-03)과 권한 부여 대상.
RUNTIME_ROLES: tuple[str, ...] = (APP_ROLE, WORKER_ROLE)
ALL_ROLES: tuple[str, ...] = (OWNER_ROLE, APP_ROLE, WORKER_ROLE)

PASSWORD_ENV: dict[str, str] = {
    OWNER_ROLE: "CRM_DB_OWNER_PASSWORD",
    APP_ROLE: "CRM_DB_APP_PASSWORD",
    WORKER_ROLE: "CRM_DB_WORKER_PASSWORD",
}

#: 세 역할 모두 같은 제한 속성. 소유자도 BYPASSRLS를 갖지 않는다(필요하면 F-03이 판단).
ROLE_ATTRIBUTES = "LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT"


class RolePasswordMissing(RuntimeError):
    pass


@dataclass(frozen=True)
class RoleSecret:
    role: str
    password: str


def role_secrets_from_env(environ: dict[str, str] | None = None) -> list[RoleSecret]:
    env = os.environ if environ is None else environ
    missing = [PASSWORD_ENV[r] for r in ALL_ROLES if not env.get(PASSWORD_ENV[r])]
    if missing:
        raise RolePasswordMissing(
            f"DB 역할 비밀번호 환경 변수가 없다: {missing} (.env.example 참조)"
        )
    return [RoleSecret(r, env[PASSWORD_ENV[r]]) for r in ALL_ROLES]
