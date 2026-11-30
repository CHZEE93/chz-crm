/* CHZ CRM 목업 공통 동작 — 메뉴(팝오버), 모달, 토스트, 테마 메뉴, 레일 패널.
   빌드·서버 없이 파일을 바로 열어 동작한다. 데이터는 모두 가상이며 새로고침하면 처음 상태로 돌아간다. */
"use strict";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const won = (n) => Math.round(n).toLocaleString("ko-KR");

/* ---------- 토스트 (성공 한 문장. 업무 전이에는 되돌리기를 두지 않는다) ---------- */
let toastTimer;
function toast(text, undo) {
  const t = $("#toast");
  if (!t) return;
  $("#toastText").textContent = text;
  t.querySelector("button")?.remove();
  if (undo) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = "되돌리기";
    b.onclick = () => { undo(); t.hidden = true; };
    t.append(b);
  }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 4000);
}

/* ---------- 초점 복귀 ----------
   메뉴·모달·덮개 패널을 닫으면 그것을 연 요소로 초점을 돌린다.
   그 요소가 다시 그려져 사라졌으면 같은 대상(data-focus-key)의 새 요소로,
   대상 자체가 없어졌으면 원래 속했던 영역(data-focus-region)의 첫 초점 요소 또는 영역으로 보낸다. */
const FOCUSABLE = "button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea, [tabindex='0']";
const canFocus = (e) => !!e && e.isConnected && e.getClientRects().length > 0 && !e.disabled && !e.closest("[hidden]");
function focusTarget(el) {
  if (!el || el === document.body) return null;
  return { el, key: el.closest?.("[data-focus-key]")?.dataset.focusKey, region: el.closest?.("[data-focus-region]")?.id };
}
function resolveTarget(t) {
  if (!t) return null;
  if (canFocus(t.el)) return t.el;
  if (t.key) { const k = document.querySelector(`[data-focus-key="${CSS.escape(t.key)}"]`); if (canFocus(k)) return k; }
  if (t.region) { const r = document.getElementById(t.region); if (r) return $$(FOCUSABLE, r).find(canFocus) || r; }
  return null;
}
const modalOpen = () => $$(".p-overlay").some((o) => !o.hidden);
function restoreFocus(t) {
  resolveTarget(t)?.focus({ preventScroll: true });
  // 닫은 직후 화면이 다시 그려져 초점을 잃으면(body) 같은 대상·영역으로 다시 보낸다.
  setTimeout(() => {
    const a = document.activeElement;
    if ((!a || a === document.body || !canFocus(a)) && !modalOpen() && !popAnchor) resolveTarget(t)?.focus({ preventScroll: true });
  }, 0);
}

/* ---------- 팝오버 메뉴 ---------- */
let popAnchor = null;
function positionPop(pop, anchor, place) {
  const r = anchor.getBoundingClientRect();
  pop.style.minWidth = `${Math.max(180, Math.min(r.width, 560))}px`;
  pop.style.left = "0px";
  pop.style.top = "0px";
  const w = pop.offsetWidth, h = pop.offsetHeight;
  const left = place === "end" || place === "up-end" ? r.right - w : r.left;
  pop.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`;
  const up = place === "up" || place === "up-end" || r.bottom + h + 8 > innerHeight;
  pop.style.top = `${up ? Math.max(8, r.top - h - 4) : r.bottom + 4}px`;
}
function openPop(pop, anchor, place) {
  closePop();
  pop.hidden = false;
  popAnchor = anchor;
  anchor.setAttribute("aria-expanded", "true");
  positionPop(pop, anchor, place || anchor.dataset.place);
  (pop.querySelector("[role=menuitem]:not([disabled]), [role=menuitemradio], [role=radio][aria-checked=true], button:not([disabled])"))?.focus({ preventScroll: true });
}
function closePop(returnFocus) {
  const open = $$(".p-pop").filter((p) => !p.hidden);
  const a = document.activeElement;
  const focusWasInside = !a || a === document.body || open.some((p) => p.contains(a));
  open.forEach((p) => (p.hidden = true));
  const anchor = popAnchor;
  popAnchor = null;
  if (anchor) {
    anchor.setAttribute("aria-expanded", "false");
    // Esc 또는 메뉴 항목 실행 뒤(초점이 메뉴 안에 있었음)에는 연 요소로 돌아간다.
    if (returnFocus || focusWasInside) restoreFocus(focusTarget(anchor));
  }
}
document.addEventListener("click", (e) => {
  const trigger = e.target.closest("[data-pop]");
  if (trigger) {
    const pop = document.getElementById(trigger.dataset.pop);
    if (!pop) return;
    if (!pop.hidden && popAnchor === trigger) { closePop(); return; }
    e.stopPropagation();
    if (trigger.dataset.popBefore) window[trigger.dataset.popBefore]?.(trigger, pop);
    openPop(pop, trigger);
    return;
  }
  if (popAnchor && !e.target.closest(".p-pop")) closePop();
});
// 메뉴 안 화살표 이동
document.addEventListener("keydown", (e) => {
  const pop = e.target.closest?.(".p-pop");
  if (!pop || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
  const items = $$("[role=menuitem]:not([disabled])", pop);
  const i = items.indexOf(e.target);
  if (i < 0) return;
  e.preventDefault();
  items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
});

/* ---------- 모달 (포커스 가둠, Esc, 닫은 뒤 원래 요소로 포커스 복귀) ---------- */
let lastFocus = null;
function openModal(id, opener) {
  const ov = document.getElementById(id);
  if (!ov) return;
  closePop();
  lastFocus = focusTarget(opener || document.activeElement);
  ov.hidden = false;
  (ov.querySelector("[autofocus], input:not([disabled]), select:not([disabled]), textarea, button:not([data-close])") || ov.querySelector("button"))?.focus();
}
function closeModal(ov) {
  ov = ov || $$(".p-overlay").find((o) => !o.hidden);
  if (!ov) return;
  ov.hidden = true;
  restoreFocus(lastFocus);
}
document.addEventListener("click", (e) => {
  const opener = e.target.closest("[data-modal]");
  if (opener && !opener.disabled) { e.preventDefault(); openModal(opener.dataset.modal, opener); return; }
  if (e.target.closest("[data-close]")) closeModal(e.target.closest(".p-overlay"));
});
document.addEventListener("pointerdown", (e) => { if (e.target.classList?.contains("p-overlay")) closeModal(e.target); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (popAnchor) { closePop(true); return; }
    const ov = $$(".p-overlay").find((o) => !o.hidden);
    if (ov) { closeModal(ov); return; }
    const panel = $(".c-work-cols[data-slot]:not([data-slot=''])");
    if (panel && window.ChzRail) window.ChzRail.close(true);
    return;
  }
  if (e.key !== "Tab") return;
  const ov = $$(".p-overlay").find((o) => !o.hidden);
  if (!ov) return;
  const f = $$("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, a[href], [tabindex='0']", ov).filter((x) => x.offsetParent !== null);
  if (!f.length) return;
  if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
  else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
});

/* ---------- 세그먼트(라디오 그룹) ---------- */
document.addEventListener("click", (e) => {
  const b = e.target.closest(".p-seg [role=radio]");
  if (!b || b.disabled) return;
  const seg = b.closest(".p-seg");
  $$("[role=radio]", seg).forEach((x) => { x.setAttribute("aria-checked", String(x === b)); x.tabIndex = x === b ? 0 : -1; });
  seg.dispatchEvent(new CustomEvent("segchange", { detail: b.dataset.value ?? b.textContent.trim(), bubbles: true }));
});
document.addEventListener("keydown", (e) => {
  const b = e.target.closest?.(".p-seg [role=radio]");
  if (!b || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
  const items = $$("[role=radio]:not([disabled])", b.closest(".p-seg"));
  const i = items.indexOf(b);
  const next = items[(i + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length];
  e.preventDefault();
  next.focus();
  next.click();
});

/* ---------- 테마 메뉴 (아바타 메뉴 안 `시스템 설정 따름 | 라이트 | 다크`) ---------- */
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-theme-choice]");
  if (b) window.ChzTheme?.set(b.dataset.themeChoice);
});

/* ---------- 페이지 사이 이동 시 URL의 ?theme= 유지 ---------- */
document.addEventListener("DOMContentLoaded", () => {
  const theme = new URLSearchParams(location.search).get("theme");
  if (!theme) return;
  $$("a[href$='.html'], a[href*='.html?']").forEach((a) => {
    const url = new URL(a.getAttribute("href"), location.href);
    if (!url.searchParams.has("theme")) url.searchParams.set("theme", theme);
    a.href = url.href;
  });
});

/* ---------- 레일: 참고·메모 등 보조 패널을 한 슬롯에서 교체 ---------- */
// data-slot: "" = 닫힘. 넓은 화면(>=1910)에서는 메모 슬롯이 상시 보이고 레일은 내용을 교체한다.
window.ChzRail = (() => {
  let cols, lastBtn;
  function set(slot, btn) {
    if (!cols) return;
    cols.dataset.slot = slot;
    $$(".c-rail [data-slot]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.slot === slot)));
    $$("[data-slot-panel]", cols).forEach((p) => (p.hidden = p.dataset.slotPanel !== (slot === "ref" ? "" : slot || "memo")));
    if (btn) lastBtn = btn;
    else if (slot) lastBtn = document.querySelector(`.c-rail [data-slot="${slot}"]`) || lastBtn;
  }
  function close(returnFocus) {
    set("");
    if (returnFocus) restoreFocus(focusTarget(lastBtn));
  }
  document.addEventListener("DOMContentLoaded", () => {
    cols = $(".c-work-cols");
    if (!cols) return;
    const q = new URLSearchParams(location.search).get("slot");
    set(q || (innerWidth >= 1910 ? "memo" : ""));
    document.addEventListener("click", (e) => {
      const b = e.target.closest(".c-rail [data-slot]");
      if (b) { set(cols.dataset.slot === b.dataset.slot ? "" : b.dataset.slot, b); return; }
      if (e.target.closest("[data-slot-close]")) close(true);
    });
  });
  return { set, close };
})();
