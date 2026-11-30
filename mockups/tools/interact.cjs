// 상호작용 점검 (2차 목업): 실제 브라우저에서 클릭·키 입력으로 결과와 닫은 뒤 초점 위치를 확인한다.
// 사용: node mockups/tools/interact.cjs   (playwright 필요, PW_CHROMIUM으로 Chromium 경로 지정 가능)
const { chromium } = require("playwright");
const { pathToFileURL } = require("url");
const path = require("path");
const MOCK = path.resolve(__dirname, "..");
const url = (p, q = "") => pathToFileURL(path.join(MOCK, p)).href + (q ? "?" + q : "");
const results = [];
const check = (group, name, ok, detail = "") => results.push({ group, name, ok: !!ok, detail: ok ? "" : String(detail) });

(async () => {
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const errors = [];
  const fresh = async (w = 1440) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: "light" });
    ctx.on("page", (pg) => { pg.on("pageerror", (e) => errors.push(pg.url() + " " + e.message)); pg.on("console", (m) => m.type() === "error" && errors.push(pg.url() + " " + m.text())); });
    const p = await ctx.newPage();
    return { ctx, p };
  };
  // 현재 초점 요소 설명: data-focus-key > id > 텍스트
  const focus = (p) => p.evaluate(() => { const a = document.activeElement; if (!a || a === document.body) return "body"; return a.closest("[data-focus-key]")?.dataset.focusKey ? "key:" + a.closest("[data-focus-key]").dataset.focusKey : a.id ? "#" + a.id : (a.getAttribute("aria-label") || a.textContent || a.tagName).trim().slice(0, 30); });
  const vis = (p, s) => p.isVisible(s);
  const txt = (p, s) => p.textContent(s).then((t) => t.replace(/\s+/g, " ").trim());
  const wait = (p, ms = 120) => p.waitForTimeout(ms);
  let ctx, p;

  /* ---------- 1. 테마 ---------- */
  ({ ctx, p } = await fresh());
  await p.goto(url("opportunities.html"));
  check("테마", "기본 = 시스템 설정 따름 → light", (await p.evaluate(() => [document.documentElement.dataset.themePref, document.documentElement.dataset.theme].join())) === "system,light");
  await p.click("[data-pop=userMenu]");
  await p.click("[data-theme-choice=dark]");
  check("테마", "다크 선택 → data-theme·color-scheme 변경", (await p.evaluate(() => document.documentElement.dataset.theme + "|" + document.documentElement.style.colorScheme)) === "dark|dark");
  await p.keyboard.press("Escape");
  check("초점", "사용자 메뉴 Esc → 아바타 버튼", (await focus(p)).includes("사용자 메뉴"), await focus(p));
  await p.goto(url("accounts.html"));
  check("테마", "다른 화면에서도 저장값 유지", (await p.evaluate(() => document.documentElement.dataset.theme)) === "dark");
  await p.goto(url("accounts.html", "theme=light"));
  check("테마", "?theme=light가 저장값보다 우선", (await p.evaluate(() => document.documentElement.dataset.theme)) === "light");
  await p.click("[data-pop=userMenu]"); await p.click("[data-theme-choice=system]");
  check("테마", "시스템 설정 따름 선택 + URL 갱신", (await p.evaluate(() => document.documentElement.dataset.themePref + "|" + location.search)) === "system|?theme=system");
  await ctx.close();

  /* ---------- 2. 영업기회 목록 ---------- */
  ({ ctx, p } = await fresh());
  await p.goto(url("opportunities.html"));
  const ids = await p.$$eval("#rows tr", (t) => t.map((r) => r.dataset.oid));
  check("목록", "진행중 11건, 기본 정렬(최근 활동일↓)에서 OP-0412가 3번째", ids.length === 11 && ids[2] === "OP-0412", ids.join(","));
  check("목록", "본문 첫 요소 x = 172 (내비 160 + 여백 12)", (await p.evaluate(() => Math.round(document.querySelector(".c-page > *").getBoundingClientRect().left))) === 172);
  await p.click('#fStatus [data-value="won"]');
  check("목록", "프리셋 `성공` → 2건 + 수락 공급가액 열 + URL status=won", (await p.$$eval("#rows tr", (t) => t.length)) === 2 && (await txt(p, "#thead")).includes("수락 공급가액") && (await p.evaluate(() => location.search)).includes("status=won"));
  await p.click('#fStatus [data-value="open"]');
  await p.click('[data-sort="amt"]');
  check("목록", "예상 공급가액 정렬 → aria-sort=descending, 첫 행 OP-0402", (await p.getAttribute('th:has([data-sort="amt"])', "aria-sort")) === "descending" && (await p.$eval("#rows tr", (r) => r.dataset.oid)) === "OP-0402");
  check("초점", "정렬 후 초점이 정렬 버튼에 남음", (await focus(p)).includes("예상 공급가액"), await focus(p));
  // ⋯ 메뉴 → Esc → 초점 복귀
  await p.click('[data-more="OP-0405"]');
  check("목록", "행 ⋯ 메뉴: 다른 단계 + 실패 처리", (await txt(p, "#rowMenu")).includes("'제안'(으)로 이동") && (await txt(p, "#rowMenu")).includes("실패 처리"));
  const danger = await p.evaluate(() => { const b = document.querySelector("#rowMenu .danger"); return getComputedStyle(b).color + "|" + getComputedStyle(b, "::before").color; });
  check("목록", "실패 처리 글자 = 본문 색, 앞 ⚠ = 빨강", danger.startsWith("rgb(43, 47, 54)") && danger.includes("229, 72, 77"), danger);
  await p.keyboard.press("Escape");
  check("초점", "행 메뉴 Esc → 같은 행 ⋯", (await focus(p)) === "key:more-OP-0405", await focus(p));
  // ⋯ → 앞으로 이동(실행 후, 다시 그려진 행의 ⋯로)
  await p.click('[data-more="OP-0415"]'); await p.click('#rowMenu [data-to="1"]'); await wait(p);
  check("목록", "⋯ → '제안'(으)로 이동: 토스트 + 단계 칩 갱신", (await txt(p, "#toastText")).includes("'설비 교체 건' 기회를 '제안' 단계로 이동했습니다.") && (await txt(p, '#rows tr[data-oid="OP-0415"]')).includes("제안"));
  check("초점", "메뉴 실행 후 → 다시 그려진 같은 행 ⋯", (await focus(p)) === "key:more-OP-0415", await focus(p));
  // ⋯ → 역행 → 사유 다이얼로그 취소
  await p.click('[data-more="OP-0405"]'); await p.click('#rowMenu [data-to="0"]');
  check("목록", "⋯ → 역행 → 사유 다이얼로그", await vis(p, "#backModal"));
  await p.click("#backModal .p-modal-f [data-close]");
  check("초점", "사유 다이얼로그 `취소` → 같은 행 ⋯", (await focus(p)) === "key:more-OP-0405", await focus(p));
  await p.click('[data-more="OP-0405"]'); await p.click("#rowMenu [data-fail]");
  check("목록", "⋯ → 실패 처리 다이얼로그(견적 없는 기회는 철회 칸 없음)", (await vis(p, "#failModal")) && !(await vis(p, "#failQuote")));
  await p.click("#failModal .p-modal-h [data-close]");
  check("초점", "실패 다이얼로그 ✕ → 같은 행 ⋯", (await focus(p)) === "key:more-OP-0405", await focus(p));
  // 행 클릭 → 상세 (정렬 맥락 유지)
  await p.click('#rows tr[data-oid="OP-0412"] td:nth-child(2)');
  await p.waitForLoadState();
  check("목록→상세", "행 클릭 → 상세 페이지(정렬 조건이 URL에 함께)", (await p.evaluate(() => location.pathname.endsWith("opportunity-detail.html") && location.search.includes("id=OP-0412") && location.search.includes("sort=amt"))));
  const nav = await txt(p, "#recnav");
  check("상세", "목록 맥락의 이전·다음 표시(예상 공급가액↓ 순서에서 2 / 11)", nav.includes("2 / 11"), nav);
  await p.click("#nextRec"); await p.waitForLoadState();
  check("상세", "다음 → 같은 정렬의 다음 기회(OP-0408)", (await p.evaluate(() => new URLSearchParams(location.search).get("id"))) === "OP-0408");
  await p.click("#prevRec"); await p.waitForLoadState();
  check("상세", "이전 → OP-0412로 돌아옴", (await p.evaluate(() => new URLSearchParams(location.search).get("id"))) === "OP-0412");
  await p.click("#crumbList"); await p.waitForLoadState(); await wait(p, 200);
  check("상세→목록", "브레드크럼 → 목록 복귀, 정렬 유지(aria-sort)", (await p.getAttribute('th:has([data-sort="amt"])', "aria-sort")) === "descending");
  check("초점", "목록 복귀 후 초점 = 열었던 행의 링크", (await p.evaluate(() => document.activeElement?.closest("tr")?.dataset.oid)) === "OP-0412", await focus(p));
  await ctx.close();

  /* ---------- 3. 영업기회 상세 ---------- */
  ({ ctx, p } = await fresh());
  await p.goto(url("opportunity-detail.html", "id=OP-0412"));
  check("상세", "본문 첫 요소 x = 172, 관련 패널 폭 320", (await p.evaluate(() => [Math.round(document.querySelector(".c-page > *").getBoundingClientRect().left), Math.round(document.querySelector("#related").getBoundingClientRect().width)].join())) === "172,320");
  check("상세", "브레드크럼 `영업기회 › OP-0412 라인 증설`, 3 / 11", (await txt(p, ".c-crumb")).replace(/\s/g, "") === "영업기회›OP-0412라인증설" && (await txt(p, "#recnav")).includes("3 / 11"));
  check("상세", "진행 바: 현재 = aria-current + 글자 `현재`, 완료 = ✓, 성공 = 누를 수 없음", (await txt(p, '[aria-current="step"]')).includes("현재") && (await txt(p, '.c-step[data-step="0"]')).includes("✓") && (await p.getAttribute(".c-step.is-end", "aria-disabled")) === "true");
  // 탭
  await p.click("#t-act");
  check("탭", "활동 탭 클릭 → 패널 전환", (await vis(p, "#p-act")) && !(await vis(p, "#p-ov")));
  await p.keyboard.press("ArrowRight");
  check("탭", "→ 키 → 견적 탭 선택·초점", (await p.getAttribute("#t-q", "aria-selected")) === "true" && (await focus(p)) === "#t-q");
  await p.keyboard.press("End");
  check("탭", "End → 변경 이력", (await p.getAttribute("#t-log", "aria-selected")) === "true" && await vis(p, "#p-log"));
  await p.keyboard.press("Home");
  check("탭", "Home → 개요", (await p.getAttribute("#t-ov", "aria-selected")) === "true");
  await p.click('[data-tab-go="t-act"]');
  check("탭", "개요의 `전체 보기` → 활동 탭", (await p.getAttribute("#t-act", "aria-selected")) === "true");
  // 진행 바 키보드
  await p.focus('[aria-current="step"]'); await p.keyboard.press("ArrowRight");
  check("진행 바", "→ 키로 다음 단계에 초점", (await focus(p)) === "key:step-2", await focus(p));
  // 앞으로 이동
  await p.keyboard.press("Enter"); await wait(p);
  check("진행 바", "협상 클릭 → 이동 + 토스트 + 상태 칩", (await txt(p, "#toastText")) === "'협상' 단계로 이동했습니다." && (await txt(p, "#recState")) === "협상");
  check("초점", "이동 후 → 다시 그려진 같은 단계 버튼", (await focus(p)) === "key:step-2", await focus(p));
  // 역행: Esc
  await p.click('.c-step[data-step="0"]');
  check("진행 바", "앞 단계 클릭 → 사유 다이얼로그, 사유 없으면 확인 비활성", (await vis(p, "#backModal")) && (await p.isDisabled("#backOk")));
  await p.keyboard.press("Escape");
  check("초점", "사유 다이얼로그 Esc → 누른 단계 버튼", (await focus(p)) === "key:step-0", await focus(p));
  await p.click('.c-step[data-step="0"]'); await p.fill("#backReason", "예산 재검토"); await p.click("#backOk"); await wait(p);
  check("진행 바", "사유 입력 후 확인 → 자격 확인으로 역행", (await txt(p, "#recState")) === "자격 확인");
  check("초점", "역행 실행 후 → 다시 그려진 단계 버튼", (await focus(p)) === "key:step-0", await focus(p));
  await p.click("#t-log");
  check("진행 바", "변경 이력 탭에 단계 변경 기록", (await txt(p, "#p-log")).includes("단계 협상 → 자격 확인"));
  // 더보기 메뉴
  await p.click("[data-pop=moreMenu]"); await p.keyboard.press("Escape");
  check("초점", "더보기 메뉴 Esc → ⋯", (await focus(p)) === "key:hdr-more", await focus(p));
  // 활동 기록 모달
  await p.click("[data-focus-key=hdr-act]");
  check("모달", "활동 기록 모달: 첫 초점 = 제목", (await focus(p)) === "#actSubj");
  await p.keyboard.press("Shift+Tab"); await p.keyboard.press("Shift+Tab"); await p.keyboard.press("Shift+Tab"); await p.keyboard.press("Shift+Tab"); await p.keyboard.press("Shift+Tab"); await p.keyboard.press("Shift+Tab"); await p.keyboard.press("Shift+Tab");
  check("모달", "Shift+Tab 반복해도 초점이 모달 안에 갇힘", await p.evaluate(() => document.querySelector("#actModal").contains(document.activeElement)));
  await p.fill("#actSubj", "현장 방문 일정 확정"); await p.click("#actOk"); await wait(p);
  check("모달", "활동 기록 → 토스트 + 활동 수 13", (await txt(p, "#toastText")) === "활동을 기록했습니다." && (await txt(p, "#nAct")) === "13");
  check("초점", "활동 기록 실행 후 → 연 버튼", (await focus(p)) === "key:hdr-act", await focus(p));
  // sticky 헤더
  await p.evaluate(() => { document.querySelector(".p-body").scrollTop = 600; }); await wait(p, 150);
  const st = await p.evaluate(() => { const t = document.querySelector("#titleRow"); return [Math.round(t.getBoundingClientRect().top), t.dataset.stuck, getComputedStyle(t).position].join(); });
  check("상세", "스크롤해도 이름·액션 줄 고정(top 56, stuck)", st === "56,true,sticky", st);
  await p.evaluate(() => { document.querySelector(".p-body").scrollTop = 0; });
  // 실패 처리 (유효 견적 철회 포함)
  await p.click("#failBtn");
  check("실패 처리", "다이얼로그에 함께 철회되는 견적 Q-0098 개정 2(발송됨)", (await vis(p, "#failQuote")) && (await txt(p, "#failQuote")).includes("Q-0098 개정 2 (발송됨)"));
  await p.click("#failModal .p-modal-f [data-close]");
  check("초점", "실패 다이얼로그 `취소` → 실패 처리 버튼", (await focus(p)) === "key:fail", await focus(p));
  await p.click("#failBtn"); await p.fill("#failQReason", "고객 요청"); await p.selectOption("#failReason", "기타");
  check("실패 처리", "기타 사유는 메모 없으면 확인 비활성", await p.isDisabled("#failOk"));
  await p.fill("#failMemo", "내부 사정"); await p.click("#failOk"); await wait(p);
  check("실패 처리", "확정 → 실패 칩 + 진행 바 실패 띠 + 토스트(견적 철회)", (await txt(p, "#recState")) === "실패" && (await txt(p, ".c-step.is-lost")).includes("실패") && (await txt(p, "#toastText")).includes("Q-0098 개정 2를 철회했습니다."));
  check("초점", "실패 처리 후 버튼이 사라짐 → 진행 바 영역 첫 요소", await p.evaluate(() => document.querySelector("#pathBox").contains(document.activeElement)), await focus(p));
  await ctx.close();

  // 고객 수락 기록 바로가기 (새 탭 상태)
  ({ ctx, p } = await fresh());
  await p.goto(url("opportunity-detail.html", "id=OP-0412"));
  await p.click("[data-focus-key=hdr-accept]");
  check("수락", "헤더 `고객 수락 기록` → 수락 모달", await vis(p, "#acceptModal"));
  await p.click("#acceptModal .p-modal-h [data-close]");
  check("초점", "수락 모달 ✕ → 연 버튼", (await focus(p)) === "key:hdr-accept", await focus(p));
  await p.click("[data-focus-key=hdr-accept]"); await p.fill("#accRef", "   "); await p.click("[data-acc-ok]");
  check("수락", "증빙 참조 공백만 → 칸 아래 오류, 모달 유지", (await vis(p, "[data-acc-err]")) && (await vis(p, "#acceptModal")));
  await p.fill("#accRef", "PO-2026-1129-07"); await p.click("[data-acc-ok]"); await wait(p, 800);
  check("수락", "기록 → 성공 칩 + ERP 요청 대기 + 토스트", (await txt(p, "#recState")) === "성공" && (await txt(p, "#related")).includes("ERP 요청 대기") && (await txt(p, "#toastText")).includes("수락을 기록했습니다."));
  check("초점", "수락 후 버튼이 사라짐 → 액션 영역 첫 요소(수락된 견적 보기)", (await focus(p)).includes("수락된 견적 보기"), await focus(p));
  await p.goto(url("opportunities.html", "status=won"));
  check("수락", "목록 `성공` 프리셋에 라인 증설이 보임(같은 탭 세션 유지)", (await p.$$eval("#rows tr", (t) => t.map((r) => r.dataset.oid))).includes("OP-0412"));
  await ctx.close();

  /* ---------- 4. 견적 문서 ---------- */
  ({ ctx, p } = await fresh());
  await p.goto(url("quotation.html", "state=draft"));
  const qw = await p.evaluate(() => { const c = document.querySelector("#itemsCard").getBoundingClientRect(), pn = document.querySelector("#p-doc"); const cs = getComputedStyle(pn); return [Math.round(document.querySelector(".c-page > *").getBoundingClientRect().left), Math.round(c.width), Math.round(pn.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))].join(); });
  check("견적", "본문 첫 요소 x = 172, 품목 카드가 본문 전체 폭(탭 본문 내용 폭과 같음)", qw.split(",")[0] === "172" && qw.split(",")[1] === qw.split(",")[2], qw);
  check("견적", "작성중: 편집 입력 9개, 액션 철회·임시 저장·승인 요청(헤더 오른쪽)", (await p.$$eval(".c-uin", (x) => x.length)) === 9 && (await txt(p, "#actions")).includes("▶ 승인 요청"));
  await p.click("#revBtn");
  check("개정", "개정 드롭다운: 개정 2(최신)·개정 1", (await txt(p, "#revMenu")).includes("개정 2") && (await txt(p, "#revMenu")).includes("개정 1"));
  await p.keyboard.press("ArrowDown");
  check("개정", "메뉴 안 ↓ 키 이동", (await focus(p)).includes("개정 1"), await focus(p));
  await p.keyboard.press("Escape");
  check("초점", "개정 드롭다운 Esc → 개정 버튼", (await focus(p)) === "#revBtn", await focus(p));
  await p.click("#revBtn"); await p.click('[data-rev="1"]');
  check("개정", "개정 1 선택 → 읽기 전용 + `최신 개정은 개정 2입니다. 열기` + 액션 없음", (await p.$$eval(".c-uin", (x) => x.length)) === 0 && (await txt(p, "#oldBanner")).includes("최신 개정은 개정 2입니다") && (await txt(p, "#actions")) === "");
  check("초점", "개정 선택 실행 후 → 개정 버튼", (await focus(p)) === "#revBtn", await focus(p));
  await p.click("#openLatest");
  check("개정", "`열기` → 최신 개정으로 복귀", (await p.$$eval(".c-uin", (x) => x.length)) === 9);
  // 수량 변경 → 합계
  await p.fill('tr[data-i="0"] [data-f="qty"]', "20");
  check("품목", "입력 중 합계 박스 `계산 중…` + aria-busy", (await txt(p, "#calcMsg")) === "계산 중…" && (await p.getAttribute("#calcMsg", "aria-busy")) === "true");
  await wait(p, 450);
  check("품목", "수량 10→20 → 합계 137,940,000원(공급가액 125,400,000 + 세액 12,540,000), 헤더 합계도 갱신", (await txt(p, "#totals")).includes("125,400,000원") && (await txt(p, "#totals")).includes("137,940,000원") && (await txt(p, "#hdrTotal")) === "137,940,000원");
  check("품목", "저장되지 않은 변경 표시", (await txt(p, "#dirtyMsg")).startsWith("저장되지 않은 변경"));
  check("초점", "재계산으로 다시 그려진 뒤에도 같은 수량 칸", await p.evaluate(() => document.activeElement?.dataset.f === "qty" && document.activeElement.closest("tr").dataset.i === "0"));
  // 카탈로그 서랍
  await p.click("#catBtn");
  check("서랍", "카탈로그 서랍 열림, 초점이 서랍 안", (await vis(p, "#catDrawer")) && (await p.evaluate(() => document.querySelector("#catDrawer").contains(document.activeElement))));
  for (let i = 0; i < 14; i++) await p.keyboard.press("Tab");
  check("서랍", "Tab 반복해도 초점이 서랍 안에 갇힘", await p.evaluate(() => document.querySelector("#catDrawer").contains(document.activeElement)));
  await p.click('[data-add^="P-1002"]'); await wait(p);
  check("서랍", "항목 클릭 → 품목 4행, 서랍은 열린 채 추가 수 표시", (await p.$$eval("#rows tr", (x) => x.length)) === 4 && (await vis(p, "#catDrawer")) && (await txt(p, "#catAdded")).includes("1개"));
  await p.keyboard.press("Escape");
  check("초점", "서랍 Esc → `카탈로그에서 추가`", (await focus(p)) === "key:catBtn", await focus(p));
  await p.click("#catBtn"); await p.click("#catDrawer .c-drawer-h [data-close]");
  check("초점", "서랍 ✕ → `카탈로그에서 추가`", (await focus(p)) === "key:catBtn", await focus(p));
  await p.click("#catBtn"); await p.click("#catDrawer .c-drawer-f [data-close]");
  check("초점", "서랍 `닫기` → `카탈로그에서 추가`", (await focus(p)) === "key:catBtn", await focus(p));
  // 철회 사유 다이얼로그
  await p.click("[data-reason=withdraw]"); await p.keyboard.press("Escape");
  check("초점", "철회 다이얼로그 Esc → 철회 버튼", (await focus(p)) === "key:act-withdraw", await focus(p));
  const wd = await p.evaluate(() => { const b = document.querySelector("[data-reason=withdraw]"); return getComputedStyle(b).color + "|" + getComputedStyle(b).borderTopColor; });
  check("견적", "철회 버튼 글자 = 본문 색, 테두리 = 빨강", wd === "rgb(43, 47, 54)|rgb(229, 72, 77)", wd);
  await p.click("#t-hist");
  check("탭", "개정·상태 이력 탭", (await vis(p, "#p-hist")) && (await txt(p, "#p-hist")).includes("철회 — 사유: 수량 변경 요청"));
  await ctx.close();

  ({ ctx, p } = await fresh());
  await p.goto(url("quotation.html", "state=sent"));
  check("견적", "발송됨: 거절 기록·철회·개정 작성·▶ 고객 수락 기록", (await txt(p, "#actions")).includes("거절 기록") && (await txt(p, "#actions")).includes("▶ 고객 수락 기록") && (await p.$$eval(".c-uin", (x) => x.length)) === 0);
  await p.click("[data-modal=acceptModal]"); await p.click("#acceptModal .p-modal-f [data-close]");
  check("초점", "수락 모달 `취소` → ▶ 고객 수락 기록", (await focus(p)) === "key:act-primary", await focus(p));
  await p.click("[data-modal=acceptModal]"); await p.fill("#accRef", "https://docs.example/po/1129"); await p.click("[data-acc-ok]"); await wait(p, 800);
  check("수락", "견적에서 수락 → 수락됨 + ERP 요청 대기 + 수락 증빙 카드", (await txt(p, "#stateChip")).includes("수락됨") && (await txt(p, "#stateChip")).includes("ERP 요청 대기") && await vis(p, "#evidence"));
  check("초점", "수락 후 액션이 비면 → 액션 영역 자체", (await p.evaluate(() => document.activeElement?.id)) === "actions", await focus(p));
  await p.goto(url("quotation.html", "state=sent"));
  await p.click("[data-reason=revise]"); await p.fill("#rsReason", "수량 조정"); await p.click("#rsOk"); await wait(p);
  check("개정", "개정 작성 → 개정 3 작성중, 편집 가능", (await txt(p, "#revBtn")) === "개정 3" && (await p.$$eval(".c-uin", (x) => x.length)) === 9 && (await txt(p, "#toastText")) === "개정 3을 작성했습니다.");
  check("초점", "개정 작성 후 버튼이 사라짐 → 액션 영역 첫 요소", await p.evaluate(() => document.querySelector("#actions").contains(document.activeElement)), await focus(p));
  // 목업 도구 (접힘)
  check("견적", "목업 도구는 기본 접힘", !(await p.getAttribute("#mockTools", "open")));
  await ctx.close();

  // 폭별 품목 편집 가능 여부
  for (const [w, n] of [[1100, 9], [1099, 0], [768, 0], [390, 0]]) {
    ({ ctx, p } = await fresh(w));
    await p.goto(url("quotation.html", "state=draft"));
    const inputs = await p.$$eval(".c-uin", (x) => x.length);
    const note = await vis(p, "#narrowNote");
    check("폭", `${w}px 작성중 견적: 편집 입력 ${n}개${n ? "" : " + 안내 문구"}`, inputs === n && note === !n, `inputs ${inputs}, note ${note}`);
    await ctx.close();
  }

  /* ---------- 5. 고객사 ---------- */
  ({ ctx, p } = await fresh());
  await p.goto(url("accounts.html", "preview=1"));
  check("고객사", "요약 보기 행 → 서랍(요약 보기 칩·소유자 안내, 편집 버튼 없음)", (await vis(p, "#acctDrawer")) && (await txt(p, "#dwBody")).includes("편집은 소유자(한민재)만") && !(await txt(p, "#dwFoot")).includes("수정"));
  await p.keyboard.press("Escape");
  check("초점", "고객사 서랍 Esc → 그 행의 이름 버튼", (await focus(p)) === "key:open-A-0102", await focus(p));
  await p.click('[data-focus-key="acct-A-0031"] td:nth-child(3)');
  check("고객사", "자기 소유 행 클릭 → 서랍(진행 중 영업기회 링크)", (await txt(p, "#dwBody")).includes("라인 증설"));
  await p.click("#acctDrawer .c-drawer-h [data-close]");
  check("초점", "고객사 서랍 ✕ → 그 행의 이름 버튼", (await focus(p)) === "key:open-A-0031", await focus(p));
  await p.click("#catBtn"); await p.click("#catMenu .p-menu-item >> nth=1");
  check("초점", "분류 메뉴 항목 실행 후 → 분류 버튼", (await focus(p)) === "#catBtn", await focus(p));
  await ctx.close();

  /* ---------- 6. Kanban ---------- */
  ({ ctx, p } = await fresh());
  await p.goto(url("opportunity-kanban.html"));
  check("Kanban", "진행 단계 열 3개(성공·실패 열 없음), 카드 11장", (await p.$$eval(".c-kcol", (x) => x.length)) === 3 && (await p.$$eval(".c-kcard", (x) => x.length)) === 11);
  await p.click('[data-oid="OP-0405"] .c-more'); await p.click('#cardMenu [data-to="0"]');
  check("Kanban", "카드 ⋯ → 역행 → 사유 다이얼로그", await vis(p, "#backModal"));
  await p.keyboard.press("Escape");
  check("초점", "Kanban 사유 다이얼로그 Esc → 그 카드 ⋯", (await focus(p)) === "key:more-OP-0405", await focus(p));
  await p.focus('[data-oid="OP-0410"]'); await p.keyboard.press("Shift+F10");
  check("Kanban", "Shift+F10 → 카드 메뉴", await vis(p, "#cardMenu"));
  await p.keyboard.press("Escape");
  check("초점", "카드 메뉴 Esc → 그 카드", (await focus(p)) === "key:card-OP-0410", await focus(p));
  await p.click('[data-oid="OP-0410"] .c-more'); await p.click('#cardMenu [data-to="2"]'); await wait(p);
  check("Kanban", "⋯ → 협상으로 이동 → 열 건수 갱신 + 토스트", (await txt(p, "#kh2")).includes("3건") && (await txt(p, "#toastText")).includes("'협상' 단계로 이동했습니다."));
  check("초점", "이동 후 → 다시 그려진 카드 ⋯", (await focus(p)) === "key:more-OP-0410", await focus(p));
  await p.click('[data-oid="OP-0421"]', { position: { x: 60, y: 40 } }); await p.waitForLoadState();
  check("Kanban", "카드 클릭 → 그 기회의 상세 페이지", (await p.evaluate(() => new URLSearchParams(location.search).get("id"))) === "OP-0421" && (await txt(p, "#recName")) === "물류 자동화 1차");
  check("Kanban→상세", "보드 순서(예상 수주일↑) 기준 이전·다음 표시", /\d+ \/ 11/.test(await txt(p, "#recnav")), await txt(p, "#recnav"));
  await p.click("#crumbList"); await p.waitForLoadState(); await wait(p, 200);
  check("상세→Kanban", "브레드크럼 → 온 보기(Kanban)로 복귀", (await p.evaluate(() => location.pathname.endsWith("opportunity-kanban.html"))));
  check("초점", "Kanban 복귀 후 초점 = 열었던 카드", (await focus(p)) === "key:card-OP-0421", await focus(p));
  await ctx.close();

  /* ---------- 7. 상태 ---------- */
  ({ ctx, p } = await fresh());
  await p.goto(url("states.html"));
  const kinds = await p.$$eval("[data-state]", (x) => [...new Set(x.map((e) => e.dataset.state))].sort().join(","));
  check("상태", "상태 5종 data-state 모두 있음", kinds === "empty,error,loading,no-results,success", kinds);
  await p.click("#showToast");
  check("상태", "토스트 띄우기", (await vis(p, "#toast")) && (await txt(p, "#toastText")) === "세림전자를 등록했습니다.");
  await ctx.close();

  await browser.close();
  const pass = results.filter((r) => r.ok).length;
  const groups = [...new Set(results.map((r) => r.group))];
  for (const g of groups) {
    console.log(`\n[${g}]`);
    results.filter((r) => r.group === g).forEach((r) => console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? "  — " + r.detail : ""}`));
  }
  const fp = results.filter((r) => r.group === "초점");
  console.log(`\n합계 ${pass}/${results.length} 통과 (초점 복귀 ${fp.filter((r) => r.ok).length}/${fp.length}) · 콘솔·페이지 오류 ${errors.length}건`);
  errors.forEach((e) => console.log("  오류:", e));
  process.exit(pass === results.length && !errors.length ? 0 : 1);
})();
