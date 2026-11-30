// 폭 구간 점검: 각 폭에서 내비·이력·카드 열 폭, 참고·메모 열 표시 여부, 가로 스크롤을 잰다.
// playwright 패키지가 필요하다(npm i playwright). PW_CHROMIUM 환경 변수로 Chromium 경로를 지정할 수 있다.
const { chromium } = require("playwright");
const base = require("url").pathToFileURL(require("path").resolve(__dirname, "..")).href + "/";
(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  for (const page of ["opportunity-workspace.html", "quotation-editor.html", "accounts-grid.html", "opportunity-kanban.html", "states.html"]) {
    for (const w of [1280, 1281, 1439, 1440, 1679, 1680, 1909, 1910, 1920]) {
      if (!page.includes("editor") && !page.includes("workspace") && ![1280, 1440, 1920].includes(w)) continue;
      const p = await b.newPage({ viewport: { width: w, height: 900 } });
      await p.goto(base + page + "?theme=light");
      const m = await p.evaluate(() => {
        const vis = (s) => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== "none" && getComputedStyle(e).position !== "absolute"; };
        const W = (s) => Math.round(document.querySelector(s)?.getBoundingClientRect().width || 0);
        const de = document.documentElement;
        const over = [...document.querySelectorAll("*")].filter((e) => e.scrollWidth > e.clientWidth + 1 && ["auto", "scroll", "hidden"].includes(getComputedStyle(e).overflowX) && !e.matches("td, .p-summary, .c-items td")).map((e) => e.className).slice(0, 4);
        return { nav: W(".p-nav"), hist: W(".c-work-cols > .p-col"), card: W(".c-main-col"), ref: vis(".c-aside"), memo: vis(".c-slot"), hScroll: de.scrollWidth > de.clientWidth, over };
      });
      console.log(page.padEnd(28), String(w).padEnd(5), JSON.stringify(m));
      await p.close();
    }
  }
  await b.close();
})();
