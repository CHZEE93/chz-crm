/**
 * FE-03b 오류 코드 매핑표 — 서버(백엔드 구현)·계약 문서(api §6)의 코드 목록과 어긋나면 실패한다.
 * 원천은 ../backend/src, ../docs/architecture/api-conventions.md (scripts/contract-codes.mjs).
 * scripts/ci.sh는 프론트 이미지에 이 두 경로를 함께 넣는다.
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ApiError,
  FIELD_CODES,
  MESSAGES_KO,
  NEXT_ACTIONS,
  RESPONSE_CODES,
  codesUsingServerMessage,
  describeError,
  networkProblem,
  nonProblem,
  problemFromBody,
  type Problem,
} from '../src/api';
import { docCodes, openapiCodes } from '../scripts/contract-codes.mjs';

const be = openapiCodes();
const doc = docCodes();
const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort();

describe('매핑표 ↔ 서버·문서 코드 목록', () => {
  it('§6.3 공통 검증 코드는 29종(최상위 7 + 필드 22)', () => {
    expect(doc.common.response.length + doc.common.field.length).toBe(29);
  });

  it('응답 code: 매핑표 = OpenAPI 열거값 ∪ 문서 §6.1·§6.2·§6.3', () => {
    const want = sorted([...be.response, ...doc.statusTable, ...doc.conflict, ...doc.common.response]);
    expect(sorted(Object.keys(RESPONSE_CODES))).toEqual(want);
  });

  it('errors[].code: 매핑표 = OpenAPI 필드 코드 ∪ 문서 §6.3·§6.2 422 업무 세부 코드', () => {
    const want = sorted([...be.field, ...doc.common.field, ...doc.business422]);
    expect(sorted(Object.keys(FIELD_CODES))).toEqual(want);
  });

  it('OpenAPI 필드 코드와 문서 필드 코드가 같다(계약 일치 확인)', () => {
    expect(sorted(be.field)).toEqual(sorted([...doc.common.field, ...doc.business422]));
  });

  it('nextAction: 매핑표 = 문서 §6.2 ∪ OpenAPI 열거값', () => {
    expect(sorted(Object.keys(NEXT_ACTIONS))).toEqual(sorted([...doc.nextActions, ...be.nextActions]));
  });

  it('문구 키는 모두 존재', () => {
    for (const d of [...Object.values(RESPONSE_CODES), ...Object.values(FIELD_CODES)]) {
      if (d.messageKey) expect(MESSAGES_KO[d.messageKey]).toBeTruthy();
    }
  });

  it('§6.2 409 코드의 상태는 409, §6.3 최상위 코드의 상태는 표와 같다', () => {
    for (const c of doc.conflict) expect(RESPONSE_CODES[c]!.status).toBe(409);
    expect(RESPONSE_CODES.VALIDATION_ERROR!.status).toBe(422);
    expect(RESPONSE_CODES.IDEMPOTENCY_KEY_REQUIRED!.status).toBe(400);
  });
});

const req = { method: 'POST', url: '/api/v1/x' };
// 서버가 새 코드를 먼저 내는 경우를 흉내 내려고 코드 자리는 문자열로 둔다(생성 타입은 리터럴 유니온)
type LooseProblem = Omit<Problem, 'code' | 'nextAction' | 'errors'> & {
  code: string;
  nextAction: string | null;
  errors: { field: string; code: string; message: string }[];
};
const body = (status: number, code: string, extra: Partial<LooseProblem> = {}): LooseProblem => ({
  type: 'about:blank',
  title: 'T',
  status,
  code,
  detail: null,
  traceId: 'a'.repeat(32),
  errors: [],
  nextAction: null,
  related: [],
  ...extra,
});
const err = (status: number, code: string, extra: Partial<LooseProblem> = {}) =>
  new ApiError(problemFromBody(status, body(status, code, extra) as unknown as Problem, null), req);

describe('describeError', () => {
  it('문서 문구 + nextAction 버튼(코드별 이름) + related + 요청 참조', () => {
    const d = describeError(
      err(409, 'ALREADY_CONVERTED', { nextAction: 'OPEN_RESULT', detail: '서버 문구', related: [{ type: 'opportunity', id: 'o1', label: 'OP-0412' }] }),
    );
    expect(d).toMatchObject({ display: 'banner', message: '이미 전환된 Lead입니다.', known: true, traceId: 'a'.repeat(32) });
    expect(d.action).toEqual({ nextAction: 'OPEN_RESULT', effect: 'openRelated', label: '전환 결과 보기' });
    expect(d.related[0]!.id).toBe('o1');
  });

  it('문서 문구가 없는 코드는 서버 detail 그대로', () => {
    // FE-03c: LEAD_STEP_SKIPPED 등 409 업무 규칙 9개는 화면 문구가 생겨(아래 describe) 문구 없는 코드로 바꿨다
    const d = describeError(err(503, 'SERVICE_UNAVAILABLE', { detail: '점검 중입니다. 잠시 후 다시 시도해 주세요.', nextAction: 'RETRY_LATER' }));
    expect(d.message).toBe('점검 중입니다. 잠시 후 다시 시도해 주세요.');
    expect(d.action).toEqual({ nextAction: 'RETRY_LATER', effect: 'retryLater', label: '새로고침' });
    const s = describeError(err(409, 'LEAD_STEP_SKIPPED', { detail: '먼저 연락을 시작해 주세요.', nextAction: 'START_CONTACT' }));
    expect(s.action).toEqual({ nextAction: 'START_CONTACT', effect: 'none', label: null });
  });

  it('412 → 배너 + 최신 내용 불러오기', () => {
    const d = describeError(err(412, 'VERSION_CONFLICT', { nextAction: 'RELOAD' }));
    expect(d).toMatchObject({ kind: 'versionConflict', display: 'banner', message: '다른 사용자가 먼저 수정했습니다.' });
    expect(d.action?.label).toBe('최신 내용 불러오기');
  });

  it('422 → 요약 문구(n개) + 필드별 문구(문서 문구 우선, 없으면 서버 문구)', () => {
    const d = describeError(
      err(422, 'VALIDATION_ERROR', {
        errors: [
          { field: 'validUntil', code: 'VALID_UNTIL_PASSED', message: '서버 문구' },
          { field: 'lines[0].quantity', code: 'DECIMAL_SCALE_EXCEEDED', message: '소수점 이하 4자리까지 입력할 수 있습니다.' },
          { field: 'x', code: 'BRAND_NEW_FIELD_CODE', message: '새 코드 문구' },
        ],
      }),
    );
    expect(d.display).toBe('field');
    expect(d.message).toBe('3개 항목을 확인해주세요.');
    expect(d.fieldMessages.map((f) => [f.field, f.message, f.fromDocs])).toEqual([
      ['validUntil', '유효기한을 오늘 이후로 고쳐주세요.', true],
      ['lines[0].quantity', '소수점 이하 4자리까지 입력할 수 있습니다.', false],
      ['x', '새 코드 문구', false],
    ]);
  });

  it('알 수 없는 코드·nextAction도 깨지지 않는다: 상태 기본 표시 + 서버 문구 + 요청 참조', () => {
    const d = describeError(err(409, 'FUTURE_RULE', { detail: '새 규칙 위반입니다.', nextAction: 'FUTURE_ACTION' }));
    expect(d).toMatchObject({ known: false, display: 'banner', message: '새 규칙 위반입니다.', traceId: 'a'.repeat(32) });
    expect(d.action).toEqual({ nextAction: 'FUTURE_ACTION', effect: 'none', label: null });
    const d404 = describeError(err(404, 'SOMETHING'));
    expect(d404.display).toBe('page');
    expect(d404.message).toBe('요청을 처리하지 못했습니다.');
  });

  it('500 → 문서 문구 + 요청 참조, 네트워크·비표준 응답 → FE 기본 문구', () => {
    expect(describeError(err(500, 'INTERNAL_ERROR', { detail: '내부' })).message).toBe('요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.');
    const net = describeError(new ApiError(networkProblem(new TypeError('x')), { method: 'GET', url: '/api/v1/x' }));
    expect(net.message).toContain('연결');
    expect(net.action?.label).toBe('다시 시도');
    const np = describeError(new ApiError(nonProblem(502, 'tr'), req));
    expect(np).toMatchObject({ kind: 'nonProblem', traceId: 'tr' });
  });

  it('ApiError가 아닌 오류', () => {
    expect(describeError(new Error('x'))).toMatchObject({ kind: 'unknown', known: false });
  });

  it('서버 문구를 쓰는 코드 목록(문서 보고용)', () => {
    const { response, field } = codesUsingServerMessage();
    expect(response).toContain('SERVICE_UNAVAILABLE');
    expect(response).not.toContain('LEAD_STEP_SKIPPED'); // FE-03c: 409 업무 규칙 9개는 화면 문구가 생겼다
    expect(field).toContain('REQUIRED');
    expect(response).not.toContain('NOT_FOUND');
  });
});

describe('409 업무 규칙 문구 (screen-spec §10 표, PM 결정 — FE-03c)', () => {
  // [코드, nextAction, 문구, 버튼 이름(null = 버튼 없음 / related 링크 목록)]
  const TABLE: [string, string, string, string | null][] = [
    ['INVALID_STATE_TRANSITION', 'RELOAD', '다른 변경으로 상태가 바뀌어 이 작업을 할 수 없습니다. 최신 내용을 불러와 확인해주세요.', '최신 내용 불러오기'],
    ['ACCOUNT_HAS_OPEN_WORK', 'RESOLVE_OPEN_WORK', '진행 중인 영업기회나 견적이 있어 보관할 수 없습니다. 아래 거래를 먼저 정리해주세요.', null],
    ['OPEN_QUOTATION_EXISTS', 'WITHDRAW_QUOTATION', '진행 중인 견적이 있습니다. 견적 철회 사유를 함께 입력해 실패 처리해주세요.', null],
    ['SECOND_QUOTATION_LINEAGE', 'OPEN_EXISTING', '이 영업기회에는 이미 견적이 있습니다. 기존 견적에서 개정을 작성해주세요.', '기존 견적 열기'],
    ['QUOTATION_EXPIRED', 'REVISE', '유효기한이 지난 견적입니다. 개정을 작성해주세요.', '개정 작성'],
    ['NOT_LATEST_REVISION', 'OPEN_LATEST', '최신 개정이 아닙니다. 최신 개정에서 진행해주세요.', '최신 개정 열기'],
    ['LEAD_STEP_SKIPPED', 'START_CONTACT', '접촉을 시작한 뒤에 적격 처리할 수 있습니다.', null],
    ['TASK_CLOSED', 'CREATE_FOLLOW_UP', '이미 완료되었거나 취소된 Task입니다. 다시 해야 하면 후속 Task를 만들어주세요.', '후속 Task 만들기'],
    ['INTEGRATION_NOT_RETRYABLE', 'RELOAD', '지금은 재시도할 수 없는 요청입니다. 최신 상태를 확인해주세요.', '새로고침'],
  ];

  it.each(TABLE)('%s: 화면 문구(서버 detail보다 우선) + 버튼 + 요청 참조', (code, nextAction, text, button) => {
    const d = describeError(err(409, code, { detail: '서버 문구', nextAction }));
    expect(d.message).toBe(text);
    expect(d.action?.label ?? null).toBe(button);
    expect(d.traceId).toBeTruthy();
    expect(d.known).toBe(true);
  });

  // V4-FE-b(계약 32cf45b): 종결 대상에 새 Task — screen-spec §10 표에는 아직 없어(문서 반영은 Architect 묶음) 위 표 밖에서 고정한다
  it('TASK_TARGET_CLOSED: 원인 + 다음 조치 문구, 연결 칸(field) 표시, 버튼 없음(CHOOSE_OPEN_TARGET은 화면이 related로 처리), related 전달', () => {
    const d = describeError(err(409, 'TASK_TARGET_CLOSED', { detail: '서버 문구', nextAction: 'CHOOSE_OPEN_TARGET', related: [{ type: 'opportunity', id: 'o-1', label: '라인 증설' }] }));
    expect(d.message).toBe('종결된 대상에는 새 Task를 만들 수 없습니다. 진행 중인 대상을 선택해주세요.');
    expect(d.display).toBe('field');
    expect(d.action).toMatchObject({ nextAction: 'CHOOSE_OPEN_TARGET', effect: 'fixFields', label: null });
    expect(d.related).toEqual([{ type: 'opportunity', id: 'o-1', label: '라인 증설' }]);
    expect(d.traceId).toBeTruthy();
    expect(d.known).toBe(true);
  });

  // CI 프론트 이미지에는 docs/ux가 없다(scripts/ci.sh는 api-conventions.md만 넣음) — 저장소에서 돌 때만 대조한다
  const SPEC = new URL('../../docs/ux/screen-spec-draft.md', import.meta.url);
  it.skipIf(!existsSync(SPEC))('문구는 screen-spec §10 표와 글자까지 같다(문서가 있을 때)', () => {
    const spec = readFileSync(SPEC, 'utf8');
    for (const [code, , text] of TABLE) expect(spec).toContain('| `' + code + '` | ' + text + ' |');
  });
});
