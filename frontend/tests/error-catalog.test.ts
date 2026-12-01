/**
 * FE-03b 오류 코드 매핑표 — 서버(백엔드 구현)·계약 문서(api §6)의 코드 목록과 어긋나면 실패한다.
 * 원천은 ../backend/src, ../docs/architecture/api-conventions.md (scripts/contract-codes.mjs).
 * scripts/ci.sh는 프론트 이미지에 이 두 경로를 함께 넣는다.
 */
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
import { backendCodes, docCodes } from '../scripts/contract-codes.mjs';

const be = backendCodes();
const doc = docCodes();
const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort();

describe('매핑표 ↔ 서버·문서 코드 목록', () => {
  it('§6.3 공통 검증 코드는 29종(최상위 7 + 필드 22)', () => {
    expect(doc.common.response.length + doc.common.field.length).toBe(29);
  });

  it('응답 code: 매핑표 = 백엔드가 내는 코드 ∪ 문서 §6.1·§6.2·§6.3', () => {
    const want = sorted([...be.response, ...doc.statusTable, ...doc.conflict, ...doc.common.response]);
    expect(sorted(Object.keys(RESPONSE_CODES))).toEqual(want);
  });

  it('errors[].code: 매핑표 = 백엔드 FIELD_CODES ∪ 문서 §6.3·§6.2 422 업무 세부 코드', () => {
    const want = sorted([...be.field, ...doc.common.field, ...doc.business422]);
    expect(sorted(Object.keys(FIELD_CODES))).toEqual(want);
  });

  it('백엔드 FIELD_CODES와 문서 필드 코드가 같다(계약 일치 확인)', () => {
    expect(sorted(be.field)).toEqual(sorted([...doc.common.field, ...doc.business422]));
  });

  it('nextAction: 매핑표 = 문서 §6.2 ∪ 백엔드가 내는 값', () => {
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
const body = (status: number, code: string, extra: Partial<Problem> = {}): Problem => ({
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
const err = (status: number, code: string, extra: Partial<Problem> = {}) => new ApiError(problemFromBody(status, body(status, code, extra), null), req);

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
    const d = describeError(err(409, 'LEAD_STEP_SKIPPED', { detail: '먼저 연락을 시작해 주세요.', nextAction: 'START_CONTACT' }));
    expect(d.message).toBe('먼저 연락을 시작해 주세요.');
    expect(d.action).toEqual({ nextAction: 'START_CONTACT', effect: 'none', label: null });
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
    expect(response).toContain('LEAD_STEP_SKIPPED');
    expect(field).toContain('REQUIRED');
    expect(response).not.toContain('NOT_FOUND');
  });
});
