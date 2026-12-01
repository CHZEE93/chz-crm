"""비밀번호 해시 — Argon2id (ADR-012, architecture §6.1).

`argon2-cffi`의 `PasswordHasher` 기본값(Argon2id, RFC 9106 저메모리 권장 프로필)을 쓴다. 해시는 PHC 문자열
(`$argon2id$v=19$m=…,t=…,p=…$salt$hash`)로 저장되어 매개변수가 해시에 함께 남는다. 매개변수를 바꾸면
로그인 성공 시 `needs_rehash`로 다시 해시한다.

없는 계정에도 같은 시간이 걸리도록 고정 더미 해시를 한 번 검증한다(`verify_or_dummy`) — 응답 시간으로
계정 존재를 알 수 없게 한다(인수 조건 5).
"""

from __future__ import annotations

from functools import cache

from argon2 import PasswordHasher, Type
from argon2.exceptions import InvalidHashError, VerificationError

_HASHER = PasswordHasher(type=Type.ID)  # Argon2id 명시 (라이브러리 기본값이 바뀌어도 고정)


def hash_password(password: str) -> str:
    return _HASHER.hash(password)


@cache
def _dummy_hash() -> str:
    return _HASHER.hash("chz-crm-dummy-password-for-timing")


def verify_password(password_hash: str | None, password: str) -> bool:
    """해시가 없으면(없는 계정·시스템 사용자) 더미 해시를 검증하고 False."""
    if password_hash is None:
        try:
            _HASHER.verify(_dummy_hash(), password)
        except VerificationError, InvalidHashError:
            pass
        return False
    try:
        return _HASHER.verify(password_hash, password)
    except VerificationError, InvalidHashError:
        return False


def needs_rehash(password_hash: str) -> bool:
    return _HASHER.check_needs_rehash(password_hash)
