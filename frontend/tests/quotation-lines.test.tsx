// @vitest-environment jsdom
/**
 * V6-FE-a 견적 품목 표 편집 (screen-spec §7.1, 목업 quotation.html 구조) — 한 줄 행·밑줄형 인라인 입력·뒤 0 정리 표시, 품목 검색 팝오버·카탈로그 서랍으로 행 추가,
 * ✕ 삭제 + 되돌리기, 행 ⋯(위로·아래로·설명 편집), 서버 계산(calculate) 호출·errors[] 칸 매핑·오래된 응답 무시·계산 실패 표시,
 * 헤더의 임시 저장(PUT 전체 교체, If-Match = 개정 version), 422·412(확인 뒤 버리기)·409 처리, 비활성 품목 행, 행 한도.
 * 금액은 화면이 계산하지 않는다 — 가짜 서버가 계산한 값을 화면이 그대로 보이는지 확인한다.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '../src/api/client';
import { createQueryClient } from '../src/api/query';
import { LINE_IN_FIELDS } from '../src/quotation/api';
import { LineEditor } from '../src/quotation/LineEditor';
import { ToastProvider } from '../src/ui/toast';
import { PRODUCTS, QID, callsOf, cleanupAll, createQuotationServer, makeLine, renderQuotation, setupDom, type QuotationServer } from './helpers/quotationEnv';

afterEach(cleanupAll);

type User = ReturnType<typeof userEvent.setup>;
const rowsEl = () => [...document.querySelectorAll<HTMLElement>('[data-slot="lines-edit"] tbody tr[data-line-key]')];
const cell = (row: HTMLElement, col: string) => row.querySelector<HTMLElement>(`td[data-col="${col}"]`)!.textContent!.trim();
const calcCalls = (s: QuotationServer) => callsOf(s, 'POST', /\/quotations\/calculate$/);
const lastCalc = (s: QuotationServer) => calcCalls(s).at(-1)!;
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const save = () => screen.getByRole('button', { name: '임시 저장' }) as HTMLButtonElement;

async function open(s: QuotationServer, path = `/quotes/${QID}`) {
  const user = userEvent.setup();
  const utils = renderQuotation(s, path);
  await waitFor(() => expect(document.querySelector('[data-slot="lines-edit"]')).toBeTruthy());
  await waitFor(() => expect(document.querySelector('.c-q-lead')).toBeTruthy());
  return { user, ...utils };
}

async function setField(user: User, label: string, value: string) {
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

/** 표 위 검색에 써서 후보를 띄운다 */
async function search(user: User, text: string) {
  const box = screen.getByRole('combobox', { name: '품목 검색' });
  await user.click(box);
  if (text) await user.type(box, text);
  return box;
}

/** 검색 결과가 입력을 따라잡을 때까지 기다린다(검색 중 표시가 사라질 때) */
async function settled() {
  await waitFor(() => expect(document.querySelector('[data-slot="searching"]')).toBeNull());
}

async function addBySearch(user: User, text: string, name: RegExp) {
  await search(user, text);
  await settled();
  await user.click(await screen.findByRole('option', { name }));
}

describe('품목 표 — 표시(명세 §7.1: 한 줄 행)', () => {
  it('열 구성·서버 값·뒤 0 정리: 종류 | 코드+품목명 | 단위 | 수량 | 단가 | 할인% | 세율% | 공급가액 | 세액 | 행 조작, 행 합계 열 없음', async () => {
    const s = createQuotationServer();
    await open(s);
    const heads = [...document.querySelectorAll('[data-slot="lines-edit"] thead th')].map((th) => th.textContent);
    expect(heads).toEqual(['종류', '품목', '단위', '수량', '단가', '할인%', '세율%', '공급가액', '세액', '행 조작']);
    const [r1] = rowsEl();
    expect(r1!.querySelector('.code')!.textContent).toBe('P-1001'); // 회색 코드 + 품목명(스냅샷 값)
    expect(r1!.querySelector('td:nth-child(2)')!.textContent).toBe('P-1001모터 A');
    expect(cell(r1!, 'uom')).toBe('EA');
    expect(cell(r1!, 'taxRate')).toBe('10'); // 세율은 읽기 전용(입력 칸이 아니다)
    expect(r1!.querySelector('td[data-col="taxRate"] input')).toBeNull();
    expect(cell(r1!, 'lineNet')).toBe('52,000,000');
    expect(cell(r1!, 'lineTax')).toBe('5,200,000');
    expect(r1!.querySelector('td[data-col="lineTotal"]')).toBeNull();
    // 뒤의 0을 정리해 보인다(값은 서버 문자열 그대로 — 아래 요청 시험이 확인)
    expect(input('1행 수량').value).toBe('10');
    expect(input('1행 단가').value).toBe('5,200,000');
    expect(input('1행 할인율').value).toBe('0');
    expect(input('1행 수량').className).toBe('c-uin'); // 밑줄형 인라인 입력
    // 이미 추가된 행의 품목은 바꾸지 않는다 — 품목 선택 칸이 행 안에 없다(콤보박스는 표 위 검색 하나)
    expect(document.querySelectorAll('[role="combobox"]')).toHaveLength(1);
    expect(document.querySelector('[data-slot="line-count"]')!.textContent).toContain('2 / 200');
    expect(calcCalls(s)).toHaveLength(0); // 저장된 값 그대로이므로 계산을 부르지 않는다
  });

  it('카드 머리는 `품목 n / 200`·검증 오류 칩·`카탈로그에서 추가`뿐, 저장은 헤더의 `임시 저장`', async () => {
    const s = createQuotationServer();
    await open(s);
    const card = document.querySelector('[data-state-region="quotation-lines"] .p-card-h')!;
    expect([...card.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['카탈로그에서 추가']);
    expect(card.querySelector('[data-action="save-lines"]')).toBeNull();
    expect(document.querySelector('.c-rh-title [data-action="save-lines"]')!.textContent).toBe('임시 저장');
    expect(save().disabled).toBe(true); // 변경 없음
    for (const n of [/승인/, /철회/, /발송/]) expect(screen.queryByRole('button', { name: n })).toBeNull(); // 전이 버튼은 다음 단위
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
    expect(lastCalc(s).headers.get('Idempotency-Key')).toBeNull();
    expect(lastCalc(s).headers.get('If-Match')).toBeNull();
    await waitFor(() => expect(cell(rowsEl()[0]!, 'lineNet')).toBe('104,000,000')); // 20 × 5,200,000
    expect(cell(rowsEl()[0]!, 'lineTax')).toBe('10,400,000');
    expect(document.querySelector('[data-total="subtotal"] .amt')!.textContent).toContain('128,000,000');
    expect(document.querySelector('[data-total="grandTotal"] .amt')!.textContent).toContain('140,800,000');
  });

  it('응답을 기다리는 동안 이전 값을 흐리게 두고 합계 박스에 `계산 중…`', async () => {
    const s = createQuotationServer(undefined, { calcDelays: [300] });
    const { user } = await open(s);
    await setField(user, '1행 수량', '30');
    await waitFor(() => expect(document.querySelector('[data-slot="calc-status"]')?.textContent).toContain('계산 중…'));
    expect(rowsEl()[0]!.querySelector('td[data-col="lineNet"]')!.classList.contains('c-stale')).toBe(true);
    expect(document.querySelector('.p-dl')!.classList.contains('c-stale')).toBe(true);
    await waitFor(() => expect(document.querySelector('[data-slot="calc-status"]')).toBeNull());
    expect(cell(rowsEl()[0]!, 'lineNet')).toBe('156,000,000');
  });

  it('오래된 응답은 최신 입력을 덮지 않는다(요청 순서 관리)', async () => {
    const s = createQuotationServer(undefined, { calcDelays: [700, 0] });
    const { user } = await open(s);
    await setField(user, '1행 수량', '2');
    await waitFor(() => expect(calcCalls(s)).toHaveLength(1));
    await setField(user, '1행 수량', '5');
    await waitFor(() => expect(calcCalls(s)).toHaveLength(2));
    await waitFor(() => expect(cell(rowsEl()[0]!, 'lineNet')).toBe('26,000,000')); // 5 × 5,200,000
    await new Promise((r) => setTimeout(r, 800)); // 첫 응답(수량 2 = 10,400,000)이 늦게 도착한다
    expect(cell(rowsEl()[0]!, 'lineNet')).toBe('26,000,000');
    expect(document.querySelector('[data-total="subtotal"] .amt')!.textContent).toContain('50,000,000');
  });

  it('계산 실패는 계산 중과 구분해 보이고(이전 값 유지) `다시 계산`으로 되살린다', async () => {
    const s = createQuotationServer(undefined, { calcFail: true });
    const { user } = await open(s);
    await setField(user, '1행 수량', '20');
    await waitFor(() => expect(document.querySelector('[data-slot="calc-failed"]')).toBeTruthy());
    expect(document.querySelector('[data-slot="calc-status"]')).toBeNull();
    expect(cell(rowsEl()[0]!, 'lineNet')).toBe('52,000,000');
    expect(rowsEl()[0]!.querySelector('td[data-col="lineNet"]')!.classList.contains('c-stale')).toBe(true);
    s.mode.calcFail = false;
    await user.click(screen.getByRole('button', { name: '다시 계산' }));
    await waitFor(() => expect(cell(rowsEl()[0]!, 'lineNet')).toBe('104,000,000'));
    expect(document.querySelector('[data-slot="calc-failed"]')).toBeNull();
  });

  it('잘못된 행은 `—` + 칸 아래 오류, 합계는 `—` + 합계 박스 아래 사유, 카드 머리 검증 오류 칩. 고치면 걷힌다', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await setField(user, '2행 수량', '0');
    await waitFor(() => expect(within(rowsEl()[1]!).getByText('수량은 0보다 커야 합니다.')).toBeTruthy());
    expect(input('2행 수량').getAttribute('aria-invalid')).toBe('true');
    expect(input('1행 수량').getAttribute('aria-invalid')).toBeNull();
    expect(cell(rowsEl()[1]!, 'lineNet')).toBe('—');
    expect(cell(rowsEl()[0]!, 'lineNet')).toBe('52,000,000');
    for (const id of ['subtotal', 'taxTotal', 'grandTotal']) expect(document.querySelector(`[data-total="${id}"] .amt`)!.textContent!.trim()).toBe('—');
    expect(document.querySelector('[data-slot="totals-reason"]')!.textContent).toBe('잘못된 행이 있어 합계를 계산하지 못했습니다.');
    expect(document.querySelector('[data-slot="error-chip"]')!.textContent).toContain('검증 오류 1');
    await setField(user, '2행 수량', '3');
    await waitFor(() => expect(within(rowsEl()[1]!).queryByText('수량은 0보다 커야 합니다.')).toBeNull());
    await waitFor(() => expect(cell(rowsEl()[1]!, 'lineNet')).toBe('7,200,000'));
    expect(document.querySelector('[data-slot="error-chip"]')).toBeNull();
  });

  it('Decimal은 문자열 그대로 보낸다(자릿수·끝 0 유지, 숫자 변환 없음)', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await setField(user, '1행 단가', '123456789.1234');
    await setField(user, '1행 할인율', '12.5');
    await waitFor(() => {
      const l = (lastCalc(s).body as { lines: Record<string, string>[] }).lines[0]!;
      expect(l.unitPrice).toBe('123456789.1234');
      expect(l.discountRate).toBe('12.5');
      expect(l.quantity).toBe('10.0000'); // 손대지 않은 값은 서버 문자열 그대로(표시만 10)
    });
  });
});

describe('품목 표 — 입력 규칙(§7.1 입력 검증)', () => {
  it('소수 자릿수를 넘기는 타이핑은 받지 않고 칸 아래에 안내한다(수량·단가 4자리, 할인 2자리)', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await setField(user, '1행 수량', '1.2345');
    expect(input('1행 수량').value).toBe('1.2345');
    await user.type(input('1행 수량'), '6');
    expect(input('1행 수량').value).toBe('1.2345'); // 5번째 소수는 입력 불가
    expect(screen.getByText('소수점 아래는 최대 4자리까지 입력할 수 있습니다.')).toBeTruthy();
    await setField(user, '1행 할인율', '1.234');
    expect(input('1행 할인율').value).toBe('1.23');
  });

  it('붙여넣기는 규칙 검사: 숫자가 아니면 칸 아래 안내, 통과하면 들어간다', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await user.click(input('1행 단가'));
    await user.clear(input('1행 단가'));
    await user.paste('abc');
    expect(screen.getByText('붙여넣은 값이 숫자가 아니어서 입력하지 않았습니다.')).toBeTruthy();
    await user.paste('1,234.5');
    expect(input('1행 단가').value).toBe('1234.5'); // 편집 중에는 친 그대로(콤마 없음)
    await user.tab();
    expect(input('1행 단가').value).toBe('1,234.5'); // 초점을 떠나면 콤마 서식
  });

  it('초점이 오면 콤마 없이 정리된 값, 떠나면 콤마 서식. 보기만 해서는 변경이 아니다', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await user.click(input('1행 단가'));
    expect(input('1행 단가').value).toBe('5200000');
    await user.tab();
    expect(input('1행 단가').value).toBe('5,200,000');
    expect(document.querySelector('[data-slot="unsaved-note"]')).toBeNull();
  });
});

describe('품목 표 — 행 추가(검색 · 카탈로그 서랍)', () => {
  it('표 위 품목 검색: 팝오버(탭 전체(요약)·품목·서비스, 일치 문자 하이라이트), 고르면 행 추가 + 초점은 새 행 수량 칸, 단가 기본값 = 기준가', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await search(user, 'S-');
    await settled();
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['전체(요약)', '품목', '서비스']);
    const opt = await screen.findByRole('option', { name: /S-2001 설치 서비스/ });
    expect(opt.querySelector('mark')!.textContent).toBe('S-'); // 일치 문자 하이라이트
    await user.click(opt);
    expect(rowsEl()).toHaveLength(3);
    expect(document.activeElement).toBe(input('3행 수량'));
    expect(input('3행 수량').value).toBe('1');
    expect(input('3행 단가').value).toBe('2,600,000'); // 기준가 2600000.0000의 뒤 0 정리
    expect(cell(rowsEl()[2]!, 'uom')).toBe('식');
    expect(rowsEl()[2]!.querySelector('.c-qtype')?.getAttribute('aria-label')).toBe('서비스');
    expect((screen.getByRole('combobox', { name: '품목 검색' }) as HTMLInputElement).value).toBe(''); // 검색 입력은 비워진다
  });

  it('Enter로 추가: 고른 후보를 행으로, 초점 새 행 수량 칸. 탭으로 종류를 좁힌다', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await search(user, 'P-10');
    await settled();
    await screen.findByRole('option', { name: /P-1010/ });
    await user.click(screen.getByRole('radio', { name: '서비스' }));
    expect(screen.queryByRole('option', { name: /P-1010/ })).toBeNull(); // 서비스 탭에는 품목이 없다
    expect(screen.getByText('ⓘ 해당하는 품목이 없습니다.')).toBeTruthy(); // 서비스는 없다
    await user.click(screen.getByRole('radio', { name: '품목' }));
    await screen.findByRole('option', { name: /P-1010/ });
    await user.keyboard('{Enter}');
    expect(rowsEl()).toHaveLength(3);
    expect(document.activeElement).toBe(input('3행 수량'));
    expect(rowsEl()[2]!.querySelector('.code')!.textContent).toBe('P-1001'); // 활성(첫) 후보
  });

  it('입력 직후(검색 결과가 따라잡기 전)에는 Enter가 앞 결과의 후보를 고르지 않는다', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await search(user, '');
    await settled();
    await user.type(screen.getByRole('combobox', { name: '품목 검색' }), 'S-2001{Enter}'); // 앞 결과(전체)의 첫 후보는 P-1001 — 고르면 안 된다
    expect(rowsEl()).toHaveLength(2);
    await settled();
    await user.keyboard('{Enter}');
    expect(rowsEl()).toHaveLength(3);
    expect(rowsEl()[2]!.querySelector('.code')!.textContent).toBe('S-2001');
  });

  it('비활성 품목은 후보에 없고, 결과가 없으면 안내 두 줄', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await search(user, 'P-9000');
    await waitFor(() => expect(document.querySelector('[data-state-region="item-search"]')).toBeTruthy());
    expect(screen.queryByRole('option', { name: /단종 부품/ })).toBeNull();
    expect(document.querySelector('[data-state-region="item-search"]')!.textContent).toBe('ⓘ 해당하는 품목이 없습니다. 품목 코드나 이름으로 검색해보세요.');
  });

  it('카탈로그에서 추가: 오른쪽 서랍(검색 + 품목·서비스 묶음), 누르면 행 추가, 푸터에 추가한 품목 수, 닫으면 초점이 버튼으로', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await user.click(screen.getByRole('button', { name: '카탈로그에서 추가' }));
    const drawer = await screen.findByRole('dialog', { name: '카탈로그에서 품목 추가' });
    expect(within(drawer).getByText('추가한 품목 없음')).toBeTruthy();
    await within(drawer).findByText('품목', { selector: 'h3' });
    expect(within(drawer).getByText('서비스', { selector: 'h3' })).toBeTruthy();
    expect(within(drawer).queryByText(/단종 부품/)).toBeNull();
    await user.click(within(drawer).getByRole('button', { name: /P-1010/ }));
    await user.click(within(drawer).getByRole('button', { name: /S-2001/ }));
    expect(within(drawer).getByText('추가한 품목 2개')).toBeTruthy();
    expect(rowsEl()).toHaveLength(4);
    await user.type(within(drawer).getByRole('textbox', { name: '상품 검색' }), 'zzz');
    expect(await within(drawer).findByText('ⓘ 해당하는 품목이 없습니다.')).toBeTruthy();
    await user.click(drawer.querySelector<HTMLElement>('[data-action="close-catalog"]')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '카탈로그에서 추가' }));
  });

  it('새 행은 id 없이, 세율 없이 계산 요청에 실린다', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await addBySearch(user, 'P-1010', /P-1010 감속기 B/);
    await waitFor(() => expect((calcCalls(s).at(-1)?.body as { lines: unknown[] } | undefined)?.lines).toHaveLength(3));
    const body = lastCalc(s).body as { lines: Record<string, unknown>[] };
    expect(body.lines[2]).toEqual({ productId: PRODUCTS[1]!.id, quantity: '1', unitPrice: '2400000' });
    expect(hasKey(body, 'taxRate')).toBe(false);
    await waitFor(() => expect(cell(rowsEl()[2]!, 'lineNet')).toBe('2,400,000'));
    expect(cell(rowsEl()[2]!, 'taxRate')).toBe('10'); // 세율은 서버가 채운 값
  });
});

describe('품목 표 — 행 삭제·되돌리기·이동·설명', () => {
  it('✕ 삭제 → 토스트 `품목을 삭제했습니다.` + `되돌리기`, 되돌리면 원래 위치로 복원', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await user.click(screen.getByRole('button', { name: '1행 삭제' }));
    expect(rowsEl()).toHaveLength(1);
    expect(rowsEl()[0]!.querySelector('.code')!.textContent).toBe('P-1010');
    const live = document.querySelector('[data-state-region="toast"]') as HTMLElement;
    expect(live.textContent).toContain('품목을 삭제했습니다.');
    await user.click(within(live).getByRole('button', { name: '되돌리기' }));
    expect(rowsEl()).toHaveLength(2);
    expect([...document.querySelectorAll('[data-slot="lines-edit"] .code')].map((c) => c.textContent)).toEqual(['P-1001', 'P-1010']); // 원래 위치
    expect(document.querySelector('[data-state-region="toast"]')!.textContent).not.toContain('되돌리기');
    expect(input('1행 수량').value).toBe('10');
    expect(rowsEl()[0]!.dataset.lineId).toBe(makeLine(1).id);
    expect(document.querySelector('[data-slot="unsaved-note"]')).toBeNull(); // 지우고 되돌렸으니 변경 없음
  });

  it('삭제 뒤 초점은 같은 자리의 다음 행 ✕, 마지막 행까지 지우면 빈 표 안내 + 검증 오류 1 + 초점은 카탈로그 버튼', async () => {
    const s = createQuotationServer([{ revisionNo: 1, status: 'DRAFT', lines: [makeLine(1), makeLine(2)] }]);
    const { user } = await open(s);
    await user.click(screen.getByRole('button', { name: '1행 삭제' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '1행 삭제' })); // 남은 행의 ✕
    await user.click(screen.getByRole('button', { name: '1행 삭제' }));
    await waitFor(() => expect(rowsEl()).toHaveLength(0));
    expect(document.querySelector('[data-slot="lines-empty"]')!.textContent).toBe('품목을 1개 이상 추가해주세요.');
    expect(document.querySelector('[data-slot="error-chip"]')!.textContent).toContain('검증 오류 1');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '카탈로그에서 추가' }));
    await waitFor(() => expect(document.querySelector('[data-total="subtotal"] .amt')!.textContent).toContain('0'));
  });

  it('행 ⋯ 메뉴: 위로·아래로·설명 편집, 이동 순서가 요청에 반영되고 초점은 옮겨진 행의 메뉴', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await user.click(screen.getByRole('button', { name: '2행 메뉴' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['위로 이동', '아래로 이동', '설명 편집']);
    expect((screen.getByRole('menuitem', { name: '아래로 이동' }) as HTMLButtonElement).disabled).toBe(true); // 마지막 행
    await user.click(screen.getByRole('menuitem', { name: '위로 이동' }));
    await waitFor(() => expect(input('1행 단가').value).toBe('2,400,000'));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '1행 메뉴' }));
    await waitFor(() => expect(calcCalls(s).length).toBeGreaterThan(0));
    expect((lastCalc(s).body as { lines: Record<string, unknown>[] }).lines.map((l) => l.id)).toEqual([makeLine(2).id, makeLine(1).id]);
    expect(document.querySelector('[data-slot="unsaved-note"]')!.textContent).toBe('저장되지 않은 변경 1건'); // 순서만 바뀌어도 1건
  });

  it('설명 편집: 행 ⋯ → 설명 편집 → 입력·적용 → 값이 있을 때만 품목명 아래 보조 줄, 요청에 description', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    expect(document.querySelector('[data-slot="line-description"]')).toBeNull();
    await user.click(screen.getByRole('button', { name: '1행 메뉴' }));
    await user.click(screen.getByRole('menuitem', { name: '설명 편집' }));
    const dlg = await screen.findByRole('dialog');
    await user.type(within(dlg).getByLabelText('설명'), '납품 전 점검 포함');
    await user.click(within(dlg).getByRole('button', { name: '적용' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.querySelector('[data-slot="line-description"]')!.textContent).toBe('납품 전 점검 포함');
    await waitFor(() => expect(calcCalls(s).length).toBeGreaterThan(0));
    expect((lastCalc(s).body as { lines: Record<string, unknown>[] }).lines[0]!.description).toBe('납품 전 점검 포함');
    await user.click(screen.getByRole('button', { name: '1행 메뉴' })); // 비우면 보조 줄이 사라진다
    await user.click(screen.getByRole('menuitem', { name: '설명 편집' }));
    const dlg2 = await screen.findByRole('dialog');
    await user.clear(within(dlg2).getByLabelText('설명'));
    await user.click(within(dlg2).getByRole('button', { name: '적용' }));
    await waitFor(() => expect(document.querySelector('[data-slot="line-description"]')).toBeNull());
  });

  it('Tab 순서: 수량 → 단가 → 할인 → 행 ⋯ → ✕ → 다음 행 수량', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    input('1행 수량').focus();
    await user.tab();
    expect(document.activeElement).toBe(input('1행 단가'));
    await user.tab();
    expect(document.activeElement).toBe(input('1행 할인율'));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '1행 메뉴' }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '1행 삭제' }));
    await user.tab();
    expect(document.activeElement).toBe(input('2행 수량'));
  });
});

describe('품목 표 — 임시 저장(헤더)', () => {
  it('PUT 전체 교체, If-Match는 개정 version, 기존 행 id 유지, taxRate 없음, 성공하면 서버 응답으로 갱신', async () => {
    const s = createQuotationServer([{ revisionNo: 1, status: 'DRAFT', lines: [makeLine(1), makeLine(2)], version: 6 }]);
    const { user } = await open(s);
    await setField(user, '1행 수량', '20');
    await addBySearch(user, 'S-2001', /S-2001/);
    expect(document.querySelector('.c-rh-title [data-slot="unsaved-note"]')!.textContent).toBe('저장되지 않은 변경 2건'); // 액션 왼쪽, 헤더
    await user.click(save());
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
    await waitFor(() => expect(document.querySelector('[data-slot="unsaved-note"]')).toBeNull());
    await waitFor(() => expect(rowsEl()[2]!.dataset.lineId).toBeTruthy());
    expect(cell(rowsEl()[0]!, 'lineNet')).toBe('104,000,000');
    expect(save().disabled).toBe(true);
    await setField(user, '2행 수량', '11');
    await user.click(save());
    await waitFor(() => expect(callsOf(s, 'PUT', /\/revisions\/1\/lines$/)).toHaveLength(2));
    expect(callsOf(s, 'PUT', /\/revisions\/1\/lines$/)[1]!.headers.get('If-Match')).toBe('"7"');
    expect((callsOf(s, 'PUT', /\/revisions\/1\/lines$/)[1]!.body as { lines: { id?: string }[] }).lines[2]!.id).toBeTruthy();
  });

  it('필수 칸(수량)이 비면 임시 저장 비활성 + 사유 한 줄', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await setField(user, '1행 수량', '');
    expect(save().disabled).toBe(true);
    expect(document.querySelector('[data-slot="submit-reason"]')!.textContent).toContain('1행 수량');
  });

  it('탭을 옮겨도 입력 중인 내용은 남는다(견적서 탭을 지우지 않고 숨긴다)', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await setField(user, '1행 수량', '12');
    await user.click(screen.getByRole('tab', { name: '개정·상태 이력' }));
    await user.click(screen.getByRole('tab', { name: '견적서' }));
    expect(input('1행 수량').value).toBe('12');
  });

  it('저장하지 않은 변경이 있으면 화면을 떠날 때 확인', async () => {
    const s = createQuotationServer();
    const { user, router } = await open(s);
    await setField(user, '1행 수량', '12');
    await user.click(screen.getByRole('link', { name: '세림전자' }));
    expect(await screen.findByText('이 화면을 떠나면 입력한 내용이 사라집니다.')).toBeTruthy();
    expect(router.state.location.pathname).toBe(`/quotes/${QID}`);
    await user.click(screen.getByRole('button', { name: '계속 입력' }));
    expect(input('1행 수량').value).toBe('12');
  });

  it('422: 칸별로 표시하고 첫 오류 칸으로 초점, 요약 한 줄', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await setField(user, '2행 수량', '0');
    await waitFor(() => expect(calcCalls(s).length).toBeGreaterThan(0));
    await user.click(save());
    await waitFor(() => expect(callsOf(s, 'PUT', /lines$/)).toHaveLength(1));
    await waitFor(() => expect(within(rowsEl()[1]!).getByText('수량은 0보다 커야 합니다.')).toBeTruthy());
    expect(document.activeElement).toBe(input('2행 수량'));
    expect(screen.getByText('1개 항목을 확인해주세요.')).toBeTruthy();
  });

  it('412: 배너 `최신 내용 불러오기`는 확인 창을 거친다 — 취소하면 입력이 남고, 확인하면 내 변경을 버리고 최신 행으로, 다음 저장은 새 version', async () => {
    const s = createQuotationServer([{ revisionNo: 1, status: 'DRAFT', lines: [makeLine(1)], version: 4 }], { putFail: '412' });
    const { user } = await open(s);
    await setField(user, '1행 수량', '15');
    await user.click(save());
    expect(await screen.findByText('다른 사용자가 먼저 수정했습니다.')).toBeTruthy();
    expect(input('1행 수량').value).toBe('15'); // 입력 유지
    await user.click(screen.getByRole('button', { name: '최신 내용 불러오기' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText('최신 내용을 불러옵니다.')).toBeTruthy();
    expect(dlg.textContent).toContain('내가 바꾼 1건은 사라지고');
    await user.click(within(dlg).getByRole('button', { name: '계속 편집' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(input('1행 수량').value).toBe('15'); // 취소하면 그대로
    expect(screen.getByText('다른 사용자가 먼저 수정했습니다.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '최신 내용 불러오기' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '변경을 버리고 불러오기' }));
    await waitFor(() => expect(screen.queryByText('다른 사용자가 먼저 수정했습니다.')).toBeNull());
    await waitFor(() => expect(input('1행 수량').value).toBe('10')); // 최신(서버) 행으로
    expect(document.querySelector('[data-slot="unsaved-note"]')).toBeNull();
    await setField(user, '1행 수량', '16');
    await user.click(save());
    await waitFor(() => expect(callsOf(s, 'PUT', /lines$/)).toHaveLength(2));
    expect(callsOf(s, 'PUT', /lines$/)[0]!.headers.get('If-Match')).toBe('"4"');
    expect(callsOf(s, 'PUT', /lines$/)[1]!.headers.get('If-Match')).toBe('"5"'); // 서버의 새 개정 version
    expect(await screen.findByText('견적을 저장했습니다.')).toBeTruthy();
  });

  it('409 NOT_LATEST_REVISION → 배너 + `최신 개정 열기`, 409 QUOTATION_NOT_EDITABLE → `개정 작성`(개정 작성 창)', async () => {
    const s = createQuotationServer(undefined, { putFail: '409-latest' });
    const { user } = await open(s);
    await setField(user, '1행 수량', '15');
    await user.click(save());
    expect(await screen.findByText('최신 개정이 아닙니다. 최신 개정에서 진행해주세요.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '최신 개정 열기' })).toBeTruthy();
    s.mode.putFail = '409-notedit';
    await user.click(save());
    const next = await screen.findByRole('button', { name: '개정 작성' });
    await user.click(next);
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(within(screen.getByRole('dialog')).getByLabelText(/개정 사유/)).toBeTruthy();
  });
});

describe('품목 표 — 요청 본문', () => {
  it('계산·저장 요청의 행은 QuotationLineIn 필드만 담는다(금액·세율 없음) — 가짜 서버가 선언 밖 필드를 거부하므로 저장도 통과한다', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    await setField(user, '1행 수량', '12');
    await addBySearch(user, 'S-2001', /S-2001/);
    await waitFor(() => expect(calcCalls(s).length).toBeGreaterThan(0));
    await user.click(save());
    await waitFor(() => expect(callsOf(s, 'PUT', /lines$/)).toHaveLength(1));
    const bodies = [...calcCalls(s), ...callsOf(s, 'PUT', /lines$/)];
    expect(bodies.length).toBeGreaterThan(1);
    for (const c of bodies) {
      for (const l of (c.body as { lines: Record<string, unknown>[] }).lines) {
        expect(Object.keys(l).every((k) => (LINE_IN_FIELDS as readonly string[]).includes(k))).toBe(true);
      }
    }
    expect(await screen.findByText('견적을 저장했습니다.')).toBeTruthy();
    expect(screen.queryByText('선언되지 않은 필드입니다.')).toBeNull();
  });
});

describe('품목 표 — 비활성 품목·단가 수정·한도', () => {
  it('이미 들어 있는 비활성 품목 행: `비활성 품목` + `대체하거나 제거해주세요.` 표시, 검증 오류 칩, 그대로 저장할 수 있다', async () => {
    const inactive = makeLine(4, { productId: PRODUCTS[3]!.id, productCode: 'P-9000', productName: '단종 부품', unitPrice: '100000.0000', quantity: '1.0000', product: { id: PRODUCTS[3]!.id, type: 'GOODS', isActive: false, isSellable: false, basePrice: '100000.0000' } });
    const s = createQuotationServer([{ revisionNo: 1, status: 'DRAFT', lines: [makeLine(1), inactive] }]);
    const { user } = await open(s);
    const warn = within(rowsEl()[1]!).getByText(/비활성 품목/);
    expect(warn.textContent).toContain('대체하거나 제거해주세요.');
    expect(within(rowsEl()[0]!).queryByText(/비활성 품목/)).toBeNull();
    expect(document.querySelector('[data-slot="error-chip"]')!.textContent).toContain('검증 오류 1');
    await setField(user, '1행 수량', '11');
    await user.click(save());
    await waitFor(() => expect(callsOf(s, 'PUT', /lines$/)).toHaveLength(1));
    expect(await screen.findByText('견적을 저장했습니다.')).toBeTruthy(); // 서버가 스냅샷으로 허용
    expect((callsOf(s, 'PUT', /lines$/)[0]!.body as { lines: { id: string }[] }).lines[1]!.id).toBe(inactive.id);
  });

  it('카탈로그 기준가가 행 단가와 다르면 `단가 수정됨`', async () => {
    const s = createQuotationServer();
    const { user } = await open(s);
    expect(document.querySelector('[data-slot="price-changed"]')).toBeNull();
    await setField(user, '1행 단가', '5000000');
    expect(document.querySelector('[data-slot="price-changed"]')!.textContent).toBe('단가 수정됨');
    expect(document.querySelector('[data-slot="price-changed"]')!.getAttribute('title')).toContain('5,200,000');
  });

  it('행 한도: 한도에 닿으면 추가가 막히고 문구 `한 견적에 품목은 N개까지 넣을 수 있습니다.`(작은 한도로 확인 — 200행 렌더는 시험 제한 시간을 넘는다)', async () => {
    const s = createQuotationServer([{ revisionNo: 1, status: 'DRAFT', lines: [makeLine(1), makeLine(2)] }]);
    const api = createApiClient({ fetch: s.fetch });
    setupDom(true);
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ToastProvider>
          <LineEditor api={api} quotationId={QID} rev={s.detail().latestRevision} maxLines={3} onSaved={() => {}} onReload={() => {}} onNextAction={() => {}} />
        </ToastProvider>
      </QueryClientProvider>,
    );
    const user = userEvent.setup();
    expect(document.querySelector('[data-slot="line-count"]')!.textContent).toContain('2 / 3');
    expect(document.querySelector('[data-slot="limit-note"]')).toBeNull();
    await addBySearch(user, 'P-1010', /P-1010/);
    expect(rowsEl()).toHaveLength(3);
    expect(document.querySelector('[data-slot="limit-note"]')!.textContent).toBe('한 견적에 품목은 3개까지 넣을 수 있습니다.');
    await addBySearch(user, 'S-2001', /S-2001/); // 한도 — 더 늘지 않는다
    expect(rowsEl()).toHaveLength(3);
    expect(document.querySelector('[data-state-region="toast"]')!.textContent).toContain('한 견적에 품목은 3개까지 넣을 수 있습니다.');
  });

  it('한도 문구는 계약 한도(200)를 기본으로 쓴다', async () => {
    await open(createQuotationServer());
    expect(document.querySelector('[data-slot="line-count"]')!.textContent).toContain('2 / 200');
  });
});
