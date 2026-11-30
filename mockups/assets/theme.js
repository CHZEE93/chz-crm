/* CHZ CRM 목업 — 테마 초기화와 전환.
   스킬 Web_Design_Pallet theme.js(dfa09e8)의 방식(URL ?theme= > 브라우저 저장값 > 시스템 설정,
   <html data-theme>와 color-scheme 동시 변경)을 따르되 선택지를 3가지(system | light | dark)로 넓혔다.
   <head>에서 CSS보다 먼저 불러와 첫 화면 전에 data-theme을 정한다(깜빡임 방지). */
(() => {
  const KEY = "chz-crm-theme";
  const root = document.documentElement;
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const valid = (v) => v === "system" || v === "light" || v === "dark";
  const query = new URLSearchParams(location.search).get("theme");
  let stored;
  try { stored = localStorage.getItem(KEY); } catch (e) { stored = null; }
  let pref = valid(query) ? query : valid(stored) ? stored : "system";

  const resolve = () => (pref === "system" ? (mq.matches ? "dark" : "light") : pref);

  function apply() {
    const theme = resolve();
    root.dataset.theme = theme;
    root.dataset.themePref = pref;
    root.style.colorScheme = theme;
    document.querySelectorAll("[data-theme-choice]").forEach((b) => {
      b.setAttribute("aria-checked", String(b.dataset.themeChoice === pref));
      b.tabIndex = b.dataset.themeChoice === pref ? 0 : -1;
    });
  }

  function set(next) {
    if (!valid(next)) return;
    pref = next;
    try { localStorage.setItem(KEY, pref); } catch (e) { /* 저장소를 쓸 수 없으면 이번 화면에만 적용 */ }
    // URL이 저장값보다 우선하므로, URL에 테마가 있으면 같이 바꾼다.
    const url = new URL(location.href);
    if (url.searchParams.has("theme")) {
      url.searchParams.set("theme", pref);
      try { history.replaceState(null, "", url); } catch (e) { /* file:// 등에서 실패해도 무시 */ }
    }
    apply();
  }

  mq.addEventListener("change", () => { if (pref === "system") apply(); });
  apply();
  document.addEventListener("DOMContentLoaded", apply);

  window.ChzTheme = { set, get: () => pref, resolved: resolve };
})();
