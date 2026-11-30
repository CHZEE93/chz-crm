// playwright 패키지가 필요하다(npm i playwright). PW_CHROMIUM 환경 변수로 Chromium 경로를 지정할 수 있다.
// 상호작용 점검: 실제 브라우저에서 클릭·입력해 결과를 확인한다.
const { chromium } = require("playwright");
const { pathToFileURL } = require("url");
const path = require("path");
const MOCK = path.resolve(__dirname, "..");
const url = (p, q = "") => pathToFileURL(path.join(MOCK, p)).href + (q ? "?" + q : "");
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail }); };
(async () => {
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  const errors = [];
  ctx.on("page", (p) => { p.on("pageerror", (e) => errors.push(p.url() + " " + e.message)); p.on("console", (m) => m.type() === "error" && errors.push(p.url() + " " + m.text())); });
  let p = await ctx.newPage();

  // 1) 테마 메뉴: 시스템(라이트) → 다크 → 저장 유지 → 시스템
  await p.goto(url("opportunity-workspace.html"));
  check("기본 테마=system→light", (await p.evaluate(() => [document.documentElement.dataset.themePref, document.documentElement.dataset.theme].join())) === "system,light");
  await p.click("[data-pop=userMenu]");
  await p.screenshot({ path: require("path").join(require("os").tmpdir(), "theme-menu-light.png") });
  await p.click("[data-theme-choice=dark]");
  const t1 = await p.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.style.colorScheme, getComputedStyle(document.body).backgroundColor].join("|"));
  check("다크 선택 → data-theme·color-scheme 변경", t1.startsWith("dark|dark"), t1);
  await p.goto(url("accounts-grid.html"));
  check("다른 화면에서도 저장값 유지(dark)", (await p.evaluate(() => document.documentElement.dataset.theme)) === "dark");
  await p.goto(url("accounts-grid.html", "theme=light"));
  check("?theme=light가 저장값보다 우선", (await p.evaluate(() => document.documentElement.dataset.theme)) === "light");
  await p.click("[data-pop=userMenu]");
  await p.click("[data-theme-choice=system]");
  check("시스템 설정 따름 선택 + URL 갱신", (await p.evaluate(() => document.documentElement.dataset.themePref + "|" + location.search)) === "system|?theme=system");
  await p.evaluate(() => localStorage.clear());

  // 2) 영업기회 작업면: 드롭업 → 단계 이동
  await p.goto(url("opportunity-workspace.html"));
  await p.click("#stageBtn");
  const menuTxt = await p.textContent("#stageMenu");
  check("드롭업에 실패 처리·성공 안내 포함", menuTxt.includes("실패 처리") && menuTxt.includes("성공은 견적의 고객 수락 기록으로"), menuTxt.replace(/\s+/g, " "));
  const dangerStyle = await p.evaluate(() => { const b = document.querySelector("#stageMenu .danger"); const s = getComputedStyle(b); const bf = getComputedStyle(b, "::before"); return [s.color, bf.content, bf.color].join("|"); });
  check("실패 처리 글자=본문색, 앞 아이콘=빨강", dangerStyle.startsWith("rgb(43, 47, 54)") && dangerStyle.includes("229, 72, 77"), dangerStyle);
  await p.screenshot({ path: require("path").join(require("os").tmpdir(), "ow-dropup-light.png") });
  await p.keyboard.press("Escape");
  await p.click("#moveBtn");
  await p.waitForTimeout(100);
  check("단계 이동 → 토스트·현재 단계·큐 그룹 갱신", (await p.textContent("#toastText")) === "'협상' 단계로 이동했습니다." && (await p.textContent("#curStage")) === "현재 단계: 협상" && (await p.textContent('[data-group="2"] .n')) === "3" && (await p.textContent('[data-group="1"] .n')) === "4");
  // 역행 → 사유 다이얼로그
  await p.click("#stageBtn"); await p.click("#stageMenu [data-to='0']"); await p.click("#moveBtn");
  check("역행 시 사유 다이얼로그", await p.isVisible("#backModal"));
  check("사유 없으면 확인 비활성", await p.isDisabled("#backOk"));
  await p.fill("#backReason", "예산 재검토"); await p.click("#backOk");
  check("역행 이동 완료", (await p.textContent("#curStage")) === "현재 단계: 자격 확인");
  // 실패 처리 다이얼로그
  await p.click("#stageBtn"); await p.click("#stageMenu .danger");
  check("실패 처리 다이얼로그 + 철회 대상 견적 표시", await p.isVisible("#failModal") && await p.isVisible("#failQuote"));
  await p.screenshot({ path: require("path").join(require("os").tmpdir(), "ow-fail-light.png") });
  await p.fill("#failQReason", "고객 요청"); await p.selectOption("#failReason", "기타");
  check("기타 사유는 메모 없으면 확인 비활성", await p.isDisabled("#failOk"));
  await p.fill("#failMemo", "내부 사정");
  check("필수 입력 후 확인 활성", !(await p.isDisabled("#failOk")));
  await p.keyboard.press("Escape");
  check("Esc로 모달 닫힘", !(await p.isVisible("#failModal")));
  // 큐 행 클릭 → 이동 메뉴(첫 항목 열기)
  await p.click('[data-oid="OP-0410"]');
  const rowMenu = await p.$$eval("#rowMenu .p-menu-item", (b) => b.map((x) => x.textContent.trim()));
  check("큐 행 메뉴: 첫 항목 열기, 이동, 실패 처리", rowMenu[0].startsWith("열기") && rowMenu.at(-1) === "실패 처리", rowMenu.join(" / "));
  await p.keyboard.press("Escape");
  // 레일 → 참고 패널(덮개) → Esc
  await p.click(".c-rail [data-slot=ref]");
  const refOpen = await p.evaluate(() => { const a = document.querySelector(".c-aside"); const s = getComputedStyle(a); return [s.display, s.position, s.boxShadow !== "none"].join("|"); });
  check("1440: 참고 패널은 덮개(absolute+그림자)", refOpen === "flex|absolute|true", refOpen);
  await p.click(".c-rail [data-slot=memo]");
  check("한 번에 하나만 열림(메모 열면 참고 닫힘)", await p.evaluate(() => getComputedStyle(document.querySelector(".c-aside")).display === "none" && getComputedStyle(document.querySelector(".c-slot")).display === "flex"));
  await p.keyboard.press("Escape");
  check("Esc로 패널 닫힘", await p.evaluate(() => getComputedStyle(document.querySelector(".c-slot")).display === "none"));
  // 수락 기록 바로가기
  await p.click("text=고객 수락 기록");
  check("기회 화면에서 수락 모달 열림", await p.isVisible("#acceptModal"));
  await p.keyboard.press("Escape");

  // 3) 견적: 작성중 편집 → 재계산
  await p.goto(url("quotation-editor.html"));
  check("견적 초기 합계 83,600,000원", (await p.textContent("#totals")).includes("83,600,000원"));
  await p.fill('tr[data-i="0"] [data-f="qty"]', "20");
  await p.waitForTimeout(80);
  check("입력 중 '계산 중…'", (await p.textContent("#calcMsg")).includes("계산 중"));
  await p.waitForTimeout(500);
  check("수량 20 → 모터 A 98,800,000 · 합계 137,940,000원", (await p.textContent('tr[data-i="0"] [data-out="supply"]')) === "98,800,000" && (await p.textContent("#totals")).includes("137,940,000원"));
  check("저장되지 않은 변경 표시", (await p.textContent("#actionbar")).includes("저장되지 않은 변경"));
  check("세율 칸은 입력이 아님(읽기 전용)", (await p.$$('tr[data-i="0"] input')).length === 3);
  await p.fill('tr[data-i="0"] [data-f="qty"]', "0"); await p.waitForTimeout(450);
  check("수량 0 → 행·합계 —, 검증 오류 칩, 승인 요청 비활성", (await p.textContent('tr[data-i="0"] [data-out="supply"]')) === "—" && (await p.textContent("#valChip")).includes("검증 오류") && await p.isDisabled("#reqBtn"));
  await p.fill('tr[data-i="0"] [data-f="qty"]', "1.12345"); await p.waitForTimeout(450);
  check("소수 5번째 자리 입력 차단", (await p.inputValue('tr[data-i="0"] [data-f="qty"]')) === "1.1234");
  // 발송됨 → 수락 모달
  await p.goto(url("quotation-editor.html", "state=sent"));
  const sentBtns = await p.$$eval("#actionbar button", (b) => b.map((x) => x.textContent.trim()));
  check("발송됨 액션: 거절 기록·철회·개정 작성·고객 수락 기록", sentBtns.join(",") === "거절 기록,철회,개정 작성,▶ 고객 수락 기록", sentBtns.join(","));
  check("잠긴 견적: 입력 없음 + 안내", (await p.$$("#rows input")).length === 0 && (await p.textContent("#lockMsg")).includes("작성중 상태에서만"));
  await p.click("text=▶ 고객 수락 기록");
  check("수락 모달: 증빙 참조는 한 줄 입력", await p.evaluate(() => document.querySelector("#accRef").tagName === "INPUT" && document.querySelector("#accRef").type === "text"));
  await p.screenshot({ path: require("path").join(require("os").tmpdir(), "qe-accept-light.png") });
  await p.fill("#accRef", "   "); await p.click("[data-acc-ok]");
  check("공백만 입력 → 칸 아래 오류, 모달 유지", await p.isVisible("[data-acc-err]") && await p.isVisible("#acceptModal"));
  await p.fill("#accRef", "PO-2026-1129-07"); await p.click("[data-acc-ok]");
  await p.waitForTimeout(900);
  check("수락 기록 → 수락됨 + ERP 요청 대기 칩 + 토스트", (await p.textContent("#summary")).includes("수락됨") && (await p.textContent("#summary")).includes("ERP 요청 대기") && (await p.textContent("#toastText")).startsWith("수락을 기록했습니다."));
  // 승인대기 + 관리자: 반려 버튼 글자색
  await p.goto(url("quotation-editor.html", "state=pending"));
  await p.selectOption("#mockViewer", "mgr");
  const rej = await p.evaluate(() => { const b = [...document.querySelectorAll("#actionbar button")].find((x) => x.textContent === "반려"); const s = getComputedStyle(b); return s.color + "|" + s.borderTopColor; });
  check("반려 버튼: 글자 본문색 + 빨강 테두리", rej === "rgb(43, 47, 54)|rgb(229, 72, 77)", rej);

  // 4) Kanban: 메뉴로 이동
  await p.goto(url("opportunity-kanban.html"));
  await p.click('[data-oid="OP-0415"] .c-more');
  await p.click("#cardMenu [data-to='1']");
  check("Kanban 메뉴 이동 → 건수·합계·토스트", (await p.textContent('.c-kcol[data-stage="1"] .c-kcol-h')).includes("6건") && (await p.textContent('.c-kcol[data-stage="1"] .c-kcol-h')).includes("225,000,000") && (await p.textContent('.c-kcol[data-stage="0"] .c-kcol-h')).includes("36,000,000"));
  const shadows = await p.$$eval(".c-kcol, .c-kcard", (els) => els.filter((e) => getComputedStyle(e).boxShadow !== "none").length);
  check("Kanban 열·카드 그림자 없음", shadows === 0, String(shadows));
  // 드래그
  await p.dragAndDrop('[data-oid="OP-0405"]', '.c-kcol[data-stage="1"]');
  check("드래그 역행 → 사유 다이얼로그", await p.isVisible("#backModal"));
  await p.keyboard.press("Escape");
  // 키보드 Shift+F10
  await p.focus('[data-oid="OP-0402"]'); await p.keyboard.press("Shift+F10");
  check("Shift+F10으로 이동 메뉴", await p.isVisible("#cardMenu"));
  await p.keyboard.press("Escape");
  await p.click('[data-oid="OP-0412"] .name', { force: true });
  await p.waitForLoadState();
  check("카드 클릭 = 열기(작업면으로 이동)", p.url().includes("opportunity-workspace.html"), p.url());

  // 5) 고객사 그리드: 요약 보기 행
  await p.goto(url("accounts-grid.html"));
  await p.click("text=대성기계(주)");
  check("요약 보기 행 → 미리보기(소유자만 편집 안내)", await p.isVisible("#preview") && (await p.textContent("#pvOwner")).includes("한민재"));
  await p.screenshot({ path: require("path").join(require("os").tmpdir(), "ag-preview-light.png") });

  // 6) 상태 화면 식별자
  await p.goto(url("states.html"));
  const ids = await p.$$eval("[data-state]", (els) => els.map((e) => `${e.dataset.state}:${e.getAttribute("role")}:${e.getAttribute("aria-busy") || ""}`));
  check("상태 식별자 5종", ["loading", "empty", "no-results", "error", "success"].every((s) => ids.some((x) => x.startsWith(s + ":"))), ids.join(" "));

  // 7) 보완 점검: 품목명 잘림, 내비 하단 문구, 행 hover 배경, tint 버튼, 상태 영역
  for (const w of [1440, 1280]) {
    await p.setViewportSize({ width: w, height: 900 });
    await p.goto(url("quotation-editor.html"));
    const cut = await p.$$eval("#rows tr td:nth-child(2)", (tds) => tds.filter((td) => td.scrollWidth > td.clientWidth).map((td) => td.textContent));
    const nameW = await p.$eval("#rows tr td:nth-child(2)", (td) => Math.round(td.getBoundingClientRect().width));
    check(`${w}: 품목명 잘림 없음(설치 서비스 포함)`, cut.length === 0 && (await p.textContent("#rows")).includes("설치 서비스"), `품목명 열 ${nameW}px, 잘린 행 ${cut.length}`);
  }
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.goto(url("opportunity-workspace.html"));
  const foot = await p.$eval(".p-nav-foot", (e) => { const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects()].length + "|" + getComputedStyle(e).wordBreak; });
  check("내비 하단 문구 어절 단위 줄바꿈(keep-all)", foot.endsWith("keep-all"), foot);
  await p.hover('[data-oid="OP-0410"]');
  const hv = await p.$eval('[data-oid="OP-0410"]', (e) => getComputedStyle(e).backgroundColor);
  check("큐 행 hover 배경 = --p-surface-box(#F7F8FA)", hv === "rgb(247, 248, 250)", hv);
  await p.hover('[data-oid="OP-0412"]');
  check("선택 행 hover는 tint 유지", (await p.$eval('[data-oid="OP-0412"]', (e) => getComputedStyle(e).backgroundColor)) === "rgb(238, 247, 254)");
  const tint = await p.evaluate(() => { const b = document.createElement("button"); b.className = "p-btn tint"; document.body.append(b); const c = getComputedStyle(b).color; b.remove(); return c; });
  check("tint 버튼 글자 = --c-text-tint(라이트 본문색)", tint === "rgb(43, 47, 54)", tint);
  await p.goto(url("accounts-grid.html"));
  await p.hover("#rows tr:nth-child(3)");
  check("그리드 행 hover 배경 = --p-surface-box", (await p.$eval("#rows tr:nth-child(3)", (e) => getComputedStyle(e).backgroundColor)) === "rgb(247, 248, 250)");
  await p.goto(url("states.html"));
  const regions = await p.$$eval("[data-state]", (els) => els.filter((e) => !e.dataset.stateRegion).length);
  check("상태 화면: 모든 data-state에 data-state-region", regions === 0, String(regions));
  await p.goto(url("quotation-editor.html"));
  await p.fill('tr[data-i="0"] [data-f="qty"]', "3"); await p.waitForTimeout(60);
  check("계산 중 영역 data-state=loading + aria-busy", (await p.$eval("#calcMsg", (e) => e.dataset.state + "|" + e.getAttribute("aria-busy"))) === "loading|true");

  check("콘솔 오류 없음", errors.length === 0, errors.join(" | "));
  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? "  — " + r.detail : ""}`);
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
  await browser.close();
})();
