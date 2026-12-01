#!/usr/bin/env node
/**
 * 서버 오류 코드 목록 추출 (FE-03b 오류 매핑표 동기화 검사용).
 *
 * 원천 두 가지를 읽는다 — OpenAPI에는 코드 열거값이 없어서(Problem.code는 string) 거기서 가져올 수 없다.
 *  1) 백엔드 구현: backend/src/**\/*.py
 *     - 필드 코드: shared/error_codes.py 의 DOCUMENTED_FIELD_CODES·F07_FIELD_CODES
 *     - 최상위 코드: `ApiError(4xx, "CODE"` / `problem_response(...)` / `problem_body(...)` 형태, errors.py `_HTTP_CODES`
 *     - nextAction: `next_action="X"`
 *  2) 계약 문서: docs/architecture/api-conventions.md §6.1·§6.2·§6.3 표
 *
 *   node scripts/contract-codes.mjs      # JSON 출력
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const BACKEND_SRC = resolve(root, '../backend/src/chz_crm');
export const API_DOC = resolve(root, '../docs/architecture/api-conventions.md');

function pyFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== '__pycache__' && name !== 'devtools') out.push(...pyFiles(p));
    } else if (name.endsWith('.py')) out.push(p);
  }
  return out;
}

const CODE = '[A-Z][A-Z0-9_]+';

function frozenset(src, name) {
  const m = new RegExp(`${name}[^=]*=\\s*frozenset\\(\\s*\\{([\\s\\S]*?)\\}\\s*\\)`).exec(src);
  if (!m) throw new Error(`error_codes.py에서 ${name}을 찾지 못했습니다`);
  return [...m[1].matchAll(new RegExp(`"(${CODE})"`, 'g'))].map((x) => x[1]);
}

export function backendCodes() {
  if (!existsSync(BACKEND_SRC)) throw new Error(`백엔드 소스가 없습니다: ${BACKEND_SRC}`);
  const ec = readFileSync(join(BACKEND_SRC, 'shared/error_codes.py'), 'utf8');
  const field = new Set([...frozenset(ec, 'DOCUMENTED_FIELD_CODES'), ...frozenset(ec, 'F07_FIELD_CODES')]);
  const response = new Set();
  const nextActions = new Set();
  for (const f of pyFiles(BACKEND_SRC)) {
    const src = readFileSync(f, 'utf8');
    // ApiError(409, "CODE", …) / problem_response(400, "CODE", …) / problem_body(500, "CODE", …) / (400, "CODE", "Title") 튜플
    for (const m of src.matchAll(new RegExp(`\\(\\s*\\d{3}\\s*,\\s*"(${CODE})"`, 'g'))) response.add(m[1]);
    // _HTTP_CODES: 400: ("BAD_REQUEST", "Bad Request") / .get(status, ("HTTP_ERROR", …))
    for (const m of src.matchAll(new RegExp(`(?:\\d{3}:|,)\\s*\\(\\s*"(${CODE})"\\s*,\\s*"[A-Z]`, 'g'))) response.add(m[1]);
    for (const m of src.matchAll(new RegExp(`next_action\\s*=\\s*"(${CODE})"`, 'g'))) nextActions.add(m[1]);
  }
  // 상태 상수로 만든 코드(idempotency.key_required: KEY_REQUIRED_STATUS)
  for (const f of pyFiles(BACKEND_SRC)) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(new RegExp(`ApiError\\(\\s*[A-Z_]+_STATUS\\s*,\\s*"(${CODE})"`, 'g'))) response.add(m[1]);
  }
  return { field: [...field].sort(), response: [...response].sort(), nextActions: [...nextActions].sort() };
}

function section(md, startRe, endRe) {
  const s = md.search(startRe);
  if (s < 0) throw new Error(`문서 절을 찾지 못했습니다: ${startRe}`);
  const rest = md.slice(s);
  const nl = rest.indexOf('\n') + 1;
  const e = rest.slice(nl).search(endRe);
  return e < 0 ? rest : rest.slice(0, nl + e);
}

/** 표 행의 n번째 칸(0부터)에 있는 `CODE`들 */
function tableColumnCodes(text, col) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('|') || /^\|\s*-/.test(line)) continue;
    const cells = line.split('|').slice(1, -1);
    const cell = cells[col] ?? '';
    for (const m of cell.matchAll(new RegExp('`(' + CODE + ')`', 'g'))) out.push(m[1]);
  }
  return out;
}

export function docCodes() {
  if (!existsSync(API_DOC)) throw new Error(`계약 문서가 없습니다: ${API_DOC}`);
  const md = readFileSync(API_DOC, 'utf8').replace(/\r\n/g, '\n');
  const s61 = section(md, /^### 6\.1 /m, /^### /m);
  const s62 = section(md, /^### 6\.2 /m, /^### /m);
  const s63 = section(md, /^### 6\.3 /m, /^## /m);
  // §6.2: 409 표(코드·nextAction) + "422 업무 세부 코드" 문단
  const conflict = tableColumnCodes(s62, 0);
  const nextActions = tableColumnCodes(s62, 2);
  const detailLine = s62.split('\n').find((l) => l.includes('422 업무 세부 코드')) ?? '';
  const business422 = [...detailLine.split('공통 입력 검증 코드')[0].matchAll(new RegExp('`(' + CODE + ')`', 'g'))].map((m) => m[1]);
  // §6.3: 두 표 — "응답 `code`" 표 / "`errors[].code`" 표
  const idx = s63.indexOf('**`errors[].code`');
  if (idx < 0) throw new Error('§6.3 필드 코드 표를 찾지 못했습니다');
  const common = { response: tableColumnCodes(s63.slice(0, idx), 0), field: tableColumnCodes(s63.slice(idx), 0) };
  const statusCodes = tableColumnCodes(s61, 1);
  return {
    statusTable: [...new Set(statusCodes)].sort(),
    conflict: [...new Set(conflict)].sort(),
    nextActions: [...new Set(nextActions)].sort(),
    business422: [...new Set(business422)].sort(),
    common,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify({ backend: backendCodes(), docs: docCodes() }, null, 2));
}
