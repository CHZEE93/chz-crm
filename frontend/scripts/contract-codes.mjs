#!/usr/bin/env node
/**
 * 서버 오류 코드 목록 추출 (FE-03b 오류 매핑표 동기화 검사용).
 *
 * 원천 두 가지:
 *  1) OpenAPI 열거값: backend/openapi/openapi.json 의 Problem.code · Problem.nextAction · FieldError.code
 *     (F-07b — 백엔드 소스를 읽지 않는다)
 *  2) 계약 문서: docs/architecture/api-conventions.md §6.1·§6.2·§6.3 표 (상태·409·422 분류 검사용)
 *
 *   node scripts/contract-codes.mjs      # JSON 출력
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const OPENAPI = resolve(root, '../backend/openapi/openapi.json');
export const API_DOC = resolve(root, '../docs/architecture/api-conventions.md');

const CODE = '[A-Z][A-Z0-9_]+';

function enumOf(prop) {
  const found = prop?.enum ?? prop?.anyOf?.find((x) => Array.isArray(x.enum))?.enum;
  if (!found) throw new Error('OpenAPI 열거값을 찾지 못했습니다');
  return [...found].sort();
}

export function openapiCodes() {
  if (!existsSync(OPENAPI)) throw new Error(`OpenAPI 파일이 없습니다: ${OPENAPI}`);
  const schemas = JSON.parse(readFileSync(OPENAPI, 'utf8')).components.schemas;
  return {
    response: enumOf(schemas.Problem.properties.code),
    nextActions: enumOf(schemas.Problem.properties.nextAction),
    field: enumOf(schemas.FieldError.properties.code),
  };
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
  console.log(JSON.stringify({ openapi: openapiCodes(), docs: docCodes() }, null, 2));
}
