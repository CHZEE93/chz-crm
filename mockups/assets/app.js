/* CHZ CRM 2차 목업 공통 동작 — 셸(내비·상단바), 메뉴, 모달, 서랍, 탭, 진행 바 키보드, 토스트, 테마 메뉴, 초점 복귀.
   빌드·서버 없이 파일을 바로 열어 동작한다. 데이터는 모두 가상이다.
   1차 mock.js(QA D06 수정본 4465f78)의 초점 복귀 방식을 그대로 옮기고 서랍·탭을 더했다. */
"use strict";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const won = (n) => Math.round(n).toLocaleString("ko-KR");
const qs = () => new URLSearchParams(location.search);

/* ---------- 셸: 내비 160(스킬) + 상단바 56. 화면마다 같은 마크업을 쓰도록 여기서 그린다 ---------- */
const NAV = [
  ["home", "홈", null, '<path d="M4 11l8-6 8 6v9H4z"/>'],
  ["lead", "Lead", null, '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c1-4 4-5 7-5s6 1 7 5"/>'],
  ["opp", "영업기회", "opportunities.html", '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V4h6v3"/>'],
  ["acct", "고객사", "accounts.html", '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M10 21v-4h4v4"/>'],
  ["quote", "견적", "quotation.html", '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M10 12h5M10 16h5"/>'],
  ["task", "Task", null, '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12l3 3 5-6"/>'],
  ["states", "상태 예시", "states.html", '<circle cx="12" cy="12" r="8"/><path d="M12 8v5M12 16v.5"/>'],
];
function renderShell() {
  const app = $(".p-app[data-nav]");
  if (!app) return;
  const cur = app.dataset.nav;
  const nav = document.createElement("nav");
  nav.className = "p-nav";
  nav.setAttribute("aria-label", "주 메뉴");
  nav.innerHTML = `<div class="p-org"><i></i><span>데모 기업(가상)</span></div>`
    + NAV.map(([k, label, href, svg]) => `<a href="${href || "#"}"${href ? "" : ' aria-disabled="true" title="목업 범위 밖"'}${k === cur ? ' aria-current="page"' : ""}><svg viewBox="0 0 24 24" aria-hidden="true">${svg}</svg><span>${label}</span></a>`).join("")
    + `<div class="p-nav-foot">CHZ CRM 정적 목업 2차 · 가상 데이터 · <a href="v1/opportunity-workspace.html" style="color:inherit">1차 목업(구조 폐기)</a></div>`;
  app.prepend(nav);
  const top = document.createElement("header");
  top.className = "p-top";
  top.innerHTML = `<input class="p-input fill c-gsearch" placeholder="통합 검색" aria-label="통합 검색">
    <span class="p-spacer"></span>
    <button class="c-iconbtn" type="button" aria-label="알림"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20h4"/></svg></button>
    <button class="c-avatar-btn" type="button" data-pop="userMenu" data-place="end" aria-haspopup="true" aria-expanded="false" aria-label="지은솔 — 사용자 메뉴 (화면 테마)"><span class="p-avatar" aria-hidden="true">은솔</span></button>`;
  $(".p-main", app).prepend(top);
  const menu = document.createElement("div");
  menu.className = "p-pop"; menu.id = "userMenu"; menu.hidden = true;
  menu.setAttribute("role", "dialog"); menu.setAttribute("aria-label", "사용자 메뉴");
  menu.innerHTML = `<div class="c-who"><b>지은솔</b><span class="p-hint">영업 담당자 · 데모 기업(가상)</span></div>
    <hr class="c-menu-sep"><div class="c-menu-h" id="themeLbl">화면 테마</div>
    <div class="c-theme"><div class="p-seg" role="radiogroup" aria-labelledby="themeLbl">
      <button type="button" role="radio" data-theme-choice="system" aria-checked="true">시스템 설정 따름</button><button type="button" role="radio" data-theme-choice="light" aria-checked="false">라이트</button><button type="button" role="radio" data-theme-choice="dark" aria-checked="false">다크</button>
    </div></div>
    <div class="c-menu-note">이 브라우저에 저장됩니다.</div><hr class="c-menu-sep">
    <button class="p-menu-item" type="button" disabled>개인 환경설정</button><button class="p-menu-item" type="button" disabled>로그아웃</button>`;
  document.body.append(menu);
  if (!$("#toast")) {
    const t = document.createElement("div");
    t.className = "p-toast"; t.id = "toast"; t.hidden = true;
    t.setAttribute("role", "status"); t.setAttribute("aria-live", "polite");
    t.dataset.state = "success"; t.dataset.stateRegion = "toast";
    t.innerHTML = '<span id="toastText"></span>';
    document.body.append(t);
  }
}
renderShell();
$$(".p-nav a[aria-disabled=true]").forEach((a) => a.addEventListener("click", (e) => e.preventDefault()));

/* ---------- 토스트 (성공 한 문장. 업무 전이에는 되돌리기를 두지 않는다) ---------- */
let toastTimer;
function toast(text, undo) {
  const t = $("#toast");
  if (!t) return;
  $("#toastText").textContent = text;
  t.querySelector("button")?.remove();
  if (undo) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = "되돌리기";
    b.onclick = () => { undo(); t.hidden = true; };
    t.append(b);
  }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 4000);
}

/* ---------- 초점 복귀 (QA D06) ----------
   메뉴·모달·다이얼로그·서랍을 닫으면 그것을 연 요소로 초점을 돌린다.
   그 요소가 다시 그려져 사라졌으면 같은 대상(data-focus-key)의 새 요소로,
   대상 자체가 없어졌으면 원래 속했던 영역(data-focus-region)의 첫 초점 요소 또는 영역으로 보낸다. */
const FOCUSABLE = "button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea, summary, [tabindex='0']";
const canFocus = (e) => !!e && e.isConnected && e.getClientRects().length > 0 && !e.disabled && !e.closest("[hidden]");
function focusTarget(el) {
  if (!el || el === document.body) return null;
  return { el, key: el.closest?.("[data-focus-key]")?.dataset.focusKey, region: el.closest?.("[data-focus-region]")?.id };
}
function resolveTarget(t) {
  if (!t) return null;
  if (canFocus(t.el)) return t.el;
  if (t.key) { const k = document.querySelector(`[data-focus-key="${CSS.escape(t.key)}"]`); if (canFocus(k)) return k; }
  if (t.region) {
    const r = document.getElementById(t.region);
    if (r) {
      const f = $$(FOCUSABLE, r).find(canFocus);
      if (f) return f;
      if (!r.hasAttribute("tabindex")) r.tabIndex = -1;   // 초점 요소가 하나도 없으면 영역 자체로(프로그램 초점만)
      return r;
    }
  }
  return null;
}
const layers = [];   // 열린 모달·서랍 (위에 있는 것이 마지막)
function restoreFocus(t) {
  resolveTarget(t)?.focus({ preventScroll: true });
  setTimeout(() => {   // 닫은 직후 화면이 다시 그려져 초점을 잃으면 같은 대상·영역으로 다시 보낸다
    const a = document.activeElement;
    if ((!a || a === document.body || !canFocus(a)) && !layers.length && !popAnchor) resolveTarget(t)?.focus({ preventScroll: true });
  }, 0);
}

/* 화면 일부를 다시 그릴 때 초점 유지: 그리기 전 초점 대상을 기억했다가 사라졌으면 같은 대상(data-focus-key)·영역으로 */
function preserveFocus(fn) {
  const t = focusTarget(document.activeElement);
  fn();
  const a = document.activeElement;
  if (t && (!a || a === document.body || !a.isConnected)) resolveTarget(t)?.focus({ preventScroll: true });
}

/* ---------- 팝오버 메뉴 ---------- */
let popAnchor = null;
function positionPop(pop, anchor, place) {
  const r = anchor.getBoundingClientRect();
  pop.style.minWidth = `${Math.max(180, Math.min(r.width, 560))}px`;
  pop.style.left = "0px"; pop.style.top = "0px";
  const w = pop.offsetWidth, h = pop.offsetHeight;
  const left = place === "end" ? r.right - w : r.left;
  pop.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`;
  const up = r.bottom + h + 8 > innerHeight && r.top - h - 4 > 8;
  pop.style.top = `${up ? r.top - h - 4 : r.bottom + 4}px`;
}
function openPop(pop, anchor, place) {
  closePop();
  pop.hidden = false;
  popAnchor = anchor;
  anchor.setAttribute("aria-expanded", "true");
  positionPop(pop, anchor, place || anchor.dataset.place);
  (pop.querySelector("[role=menuitem]:not([disabled]), [role=menuitemradio][aria-checked=true], [role=menuitemradio], [role=radio][aria-checked=true], button:not([disabled])"))?.focus({ preventScroll: true });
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
    if (returnFocus || focusWasInside) restoreFocus(focusTarget(anchor));   // Esc 또는 항목 실행 뒤
  }
  return anchor;
}
document.addEventListener("click", (e) => {
  const trigger = e.target.closest("[data-pop]");
  if (trigger) {
    const pop = document.getElementById(trigger.dataset.pop);
    if (!pop) return;
    e.stopPropagation();
    if (!pop.hidden && popAnchor === trigger) { closePop(true); return; }
    if (trigger.dataset.popBefore) window[trigger.dataset.popBefore]?.(trigger, pop);
    openPop(pop, trigger);
    return;
  }
  if (popAnchor && !e.target.closest(".p-pop")) closePop();
});
document.addEventListener("keydown", (e) => {   // 메뉴 안 화살표·Home·End 이동
  const pop = e.target.closest?.(".p-pop");
  if (!pop || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  const items = $$("[role=menuitem]:not([disabled]), [role=menuitemradio]:not([disabled])", pop);
  const i = items.indexOf(e.target);
  if (i < 0) return;
  e.preventDefault();
  const n = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
  items[n].focus();
});

/* ---------- 모달·서랍 (초점 가둠, Esc, 닫은 뒤 연 요소로 초점 복귀) ---------- */
function openLayer(id, opener) {
  const ov = document.getElementById(id);
  if (!ov) return;
  // 메뉴 항목에서 열었으면 메뉴를 연 요소가 복귀 대상이다(메뉴 항목은 닫히며 사라진다)
  const src = opener || document.activeElement;
  const anchor = popAnchor;
  const fromMenu = !!src?.closest?.(".p-pop");
  closePopSilently();
  const ret = focusTarget(fromMenu ? anchor : src);
  layers.push({ ov, ret });
  ov.hidden = false;
  (ov.querySelector("[autofocus]:not([disabled])") || ov.querySelector("input:not([disabled]):not([type=checkbox]), select:not([disabled]), textarea:not([disabled])") || ov.querySelector("button:not([disabled])"))?.focus();
  ov.dispatchEvent(new CustomEvent("layeropen", { bubbles: true }));
}
function closePopSilently() {
  $$(".p-pop").forEach((p) => (p.hidden = true));
  popAnchor?.setAttribute("aria-expanded", "false");
  popAnchor = null;
}
function closeLayer(ov) {
  const i = ov ? layers.findIndex((l) => l.ov === ov) : layers.length - 1;
  if (i < 0) return;
  const [l] = layers.splice(i, 1);
  l.ov.hidden = true;
  l.ov.dispatchEvent(new CustomEvent("layerclose", { bubbles: true }));
  restoreFocus(l.ret);
}
const openModal = openLayer, closeModal = closeLayer, openDrawer = openLayer, closeDrawer = closeLayer;
document.addEventListener("click", (e) => {
  const opener = e.target.closest("[data-modal], [data-drawer]");
  if (opener && !opener.disabled && opener.getAttribute("aria-disabled") !== "true") { e.preventDefault(); openLayer(opener.dataset.modal || opener.dataset.drawer, opener); return; }
  if (e.target.closest("[data-close]")) closeLayer(e.target.closest(".p-overlay, .c-drawer-ov"));
});
document.addEventListener("pointerdown", (e) => { if (e.target.matches?.(".p-overlay, .c-drawer-ov")) closeLayer(e.target); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (popAnchor) { e.preventDefault(); closePop(true); return; }
    if (layers.length) { e.preventDefault(); closeLayer(); }
    return;
  }
  if (e.key !== "Tab" || !layers.length) return;
  const ov = layers[layers.length - 1].ov;
  const f = $$(FOCUSABLE, ov).filter(canFocus);
  if (!f.length) return;
  if (!ov.contains(document.activeElement)) { e.preventDefault(); f[0].focus(); return; }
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
  e.preventDefault(); next.focus(); next.click();
});

/* ---------- 탭 (WAI-ARIA tabs: 화살표·Home·End로 이동하며 바로 전환) ---------- */
function selectTab(tab, focus) {
  const list = tab.closest("[role=tablist]");
  $$("[role=tab]", list).forEach((t) => {
    const on = t === tab;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    const p = document.getElementById(t.getAttribute("aria-controls"));
    if (p) p.hidden = !on;
  });
  if (focus) tab.focus();
  list.dispatchEvent(new CustomEvent("tabchange", { detail: tab.id, bubbles: true }));
}
document.addEventListener("click", (e) => { const t = e.target.closest("[role=tab]"); if (t) selectTab(t); });
document.addEventListener("keydown", (e) => {
  const t = e.target.closest?.("[role=tab]");
  if (!t || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
  const tabs = $$("[role=tab]", t.closest("[role=tablist]"));
  const i = tabs.indexOf(t);
  const n = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
  e.preventDefault(); selectTab(tabs[n], true);
});

/* ---------- 단계 진행 바: 화살표·Home·End로 단계 사이 초점 이동(로빙 tabindex) ---------- */
document.addEventListener("keydown", (e) => {
  const s = e.target.closest?.(".c-path .c-step");
  if (!s || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
  const steps = $$(".c-step", s.closest(".c-path"));
  const i = steps.indexOf(s);
  const n = e.key === "Home" ? 0 : e.key === "End" ? steps.length - 1 : Math.max(0, Math.min(steps.length - 1, i + (e.key === "ArrowRight" ? 1 : -1)));
  e.preventDefault();
  steps.forEach((x, j) => (x.tabIndex = j === n ? 0 : -1));
  steps[n].focus();
});

/* ---------- 테마 메뉴 (아바타 메뉴 안 `시스템 설정 따름 | 라이트 | 다크`) ---------- */
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-theme-choice]");
  if (b) window.ChzTheme?.set(b.dataset.themeChoice);
});

/* ---------- 페이지 사이 이동 시 URL의 ?theme= 유지 ---------- */
function keepTheme(root = document) {
  const theme = qs().get("theme");
  if (!theme) return;
  $$("a[href]", root).forEach((a) => {
    const h = a.getAttribute("href");
    if (!/\.html(\?|#|$)/.test(h)) return;
    const url = new URL(h, location.href);
    if (!url.searchParams.has("theme")) url.searchParams.set("theme", theme);
    a.href = url.href;
  });
}
document.addEventListener("DOMContentLoaded", () => keepTheme());
const themeHref = (h) => { const t = qs().get("theme"); if (!t) return h; const u = new URL(h, location.href); u.searchParams.set("theme", t); return u.href; };

/* ---------- sticky 헤더 줄이 붙었는지 표시(붙으면 아래 1px 선) ---------- */
function watchSticky(el) {
  const body = el.closest(".p-body");
  if (!el || !body) return;
  const check = () => el.dataset.stuck = String(getComputedStyle(el).position === "sticky" && el.getBoundingClientRect().top <= body.getBoundingClientRect().top + 1 && body.scrollTop > 0);
  body.addEventListener("scroll", check, { passive: true });
  addEventListener("resize", check);
  check();
}
