// 사용: node mockups/tools/shot.cjs <출력 폴더> <화면.html> <이름> [폭] [높이] [추가 쿼리] [동작 JS]
// playwright 패키지가 필요하다(npm i playwright). 설치된 Chromium 경로를 쓰려면 PW_CHROMIUM 환경 변수로 지정한다.
// usage: node shot.js <outdir> <page.html> <name> [width] [height] [query] [actionJs]
const { chromium } = require("playwright");
const path = require("path");
const { pathToFileURL } = require("url");
const MOCK = path.resolve(__dirname, "..");
(async () => {
  const [outdir, page, name, w = "1440", h = "900", query = "", action = ""] = process.argv.slice(2);
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  for (const theme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: +w, height: +h }, colorScheme: theme });
    const p = await ctx.newPage();
    const errors = [];
    p.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errors.push(`${m.type()}: ${m.text()}`); });
    p.on("pageerror", (e) => errors.push("pageerror: " + e.message));
    const url = pathToFileURL(path.join(MOCK, page)).href + "?theme=" + theme + (query ? "&" + query : "");
    await p.goto(url);
    await p.waitForTimeout(300);
    if (action) { await eval(`(async () => { ${action} })()`); await p.waitForTimeout(400); }
    const m = await p.evaluate(() => {
      const de = document.documentElement;
      const main = document.querySelector(".c-main-col");
      const out = { theme: de.dataset.theme, cs: getComputedStyle(de).colorScheme, hScroll: de.scrollWidth > de.clientWidth };
      // any element horizontally overflowing its scroll container
      const bodies = [...document.querySelectorAll(".p-body, .c-work, .c-work-cols, .p-col-b, .c-gridbody, .c-board, .p-summary, .p-actionbar")];
      out.overflow = bodies.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => `${b.className}:${b.scrollWidth}>${b.clientWidth}`);
      if (main) out.mainColW = Math.round(main.getBoundingClientRect().width);
      return out;
    });
    const file = path.join(outdir, `${name}-${theme}.png`);
    await p.screenshot({ path: file });
    console.log(JSON.stringify({ file, url, ...m, errors }));
    await ctx.close();
  }
  await browser.close();
})();
