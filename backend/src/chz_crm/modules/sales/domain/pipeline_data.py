"""기본 파이프라인·단계 시드 값 (F-08, ADR-007). 가상 데이터. HTTP·DB를 모르는 순수 규칙.

단계 키 5개는 고정이고(로직은 `category`·`allows_quote_send`에 건다), 표시명·순서는 설정이다.
견적 발송은 `allows_quote_send` 단계(제안·협상)에서만 가능하다(DE 화면 규칙 4).
"""

from __future__ import annotations

from dataclasses import dataclass

DEFAULT_PIPELINE_NAME = "기본 파이프라인"


@dataclass(frozen=True)
class StageSeed:
    stage_key: str
    label: str
    category: str
    allows_quote_send: bool
    sort_order: int


STAGES: tuple[StageSeed, ...] = (
    StageSeed("QUALIFICATION", "검증", "OPEN", False, 10),
    StageSeed("PROPOSAL", "제안", "OPEN", True, 20),
    StageSeed("NEGOTIATION", "협상", "OPEN", True, 30),
    StageSeed("WON", "수주", "WON", False, 40),
    StageSeed("LOST", "실주", "LOST", False, 50),
)
