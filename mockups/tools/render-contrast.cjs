// 렌더링 값 전수 대비 검사 (QA D03 후속, 2차 목업 화면으로 갱신)
// 각 화면·상태를 두 테마로 열고, 화면에 보이는 모든 텍스트 노드(와 입력 값·placeholder)의
// 계산된 글자색과 실제 뒤 배경색(투명 배경은 조상으로 올라가며 합성)으로 WCAG 대비를 잰다.
// 4.5:1(큰 글자 3:1) 미달을 승인 예외(Primary 버튼 글자, 상태 글자, 상태 칩, placeholder, 비활성 컨트롤)와 그 밖으로 나눠 출력한다.
// 사용: node mockups/tools/render-contrast.cjs [--md]   (playwright 필요, PW_CHROMIUM으로 Chromium 경로 지정 가능)
// 한계: hover·focus 같은 일시 상태, 배경 이미지·그라데이션, 반투명 조상(opacity)은 합성하지 않는다(발견 시 표시만).
const { chromium } = require("playwright");
const path = require("path");
const { pathToFileURL } = require("url");
const MOCK = path.resolve(__dirname, "..");
const url = (p, q = "") => pathToFileURL(path.join(MOCK, p)).href + "?" + q;

const S = [
  ["opportunities.html", ""],
  ["opportunities.html", "status=won", "성공 프리셋"],
  ["opportunities.html", "status=lost", "실패 프리셋"],
  ["opportunities.html", "q=없는검색어", "검색 결과 없음"],
  ["opportunities.html", "", "행 ⋯ 메뉴", "await p.click('[data-more=\"OP-0405\"]')"],
  ["opportunities.html", "", "사용자 메뉴", "await p.click('[data-pop=userMenu]')"],
  ["opportunity-kanban.html", ""],
  ["opportunity-kanban.html", "", "카드 메뉴", "await p.click('[data-oid=\"OP-0405\"] .c-more')"],
  ["opportunity-kanban.html", "", "역행 사유 모달", "await p.click('[data-oid=\"OP-0405\"] .c-more'); await p.click('#cardMenu [data-to=\"0\"]')"],
  ["opportunity-detail.html", "id=OP-0412"],
  ["opportunity-detail.html", "id=OP-0412", "활동 탭", "await p.click('#t-act')"],
  ["opportunity-detail.html", "id=OP-0412", "견적 탭", "await p.click('#t-q')"],
  ["opportunity-detail.html", "id=OP-0412", "변경 이력 탭", "await p.click('#t-log')"],
  ["opportunity-detail.html", "id=OP-0412", "더보기 메뉴", "await p.click('[data-pop=moreMenu]')"],
  ["opportunity-detail.html", "id=OP-0412", "역행 사유 모달", "await p.click('.c-step[data-step=\"0\"]')"],
  ["opportunity-detail.html", "id=OP-0412", "실패 처리 모달(견적 철회 포함)", "await p.click('#failBtn'); await p.selectOption('#failReason','기타'); await p.fill('#failMemo','a'); await p.fill('#failMemo','')"],
  ["opportunity-detail.html", "id=OP-0412", "활동 기록 모달", "await p.click('[data-focus-key=hdr-act]')"],
  ["opportunity-detail.html", "id=OP-0412", "수락 모달(오류 표시)", "await p.click('[data-focus-key=hdr-accept]'); await p.fill('#accRef','  '); await p.click('[data-acc-ok]')"],
  ["opportunity-detail.html", "id=OP-0398", "성공 종결"],
  ["opportunity-detail.html", "id=OP-0401", "실패 종결"],
  ["opportunity-detail.html", "id=OP-0415", "견적 없음 + 견적 탭", "await p.click('#t-q')"],
  ["opportunity-detail.html", "id=OP-0412", "스크롤(헤더 고정)", "await p.evaluate(() => { document.querySelector('.p-body').scrollTop = 400; })"],
  ["opportunity-detail.html", "id=OP-0412", "1920", null, 1920],
  ["opportunity-detail.html", "id=OP-0412", "1024 (패널 아래)", null, 1024],
  ["opportunity-detail.html", "id=OP-0412", "390", null, 390],
  ["quotation.html", "state=draft"],
  ["quotation.html", "state=draft", "개정 드롭다운", "await p.click('#revBtn')"],
  ["quotation.html", "state=draft", "이전 개정(읽기 전용)", "await p.click('#revBtn'); await p.click('[data-rev=\"1\"]')"],
  ["quotation.html", "state=draft", "카탈로그 서랍", "await p.click('#catBtn')"],
  ["quotation.html", "state=draft", "카탈로그 검색 결과 없음", "await p.click('#catBtn'); await p.fill('#catSearch','없음')"],
  ["quotation.html", "state=draft", "검증 오류(수량 0)", "await p.fill('tr[data-i=\"0\"] [data-f=\"qty\"]','0'); await p.waitForTimeout(450)"],
  ["quotation.html", "state=draft", "개정·상태 이력 탭", "await p.click('#t-hist')"],
  ["quotation.html", "state=draft", "목업 도구 펼침", "await p.click('#mockTools summary'); await p.evaluate(() => document.querySelector('.p-body').scrollTop = 9999)"],
  ["quotation.html", "state=pending", "승인대기·관리자", "await p.click('#mockTools summary'); await p.selectOption('#mockViewer','mgr')"],
  ["quotation.html", "state=approved"],
  ["quotation.html", "state=sent"],
  ["quotation.html", "state=sent", "수락 모달", "await p.click('[data-modal=acceptModal]')"],
  ["quotation.html", "state=sent", "철회 사유 모달", "await p.click('[data-reason=withdraw]')"],
  ["quotation.html", "state=accepted"],
  ["quotation.html", "state=draft", "1024 읽기 전용", null, 1024],
  ["quotation.html", "state=draft", "390", null, 390],
  ["accounts.html", ""],
  ["accounts.html", "preview=1", "요약 보기 서랍"],
  ["accounts.html", "open=A-0031", "자기 소유 서랍"],
  ["accounts.html", "", "분류 메뉴", "await p.click('[data-pop=catMenu]')"],
  ["states.html", ""],
  ["states.html", "", "토스트", "await p.click('#showToast')"],
  ["states.html", "", "아래로 스크롤", "await p.evaluate(() => document.querySelector('.p-body').scrollTop = 9999)"],
];

function scan() {
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] : 1 }; };
  const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
  const lum = (c) => { const t = [c.r, c.g, c.b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const hex = (c) => "#" + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();
  function bgOf(el) {
    const layers = []; let note = "";
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage !== "none" && !/^url\(/.test(cs.backgroundImage)) note = "그라데이션 배경";
      if (+cs.opacity < 1) note = "반투명 조상";
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
    }
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    if (layers.length && layers[layers.length - 1].a >= 1) bg = layers.pop();
    for (let i = layers.length - 1; i >= 0; i--) bg = over(layers[i], bg);
    return { bg, note };
  }
  function classify(el) {
    if (el.closest(":disabled, [aria-disabled='true']")) return "비활성 컨트롤";
    if (el.closest(".p-btn.primary, .p-btn.strong")) return "Primary 버튼 글자";
    if (el.closest(".p-st, .p-tag-red, .p-tag-violet, .p-tag-main, .c-tag-orange")) return "상태 글자";
    if (el.closest(".p-chip")) return "상태 칩";
    return "";
  }
  const visible = (el, rect) => {
    if (!rect || rect.width < 1 || rect.height < 1) return false;
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || +cs.opacity === 0) return false;
    const top = document.elementFromPoint(cx, cy);
    return !!top && (top === el || el.contains(top) || top.contains(el));
  };
  const out = [];
  const add = (el, text, fgCss, kind) => {
    const { bg, note } = bgOf(el);
    const f = parse(fgCss); if (!f) return;
    const fg = over(f, bg);
    const cs = getComputedStyle(el);
    const size = parseFloat(cs.fontSize), bold = +cs.fontWeight >= 700;
    const icon = kind === "icon";
    const need = icon || size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
    const r = ratio(fg, bg);
    // 보조 기술에서 숨긴 기호 하나짜리(⚠ 등)는 글자가 아니라 장식 아이콘 → 비텍스트 대비 3:1(WCAG 1.4.11). 3:1도 못 넘으면 예외 아님으로 남긴다.
    const exc = icon ? (r >= 3 ? "장식 아이콘(3:1 기준)" : "") : kind || classify(el);
    out.push({ text: text.slice(0, 40), fg: hex(fg), bg: hex(bg), ratio: Math.round(r * 100) / 100, need, ok: r >= need, exc, note, cls: (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).join(".") : el.tagName.toLowerCase()) });
  };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    const t = n.textContent.replace(/\s+/g, " ").trim(); if (!t) continue;
    const el = n.parentElement; if (!el || el.closest("script, style, option")) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    const rect = [...range.getClientRects()].find((r) => r.width > 0);
    if (!visible(el, rect)) continue;
    const icon = !!el.closest("[aria-hidden='true']") && /^[\p{S}\p{P}]{1,2}$/u.test(t);
    add(el, t, getComputedStyle(el).color, icon ? "icon" : undefined);
  }
  for (const el of document.querySelectorAll("input:not([type=checkbox]):not([type=hidden]), select, textarea")) {
    const rect = el.getBoundingClientRect(); if (!visible(el, rect)) continue;
    if (el.tagName === "SELECT") add(el, el.selectedOptions[0]?.textContent || "", getComputedStyle(el).color, el.disabled ? "비활성 컨트롤" : "");
    else if (el.value) add(el, el.value, getComputedStyle(el).color, el.disabled ? "비활성 컨트롤" : "");
    else if (el.placeholder) add(el, el.placeholder, getComputedStyle(el, "::placeholder").color, "placeholder");
  }
  return out;
}

(async () => {
  const md = process.argv.includes("--md");
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const fails = new Map(); let total = 0, counted = 0;
  for (const theme of ["light", "dark"]) {
    for (const [page, q, label = "기본", action, width = 1440] of S) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme });
      const p = await ctx.newPage();
      await p.goto(url(page, `theme=${theme}${q ? "&" + q : ""}`));
      await p.waitForTimeout(150);
      if (action) { await eval(`(async () => { ${action} })()`); await p.waitForTimeout(300); }
      await p.waitForTimeout(2800); // 행·카드 깜빡임 등 애니메이션이 끝난 뒤
      const rows = await p.evaluate(scan);
      counted++; total += rows.length;
      for (const r of rows.filter((x) => !x.ok)) {
        const k = [theme, r.exc, r.fg, r.bg, r.cls].join("|");
        const e = fails.get(k) || { ...r, theme, where: new Set(), texts: new Set() };
        e.where.add(`${page.replace(".html", "")}·${label}`); e.texts.add(r.text);
        fails.set(k, e);
      }
      await ctx.close();
    }
  }
  await browser.close();
  const list = [...fails.values()].sort((a, b) => (a.exc ? 1 : 0) - (b.exc ? 1 : 0) || a.theme.localeCompare(b.theme) || a.ratio - b.ratio);
  const unexpected = list.filter((x) => !x.exc);
  const line = (x) => `| ${x.theme === "light" ? "라이트" : "다크"} | ${x.exc || "**예외 아님**"} | ${[...x.texts].slice(0, 3).map((t) => "`" + t.replace(/\|/g, "\\|") + "`").join(", ")} | \`${x.cls.slice(0, 40)}\` | ${x.fg} / ${x.bg} | ${x.ratio} (기준 ${x.need})${x.note ? " · " + x.note : ""} | ${[...x.where].slice(0, 2).join(", ")}${x.where.size > 2 ? ` 외 ${x.where.size - 2}` : ""} |`;
  console.log(`검사: ${S.length}개 상황 × 2테마 = ${counted}회, 텍스트·입력 ${total}개`);
  console.log(`미달 묶음 ${list.length}개 (승인 예외 ${list.length - unexpected.length}, 예외 아님 ${unexpected.length})\n`);
  if (md || list.length) {
    console.log("| 테마 | 분류 | 글자 예 | 요소 | 글자 / 배경 | 대비 | 위치 |\n|---|---|---|---|---|---|---|");
    list.forEach((x) => console.log(line(x)));
  }
  process.exit(unexpected.length ? 1 : 0);
})();
