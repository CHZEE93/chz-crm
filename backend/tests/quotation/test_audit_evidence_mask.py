"""견적 수락 증빙은 감사 조회 응답에서 가려진다 (보안 수정).

증빙 조회는 별도 권한(`quotation.evidence.read`)이다. `audit.read`만 가진 운영 관리자가 감사 API로 증빙 참조·입력 해시를
볼 수 있으면 안 된다. 가림은 조회 응답 시점(`audit_logs.mask_changes`)이고 DB의 감사 원문은 그대로다. 가상 데이터.
"""

from __future__ import annotations

from tests.quotation.conftest import Env
from tests.quotation.test_acceptance import _accept, _body, _sent_quote
from tests.quotation.transition_support import audits, revision

AUDIT = "/api/v1/audit-logs"
EVIDENCE = "PO-SECRET-2026-0042"


def test_audit_api_masks_acceptance_evidence_and_input_hash(env: Env) -> None:
    rep = env.user("A", "rep")
    admin = env.user("A", "admin")  # audit.read만(견적 증빙 조회 권한 없음)
    quote, contact_id = _sent_quote(env)
    res = _accept(rep, quote, _body(contact_id, evidenceRef=EVIDENCE))
    assert res.status_code == 200, res.text
    revision_id = revision(rep, quote)["id"]

    # DB의 감사 원문은 그대로(가림은 조회 시점)
    [stored] = audits(env, rep, revision_id, "quotation.accept")
    assert stored["changes"]["acceptance_evidence_ref"] == [None, EVIDENCE]
    raw_hash = stored["changes"]["acceptance_input_hash"][1]
    assert raw_hash

    page = admin.get(AUDIT, limit=200, entityId=str(revision_id), action="quotation.accept")
    assert page.status_code == 200, page.text
    [item] = page.json()["items"]
    changes = item["changes"]
    assert changes["acceptance_evidence_ref"] == [None, "***"], changes
    assert changes["acceptance_input_hash"] == [None, "***"], changes
    assert EVIDENCE not in page.text and raw_hash not in page.text
