// @vitest-environment jsdom
/**
 * V6-FE-a 견적 품목 표 편집 — 행 추가·삭제·이동, 품목 선택 시 단가 기본값, taxRate 미전송, 기존 행 id 유지, Decimal 문자열 유지,
 * 서버 계산(calculate) 호출·errors[] 칸 매핑·오래된 응답 무시·계산 실패 표시, 저장(PUT 전체 교체, If-Match = 개정 version), 422·412·409 처리, 비활성 품목 행, 200행 한도.
 * 금액은 화면이 계산하지 않는다 — 가짜 서버가 계산한 값을 화면이 그대로 보이는지 확인한다.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { createApiClient } from '../src/api/client';
import { LINE_IN_FIELDS } from '../src/quotation/api';
import { LineEditor } from '../src/quotation/LineEditor';
import { PRODUCTS, QID, callsOf, cleanupAll, createQuotationServer, makeLine, renderQuotation, setupDom, type QuotationServer } from './helpers/quotationEnv';

afterEach(cleanupAll);

const rowsEl = () => [...document.querySelectorAll<HTMLElement>('[data-slot="lines-edit"] tbody tr[data-line-key]')];
const cell = (row: HTMLElement, col: string) => row.querySelector<HTMLElement>(`td[data-col="${col}"]`)!.textContent!.trim();
const calcCalls = (s: QuotationServer) => callsOf(s, 'POST', /\/quotations\/calculate$/);
const lastCalc = (s: QuotationServer) => calcCalls(s).at(-1)!;

async function open(s: QuotationServer, path = `/quotes/${QID}`) {
  const user = userEvent.setup();
  const utils = renderQuotation(s, path);
  await waitFor(() => expect(document.querySelector('[data-slot="lines-edit"]')).toBeTruthy());
  return { user, ...utils };
}

async function setField(user: ReturnType<typeof userEvent.setup>, label: string, value: string) {
  const el = screen.getByLabelText(label);
  await user.clear(el);
  if (value) await user.type(el, value);
}

/** 모든 객체 키를 훑어 금지 키가 없는지 */
function hasKey(v: unknown, key: string): boolean {
  if (Array.isArray(v)) return v.some((x) => hasKey(x, key));
  if (v && typeof v === 'object') return Object.entries(v).some(([k, x]) => k === key || hasKey(x, key));
  return false;
}

async function pickProduct(user: ReturnType<typeof userEvent.setup>, label: string, text: string, optionName: RegExp) {
  const box = screen.getByLabelText(label);
  await user.click(box);
  await user.type(box, text);
  await user.click(await screen.findByRole('option', { name: optionName }));
}

describe('품목 표 — 표시', () => {
  it('열 구성·서버 값: 순번 · 품목 · 단위 · 수량 · 단가 · 할인 · 세율(읽기) · 공급가액 · 세액 · 합계', async () => {
    const s = createQuotationServer();
    await open(s);
    const heads = [...document.querySelectorAll('[data-slot="lines-edit"] thead th')].map((th) => th.textContent);
    expect(heads).toEqual(['순번', '품목', '단위', '수량', '단가', '할인(%)', '세율(%)', '공급가액', '세액', '합계']);
    const [r1] = rowsEl();
    expect(cell(r1!, 'uom')).toBe('EA');
    expect(cell(r1!, 'taxRate')).toBe('10'); // 세율은 읽기 전용(입력 칸이 아니다)
    expect(r1!.querySelector('td[data-col="taxRate"] input')).toBeNull();
    expect(cell(r1!, 'lineNet')).toBe('52,000,000');
    expect(cell(r1!, 'lineTax')).toBe('5,200,000');
    expect(cell(r1!, 'lineTotal')).toBe('57,200,000');
    expect((screen.getByLabelText('1행 수량') as HTMLInputElement).value).toBe('10.0000'); // 서버의 Decimal 문자열 그대로
    expect(document.querySelector('[data-slot="line-count"]')!.textContent).toContain('2 / 200');
    // 저장된 값 그대로이므로 계산을 부르지 않는다
    expect(calcCalls(s)).toHaveLength(0);
  });

  it('코드·이름 라벨: 칸마다 `n행 …` 접근 이름(눈에는 숨김)', async () => {
    await open(createQuotationServer());
    for (const l of ['1행 품목', '1행 설명', '1행 수량', '1행 단가', '1행 할인율', '2행 수량']) expect(screen.getByLabelText(l)).toBeTruthy();
  });
});

describe('품목 표 — 서버 계산', () => {
  it('수량을 바꾸면 지연 호출로 계산(편집 중인 견적·개정, 기존 행 id, taxRate 없음)하고 서버 값으로 채운다', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await setField(user, '1행 수량', '20');
    expect(calcCalls(s)).toHaveLength(0); // 입력 직후에는 부르지 않는다(약 300ms 지연)
    await waitFor(() => expect(calcCalls(s)).toHaveLength(1));
    const body = lastCalc(s).body as { lines: Record<string, unknown>[]; quotationId: string; revisionNo: number };
    expect(body.quotationId).toBe(QID);
    expect(body.revisionNo).toBe(1);
    expect(body.lines).toHaveLength(2);
    expect(body.lines[0]).toEqual({ id: makeLine(1).id, productId: PRODUCTS[0]!.id, quantity: '20', unitPrice: '5200000.0000', discountRate: '0.00' });
    expect(hasKey(body, 'taxRate')).toBe(false);
    // 멱등 키·If-Match 없음
    expect(lastCalc(s).headers.get('Idempotency-Key')).toBeNull();
    expect(lastCalc(s).headers.get('If-Match')).toBeNull();
    // 서버가 계산한 값: 20 × 5,200,000 = 104,000,000
    await waitFor(() => expect(cell(rowsEl()[0]!, 'lineNet')).toBe('104,000,000'));
    expect(cell(rowsEl()[0]!, 'lineTax')).toBe('10,400,000');
    expect(document.querySelector('[data-total="subtotal"] dd')!.textContent).toContain('128,000,000'); // 104,000,000 + 24,000,000
    expect(document.querySelector('[data-total="grandTotal"] dd')!.textContent).toContain('140,800,000');
  });

  it('입력이 계산 응답을 기다리는 동안 이전 값을 흐리게 두고 합계에 `계산 중…`', async () => {
    const s = createQuotationServer(undefined, { calcDelays: [300] });
    const { user } = await open(s);
    await setField(user, '1행 수량', '30');
    await waitFor(() => expect(document.querySelector('[data-slot="calc-status"]')?.textContent).toContain('계산 중…'));
    expect(rowsEl()[0]!.querySelector('td[data-col="lineNet"]')!.classList.contains('c-stale')).toBe(true);
    await waitFor(() => expect(document.querySelector('[data-slot="calc-status"]')).toBeNull());
    expect(cell(rowsEl()[0]!, 'lineNet')).toBe('156,000,000');
  });

  it('오래된 응답은 최신 입력을 덮지 않는다(요청 순서 관리)', async () => {
    // 첫 호출은 늦게(700ms) 돌아오고, 그 사이 입력이 바뀌어 둘째 호출은 바로 돌아온다
    const s = createQuotationServer(undefined, { calcDelays: [700, 0] });
    const { user } = await open(s);
    await setField(user, '1행 수량', '2');
    await waitFor(() => expect(calcCalls(s)).toHaveLength(1));
    await setField(user, '1행 수량', '5');
    await waitFor(() => expect(calcCalls(s)).toHaveLength(2));
    await waitFor(() => expect(cell(rowsEl()[0]!, 'lineNet')).toBe('26,000,000')); // 5 × 5,200,000
    await new Promise((r) => setTimeout(r, 800)); // 첫 응답(수량 2 = 10,400,000)이 늦게 도착한다
    expect(cell(rowsEl()[0]!, 'lineNet')).toBe('26,000,000');
    expect(document.querySelector('[data-total="subtotal"] dd')!.textContent).toContain('50,000,000'); // 26,000,000 + 24,000,000
  });

  it('계산 실패는 계산 중과 구분해 보이고(이전 값 유지) `다시 계산`으로 되살린다', async () => {
    const s = createQuotationServer(undefined, { calcFail: true });
    const { user } = await open(s);
    await setField(user, '1행 수량', '20');
    await waitFor(() => expect(document.querySelector('[data-slot="calc-failed"]')).toBeTruthy());
    expect(document.querySelector('[data-slot="calc-status"]')).toBeNull();
    expect(cell(rowsEl()[0]!, 'lineNet')).toBe('52,000,000'); // 이전 값(흐림)
    expect(rowsEl()[0]!.querySelector('td[data-col="lineNet"]')!.classList.contains('c-stale')).toBe(true);
    s.mode.calcFail = false;
    await user.click(screen.getByRole('button', { name: '다시 계산' }));
    await waitFor(() => expect(cell(rowsEl()[0]!, 'lineNet')).toBe('104,000,000'));
    expect(document.querySelector('[data-slot="calc-failed"]')).toBeNull();
  });

  it('errors[]는 해당 칸 아래, 합계는 `—`(서버가 null을 준다). 입력을 고치면 오류가 걷힌다', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await setField(user, '2행 수량', '0');
    await waitFor(() => expect(within(rowsEl()[1]!).getByText('수량은 0보다 커야 합니다.')).toBeTruthy());
    // 오류가 난 칸은 aria-invalid, 같은 행의 다른 칸·다른 행은 영향 없음
    expect(screen.getByLabelText('2행 수량').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('1행 수량').getAttribute('aria-invalid')).toBeNull();
    expect(cell(rowsEl()[1]!, 'lineNet')).toBe('—');
    expect(cell(rowsEl()[0]!, 'lineNet')).toBe('52,000,000'); // 유효한 행의 금액은 그대로
    for (const id of ['subtotal', 'taxTotal', 'grandTotal']) expect(document.querySelector(`[data-total="${id}"] dd`)!.textContent!.trim()).toBe('—');
    expect(document.querySelector('[data-slot="error-chip"]')!.textContent).toContain('검증 오류 1');
    await setField(user, '2행 수량', '3');
    await waitFor(() => expect(within(rowsEl()[1]!).queryByText('수량은 0보다 커야 합니다.')).toBeNull());
    await waitFor(() => expect(cell(rowsEl()[1]!, 'lineNet')).toBe('7,200,000'));
  });

  it('Decimal은 문자열 그대로 보낸다(자릿수·끝 0 유지, 숫자 변환 없음)', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await setField(user, '1행 단가', '123456789.1234');
    await setField(user, '1행 할인율', '12.5');
    await waitFor(() => expect(calcCalls(s).length).toBeGreaterThan(0));
    await waitFor(() => {
      const l = (lastCalc(s).body as { lines: Record<string, string>[] }).lines[0]!;
      expect(l.unitPrice).toBe('123456789.1234');
      expect(l.discountRate).toBe('12.5');
      expect(l.quantity).toBe('10.0000'); // 손대지 않은 값은 서버 문자열 그대로
    });
  });
});

describe('품목 표 — 요청 본문', () => {
  it('계산·저장 요청의 행은 QuotationLineIn 필드만 담는다(금액·세율 없음) — 가짜 서버가 선언 밖 필드를 거부하므로 저장도 통과한다', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await setField(user, '1행 수량', '12');
    await user.click(screen.getByRole('button', { name: /행 추가/ }));
    await pickProduct(user, '3행 품목', 'S-2001', /S-2001/);
    await waitFor(() => expect(calcCalls(s).length).toBeGreaterThan(0));
    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(callsOf(s, 'PUT', /lines$/)).toHaveLength(1));
    const bodies = [...calcCalls(s), ...callsOf(s, 'PUT', /lines$/)];
    expect(bodies.length).toBeGreaterThan(1);
    for (const c of bodies) {
      for (const l of (c.body as { lines: Record<string, unknown>[] }).lines) {
        expect(Object.keys(l).every((k) => (LINE_IN_FIELDS as readonly string[]).includes(k))).toBe(true);
      }
    }
    expect(await screen.findByText('견적을 저장했습니다.')).toBeTruthy(); // 서버가 UNKNOWN_FIELD로 거부하지 않았다
    expect(screen.queryByText('선언되지 않은 필드입니다.')).toBeNull();
  });
});

describe('품목 표 — 행 조작', () => {
  it('행 추가: 새 행의 품목 칸으로 초점, 품목을 고르면 단가 기본값 = 카탈로그 기준가, 단위·종류 표시, 활성·판매 가능 품목만 후보', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await user.click(screen.getByRole('button', { name: /행 추가/ }));
    expect(rowsEl()).toHaveLength(3);
    expect(document.activeElement).toBe(screen.getByLabelText('3행 품목'));
    const box = screen.getByLabelText('3행 품목');
    await user.type(box, 'S-');
    const opt = await screen.findByRole('option', { name: /S-2001 설치 서비스/ });
    await user.click(opt);
    expect((screen.getByLabelText('3행 단가') as HTMLInputElement).value).toBe('2,600,000'); // 기준가 2600000.0000의 끝 0 정리(문자열)
    expect(cell(rowsEl()[2]!, 'uom')).toBe('식');
    expect(rowsEl()[2]!.querySelector('.c-qtype')?.getAttribute('aria-label')).toBe('서비스');
    // 비활성 품목은 후보에 없다
    await user.click(screen.getByRole('button', { name: /행 추가/ }));
    const box4 = screen.getByLabelText('4행 품목');
    await user.type(box4, 'P-9000');
    await waitFor(() => expect(screen.getAllByText(/해당하는 품목이 없습니다/).length).toBeGreaterThan(0));
    expect(screen.queryByRole('option', { name: /단종 부품/ })).toBeNull();
  });

  it('새 행은 id 없이, 세율 없이 계산 요청에 실린다(품목 고르기 전 행은 요청에서 제외)', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await user.click(screen.getByRole('button', { name: /행 추가/ }));
    await pickProduct(user, '3행 품목', 'P-1010', /P-1010 감속기 B/);
    await waitFor(() => expect(calcCalls(s).length).toBeGreaterThan(0));
    await waitFor(() => expect((lastCalc(s).body as { lines: unknown[] }).lines).toHaveLength(3));
    const body = lastCalc(s).body as { lines: Record<string, unknown>[] };
    expect(body.lines[2]).toEqual({ productId: PRODUCTS[1]!.id, quantity: '1', unitPrice: '2400000' });
    expect('id' in body.lines[2]!).toBe(false);
    expect(hasKey(body, 'taxRate')).toBe(false);
    await waitFor(() => expect(cell(rowsEl()[2]!, 'lineNet')).toBe('2,400,000'));
    expect(cell(rowsEl()[2]!, 'taxRate')).toBe('10'); // 세율은 서버가 채운 값
    // 품목 없는 빈 행은 요청에 없다
    await user.click(screen.getByRole('button', { name: /행 추가/ }));
    await setField(user, '1행 수량', '11');
    await waitFor(() => expect(calcCalls(s).length).toBeGreaterThan(1));
    expect((lastCalc(s).body as { lines: unknown[] }).lines).toHaveLength(3);
  });

  it('행 삭제·위/아래 이동은 행 메뉴(키보드)로, 순서가 계산·저장 요청에 그대로 반영', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    // 2행을 위로
    await user.click(screen.getByRole('button', { name: '2행 메뉴' }));
    expect((screen.getByRole('menuitem', { name: '아래로 이동' }) as HTMLButtonElement).disabled).toBe(true); // 마지막 행
    await user.click(screen.getByRole('menuitem', { name: '위로 이동' }));
    await waitFor(() => expect((screen.getByLabelText('1행 단가') as HTMLInputElement).value).toBe('2,400,000.0000'));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '1행 메뉴' })); // 닫은 뒤 초점은 연 버튼 — 그 행이 위로 옮겨졌으므로 1행 메뉴
    await waitFor(() => expect(calcCalls(s).length).toBeGreaterThan(0));
    expect(((lastCalc(s).body as { lines: Record<string, unknown>[] }).lines).map((l) => l.id)).toEqual([makeLine(2).id, makeLine(1).id]);
    // 키보드만으로 삭제: 메뉴 열기(Enter) → 행 삭제
    screen.getByRole('button', { name: '1행 메뉴' }).focus();
    await user.keyboard('{Enter}');
    await user.keyboard('{End}{Enter}'); // 마지막 항목 = 행 삭제
    await waitFor(() => expect(rowsEl()).toHaveLength(1));
  });

  it('행을 지우면 한 건 남고 초점은 `행 추가`로, 마지막 행까지 지우면 빈 표 안내', async () => {
    const s = createQuotationServer([{ revisionNo: 1, status: 'DRAFT', lines: [makeLine(1)] }]);
    const { user } = await open(s);
    await user.click(screen.getByRole('button', { name: '1행 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '행 삭제' }));
    await waitFor(() => expect(rowsEl()).toHaveLength(0));
    expect(document.querySelector('[data-slot="lines-empty"]')!.textContent).toBe('품목을 1개 이상 추가해주세요.');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /행 추가/ }));
    await waitFor(() => expect(document.querySelector('[data-total="subtotal"] dd')!.textContent).toContain('0')); // 서버가 계산한 빈 문서 합계
  });

  it('Tab 순서: 수량 → 단가 → 할인 → 다음 행', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    screen.getByLabelText('1행 수량').focus();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByLabelText('1행 단가'));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByLabelText('1행 할인율'));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '2행 메뉴' })); // 다음 행의 첫 조작 요소
    await user.tab();
    expect(document.activeElement).toBe(screen.getByLabelText('2행 품목'));
  });
});

describe('품목 표 — 저장', () => {
  it('저장 = PUT 전체 교체, If-Match는 개정 version, 기존 행 id 유지, taxRate 없음, 성공하면 서버 응답으로 갱신', async () => {
    const s = createQuotationServer([{ revisionNo: 1, status: 'DRAFT', lines: [makeLine(1), makeLine(2)], version: 6 }]);
    const { user } = await open(s);
    expect(screen.getByRole('button', { name: '저장' }).hasAttribute('disabled')).toBe(true); // 변경 없음
    await setField(user, '1행 수량', '20');
    await user.click(screen.getByRole('button', { name: /행 추가/ }));
    await pickProduct(user, '3행 품목', 'S-2001', /S-2001/);
    expect(document.querySelector('[data-slot="unsaved-note"]')!.textContent).toBe('저장되지 않은 변경 2건');
    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(callsOf(s, 'PUT', /\/revisions\/1\/lines$/)).toHaveLength(1));
    const put = callsOf(s, 'PUT', /\/revisions\/1\/lines$/)[0]!;
    expect(put.headers.get('If-Match')).toBe('"6"'); // 개정 version (계보 version 3이 아니다)
    expect(put.headers.get('Idempotency-Key')).toBeNull();
    const lines = (put.body as { lines: Record<string, unknown>[] }).lines;
    expect(lines).toHaveLength(3); // 목록 전체
    expect(lines[0]).toEqual({ id: makeLine(1).id, productId: PRODUCTS[0]!.id, quantity: '20', unitPrice: '5200000.0000', discountRate: '0.00' });
    expect(lines[1]).toEqual({ id: makeLine(2).id, productId: PRODUCTS[1]!.id, quantity: '10.0000', unitPrice: '2400000.0000', discountRate: '0.00' });
    expect('id' in lines[2]!).toBe(false);
    expect(hasKey(put.body, 'taxRate')).toBe(false);
    expect(await screen.findByText('견적을 저장했습니다.')).toBeTruthy();
    // 저장 뒤: 변경 없음, 서버 행 id·금액으로 갱신(새 행에도 id가 생겼다)
    await waitFor(() => expect(document.querySelector('[data-slot="unsaved-note"]')).toBeNull());
    await waitFor(() => expect(rowsEl()[2]!.dataset.lineId).toBeTruthy());
    expect(cell(rowsEl()[0]!, 'lineNet')).toBe('104,000,000');
    expect(screen.getByRole('button', { name: '저장' }).hasAttribute('disabled')).toBe(true);
    // 다시 고치면 새 version으로 저장한다
    await setField(user, '2행 수량', '11');
    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(callsOf(s, 'PUT', /\/revisions\/1\/lines$/)).toHaveLength(2));
    expect(callsOf(s, 'PUT', /\/revisions\/1\/lines$/)[1]!.headers.get('If-Match')).toBe('"7"');
    expect(((callsOf(s, 'PUT', /\/revisions\/1\/lines$/)[1]!.body as { lines: { id?: string }[] }).lines[2]!.id)).toBeTruthy(); // 방금 생긴 id를 유지해 보낸다
  });

  it('필수 칸(품목)이 비면 저장 비활성 + 사유 한 줄', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await user.click(screen.getByRole('button', { name: /행 추가/ }));
    expect(screen.getByRole('button', { name: '저장' }).hasAttribute('disabled')).toBe(true);
    expect(document.querySelector('[data-slot="submit-reason"]')!.textContent).toContain('3행 품목');
  });

  it('저장하지 않은 변경이 있으면 화면을 떠날 때 확인(내 입력은 확인 뒤에야 사라진다)', async () => {
    const s = createQuotationServer();
    const { user, router } = await open(s);
    await setField(user, '1행 수량', '12');
    await user.click(screen.getByRole('link', { name: '세림전자' }));
    expect(await screen.findByText('이 화면을 떠나면 입력한 내용이 사라집니다.')).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/quotes/${QID}`);
    await user.click(screen.getByRole('button', { name: '계속 입력' }));
    expect((screen.getByLabelText('1행 수량') as HTMLInputElement).value).toBe('12');
  });

  it('422: 칸별로 표시하고 첫 오류 칸으로 초점, 헤더 한 줄 요약', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await setField(user, '2행 수량', '0');
    await waitFor(() => expect(calcCalls(s).length).toBeGreaterThan(0));
    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(callsOf(s, 'PUT', /lines$/)).toHaveLength(1));
    await waitFor(() => expect(within(rowsEl()[1]!).getByText('수량은 0보다 커야 합니다.')).toBeTruthy());
    expect(document.activeElement).toBe(screen.getByLabelText('2행 수량'));
    expect(screen.getByText('1개 항목을 확인해주세요.')).toBeTruthy();
  });

  it('412: `다른 사용자가 먼저 수정했습니다` — 내 입력은 그대로, 최신 내용 불러오기 뒤 새 version으로 저장', async () => {
    const s = createQuotationServer([{ revisionNo: 1, status: 'DRAFT', lines: [makeLine(1)], version: 4 }], { putFail: '412' });
    const { user } = await open(s);
    await setField(user, '1행 수량', '15');
    await user.click(screen.getByRole('button', { name: '저장' }));
    const banner = await screen.findByText('다른 사용자가 먼저 수정했습니다.');
    expect(banner).toBeTruthy();
    expect((screen.getByLabelText('1행 수량') as HTMLInputElement).value).toBe('15'); // 입력 유지
    await user.click(screen.getByRole('button', { name: '최신 내용 불러오기' }));
    await waitFor(() => expect(screen.queryByText('다른 사용자가 먼저 수정했습니다.')).toBeNull());
    expect((screen.getByLabelText('1행 수량') as HTMLInputElement).value).toBe('15'); // 불러온 뒤에도 내 입력 유지
    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(callsOf(s, 'PUT', /lines$/)).toHaveLength(2));
    expect(callsOf(s, 'PUT', /lines$/)[0]!.headers.get('If-Match')).toBe('"4"');
    expect(callsOf(s, 'PUT', /lines$/)[1]!.headers.get('If-Match')).toBe('"5"'); // 서버의 새 개정 version
    expect(await screen.findByText('견적을 저장했습니다.')).toBeTruthy();
  });

  it('409 NOT_LATEST_REVISION → 배너 + `최신 개정 열기`, 409 QUOTATION_NOT_EDITABLE → `개정 작성`(개정 만들기 창)', async () => {
    const s = createQuotationServer(undefined, { putFail: '409-latest' });
    const { user, router } = await open(s, `/quotes/${QID}`);
    await setField(user, '1행 수량', '15');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText('최신 개정이 아닙니다. 최신 개정에서 진행해주세요.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '최신 개정 열기' })).toBeTruthy();
    s.mode.putFail = '409-notedit';
    await user.click(screen.getByRole('button', { name: '저장' }));
    const next = await screen.findByRole('button', { name: '개정 작성' });
    await user.click(next);
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(within(screen.getByRole('dialog')).getByLabelText(/개정 사유/)).toBeTruthy();
    void router;
  });
});

describe('품목 표 — 비활성 품목·한도', () => {
  it('이미 들어 있는 비활성 품목 행: 경고(글자+아이콘)를 보이고 그대로 저장할 수 있다(새로 고르는 것은 불가)', async () => {
    const inactive = makeLine(4, { productId: PRODUCTS[3]!.id, productCode: 'P-9000', productName: '단종 부품', unitPrice: '100000.0000', quantity: '1.0000', product: { id: PRODUCTS[3]!.id, type: 'GOODS', isActive: false, isSellable: false, basePrice: '100000.0000' } });
    const s = createQuotationServer([{ revisionNo: 1, status: 'DRAFT', lines: [makeLine(1), inactive] }]);
    const { user } = await open(s);
    expect(within(rowsEl()[1]!).getByText(/비활성 품목/)).toBeTruthy();
    expect(within(rowsEl()[0]!).queryByText(/비활성 품목/)).toBeNull();
    await setField(user, '1행 수량', '11');
    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(callsOf(s, 'PUT', /lines$/)).toHaveLength(1));
    expect(await screen.findByText('견적을 저장했습니다.')).toBeTruthy(); // 서버가 스냅샷으로 허용
    const put = callsOf(s, 'PUT', /lines$/)[0]!;
    expect((put.body as { lines: { id: string }[] }).lines[1]!.id).toBe(inactive.id);
  });

  it('카탈로그 기준가가 행 단가와 다르면 `단가 수정됨`(참고 표시)', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    expect(document.querySelector('[data-slot="price-changed"]')).toBeNull();
    await setField(user, '1행 단가', '5000000');
    expect(document.querySelector('[data-slot="price-changed"]')!.textContent).toContain('단가 수정됨');
    expect(document.querySelector('[data-slot="price-changed"]')!.textContent).toContain('기준가 5,200,000');
  });

  it('행 한도: 한도에 닿으면 행 추가 비활성 + 사유(작은 한도로 확인 — 200행 렌더는 무거워 시험 제한 시간을 넘는다)', async () => {
    const s = createQuotationServer([{ revisionNo: 1, status: 'DRAFT', lines: [makeLine(1), makeLine(2)] }]);
    const api = createApiClient({ fetch: s.fetch });
    setupDom(true);
    render(<LineEditor api={api} quotationId={QID} rev={s.detail().latestRevision} maxLines={3} onSaved={() => {}} onReload={() => {}} onNextAction={() => {}} />);
    const user = userEvent.setup();
    expect(document.querySelector('[data-slot="line-count"]')!.textContent).toContain('2 / 3');
    expect(document.querySelector('[data-slot="limit-note"]')).toBeNull();
    const add = screen.getByRole('button', { name: /행 추가/ });
    await user.click(add);
    expect(rowsEl()).toHaveLength(3);
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(document.querySelector('[data-slot="limit-note"]')!.textContent).toBe('한 견적에 품목은 3개까지 넣을 수 있습니다.');
    await user.click(add);
    expect(rowsEl()).toHaveLength(3); // 더 늘지 않는다
  });

  it('한도 문구는 계약 한도(200)를 기본으로 쓴다', async () => {
    await open(createQuotationServer());
    expect(document.querySelector('[data-slot="line-count"]')!.textContent).toContain('2 / 200');
  });
});
