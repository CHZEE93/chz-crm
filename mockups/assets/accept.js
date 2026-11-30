/* 고객 수락 기록 모달 — 견적 문서와 영업기회 상세가 같은 모달·같은 개정·같은 명령을 쓴다(screen-spec §5, §7.3).
   증빙은 참조 문자열 한 줄(오너 결정 B-2). 성공하면 window.onAccepted()를 부른다. */
"use strict";
(() => {
  document.body.insertAdjacentHTML("beforeend", `
<div class="p-overlay" id="acceptModal" hidden>
  <div class="p-modal" role="dialog" aria-modal="true" aria-labelledby="accTitle">
    <div class="p-modal-h"><h2 id="accTitle">고객 수락을 기록합니다.</h2><button class="p-btn ghost icon" type="button" data-close aria-label="닫기">✕</button></div>
    <div class="p-modal-b">
      <div class="p-box"><div><b>Q-0098 개정 2</b> · 공급가액 76,000,000원 · 합계 83,600,000원</div><span class="p-hint">유효기한 2026-12-15 (Asia/Seoul)</span></div>
      <span class="p-hint">ⓘ 수락을 기록하면 영업기회가 성공으로 종결되고 ERP 수주 요청이 생성됩니다. 기록 후에는 되돌릴 수 없습니다.</span>
      <div class="p-field"><label class="p-req" for="accWho">고객 담당자</label><select class="p-select" id="accWho"><option>김도윤 부장</option><option>이서아 대리</option></select><span class="p-hint">세림전자의 활성 담당자만 고를 수 있습니다.</span></div>
      <div class="p-field"><span class="p-label p-req" id="accChLbl">채널</span>
        <div class="p-seg" role="radiogroup" aria-labelledby="accChLbl" data-acc-ch><button type="button" role="radio" aria-checked="true">이메일</button><button type="button" role="radio" aria-checked="false" tabindex="-1">서명문서</button><button type="button" role="radio" aria-checked="false" tabindex="-1">구매주문서</button><button type="button" role="radio" aria-checked="false" tabindex="-1">기타</button></div></div>
      <div class="p-field" data-acc-other hidden><label class="p-req" for="accOther">기타 채널 사유</label><input class="p-input" id="accOther"></div>
      <div class="p-field"><label class="p-req" for="accAt">실제 수락 시각</label><input class="p-input" id="accAt" value="2026-11-29 14:20"><span class="p-hint">발송(2026-11-27 10:00) 이후, 현재 이전. 대시보드의 기간 내 수락 수는 기록한 시각을 기준으로 집계됩니다.</span></div>
      <div class="p-field"><label class="p-req" for="accRef">증빙 참조</label><input class="p-input" id="accRef" placeholder="문서 번호 또는 URL" data-acc-ref><span class="p-hint">증빙 문서를 나중에 찾을 수 있는 문서 번호나 URL을 적어주세요.</span><span class="p-hint err" data-acc-err hidden>문서 번호나 URL을 입력해주세요. 공백만 입력할 수 없습니다.</span></div>
      <dl class="c-kv narrow"><dt>기록자</dt><dd>지은솔 (자동)</dd></dl>
    </div>
    <div class="p-modal-f"><span class="p-spacer"></span><button class="p-btn ghost" type="button" data-close>취소</button><button class="p-btn strong" type="button" data-acc-ok disabled>수락 기록</button></div>
  </div>
</div>`);
  const ov = document.getElementById("acceptModal");
  const ref = ov.querySelector("[data-acc-ref]");
  const err = ov.querySelector("[data-acc-err]");
  const ok = ov.querySelector("[data-acc-ok]");
  const other = ov.querySelector("[data-acc-other]");
  const otherIn = other.querySelector("input");
  const isOther = () => ov.querySelector("[data-acc-ch] [aria-checked=true]")?.textContent === "기타";
  const valid = () => { ok.disabled = !(ref.value.length && (!isOther() || otherIn.value.trim())); };
  ov.addEventListener("layeropen", () => { ref.value = ""; otherIn.value = ""; err.hidden = true; ref.removeAttribute("aria-invalid"); valid(); });
  ov.addEventListener("segchange", () => { other.hidden = !isOther(); valid(); });
  ref.addEventListener("input", () => { err.hidden = true; ref.removeAttribute("aria-invalid"); valid(); });
  otherIn.addEventListener("input", valid);
  ok.addEventListener("click", () => {
    if (!ref.value.trim()) {           // 공백만 입력 → 칸 아래 오류, 모달 유지
      err.hidden = false; err.id = "accRefErr";
      ref.setAttribute("aria-invalid", "true"); ref.setAttribute("aria-describedby", "accRefErr");
      ref.focus();
      return;
    }
    ok.disabled = true;                 // 누르는 즉시 비활성 + 스피너
    const label = ok.textContent;
    ok.innerHTML = '<span class="c-spin" aria-hidden="true"></span> 기록 중…';
    setTimeout(() => {
      ok.textContent = label;
      window.onAccepted?.(ref.value.trim());   // 화면을 먼저 다시 그린 뒤 닫아야 초점이 새 요소로 돌아간다
      closeModal(ov);
      toast("수락을 기록했습니다. 영업기회가 성공 처리되었습니다.");
    }, 600);
  });
})();
