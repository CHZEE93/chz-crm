/* CHZ CRM 2차 목업 가상 데이터 — 목록·Kanban·상세가 같은 데이터를 쓴다.
   단계 이동·실패·수락 결과는 이 브라우저 탭(sessionStorage)에만 남는다. 탭을 닫거나 목업 도구의 `처음 상태로`를 누르면 원래대로. */
"use strict";
const TODAY = "2026-11-30";
const ME = "지은솔";
const STAGES = ["자격 확인", "제안", "협상"];   // 표시명·순서는 서버 설정값(목업은 기본값)
const AVATAR = { 지은솔: ["은솔", ""], 한민재: ["민재", "blue"], 오지후: ["지후", "pink"] };
const ACCOUNTS = {
  세림전자: { id: "A-0031", cat: "제조", owner: ME, phone: "02-0000-3100", contacts: [["김도윤 부장", "구매팀", "dykim@serim.example"], ["이서아 대리", "생산기술팀", "salee@serim.example"]] },
  "대성기계(주)": { id: "A-0102", cat: "제조", owner: "한민재", phone: "02-0000-4400", contacts: [["박서연 과장", "구매팀", "sypark@daesung.example"], ["최도현 차장", "설비팀", "dhchoi@daesung.example"]] },
  우진어패럴: { id: "A-0077", cat: "유통", owner: ME, phone: "031-000-7700", contacts: [["정하린 팀장", "총무팀", "hrjung@woojin.example"]] },
  한빛정밀: { id: "A-0219", cat: "제조", owner: ME, phone: "032-000-2190", contacts: [["오승민 과장", "생산팀", "smoh@hanbit.example"]] },
  청솔물산: { id: "A-0236", cat: "유통", owner: "한민재", phone: "02-0000-2360", contacts: [["유지아 대리", "구매팀", "jayu@chungsol.example"]] },
  다온테크: { id: "A-0253", cat: "서비스", owner: ME, phone: "02-0000-2530", contacts: [["문태오 매니저", "물류팀", "tomoon@daon.example"]] },
  미래산업: { id: "A-0270", cat: "제조", owner: ME, phone: "051-000-2700", contacts: [["강다은 주임", "생산팀", "dekang@mirae.example"]] },
  한결금속: { id: "A-0287", cat: "제조", owner: ME, phone: "055-000-2870", contacts: [["서지호 과장", "자재팀", "jhseo@hangyeol.example"]] },
  가람화학: { id: "A-0304", cat: "제조", owner: ME, phone: "061-000-3040", contacts: [["배수현 차장", "설비팀", "shbae@garam.example"]] },
};
const OPPS_BASE = [
  { id: "OP-0402", name: "연간 공급", acct: "대성기계(주)", amt: 90000000, due: "2026-12-15", stage: 2, owner: "한민재", lastAct: "2026-11-30" },
  { id: "OP-0408", name: "공조 설비 개선", acct: "우진어패럴", amt: 42000000, due: "2026-11-28", stage: 1, owner: ME, lastAct: "2026-11-30" },
  { id: "OP-0412", name: "라인 증설", acct: "세림전자", amt: 85000000, due: "2026-12-20", stage: 1, owner: ME, lastAct: "2026-11-30", quote: { id: "Q-0098", rev: 2, state: "sent", supply: 76000000, total: 83600000, valid: "2026-12-15" } },
  { id: "OP-0405", name: "소모품 연간 계약", acct: "세림전자", amt: 30000000, due: "2026-12-10", stage: 2, owner: ME, lastAct: "2026-11-29" },
  { id: "OP-0410", name: "컨베이어 교체", acct: "대성기계(주)", amt: 36000000, due: "2026-12-12", stage: 1, owner: "한민재", lastAct: "2026-11-28" },
  { id: "OP-0415", name: "설비 교체 건", acct: "한빛정밀", amt: 12000000, due: "2026-12-20", stage: 0, owner: ME, lastAct: "2026-11-27" },
  { id: "OP-0417", name: "예비 부품 공급", acct: "한결금속", amt: 28000000, due: "2026-12-30", stage: 1, owner: ME, lastAct: "2026-11-26" },
  { id: "OP-0419", name: "센서 교체", acct: "가람화학", amt: 22000000, due: "2027-01-20", stage: 1, owner: ME, lastAct: "2026-11-25" },
  { id: "OP-0420", name: "검사 장비 도입", acct: "청솔물산", amt: 18000000, due: "2027-01-15", stage: 0, owner: "한민재", lastAct: "2026-11-24" },
  { id: "OP-0421", name: "물류 자동화 1차", acct: "다온테크", amt: 9500000, due: "2026-12-28", stage: 0, owner: ME, lastAct: "2026-11-22" },
  { id: "OP-0423", name: "포장 라인 점검", acct: "미래산업", amt: 8500000, due: "2027-01-08", stage: 0, owner: ME, lastAct: "2026-11-20" },
  // 종결된 기회 (프리셋 `성공`·`실패`)
  { id: "OP-0398", name: "2라인 감속기 교체", acct: "대성기계(주)", amt: 45000000, due: "2026-11-20", stage: 2, owner: "한민재", lastAct: "2026-11-18", status: "won", closedAt: "2026-11-18", wonAmt: 44000000 },
  { id: "OP-0391", name: "공장 조명 개선", acct: "세림전자", amt: 16000000, due: "2026-11-10", stage: 2, owner: ME, lastAct: "2026-11-09", status: "won", closedAt: "2026-11-09", wonAmt: 15200000 },
  { id: "OP-0401", name: "검사기 증설", acct: "한빛정밀", amt: 21000000, due: "2026-11-25", stage: 1, owner: ME, lastAct: "2026-11-21", status: "lost", closedAt: "2026-11-21", reason: "가격 경쟁력" },
  { id: "OP-0399", name: "창고 랙 교체", acct: "우진어패럴", amt: 13000000, due: "2026-11-30", stage: 0, owner: ME, lastAct: "2026-11-19", status: "lost", closedAt: "2026-11-19", reason: "일정 보류" },
];
const STORE = "chz-crm-v2-opps";
function loadOver() { try { return JSON.parse(sessionStorage.getItem(STORE) || "{}"); } catch (e) { return {}; } }
const OPPS = OPPS_BASE.map((o) => {
  const ov = loadOver()[o.id] || {};
  const r = { status: "open", ...o, ...ov };
  if (o.quote) r.quote = { ...o.quote, ...(ov.quote || {}) };
  return r;
});
function saveOpp(o) {
  const all = loadOver();
  all[o.id] = { stage: o.stage, status: o.status, closedAt: o.closedAt, reason: o.reason, wonAmt: o.wonAmt, quote: o.quote ? { state: o.quote.state } : undefined };
  try { sessionStorage.setItem(STORE, JSON.stringify(all)); } catch (e) { /* 저장소를 쓸 수 없으면 이 화면에서만 */ }
}
function resetOpps() { try { sessionStorage.removeItem(STORE); } catch (e) { /* 무시 */ } }
const oppById = (id) => OPPS.find((o) => o.id === id);

/* 목록 조건: status(open|won|lost) · scope(all|mine) · q · sort(lastAct|amt|due|name) · dir(asc|desc). URL에 둔다. */
const LIST_DEFAULT = { status: "open", scope: "all", q: "", sort: "lastAct", dir: "desc" };
function listParams(src) {
  const p = new URLSearchParams(src ?? location.search);
  const r = { ...LIST_DEFAULT };
  for (const k of Object.keys(r)) if (p.get(k)) r[k] = p.get(k);
  return r;
}
function listQuery(params) {   // 기본값과 다른 것만 URL에 남긴다
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v && v !== LIST_DEFAULT[k]) u.set(k, v);
  return u.toString();
}
function listOpps(params) {
  const q = params.q.trim();
  const rows = OPPS.filter((o) => o.status === params.status && (params.scope === "all" || o.owner === ME) && (!q || (o.name + o.acct + o.id).includes(q)));
  const key = params.sort, sign = params.dir === "asc" ? 1 : -1;
  return rows.sort((a, b) => {
    const x = a[key], y = b[key];
    const c = typeof x === "number" ? x - y : String(x).localeCompare(String(y), "ko");
    return c * sign || a.id.localeCompare(b.id);
  });
}
const STATUS_LABEL = { open: "진행중", won: "성공", lost: "실패" };
function stageChip(o) {
  if (o.status === "won") return '<span class="p-chip success">성공</span>';
  if (o.status === "lost") return '<span class="p-chip fail">실패</span>';
  return `<span class="p-st doing">${STAGES[o.stage]}</span>`;
}
function avatar(owner, sm = true) {
  const [ini, cls] = AVATAR[owner] || [owner.slice(-2), ""];
  return `<span class="p-avatar ${sm ? "sm" : ""} ${cls}" role="img" aria-label="${esc(owner)}" title="${esc(owner)}">${ini}</span>`;
}
const daysFrom = (d) => Math.round((new Date(d) - new Date(TODAY)) / 864e5);
function rel(d) { const n = daysFrom(d); return n === 0 ? "오늘" : n < 0 ? `${-n}일 전` : `${n}일 남음`; }
