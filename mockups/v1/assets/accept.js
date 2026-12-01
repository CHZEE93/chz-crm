/* 고객 수락 기록 모달 — 견적 작업면과 영업기회 작업면이 같은 모달·같은 동작을 쓴다(screen-spec §5, §7.3). */
"use strict";
(() => {
  const ov = document.getElementById("acceptModal");
  if (!ov) return;
  const ref = ov.querySelector("[data-acc-ref]");
  const err = ov.querySelector("[data-acc-err]");
  const ok = ov.querySelector("[data-acc-ok]");
  const other = ov.querySelector("[data-acc-other]");
  const otherIn = other.querySelector("input");
  const isOther = () => ov.querySelector("[data-acc-ch] [aria-checked=true]")?.textContent === "기타";
  const valid = () => { ok.disabled = !(ref.value.length && (!isOther() || otherIn.value.trim())); };
  ov.addEventListener("segchange", () => { other.hidden = !isOther(); valid(); });
  ref.addEventListener("input", () => { err.hidden = true; ref.removeAttribute("aria-invalid"); valid(); });
  otherIn.addEventListener("input", valid);
  ok.addEventListener("click", () => {
    if (!ref.value.trim()) {           // 공백만 입력 → 칸 아래 오류, 모달 유지
      err.hidden = false;
      ref.setAttribute("aria-invalid", "true");
      ref.setAttribute("aria-describedby", "accRefErr");
      err.id = "accRefErr";
      ref.focus();
      return;
    }
    ok.disabled = true;                 // 누르는 즉시 비활성 + 스피너
    const label = ok.textContent;
    ok.innerHTML = '<span class="c-spin" aria-hidden="true"></span> 기록 중…';
    setTimeout(() => {
      ok.textContent = label;
      closeModal(ov);
      window.onAccepted?.();
      toast("수락을 기록했습니다. 영업기회가 성공 처리되었습니다.");
    }, 700);
  });
})();
