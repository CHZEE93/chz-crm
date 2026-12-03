/* 영업기회 전이 흐름 — 목록 `⋯`, Kanban, 상세 진행 바가 같은 다이얼로그·같은 규칙을 쓴다(screen-spec §4–§5).
   - 앞 순서 단계로(역행): 사유 입력 다이얼로그 → 확인
   - 실패 처리: 사유(6종) + 메모(기타면 필수). 유효한 견적이 있으면 같은 다이얼로그에서 견적 철회와 함께 확정
   성공은 견적의 고객 수락 기록으로만 처리된다. */
"use strict";
(() => {
  const html = `
<div class="p-overlay" id="backModal" hidden>
  <div class="p-modal confirm" role="dialog" aria-modal="true" aria-labelledby="backTitle">
    <div class="p-modal-h"><h2 id="backTitle"><span style="color:var(--p-danger)" aria-hidden="true">⚠</span> 앞 단계로 되돌립니다.</h2><button class="p-btn ghost icon" type="button" data-close aria-label="닫기">✕</button></div>
    <div class="p-modal-b">
      <b id="backQ"></b>
      <span class="p-hint">앞 순서 단계로 옮길 때는 사유가 필요합니다.</span>
      <div class="p-field"><label class="p-req" for="backReason">사유</label><input class="p-input" id="backReason"></div>
    </div>
    <div class="p-modal-f"><span class="p-spacer"></span><button class="p-btn ghost" type="button" data-close>취소</button><button class="p-btn strong" type="button" id="backOk" disabled>확인</button></div>
  </div>
</div>
<div class="p-overlay" id="failModal" hidden>
  <div class="p-modal" role="dialog" aria-modal="true" aria-labelledby="failTitle">
    <div class="p-modal-h"><h2 id="failTitle"></h2><button class="p-btn ghost icon" type="button" data-close aria-label="닫기">✕</button></div>
    <div class="p-modal-b">
      <div class="p-box" id="failQuote"><span class="p-label">함께 철회되는 견적</span><div id="failQuoteName"></div></div>
      <span class="p-hint" id="failQuoteHint">유효한 견적이 있어 견적 철회와 기회 실패를 함께 확정합니다. 어느 한쪽이라도 확인되지 않으면 둘 다 반영되지 않습니다.</span>
      <div class="p-field" id="failQuoteField"><label class="p-req" for="failQReason">견적 철회 사유</label><input class="p-input" id="failQReason"></div>
      <div class="p-field"><label class="p-req" for="failReason">기회 실패 사유</label>
        <select class="p-select" id="failReason"><option value="">선택</option><option>가격 경쟁력</option><option>경쟁사 선정</option><option>예산 취소</option><option>일정 보류</option><option>요구사항 불일치</option><option>기타</option></select></div>
      <div class="p-field"><label for="failMemo" id="failMemoLbl">메모</label><input class="p-input" id="failMemo" aria-describedby="failMemoHint"><span class="p-hint" id="failMemoHint">실패 사유가 기타이면 필수입니다.</span><span class="p-hint err" id="failMemoErr" hidden>기타 사유는 메모를 입력해주세요.</span></div>
    </div>
    <div class="p-modal-f"><span class="p-hint" id="failWhy">필수 항목을 입력하면 확인할 수 있습니다.</span><span class="p-spacer"></span><button class="p-btn ghost" type="button" data-close>취소</button><button class="p-btn strong" type="button" id="failOk" disabled>확인</button></div>
  </div>
</div>`;
  document.body.insertAdjacentHTML("beforeend", html);

  let pending = null;
  function requestMove(o, to, done) {
    if (to === o.stage || o.status !== "open") return;
    if (to < o.stage) {
      pending = { o, to, done };
      $("#backQ").textContent = `'${o.name}' 기회를 '${STAGES[to]}' 단계로 옮기시겠습니까?`;
      $("#backReason").value = ""; $("#backOk").disabled = true;
      openModal("backModal");
      return;
    }
    doMove(o, to, done);
  }
  function doMove(o, to, done) {
    o.stage = to; o.lastAct = TODAY; saveOpp(o);
    done?.(o, to);
  }
  $("#backReason").oninput = (e) => ($("#backOk").disabled = !e.target.value.trim());
  $("#backOk").onclick = () => { const p = pending; pending = null; closeModal($("#backModal")); if (p) doMove(p.o, p.to, p.done); };

  const liveQuote = (o) => o.quote && ["draft", "pending", "approved", "sent"].includes(o.quote.state);
  const Q_LABEL = { draft: "작성중", pending: "승인대기", approved: "승인됨", sent: "발송됨" };
  let failing = null;
  function openFail(o, done) {
    failing = { o, done };
    const hasQ = liveQuote(o);
    $("#failTitle").innerHTML = `<span style="color:var(--p-danger)" aria-hidden="true">⚠</span> '${esc(o.name)}' 기회를 실패 처리합니다.`;
    ["#failQuote", "#failQuoteHint", "#failQuoteField"].forEach((s) => ($(s).hidden = !hasQ));
    if (hasQ) $("#failQuoteName").innerHTML = `<b>${o.quote.id} 개정 ${o.quote.rev} (${Q_LABEL[o.quote.state]})</b> · 공급가액 ${won(o.quote.supply)}원`;
    ["#failQReason", "#failMemo"].forEach((s) => { $(s).value = ""; delete $(s).dataset.touched; });
    $("#failReason").value = "";
    validate();
    openModal("failModal");
  }
  function validate() {
    const needQ = !$("#failQuote").hidden;
    const etc = $("#failReason").value === "기타";
    $("#failMemoLbl").classList.toggle("p-req", etc);
    const memoMissing = etc && !$("#failMemo").value.trim();
    $("#failMemoErr").hidden = !(memoMissing && $("#failMemo").dataset.touched);
    const ok = (!needQ || $("#failQReason").value.trim()) && $("#failReason").value && !memoMissing;
    $("#failOk").disabled = !ok;
    $("#failWhy").hidden = !!ok;
  }
  ["#failQReason", "#failReason", "#failMemo"].forEach((s) => ($(s).oninput = $(s).onchange = (e) => { e.target.dataset.touched = "1"; validate(); }));
  $("#failOk").onclick = () => {
    const { o, done } = failing;
    const withdrew = liveQuote(o) ? `${o.quote.id} 개정 ${o.quote.rev}` : "";
    o.status = "lost"; o.closedAt = TODAY; o.reason = $("#failReason").value; o.lastAct = TODAY;
    if (withdrew) o.quote.state = "withdrawn";
    saveOpp(o);
    closeModal($("#failModal"));
    done?.(o, withdrew);
  };

  /* 목록 행·Kanban 카드의 `⋯` 메뉴: 다른 진행 단계로 이동 + 맨 아래 실패 처리 */
  function moveMenuHTML(o) {
    return STAGES.map((s, i) => (i === o.stage ? "" : `<button class="p-menu-item" type="button" role="menuitem" data-to="${i}">'${s}'(으)로 이동${i < o.stage ? "<small>역행 · 사유 필요</small>" : ""}</button>`)).join("")
      + '<hr class="c-menu-sep"><div class="c-menu-note">성공은 견적의 고객 수락 기록으로 처리됩니다.</div><button class="p-menu-item danger" type="button" role="menuitem" data-fail>실패 처리</button>';
  }
  function openMoveMenu(pop, anchor, o, { moved, failed }) {
    pop.innerHTML = moveMenuHTML(o);
    pop.onclick = (e) => {
      const b = e.target.closest(".p-menu-item"); if (!b) return;
      if (b.dataset.fail != null) { openFail(o, failed); return; }   // 다이얼로그를 열면서 메뉴가 닫힌다(복귀 대상 = ⋯)
      const to = +b.dataset.to;
      if (to < o.stage) { requestMove(o, to, moved); return; }
      closePop(true);
      requestMove(o, to, moved);
    };
    openPop(pop, anchor);
  }
  window.ChzFlows = { requestMove, openFail, openMoveMenu, liveQuote };
})();
