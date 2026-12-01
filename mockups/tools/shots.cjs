// 스크린샷 (2차 목업): mockups/screenshots/ 에 저장한다.
// 사용: node mockups/tools/shots.cjs   (playwright 필요, PW_CHROMIUM으로 Chromium 경로 지정 가능)
const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");
const MOCK = path.resolve(__dirname, "..");
const OUT = path.join(MOCK, "screenshots");
const url = (p, q) => pathToFileURL(path.join(MOCK, p)).href + "?" + q;
// [파일 이름, 화면, 쿼리, 폭, 테마 목록, 동작]
const BOTH = ["light", "dark"], L = ["light"];
const SHOTS = [
  ["opportunities", "opportunities.html", "", 1440, BOTH],
  ["opportunity-kanban", "opportunity-kanban.html", "", 1440, BOTH],
  ["opportunity-detail", "opportunity-detail.html", "id=OP-0412", 1440, BOTH],
  ["quotation", "quotation.html", "state=draft", 1440, BOTH],
  ["accounts", "accounts.html", "", 1440, BOTH],
  ["states", "states.html", "", 1440, BOTH],
  ["opportunity-detail-1920", "opportunity-detail.html", "id=OP-0412", 1920, L],
  ["opportunity-detail-1280", "opportunity-detail.html", "id=OP-0412", 1280, L],
  ["opportunity-detail-1024", "opportunity-detail.html", "id=OP-0412", 1024, L],
  ["opportunity-detail-390", "opportunity-detail.html", "id=OP-0412", 390, L],
  ["quotation-1920", "quotation.html", "state=draft", 1920, L],
  ["quotation-1280", "quotation.html", "state=draft", 1280, L],
  ["quotation-1024", "quotation.html", "state=draft", 1024, L],
  ["quotation-390", "quotation.html", "state=draft", 390, L],
  ["opportunity-detail-fail-dialog", "opportunity-detail.html", "id=OP-0412", 1440, BOTH, "await p.click('#failBtn')"],
  ["opportunity-detail-back-reason", "opportunity-detail.html", "id=OP-0412", 1440, BOTH, "await p.click('.c-step[data-step=\"0\"]')"],
  ["quotation-accept-modal", "quotation.html", "state=sent", 1440, BOTH, "await p.click('[data-modal=acceptModal]')"],
  ["quotation-catalog-drawer", "quotation.html", "state=draft", 1440, BOTH, "await p.click('#catBtn')"],
  ["quotation-revision-menu", "quotation.html", "state=draft", 1440, BOTH, "await p.click('#revBtn')"],
  ["accounts-summary-drawer", "accounts.html", "preview=1", 1440, BOTH],
  ["opportunity-detail-scrolled", "opportunity-detail.html", "id=OP-0412", 1440, L, "await p.evaluate(() => { document.querySelector('.p-body').scrollTop = 520; })"],
  ["quotation-old-revision", "quotation.html", "state=draft", 1440, L, "await p.click('#revBtn'); await p.click('[data-rev=\"1\"]')"],
  ["opportunity-detail-won", "opportunity-detail.html", "id=OP-0398", 1440, L],
];
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  let n = 0; const errors = [];
  for (const [name, page, q, w, themes, action] of SHOTS) {
    for (const theme of themes) {
      const ctx = await b.newContext({ viewport: { width: w, height: w === 390 ? 844 : 900 }, colorScheme: theme });
      const p = await ctx.newPage();
      p.on("pageerror", (e) => errors.push(`${name}-${theme}: ${e.message}`));
      p.on("console", (m) => m.type() === "error" && errors.push(`${name}-${theme}: ${m.text()}`));
      await p.goto(url(page, `theme=${theme}${q ? "&" + q : ""}`));
      await p.waitForTimeout(250);
      if (action) { await eval(`(async () => { ${action} })()`); await p.waitForTimeout(350); }
      const file = path.join(OUT, `${name}-${theme}.png`);
      await p.screenshot({ path: file });
      n++;
      await ctx.close();
    }
  }
  await b.close();
  console.log(`스크린샷 ${n}장 → ${OUT}`);
  console.log(`콘솔·페이지 오류 ${errors.length}건`); errors.forEach((e) => console.log("  " + e));
})();
