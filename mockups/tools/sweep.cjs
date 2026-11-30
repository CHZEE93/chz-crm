// 폭 구간 실측 (2차 목업, 재구성안 §4): 화면 × 폭마다 가로 스크롤, 내비 폭, 본문 첫 요소 x·폭,
// 상세 본문(탭 영역) 폭, 관련 패널 위치(오른쪽·아래), 견적 품목 편집 입력 수를 잰다.
// 사용: node mockups/tools/sweep.cjs [--md]   (playwright 필요, PW_CHROMIUM으로 Chromium 경로 지정 가능)
const { chromium } = require("playwright");
const base = require("url").pathToFileURL(require("path").resolve(__dirname, "..")).href + "/";
const PAGES = [
  ["opportunities.html", ""], ["opportunity-kanban.html", ""], ["opportunity-detail.html", "id=OP-0412"],
  ["quotation.html", "state=draft"], ["accounts.html", ""], ["states.html", ""],
];
const WIDTHS = [1920, 1440, 1280, 1100, 1024, 768, 390];
(async () => {
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const out = [];
  for (const [page, q] of PAGES) {
    for (const w of WIDTHS) {
      for (const theme of ["light", "dark"]) {
        const p = await b.newPage({ viewport: { width: w, height: 900 }, colorScheme: theme });
        await p.goto(base + page + "?theme=" + theme + (q ? "&" + q : ""));
        await p.waitForTimeout(150);
        const m = await p.evaluate(() => {
          const de = document.documentElement;
          const R = (s) => document.querySelector(s)?.getBoundingClientRect();
          const first = R(".c-page > *");
          const nav = R(".p-nav");
          const navTop = getComputedStyle(document.querySelector(".p-app")).gridTemplateRows.split(" ").length > 1 && innerWidth <= 720;
          const main = R(".c-rec-main"), rel = R("#related");
          let relPos = "—";
          if (rel && main) relPos = rel.left >= main.right - 1 ? `오른쪽 ${Math.round(rel.width)}` : rel.top >= main.bottom - 1 ? "본문 아래" : "?";
          const pathEl = document.querySelector(".c-path");
          return {
            hScroll: de.scrollWidth > de.clientWidth,
            bodyOver: (() => { const b = document.querySelector(".p-body"); return b.scrollWidth > b.clientWidth + 1; })(),
            nav: navTop ? "상단 가로" : Math.round(nav.width),
            x: Math.round(first.left), bw: Math.round(first.width),
            main: main ? Math.round(main.width) : null, rel: relPos,
            inputs: document.querySelector("#itemsTable") ? document.querySelectorAll(".c-uin").length : null,
            note: document.querySelector("#narrowNote") ? !document.querySelector("#narrowNote").hidden : null,
            pathScroll: pathEl ? pathEl.scrollWidth > pathEl.clientWidth + 1 : null,
          };
        });
        out.push({ page, w, theme, ...m });
        await p.close();
      }
    }
  }
  await b.close();
  const md = process.argv.includes("--md");
  const light = out.filter((r) => r.theme === "light");
  const same = light.every((r) => { const d = out.find((x) => x.theme === "dark" && x.page === r.page && x.w === r.w); return d && d.hScroll === r.hScroll && d.bw === r.bw && d.rel === r.rel && d.inputs === r.inputs; });
  if (md) {
    console.log("| 화면 | 폭 | 가로 스크롤(페이지 / 본문 영역) | 내비 | 본문 x | 본문 폭 | 상세 탭 영역 | 관련 패널 | 품목 편집 입력 | 진행 바 가로 스크롤 |\n|---|---|---|---|---|---|---|---|---|---|");
    light.forEach((r) => console.log(`| ${r.page.replace(".html", "")} | ${r.w} | ${r.hScroll ? "**있음**" : "없음"} / ${r.bodyOver ? "**있음**" : "없음"} | ${r.nav} | ${r.x} | ${r.bw} | ${r.main ?? "—"} | ${r.rel} | ${r.inputs == null ? "—" : r.inputs + (r.note ? " (안내 표시)" : "")} | ${r.pathScroll == null ? "—" : r.pathScroll ? "있음" : "없음"} |`));
  } else light.forEach((r) => console.log(r.page.padEnd(26), String(r.w).padEnd(5), JSON.stringify(r)));
  console.log(`\n다크 테마 결과가 라이트와 같음: ${same ? "예" : "아니오"} · 페이지 가로 스크롤: ${out.filter((r) => r.hScroll).length}건, 본문 영역 가로 넘침: ${out.filter((r) => r.bodyOver).length}건 / ${out.length}회`);
})();
