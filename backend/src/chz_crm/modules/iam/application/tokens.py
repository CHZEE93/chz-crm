"""세션·CSRF 토큰 (ADR-012 v0.3: DB에는 해시만).

- 세션 토큰: 256비트 난수(`secrets.token_urlsafe(32)`). 쿠키로만 오간다(HttpOnly).
- CSRF 토큰: 세션 토큰에서 도메인 분리 SHA-256으로 **유도**한다. 세션 토큰을 모르면(= 쿠키를 읽지 못하면)
  만들 수 없고, 서버는 DB에 해시만 두고도 `/auth/me`에서 같은 값을 다시 줄 수 있다(쿠키에서 다시 유도).
- 저장 해시: SHA-256 16진. 토큰이 고엔트로피 난수라 느린 해시가 필요 없다(비밀번호와 다름).
"""

from __future__ import annotations

import hashlib
import hmac
import secrets

_CSRF_DOMAIN = b"chz-crm/csrf/v1\x00"


def new_session_token() -> str:
    return secrets.token_urlsafe(32)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def csrf_token_for(session_token: str) -> str:
    return hashlib.sha256(_CSRF_DOMAIN + session_token.encode()).hexdigest()


def matches(candidate: str | None, expected_hash: str) -> bool:
    """후보 토큰의 해시가 저장 해시와 같은지(상수 시간 비교)."""
    if not candidate:
        return False
    return hmac.compare_digest(token_hash(candidate), expected_hash)


def login_key(secret: str, normalized_email: str) -> str:
    """로그인 실패 제한 키: 정규화 이메일의 HMAC-SHA256 16진. 이메일 원문은 저장하지 않는다."""
    return hmac.new(secret.encode(), normalized_email.encode(), hashlib.sha256).hexdigest()
