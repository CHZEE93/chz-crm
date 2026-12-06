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
    previous_label: str | None = None  # 앞 시드 판 표시명(재시드 시 이 값 그대로인 것만 새 값으로)


STAGES: tuple[StageSeed, ...] = (
    StageSeed("QUALIFICATION", "자격 확인", "OPEN", False, 10, "검증"),
    StageSeed("PROPOSAL", "제안", "OPEN", True, 20),
    StageSeed("NEGOTIATION", "협상", "OPEN", True, 30),
    StageSeed("WON", "성공", "WON", False, 40, "수주"),
    StageSeed("LOST", "실패", "LOST", False, 50, "실주"),
)
