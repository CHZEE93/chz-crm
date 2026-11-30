// 명도 대비 계산 — design-system-mapping §11의 조합을 pallet.css·crm-ext.css의 실제 값으로 다시 계산한다.
// 사용: node mockups/tools/contrast.mjs        (기준 미달인 "필수" 조합이 있으면 종료 코드 1)
// WCAG 2.x 상대 휘도 공식. 반투명 값은 쓰지 않는다. 브라우저 렌더링 측정값이 아니라 토큰 값 계산이다.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const pallet = readFileSync(join(here, "../assets/pallet.css"), "utf8");
const ext = readFileSync(join(here, "../assets/crm-ext.css"), "utf8");

const blocks = (css, selector) => {
  const out = {};
  const re = new RegExp(selector.replace(/[[\]"().]/g, "\\$&") + "\\s*\\{([^}]*)\\}", "g");
  for (const m of css.matchAll(re)) for (const d of m[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  return out;
};
const light = blocks(pallet, ":root");
const dark = { ...light, ...blocks(pallet, ':root[data-theme="dark"]') };
const extLight = blocks(ext, ":root");
const extDark = { ...extLight, ...blocks(ext, ':root[data-theme="dark"]') };
const themes = { light: { ...light, ...extLight }, dark: { ...dark, ...extDark } };

function resolve(v, t) {
  let s = v;
  for (let i = 0; i < 5 && /var\(/.test(s); i++) s = s.replace(/var\((--[\w-]+)\)/g, (_, n) => themes[t][n] ?? "?");
  return s.trim();
}
const hex = (s) => { const m = s.match(/^#([0-9a-f]{6})$/i); if (!m) throw new Error("hex 아님: " + s); return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255); };
const lum = (c) => { const [r, g, b] = hex(c).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const color = (tok, t) => (tok.startsWith("#") ? tok : resolve(`var(${tok})`, t));

// 고정 색(스킬 원본에 직접 적힌 값)
const fixedLight = {
  "chip.check.bg": "#FDEBDF", "chip.check.fg": "#C2410C", "chip.done.bg": "#6B7280", "chip.done.fg": "#FFFFFF", "toast.fg": "#FFFFFF", "toast.link": "#9CC4FF",
  // 아바타 배경(스킬 .p-avatar 기본·blue·pink, tokens.md의 연초록은 CSS 미정의 참고값)
  "avatar.default.bg": "#E3DDF8", "avatar.blue.bg": "#C6D9F7", "avatar.pink.bg": "#F9D0DE", "avatar.green.bg": "#D6F0E0",
  "avatar.default.fg": "#6A54B8", "avatar.blue.fg": "#3F6FB0", "avatar.pink.fg": "#B04870",
};
const fixedDark = { ...fixedLight, "chip.check.bg": "#493629", "chip.check.fg": "#FFD1AC", "chip.done.bg": "#435268", "chip.done.fg": "#E9F0F7",
  "avatar.default.bg": "#3D3556", "avatar.default.fg": "#E0D2FF", "avatar.blue.bg": "#2E4560", "avatar.blue.fg": "#CEE3FF", "avatar.pink.bg": "#513343", "avatar.pink.fg": "#FFD1E0" };
const fx = (k, t) => (t === "light" ? fixedLight : fixedDark)[k];

// [구분, 설명, 글자, 배경, 기준]  구분: C=글자색 교체(--c-*), A=본문·보조 규칙, X=승인된 예외(기록만), N=참고
const rows = [
  ["C", "링크 `--c-text-link` / 표면", "--c-text-link", "--p-surface"],
  ["C", "링크 `--c-text-link` / 박스", "--c-text-link", "--p-surface-box"],
  ["C", "링크 `--c-text-link` / 보조 표면", "--c-text-link", "--p-surface-sub"],
  ["C", "링크 `--c-text-link` / tint", "--c-text-link", "--p-tint"],
  ["C", "선택 행 이름 `--c-text-selected` / tint", "--c-text-selected", "--p-tint"],
  ["C", "활성 내비·탭 `--c-text-selected` / 표면", "--c-text-selected", "--p-surface"],
  ["C", "아웃라인 버튼 `--c-text-outline` / 표면", "--c-text-outline", "--p-surface"],
  ["C", "오류 안내 `--c-text-error` / 표면", "--c-text-error", "--p-surface"],
  ["C", "오류 안내 `--c-text-error` / 오류 배경", "--c-text-error", "--p-danger-bg"],
  ["C", "위험 행위 `--c-text-danger-action` / 표면", "--c-text-danger-action", "--p-surface"],
  ["C", "강조 금액 `--c-text-accent` / 박스 (추가)", "--c-text-accent", "--p-surface-box"],
  ["C", "tint 버튼 글자 `--c-text-tint` / `--p-info-bg` (추가)", "--c-text-tint", "--p-info-bg"],
  ["N", "아웃라인 글자색 `--c-text-outline` / `--p-info-bg` → tint 버튼에 쓰지 않음", "--c-text-outline", "--p-info-bg"],
  ["A", "보조 `--p-text-2` / 행 hover(`--p-surface-box`로 덮어씀)", "--p-text-2", "--p-surface-box"],
  ["A", "아바타 이니셜(기본) — 라이트 `--p-text`(c-aa 덮어씀), 다크 스킬 원본", { light: "--p-text", dark: "avatar.default.fg" }, "avatar.default.bg"],
  ["A", "아바타 이니셜(blue) — 라이트 `--p-text`, 다크 스킬 원본", { light: "--p-text", dark: "avatar.blue.fg" }, "avatar.blue.bg"],
  ["A", "아바타 이니셜(pink) — 라이트 `--p-text`, 다크 스킬 원본", { light: "--p-text", dark: "avatar.pink.fg" }, "avatar.pink.bg"],
  ["N", "아바타 이니셜 스킬 원본 글자색(기본·blue·pink) — 라이트 미달이라 덮어씀", { light: "avatar.default.fg", dark: "avatar.default.fg" }, "avatar.default.bg"],
  ["N", "  〃 blue", { light: "avatar.blue.fg", dark: "avatar.blue.fg" }, "avatar.blue.bg"],
  ["N", "  〃 pink", { light: "avatar.pink.fg", dark: "avatar.pink.fg" }, "avatar.pink.bg"],
  ["N", "아바타 연초록(tokens.md, CSS 미정의) / 본문 색 — 다크 값 없음, 다크 열 무시", { light: "--p-text", dark: "--p-text" }, { light: "avatar.green.bg", dark: "avatar.green.bg" }],
  // 2차 목업 확장 컴포넌트 (crm-layout-proposal.md)
  ["C", "단계 진행 바 현재 단계 `--c-text-selected` / tint (2차)", "--c-text-selected", "--p-tint"],
  ["A", "단계 진행 바 `현재` 보조 글자 `--p-text` / tint (2차)", "--p-text", "--p-tint"],
  ["A", "단계 진행 바 완료 단계(✓) `--p-text` / 박스 (2차)", "--p-text", "--p-surface-box"],
  ["A", "단계 진행 바 성공 띠 `--p-text` / `--p-teal-bg` (2차)", "--p-text", "--p-teal-bg"],
  ["A", "단계 진행 바 실패 띠 `--p-text` / `--p-danger-bg` (2차)", "--p-text", "--p-danger-bg"],
  ["C", "탭 선택 `--c-text-selected` / 표면 (2차)", "--c-text-selected", "--p-surface"],
  ["C", "브레드크럼 링크 `--c-text-link` / 표면 (2차)", "--c-text-link", "--p-surface"],
  ["A", "정보 띠(이전 개정·요약 보기 안내) `--p-text` / tint (2차)", "--p-text", "--p-tint"],
  ["A", "보기 전환 링크 `--p-text` / 트랙 (2차)", "--p-text", "--p-track"],
  ["X", "aria-disabled 버튼 `--p-text-3` / 표면 (비활성 컨트롤 예외, 2차)", "--p-text-3", "--p-surface"],
  ["A", "내비 하단 문구 `--p-text-2` / 표면(스킬 --p-text-3 2.42에서 바꿈)", "--p-text-2", "--p-surface"],
  ["A", "본문 `--p-text` / 표면", "--p-text", "--p-surface"],
  ["A", "본문 `--p-text` / 캔버스", "--p-text", "--p-canvas"],
  ["A", "본문 `--p-text` / 보조 표면", "--p-text", "--p-surface-sub"],
  ["A", "본문 `--p-text` / 트랙(세그먼트)", "--p-text", "--p-track"],
  ["A", "본문 `--p-text` / tint", "--p-text", "--p-tint"],
  ["A", "보조 `--p-text-2` / 표면", "--p-text-2", "--p-surface"],
  ["A", "보조 `--p-text-2` / 박스", "--p-text-2", "--p-surface-box"],
  ["N", "보조 `--p-text-2` / 보조 표면 → 본문색 사용", "--p-text-2", "--p-surface-sub"],
  ["N", "보조 `--p-text-2` / 트랙 → 본문색 사용", "--p-text-2", "--p-track"],
  ["N", "보조 `--p-text-2` / tint → 본문색 사용", "--p-text-2", "--p-tint"],
  ["N", "흐린 `--p-text-3` / 표면 → 읽는 글자에 쓰지 않음", "--p-text-3", "--p-surface"],
  ["N", "링크색 `--c-text-link` / 캔버스 → 링크를 캔버스에 두지 않음", "--c-text-link", "--p-canvas"],
  ["X", "Primary 버튼 글자 / `--p-primary`", "--p-on-primary", "--p-primary"],
  ["X", "Primary 버튼 글자 / `--p-primary-strong`", "--p-on-primary", "--p-primary-strong"],
  ["X", "상태 글자 대기 `--p-wait` / 표면", "--p-wait", "--p-surface"],
  ["X", "상태 글자 주황 `--p-orange` / 표면 (단가 수정됨)", "--p-orange", "--p-surface"],
  ["X", "상태 칩 진행 `--p-primary-strong` / tint", "--p-primary-strong", "--p-tint"],
  ["X", "상태 칩 성공 `--p-teal` / `--p-teal-bg`", "--p-teal", "--p-teal-bg"],
  ["X", "상태 칩 실패 `--p-danger` / `--p-danger-bg`", "--p-danger", "--p-danger-bg"],
  ["X", "상태 칩 지연(빨강 아웃라인) `--p-danger` / 표면", "--p-danger", "--p-surface"],
  ["X", "분류 칩 `--p-info-fg` / `--p-info-bg`", "--p-info-fg", "--p-info-bg"],
  ["X", "회색 칩 `--p-text-2` / 트랙 (철회됨·요약 보기)", "--p-text-2", "--p-track"],
  ["X", "점검 칩(살구) 글자 / 배경", "chip.check.fg", "chip.check.bg"],
  ["X", "완료 칩 글자 / 배경", "chip.done.fg", "chip.done.bg"],
  ["X", "placeholder(스킬이 `--p-text-2`로 지정) / 표면", "--p-text-2", "--p-surface"],
  ["N", "토스트 글자 / `--p-toast`", "toast.fg", "--p-toast"],
  ["N", "토스트 되돌리기 링크(고정 `#9CC4FF`) / `--p-toast`", "toast.link", "--p-toast"],
];

const get = (tok, t) => { if (typeof tok === "object") tok = tok[t]; return tok.startsWith("--") ? color(tok, t) : fx(tok, t); };
let failed = 0;
const lines = ["| 구분 | 조합 | 라이트 | 다크 | 판정 |", "|---|---|---|---|---|"];
for (const [kind, label, fg, bg] of rows) {
  const r = {};
  for (const t of ["light", "dark"]) r[t] = ratio(get(fg, t), get(bg, t));
  const pass = r.light >= 4.5 && r.dark >= 4.5;
  let verdict;
  if (kind === "C" || kind === "A") { verdict = pass ? "통과" : "**미달**"; if (!pass) failed++; }
  else if (kind === "X") verdict = pass ? "통과(예외 목록)" : "예외(오너 승인)";
  else verdict = pass ? "통과(참고)" : "미달 — 쓰지 않음(참고)";
  lines.push(`| ${kind} | ${label} | ${r.light.toFixed(2)} (${get(fg, "light")} / ${get(bg, "light")}) | ${r.dark.toFixed(2)} | ${verdict} |`);
}
console.log(lines.join("\n"));
console.log(`\n필수(C·A) 미달: ${failed}건`);
process.exit(failed ? 1 : 0);
