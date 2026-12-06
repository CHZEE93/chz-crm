// @vitest-environment jsdom
/**
 * FE-03e 폼·모달 공통.
 *
 *   폼: 필수·비활성 사유 · 조건부 필수 · Decimal 입력 제한(타이핑·붙여넣기) · 세그먼트·콤보박스 키보드
 *   서버 오류: 422 필드 경로(배열 경로 포함)·초점 · 409 배너 + 다음 조치 · 412 입력 유지 · 네트워크/응답 유실 재전송
 *   제출: 제출 중 중복 방지 · 멱등 키(재전송 = 같은 키, 입력 변경·서버 응답 실패 = 새 키)
 *   모달: 닫기 규칙(딤·Esc·변경 확인 2단) · 초점 가둠·복귀 · 모달 교체 · wide 분할 · 이탈 보호 · StageMoveDialogs 교체
 * 서버는 가짜 응답 계층(fakeFormServer — fetch 대역)이다. 요청 헤더·키는 서버 기록으로 검사한다.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, problemFromBody } from '../src/api';
import { StageMoveDialogs, MOVE_TEXT } from '../src/detail/StageMoveDialogs';
import { DevFormsApp } from '../src/dev/forms/DevFormsApp';
import { DemoEnvProvider, createDemoEnv, type DemoEnv } from '../src/dev/forms/demoEnv';
import { createFakeFormServer, type FakeFormServer, type FormScenario } from '../src/dev/forms/fakeFormServer';
import {
  AcceptModal,
  ActivityModal,
  ConvertModal,
  DEMO_CONTACT_OPTIONS,
  DEMO_USER_OPTIONS,
  FailDialog,
  LinesExample,
} from '../src/dev/forms/examples';
import {
  ComboboxField,
  ConfirmDialog,
  DecimalField,
  InlineForm,
  TextField,
  checkTypedDecimal,
  groupDigits,
  isBlank,
  missingReason,
  normalizeDecimal,
  toFormPath,
  useAppForm,
  type ComboOption,
} from '../src/forms';
import { ToastProvider } from '../src/ui/toast';

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  sessionStorage.clear();
});
afterEach(() => cleanup());

/** 모달 첫 렌더·사용자 이벤트 경로의 일회성 비용을 첫 테스트가 떠안지 않게 훅에서 한 번 치른다(훅 제한은 테스트 제한과 따로). 검사는 그대로 */
beforeAll(async () => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  const { env } = makeEnv();
  const { user, dlg } = await openActivity(env);
  await user.type(within(dlg).getByLabelText('제목'), '준비');
  cleanup();
}, 30_000);


// ---------------------------------------------------------------- 도구

function makeEnv(scenario: FormScenario = 'normal', gate?: Parameters<typeof createFakeFormServer>[0] extends infer O ? (O extends { gate?: infer G } ? G : never) : never) {
  const server = createFakeFormServer({ baseDelay: 0, initialScenario: scenario, gate });
  return { server, env: createDemoEnv(server, 0) };
}

/** 열기 버튼 + 모달(열린 동안). 닫으면 `closed`가 올라간다 */
function Host({ env, render: renderModal, onClosed }: { env: DemoEnv; render: (p: { onClose: () => void }) => ReactNode; onClosed?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <DemoEnvProvider value={env}>
      <ToastProvider>
        <button type="button" onClick={() => setOpen(true)}>
          열기
        </button>
        {open &&
          renderModal({
            onClose: () => {
              setOpen(false);
              onClosed?.();
            },
          })}
      </ToastProvider>
    </DemoEnvProvider>
  );
}

const NOW = '2026-12-01T15:20';
const activity = (onClose: () => void) => <ActivityModal opportunity={{ id: 'OP-0412', name: '세림전자 라인 증설' }} contacts={DEMO_CONTACT_OPTIONS} assignees={DEMO_USER_OPTIONS} now={NOW} onClose={onClose} />;

async function openActivity(env: DemoEnv, onClosed?: () => void) {
  const user = userEvent.setup();
  render(<Host env={env} render={({ onClose }) => activity(onClose)} onClosed={onClosed} />);
  const opener = screen.getByRole('button', { name: '열기' });
  await user.click(opener);
  const dlg = screen.getByRole('dialog', { name: '활동을 기록합니다.' });
  return { user, dlg, opener };
}

const submitBtn = (dlg: HTMLElement) => dlg.querySelector<HTMLButtonElement>('[data-action="submit"]')!;
const reasonLine = (dlg: HTMLElement) => dlg.querySelector('[data-slot="submit-reason"]')!.textContent;
const posts = (s: FakeFormServer) => s.log.filter((l) => l.method === 'POST');

// ---------------------------------------------------------------- 순수 함수

describe('폼 도우미 함수', () => {
  it('서버 필드 경로 → 폼 필드 이름(배열 경로 포함)', () => {
    expect(toFormPath('lines[0].quantity')).toBe('lines.0.quantity');
    expect(toFormPath('followUp.dueDate')).toBe('followUp.dueDate');
    expect(toFormPath('reason')).toBe('reason');
    expect(toFormPath('')).toBeNull();
  });
  it('빈 값 판정: 공백만·null·빈 배열·꺼진 체크', () => {
    expect([isBlank('  '), isBlank(null), isBlank([]), isBlank(false), isBlank('a'), isBlank(0), isBlank(true)]).toEqual([true, true, true, true, false, false, false]);
  });
  it('주 버튼 비활성 사유 한 줄: 3개까지 나열, 넘으면 `외 n개`', () => {
    expect(missingReason([])).toBeNull();
    expect(missingReason(['제목'])).toBe('필수 항목(제목)을 입력해주세요.');
    expect(missingReason(['a', 'b', 'c', 'd', 'e'])).toBe('필수 항목(a, b, c 외 2개)을 입력해주세요.');
  });
  it('Decimal: 타이핑 검사·정규화·콤마 표시(문자열만)', () => {
    expect(checkTypedDecimal('12.', 2, 15)).toEqual({ ok: true, value: '12.' });
    expect(checkTypedDecimal('1,234.5', 2, 15)).toEqual({ ok: true, value: '1234.5' });
    expect(checkTypedDecimal('1.234', 2, 15).ok).toBe(false);
    expect(checkTypedDecimal('a', 2, 15).ok).toBe(false);
    expect(checkTypedDecimal('1.5', 0, 15).ok).toBe(false);
    expect(checkTypedDecimal('1234', 0, 3).ok).toBe(false);
    expect(normalizeDecimal('007')).toBe('7');
    expect(normalizeDecimal('.5')).toBe('0.5');
    expect(normalizeDecimal('12.')).toBe('12');
    expect(normalizeDecimal('.')).toBe('');
    expect(groupDigits('1234567.891')).toBe('1,234,567.891');
    expect(groupDigits('999')).toBe('999');
  });
});

// ---------------------------------------------------------------- 필수·비활성 사유·조건부 필수

describe('필수와 주 버튼 비활성 + 사유 한 줄', () => {
  it('필수(유형은 기본값, 제목 비어 있음) → 비활성 + 사유, 채우면 활성 + 사유 사라짐. 라벨 `*`는 입력 위', async () => {
    const { env } = makeEnv();
    const { user, dlg } = await openActivity(env);
    const subject = within(dlg).getByLabelText('제목');
    expect(submitBtn(dlg).disabled).toBe(true);
    expect(reasonLine(dlg)).toBe('필수 항목(제목)을 입력해주세요.');
    expect(submitBtn(dlg).getAttribute('aria-describedby')).toBe(dlg.querySelector('[data-slot="submit-reason"]')!.id);
    // 라벨은 입력 위: DOM 순서에서 label이 input보다 앞
    const label = dlg.querySelector('label[for="' + subject.id + '"]')!;
    expect(label.className).toContain('p-req');
    expect(label.compareDocumentPosition(subject) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(subject.getAttribute('aria-required')).toBe('true');
    await user.type(subject, '요구 사양 확인');
    expect(submitBtn(dlg).disabled).toBe(false);
    expect(reasonLine(dlg)).toBe('');
    await user.clear(subject);
    await user.type(subject, '   '); // 공백만 = 빈 값
    expect(submitBtn(dlg).disabled).toBe(true);
  });

  it('조건부 필수: `후속 Task 만들기`를 켜면 Task 칸이 활성 + 필수, 끄면 비활성(숨기지 않음) + 필수에서 빠진다', async () => {
    const { env } = makeEnv();
    const { user, dlg } = await openActivity(env);
    await user.type(within(dlg).getByLabelText('제목'), '통화');
    const title = within(dlg).getByLabelText('Task 제목') as HTMLInputElement;
    expect(title.disabled).toBe(true);
    expect(submitBtn(dlg).disabled).toBe(false);
    await user.click(within(dlg).getByLabelText('후속 Task 만들기'));
    expect(title.disabled).toBe(false);
    expect(submitBtn(dlg).disabled).toBe(true);
    expect(reasonLine(dlg)).toBe('필수 항목(Task 제목, 기한, 담당자)을 입력해주세요.');
    await user.type(title, '견적 확인');
    fireEvent.change(within(dlg).getByLabelText('기한'), { target: { value: '2026-12-03' } });
    await user.selectOptions(within(dlg).getByLabelText('담당자'), 'u-eunsol');
    expect(submitBtn(dlg).disabled).toBe(false);
    await user.click(within(dlg).getByLabelText('후속 Task 만들기'));
    expect(title.disabled).toBe(true);
    expect(submitBtn(dlg).disabled).toBe(false);
  });

  it('실패 처리: 실패 사유 필수, `기타`면 메모 필수(힌트), 견적이 있으면 철회 사유도 필수', async () => {
    const { env } = makeEnv();
    const user = userEvent.setup();
    render(
      <Host
        env={env}
        render={({ onClose }) => <FailDialog opportunity={{ id: 'OP-0412', name: 'x', version: 7 }} quotation={{ number: 'Q-0098', revision: 2, statusLabel: '발송됨', draftRevisions: [3], canWithdraw: true }} onClose={onClose} />}
      />,
    );
    await user.click(screen.getByRole('button', { name: '열기' }));
    const dlg = screen.getByRole('dialog', { name: '이 영업기회를 실패로 처리합니다.' });
    expect(dlg.classList.contains('confirm')).toBe(true); // 360 확인 다이얼로그
    expect(dlg.querySelector('[data-slot="withdraw-target"]')!.textContent).toContain('Q-0098 개정 2 (발송됨)');
    expect(dlg.textContent).toContain('작성중인 개정 3은 함께 철회됩니다.');
    expect(reasonLine(dlg)).toBe('필수 항목(견적 철회 사유, 기회 실패 사유)을 입력해주세요.');
    await user.type(within(dlg).getByLabelText('견적 철회 사유'), '고객 요청으로 철회');
    await user.selectOptions(within(dlg).getByLabelText('기회 실패 사유'), 'OTHER');
    expect(reasonLine(dlg)).toBe('필수 항목(메모)을 입력해주세요.');
    expect(dlg.textContent).toContain('기타를 고르면 메모를 입력해야 합니다.');
    await user.type(within(dlg).getByLabelText('메모'), '내부 사정');
    expect(submitBtn(dlg).disabled).toBe(false);
    await user.selectOptions(within(dlg).getByLabelText('기회 실패 사유'), 'PRICE');
    await user.clear(within(dlg).getByLabelText('메모'));
    expect(submitBtn(dlg).disabled).toBe(false); // 기타가 아니면 메모는 선택
  });

  it('권한 없음(철회 불가): 주 버튼 비활성 + 사유 문장', async () => {
    const { env } = makeEnv();
    const user = userEvent.setup();
    render(
      <Host env={env} render={({ onClose }) => <FailDialog opportunity={{ id: 'OP-1', name: 'x', version: 7 }} quotation={{ number: 'Q-1', revision: 1, statusLabel: '발송됨', canWithdraw: false }} onClose={onClose} />} />,
    );
    await user.click(screen.getByRole('button', { name: '열기' }));
    const dlg = screen.getByRole('dialog');
    await user.type(within(dlg).getByLabelText('견적 철회 사유'), '사유');
    await user.selectOptions(within(dlg).getByLabelText('기회 실패 사유'), 'PRICE');
    expect(submitBtn(dlg).disabled).toBe(true);
    expect(reasonLine(dlg)).toBe('견적 철회 권한이 없어 실패 처리할 수 없습니다.');
  });

  it('고객 수락 기록: `기타` 채널이면 사유 칸이 나타나고 필수, 증빙 참조 공백만이면 비활성', async () => {
    const { env } = makeEnv();
    const user = userEvent.setup();
    render(
      <Host
        env={env}
        render={({ onClose }) => (
          <AcceptModal quotation={{ id: 'Q-0098', version: 7, number: 'Q-0098', revision: 2, supply: '76,000,000', total: '83,600,000', validUntil: '2026-12-15', sentAt: '2026-11-27T10:00' }} contacts={DEMO_CONTACT_OPTIONS} accountName="세림전자" recorder="지은솔" now="2026-12-01T09:00" onClose={onClose} />
        )}
      />,
    );
    await user.click(screen.getByRole('button', { name: '열기' }));
    const dlg = screen.getByRole('dialog', { name: '고객 수락을 기록합니다.' });
    expect(dlg.textContent).toContain('Q-0098 개정 2 · 공급가액 76,000,000원 · 합계 83,600,000원');
    expect(dlg.textContent).toContain('증빙 문서를 나중에 찾을 수 있는 문서 번호나 URL을 적어주세요.');
    expect(dlg.textContent).toContain('발송(2026-11-27 10:00) 이후, 현재 이전.');
    expect(dlg.textContent).toContain('기록자');
    expect(reasonLine(dlg)).toBe('필수 항목(고객 담당자, 증빙 참조)을 입력해주세요.');
    await user.selectOptions(within(dlg).getByLabelText('고객 담당자'), 'C-01');
    await user.type(within(dlg).getByLabelText('증빙 참조'), '   ');
    expect(submitBtn(dlg).disabled).toBe(true);
    await user.clear(within(dlg).getByLabelText('증빙 참조'));
    await user.type(within(dlg).getByLabelText('증빙 참조'), 'PO-2026-1129-07');
    expect(submitBtn(dlg).disabled).toBe(false);
    expect(within(dlg).queryByLabelText('기타 채널 사유')).toBeNull();
    await user.click(within(dlg).getByRole('radio', { name: '기타' }));
    expect(submitBtn(dlg).disabled).toBe(true);
    expect(reasonLine(dlg)).toBe('필수 항목(기타 채널 사유)을 입력해주세요.');
    await user.type(within(dlg).getByLabelText('기타 채널 사유'), '전화 구두');
    expect(submitBtn(dlg).disabled).toBe(false);
  });
});

// ---------------------------------------------------------------- 세그먼트

describe('세그먼트 키보드 — 라디오 묶음, 로빙 초점', () => {
  it('선택된 버튼만 탭 순서, ←→Home End로 옮기며 선택', async () => {
    const { env } = makeEnv();
    const { user, dlg } = await openActivity(env);
    const radios = within(dlg).getAllByRole('radio', { name: /통화|이메일|방문|미팅/ });
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false']);
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1, -1, -1]);
    radios[0]!.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(radios[1]);
    expect(radios[1]!.getAttribute('aria-checked')).toBe('true');
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(radios[3]);
    await user.keyboard('{ArrowRight}'); // 끝에서 처음으로
    expect(document.activeElement).toBe(radios[0]);
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(radios[3]);
    expect(radios.map((r) => r.tabIndex)).toEqual([-1, -1, -1, 0]);
    expect(within(dlg).getByRole('radiogroup', { name: '유형' })).toBeTruthy();
  });
});

// ---------------------------------------------------------------- Decimal

function DecimalHost({ scale, integerDigits, onValue }: { scale: number; integerDigits?: number; onValue?: (v: unknown) => void }) {
  const form = useAppForm<{ amount: string }, unknown>({
    defaultValues: { amount: '' },
    prepare: () => {
      throw new Error('사용하지 않음');
    },
    onSuccess: () => {},
  });
  onValue?.(form.methods.watch('amount'));
  return (
    <InlineForm form={form} submitLabel="저장" label="금액 시험">
      <DecimalField name="amount" label="금액" scale={scale} integerDigits={integerDigits} suffix="원" />
    </InlineForm>
  );
}

describe('Decimal 입력 — 문자열 유지, 자릿수 입력 제한, 붙여넣기 검증', () => {
  it('타이핑: 소수 자릿수를 넘기는 글자는 받지 않고 이유를 알린다 / 숫자 아닌 글자는 받지 않는다', async () => {
    const user = userEvent.setup();
    let last: unknown;
    render(<DecimalHost scale={2} onValue={(v) => (last = v)} />);
    const input = screen.getByLabelText('금액') as HTMLInputElement;
    await user.click(input);
    await user.type(input, '1234.567');
    expect(input.value).toBe('1234.56'); // 셋째 자리는 막힘
    expect(last).toBe('1234.56');
    expect(typeof last).toBe('string');
    expect(screen.getByRole('status').textContent).toContain('소수점 아래는 최대 2자리까지 입력할 수 있습니다.');
    await user.type(input, 'abc');
    expect(input.value).toBe('1234.56');
    expect(screen.getByRole('status').textContent).toContain('숫자만 입력할 수 있습니다.');
    expect(input.getAttribute('aria-describedby')).toContain(screen.getByRole('status').id);
  });

  it('정수부 자릿수 제한, 정수 전용(scale 0)은 소수점을 받지 않는다', async () => {
    const user = userEvent.setup();
    render(<DecimalHost scale={0} integerDigits={3} />);
    const input = screen.getByLabelText('금액') as HTMLInputElement;
    await user.type(input, '12345');
    expect(input.value).toBe('123');
    await user.type(input, '.');
    expect(input.value).toBe('123');
    expect(screen.getByRole('status').textContent).toContain('소수점 아래는 입력할 수 없습니다.');
  });

  it('붙여넣기: 규칙을 통과해야 들어간다(콤마 제거, 문자열 그대로) — 통과 못 하면 값은 그대로 + 이유', async () => {
    const user = userEvent.setup();
    let last: unknown;
    render(<DecimalHost scale={2} integerDigits={8} onValue={(v) => (last = v)} />);
    const input = screen.getByLabelText('금액') as HTMLInputElement;
    await user.click(input);
    await user.paste('abc');
    expect(input.value).toBe('');
    expect(screen.getByRole('status').textContent).toContain('붙여넣은 값이 숫자가 아니어서 입력하지 않았습니다.');
    await user.paste('1,000.123');
    expect(input.value).toBe('');
    expect(screen.getByRole('status').textContent).toContain('소수점 아래는 최대 2자리까지 입력할 수 있어 붙여넣지 않았습니다.');
    await user.paste('123456789');
    expect(input.value).toBe('');
    expect(screen.getByRole('status').textContent).toContain('정수부는 최대 8자리까지 입력할 수 있어 붙여넣지 않았습니다.');
    await user.paste('12,345.5');
    expect(input.value).toBe('12345.5');
    expect(last).toBe('12345.5');
  });

  it('칸을 벗어나면 정수부에 천 단위 콤마(값은 그대로), 다시 들어가면 콤마 없이. 끝의 `.`·앞의 0은 정리', async () => {
    const user = userEvent.setup();
    let last: unknown;
    render(<DecimalHost scale={2} onValue={(v) => (last = v)} />);
    const input = screen.getByLabelText('금액') as HTMLInputElement;
    await user.type(input, '0012345678.');
    await user.tab();
    expect(input.value).toBe('12,345,678');
    expect(last).toBe('12345678');
    await user.click(input);
    expect(input.value).toBe('12345678');
    await user.clear(input);
    await user.type(input, '.5');
    await user.tab();
    expect(last).toBe('0.5');
  });
});

// ---------------------------------------------------------------- 422 필드 오류

describe('422 필드 오류 — 필드 경로로 해당 필드 아래, 첫 오류 필드 초점, 요약', () => {
  it('활동 기록: 필드 오류 2개 + 필드가 아닌 오류 1개 → `3개 항목을 확인해주세요.`, 해당 칸 아래 서버 문구, 첫 오류 칸(제목)에 초점, 입력 유지', async () => {
    const { env, server } = makeEnv('validation');
    const { user, dlg } = await openActivity(env);
    const subject = within(dlg).getByLabelText('제목') as HTMLInputElement;
    await user.type(subject, '요구 사양 확인');
    await user.click(submitBtn(dlg));
    const banner = await within(dlg).findByRole('alert');
    expect(banner.textContent).toContain('3개 항목을 확인해주세요.');
    expect(banner.textContent).toContain('같은 시각에 같은 제목의 활동이 이미 있습니다.'); // 필드에 대응하지 않는 오류는 배너 목록(경로 없이 문장만)
    expect(subject.getAttribute('aria-invalid')).toBe('true');
    const err = dlg.querySelector('#' + subject.getAttribute('aria-describedby')!.split(' ').find((i) => i.endsWith('-err'))!)!;
    expect(err.textContent).toBe('제목은 100자 이하로 입력해주세요.'); // 서버 문구 그대로
    expect(err.classList.contains('err')).toBe(true);
    // 서버 필드 `followUp.dueDate`는 폼 필드 `followUpDue`로 매핑(비활성 칸이라도 표시)
    const due = within(dlg).getByLabelText('기한');
    expect(due.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(subject);
    expect(subject.value).toBe('요구 사양 확인'); // 입력 유지
    expect(posts(server)).toHaveLength(1);
    // 입력을 고쳐 다시 보내면 새 요청(서버가 응답한 실패 — 같은 키가 아니다)
    server.setScenario('normal');
    await user.type(subject, '!');
    await user.click(submitBtn(dlg));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const keys = posts(server).map((p) => p.key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('배열 경로 `lines[0].quantity`·`lines[1].unitPrice`가 해당 행 칸 아래에, 필드가 아닌 `lines`는 배너 목록, 첫 오류 칸에 초점', async () => {
    const { env, server } = makeEnv('validation');
    const user = userEvent.setup();
    render(
      <DemoEnvProvider value={env}>
        <LinesExample />
      </DemoEnvProvider>,
    );
    const q0 = screen.getByLabelText('품목 1 수량');
    await user.type(q0, '2');
    await user.type(screen.getByLabelText('품목 1 단가'), '1000');
    await user.type(screen.getByLabelText('품목 2 수량'), '1');
    await user.type(screen.getByLabelText('품목 2 단가'), '500');
    await user.click(screen.getByRole('button', { name: '저장' }));
    const banner = await screen.findByRole('alert');
    expect(banner.textContent).toContain('3개 항목을 확인해주세요.');
    expect(banner.textContent).toContain('한 견적에 품목은 200개까지 넣을 수 있습니다.'); // 필드에 대응하지 않는 오류(서버 코드 LINE_COUNT_EXCEEDED의 문서 문구)
    const e0 = document.getElementById(q0.getAttribute('aria-describedby')!.split(' ').find((i) => i.endsWith('-err'))!)!;
    expect(e0.textContent).toBe('수량은 소수점 아래 4자리까지 입력할 수 있습니다.');
    const p1 = screen.getByLabelText('품목 2 단가');
    expect(p1.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('품목 1 단가').getAttribute('aria-invalid')).toBeNull();
    expect(document.activeElement).toBe(q0);
    expect(posts(server)).toHaveLength(1);
  });

  it('서버 검증(정상 시나리오): 증빙 참조가 서버 규칙에 걸리면 그 칸 아래에 서버 문구', async () => {
    const { env } = makeEnv();
    const user = userEvent.setup();
    render(
      <Host
        env={env}
        render={({ onClose }) => (
          <AcceptModal quotation={{ id: 'Q-0098', version: 7, number: 'Q-0098', revision: 2, supply: '1', total: '1', validUntil: '2026-12-15', sentAt: '2026-11-27T10:00' }} contacts={DEMO_CONTACT_OPTIONS} accountName="세림전자" recorder="지은솔" now="2026-12-01T09:00" onClose={onClose} />
        )}
      />,
    );
    await user.click(screen.getByRole('button', { name: '열기' }));
    const dlg = screen.getByRole('dialog');
    await user.selectOptions(within(dlg).getByLabelText('고객 담당자'), 'C-01');
    await user.type(within(dlg).getByLabelText('증빙 참조'), 'PO-1');
    fireEvent.change(within(dlg).getByLabelText('실제 수락 시각'), { target: { value: '2026-11-20T10:00' } }); // 발송 전
    await user.click(submitBtn(dlg));
    await within(dlg).findByRole('alert');
    const at = within(dlg).getByLabelText('실제 수락 시각');
    expect(at.getAttribute('aria-invalid')).toBe('true');
    expect(dlg.querySelector('[data-field="acceptedAt"] [data-field-error]')!.textContent).toBe('발송 시각(2026-11-27 10:00) 이후, 현재 이전이어야 합니다.');
    expect(document.activeElement).toBe(at);
  });
});

// ---------------------------------------------------------------- 실패 처리: 한쪽 실패 시 둘 다 유지

describe('실패 처리 — 견적 철회 사유 + 실패 사유를 한 번에, 한쪽이 실패하면 둘 다 반영되지 않고 입력 유지', () => {
  it('정상: 한 요청에 둘 다 담긴다(If-Match 7 + 새 멱등 키)', async () => {
    const { env, server } = makeEnv();
    const user = userEvent.setup();
    const onClosed = vi.fn();
    render(
      <Host env={env} onClosed={onClosed} render={({ onClose }) => <FailDialog opportunity={{ id: 'OP-0412', name: 'x', version: 7 }} quotation={{ number: 'Q-0098', revision: 2, statusLabel: '발송됨', canWithdraw: true }} onClose={onClose} />} />,
    );
    await user.click(screen.getByRole('button', { name: '열기' }));
    const dlg = screen.getByRole('dialog');
    await user.type(within(dlg).getByLabelText('견적 철회 사유'), '  고객 요청  ');
    await user.selectOptions(within(dlg).getByLabelText('기회 실패 사유'), 'PRICE');
    await user.click(submitBtn(dlg));
    await waitFor(() => expect(onClosed).toHaveBeenCalled());
    expect(server.saved.fail).toBe(1);
    expect(posts(server)[0]!.ifMatch).toBe('"7"');
    expect(posts(server)[0]!.key).toBeTruthy();
  });

  it('422(철회 사유 거부): 철회 사유 칸 아래 서버 문구, 다이얼로그·두 입력 모두 유지, 저장된 것 0건', async () => {
    const { env, server } = makeEnv('validation');
    const user = userEvent.setup();
    render(
      <Host env={env} render={({ onClose }) => <FailDialog opportunity={{ id: 'OP-0412', name: 'x', version: 7 }} quotation={{ number: 'Q-0098', revision: 2, statusLabel: '발송됨', canWithdraw: true }} onClose={onClose} />} />,
    );
    await user.click(screen.getByRole('button', { name: '열기' }));
    const dlg = screen.getByRole('dialog');
    await user.type(within(dlg).getByLabelText('견적 철회 사유'), '변경 요청');
    await user.selectOptions(within(dlg).getByLabelText('기회 실패 사유'), 'COMPETITOR');
    await user.click(submitBtn(dlg));
    await within(dlg).findByRole('alert');
    expect(dlg.querySelector('[data-field="withdrawReason"] [data-field-error]')!.textContent).toBe('견적 철회 사유를 구체적으로 입력해주세요.');
    expect((within(dlg).getByLabelText('견적 철회 사유') as HTMLTextAreaElement).value).toBe('변경 요청');
    expect((within(dlg).getByLabelText('기회 실패 사유') as HTMLSelectElement).value).toBe('COMPETITOR');
    expect(server.saved.fail).toBe(0);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(document.activeElement).toBe(within(dlg).getByLabelText('견적 철회 사유'));
  });
});

// ---------------------------------------------------------------- 409·412

describe('409 업무 규칙 충돌 — 원인 + 다음 조치 버튼 + 요청 참조', () => {
  it('최신 개정이 아님: 문구 + `최신 개정 열기` + 관련 항목 + 요청 참조(32자리), 버튼은 화면이 정한 동작(예시는 모달을 닫음)', async () => {
    const { env } = makeEnv('conflict409');
    const user = userEvent.setup();
    const onClosed = vi.fn();
    render(
      <Host
        env={env}
        onClosed={onClosed}
        render={({ onClose }) => (
          <AcceptModal quotation={{ id: 'Q-0098', version: 7, number: 'Q-0098', revision: 2, supply: '1', total: '1', validUntil: '2026-12-15', sentAt: '2026-11-27T10:00' }} contacts={DEMO_CONTACT_OPTIONS} accountName="세림전자" recorder="지은솔" now="2026-12-01T09:00" onClose={onClose} />
        )}
      />,
    );
    await user.click(screen.getByRole('button', { name: '열기' }));
    const dlg = screen.getByRole('dialog');
    await user.selectOptions(within(dlg).getByLabelText('고객 담당자'), 'C-01');
    await user.type(within(dlg).getByLabelText('증빙 참조'), 'PO-1');
    await user.click(submitBtn(dlg));
    const banner = await within(dlg).findByRole('alert');
    expect(banner.getAttribute('data-error-code')).toBe('NOT_LATEST_REVISION');
    expect(banner.textContent).toContain('최신 개정이 아닙니다. 최신 개정에서 진행해주세요.');
    expect(banner.textContent).toContain('Q-0098 개정 3 (최신)');
    expect(banner.querySelector('.c-ref-code')!.textContent).toMatch(/^[0-9a-f]{32}$/);
    expect(document.activeElement).toBe(banner); // 오류 뒤 초점은 배너
    expect((within(dlg).getByLabelText('증빙 참조') as HTMLInputElement).value).toBe('PO-1');
    await user.click(within(banner).getByRole('button', { name: '최신 개정 열기' }));
    expect(onClosed).toHaveBeenCalled();
  });

  it('`최신 내용 불러오기`(RELOAD): 입력은 그대로 두고 배너가 사라진다', async () => {
    const { env } = makeEnv('conflict409');
    const { user, dlg } = await openActivity(env);
    await user.type(within(dlg).getByLabelText('제목'), '통화 기록');
    await user.click(submitBtn(dlg));
    const banner = await within(dlg).findByRole('alert');
    expect(banner.textContent).toContain('다른 변경으로 상태가 바뀌어 이 작업을 할 수 없습니다.');
    await user.click(within(banner).getByRole('button', { name: '최신 내용 불러오기' }));
    expect(within(dlg).queryByRole('alert')).toBeNull();
    expect((within(dlg).getByLabelText('제목') as HTMLInputElement).value).toBe('통화 기록');
  });

  it('처리 중(IDEMPOTENCY_IN_PROGRESS): `처리 중입니다…` + `새로고침` = 같은 키로 다시 보내 최초 결과를 받는다', async () => {
    const { env, server } = makeEnv('inProgress409');
    const onClosed = vi.fn();
    const { user, dlg } = await openActivity(env, onClosed);
    await user.type(within(dlg).getByLabelText('제목'), '통화 기록');
    await user.click(submitBtn(dlg));
    const banner = await within(dlg).findByRole('alert');
    expect(banner.textContent).toContain('처리 중입니다. 잠시 후 결과를 확인해주세요.');
    await user.click(within(banner).getByRole('button', { name: '새로고침' }));
    await waitFor(() => expect(onClosed).toHaveBeenCalled());
    const keys = posts(server).map((p) => p.key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]); // 같은 키
    expect(server.saved.activity).toBe(1);
  });
});

describe('412 동시 수정 — 입력 유지 + 최신 내용 불러오기', () => {
  it('`다른 사용자가 먼저 수정했습니다.` 배너, 입력은 그대로, `최신 내용 불러오기` 뒤 다시 보내면 새 버전(If-Match "8")으로 성공', async () => {
    const { env, server } = makeEnv('version412');
    const user = userEvent.setup();
    const onClosed = vi.fn();
    render(
      <Host env={env} onClosed={onClosed} render={({ onClose }) => <FailDialog opportunity={{ id: 'OP-0412', name: 'x', version: 7 }} quotation={null} onClose={onClose} />} />,
    );
    await user.click(screen.getByRole('button', { name: '열기' }));
    const dlg = screen.getByRole('dialog');
    await user.selectOptions(within(dlg).getByLabelText('기회 실패 사유'), 'OTHER');
    await user.type(within(dlg).getByLabelText('메모'), '내부 사정으로 중단');
    await user.click(submitBtn(dlg));
    const banner = await within(dlg).findByRole('alert');
    expect(banner.textContent).toContain('다른 사용자가 먼저 수정했습니다.');
    expect(banner.getAttribute('data-error-kind')).toBe('versionConflict');
    expect((within(dlg).getByLabelText('메모') as HTMLTextAreaElement).value).toBe('내부 사정으로 중단');
    expect((within(dlg).getByLabelText('기회 실패 사유') as HTMLSelectElement).value).toBe('OTHER');
    expect(server.saved.fail).toBe(0);
    await user.click(within(banner).getByRole('button', { name: '최신 내용 불러오기' }));
    await waitFor(() => expect(within(dlg).queryByRole('alert')).toBeNull());
    expect((within(dlg).getByLabelText('메모') as HTMLTextAreaElement).value).toBe('내부 사정으로 중단'); // 불러온 뒤에도 입력 유지
    await user.click(submitBtn(dlg));
    await waitFor(() => expect(onClosed).toHaveBeenCalled());
    const p = posts(server);
    expect(p.map((x) => x.ifMatch)).toEqual(['"7"', '"8"']);
    expect(p[0]!.key).not.toBe(p[1]!.key); // 서버가 응답한 실패 → 새 요청 = 새 키
    expect(server.saved.fail).toBe(1);
  });
});

// ---------------------------------------------------------------- 제출 중·멱등 키

describe('제출 규칙', () => {
  it('제출 중: 버튼 비활성 + 제자리 스피너, 두 번째 제출(더블 클릭·Enter)은 나가지 않는다, Esc·✕·취소도 잠긴다', async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    let sent = 0;
    const { env, server } = makeEnv('normal', async (req) => {
      if (req.method === 'POST') {
        sent += 1;
        await hold;
      }
    });
    const onClosed = vi.fn();
    const { user, dlg } = await openActivity(env, onClosed);
    const subject = within(dlg).getByLabelText('제목');
    await user.type(subject, '통화 기록');
    const btn = submitBtn(dlg);
    await user.dblClick(btn);
    expect(btn.disabled).toBe(true);
    expect(btn.querySelector('.c-spin')).toBeTruthy();
    expect(btn.textContent).toContain('기록 중…');
    expect(dlg.querySelector('form')!.getAttribute('aria-busy')).toBe('true');
    expect((dlg.querySelector('fieldset') as HTMLFieldSetElement).disabled).toBe(true);
    fireEvent.submit(dlg.querySelector('form')!); // 다른 경로의 제출도 막는다
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(sent).toBe(1);
    release();
    await waitFor(() => expect(onClosed).toHaveBeenCalled());
    expect(posts(server)).toHaveLength(1);
    expect(server.saved.activity).toBe(1);
  });
});

describe('멱등 키 — 응답 유실 재전송은 같은 키, 입력이 바뀌면 새 키', () => {
  it('응답 유실: 배너(원인 + `다시 시도` + 입력 유지) → `다시 시도`는 같은 키로 보내고 서버는 최초 결과를 돌려준다(저장 1건)', async () => {
    const { env, server } = makeEnv('lost');
    const onClosed = vi.fn();
    const { user, dlg } = await openActivity(env, onClosed);
    await user.type(within(dlg).getByLabelText('제목'), '통화 기록');
    await user.click(submitBtn(dlg));
    const banner = await within(dlg).findByRole('alert');
    expect(banner.textContent).toContain('서버에 연결하지 못했습니다. 연결을 확인하고 다시 시도해주세요.');
    expect(submitBtn(dlg).disabled).toBe(false); // 버튼 복구
    expect((within(dlg).getByLabelText('제목') as HTMLInputElement).value).toBe('통화 기록'); // 입력 유지
    expect(server.saved.activity).toBe(1); // 처리는 됐다
    await user.click(within(banner).getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(onClosed).toHaveBeenCalled());
    const p = posts(server);
    expect(p).toHaveLength(2);
    expect(p[1]!.key).toBe(p[0]!.key); // 같은 키
    expect(p[1]!.replayed).toBe(true);
    expect(server.saved.activity).toBe(1); // 두 번 저장되지 않았다
  });

  it('응답 유실 뒤 입력을 고치면 새 키(새 요청) — 같은 키로 다른 본문을 보내지 않는다', async () => {
    const { env, server } = makeEnv('lost');
    const { user, dlg } = await openActivity(env);
    const subject = within(dlg).getByLabelText('제목');
    await user.type(subject, '통화');
    await user.click(submitBtn(dlg));
    await within(dlg).findByRole('alert');
    await user.type(subject, ' 수정');
    await user.click(submitBtn(dlg));
    await within(dlg).findByRole('alert'); // 시나리오가 lost라 두 번째도 응답이 유실된다
    const p = posts(server);
    expect(p).toHaveLength(2);
    expect(p[0]!.key).not.toBe(p[1]!.key);
    expect(server.saved.activity).toBe(2); // 입력이 다른 별개 요청
  });

  it('네트워크 오류(요청이 닿지 않음): 같은 입력의 다시 시도는 같은 키', async () => {
    const { env, server } = makeEnv('network');
    const { user, dlg } = await openActivity(env);
    await user.type(within(dlg).getByLabelText('제목'), '통화');
    await user.click(submitBtn(dlg));
    await within(dlg).findByRole('alert');
    server.setScenario('normal');
    await user.click(submitBtn(dlg)); // 같은 입력 → resend
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const p = posts(server);
    expect(p.map((x) => x.outcome)).toEqual(['응답 없음(요청이 닿지 않음)', '201']);
    expect(p[0]!.key).toBe(p[1]!.key);
  });
});

// ---------------------------------------------------------------- 닫기 규칙

describe('닫기 규칙 — 딤 클릭은 입력이 없는 확인 창만, 저장 안 된 변경은 확인(2단)', () => {
  it('입력이 있는 모달: 딤(바깥) 클릭으로 닫히지 않는다', async () => {
    const { env } = makeEnv();
    const { user, dlg } = await openActivity(env);
    await user.type(within(dlg).getByLabelText('제목'), '입력');
    const overlay = document.querySelector('[data-layer="modal"]') as HTMLElement;
    await user.pointer([{ keys: '[MouseLeft>]', target: overlay }, { keys: '[/MouseLeft]', target: overlay }]);
    expect(screen.getByRole('dialog', { name: '활동을 기록합니다.' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: '변경한 내용을 버리고 닫을까요?' })).toBeNull();
  });

  it('입력이 없으면 Esc·취소로 바로 닫히고 연 버튼으로 초점이 돌아온다 (딤으로는 닫히지 않는다)', async () => {
    const { env } = makeEnv();
    const { user, opener } = await openActivity(env);
    const overlay = document.querySelector('[data-layer="modal"]') as HTMLElement;
    await user.pointer([{ keys: '[MouseLeft>]', target: overlay }, { keys: '[/MouseLeft]', target: overlay }]);
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('입력이 바뀐 뒤 Esc → 변경 확인(2단 겹침): Esc는 확인 창만 닫고 모달·입력은 유지, 초점은 입력하던 칸으로', async () => {
    const { env } = makeEnv();
    const { user, dlg } = await openActivity(env);
    const subject = within(dlg).getByLabelText('제목');
    await user.type(subject, '입력 중');
    await user.keyboard('{Escape}');
    const confirm = screen.getByRole('dialog', { name: '변경한 내용을 버리고 닫을까요?' });
    expect(document.querySelectorAll('.c-layer[role="dialog"]')).toHaveLength(2);
    expect(confirm.classList.contains('confirm')).toBe(true);
    expect(confirm.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}'); // 맨 위 레이어만
    expect(screen.queryByRole('dialog', { name: '변경한 내용을 버리고 닫을까요?' })).toBeNull();
    expect(screen.getByRole('dialog', { name: '활동을 기록합니다.' })).toBeTruthy();
    expect((subject as HTMLInputElement).value).toBe('입력 중');
    expect(document.activeElement).toBe(subject);
  });

  it('변경 확인에서 `버리고 닫기` → 둘 다 닫히고 연 버튼으로 초점. 확인 창은 딤 클릭으로 닫힌다(입력 없는 확인 창) — 모달은 그대로', async () => {
    const { env } = makeEnv();
    const onClosed = vi.fn();
    const { user, dlg, opener } = await openActivity(env, onClosed);
    await user.type(within(dlg).getByLabelText('제목'), '입력 중');
    await user.click(within(dlg).getByRole('button', { name: '닫기' })); // ✕
    expect(screen.getByRole('dialog', { name: '변경한 내용을 버리고 닫을까요?' })).toBeTruthy();
    const overlays = document.querySelectorAll('[data-layer="modal"]');
    const top = overlays[overlays.length - 1] as HTMLElement;
    await user.pointer([{ keys: '[MouseLeft>]', target: top }, { keys: '[/MouseLeft]', target: top }]);
    expect(screen.queryByRole('dialog', { name: '변경한 내용을 버리고 닫을까요?' })).toBeNull(); // 확인 창은 닫힘
    expect(screen.getByRole('dialog', { name: '활동을 기록합니다.' })).toBeTruthy(); // 모달은 유지
    await user.click(within(dlg).getByRole('button', { name: '취소' }));
    await user.click(screen.getByRole('button', { name: '버리고 닫기' }));
    expect(onClosed).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

function ConfirmHost({ reason, onConfirm }: { reason?: boolean; onConfirm?: (i: { reason?: string }) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        열기
      </button>
      {open && <ConfirmDialog title="ERP 수주 요청을 생성합니다." reason={reason ? { label: '사유', required: true } : undefined} onConfirm={onConfirm ?? (() => {})} onCancel={() => setOpen(false)} confirmLabel="요청" />}
    </>
  );
}

describe('확인 다이얼로그(360)', () => {
  it('입력 없음: 딤 클릭·Esc로 닫히고, 열 때 `취소`에 초점(Enter가 실수로 실행하지 않게), 닫으면 연 버튼으로', async () => {
    const user = userEvent.setup();
    render(<ConfirmHost />);
    const opener = screen.getByRole('button', { name: '열기' });
    await user.click(opener);
    const dlg = screen.getByRole('dialog', { name: 'ERP 수주 요청을 생성합니다.' });
    expect(dlg.classList.contains('confirm')).toBe(true);
    expect(document.activeElement).toBe(within(dlg).getByRole('button', { name: '취소' }));
    const overlay = document.querySelector('[data-layer="modal"]') as HTMLElement;
    await user.pointer([{ keys: '[MouseLeft>]', target: overlay }, { keys: '[/MouseLeft]', target: overlay }]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('사유 입력(필수): 사유 칸에 초점, 비면 확인 비활성, 딤 클릭으로는 닫히지 않는다(360 폭은 그대로), Esc·취소는 닫는다', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<ConfirmHost reason onConfirm={onConfirm} />);
    await user.click(screen.getByRole('button', { name: '열기' }));
    const dlg = screen.getByRole('dialog');
    expect(dlg.classList.contains('confirm')).toBe(true);
    const reason = within(dlg).getByLabelText('사유');
    expect(document.activeElement).toBe(reason);
    expect(within(dlg).getByRole('button', { name: '요청' }).hasAttribute('disabled')).toBe(true);
    await user.type(reason, '  운영팀 요청  ');
    const overlay = document.querySelector('[data-layer="modal"]') as HTMLElement;
    await user.pointer([{ keys: '[MouseLeft>]', target: overlay }, { keys: '[/MouseLeft]', target: overlay }]);
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.click(within(dlg).getByRole('button', { name: '요청' }));
    expect(onConfirm).toHaveBeenCalledWith({ reason: '운영팀 요청' });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

// ---------------------------------------------------------------- 초점 가둠·복귀·모달 교체

describe('초점 가둠·복귀', () => {
  it('Tab·Shift+Tab은 모달 안에서만 돈다, 첫 초점은 첫 입력 칸(✕가 아님)', async () => {
    const { env } = makeEnv();
    const { user, dlg } = await openActivity(env);
    const subjectFirst = within(dlg).getByRole('radio', { name: '통화' }); // 첫 입력 요소 = 유형 세그먼트(선택된 라디오)
    expect(document.activeElement).toBe(subjectFirst);
    // 한 바퀴 돌아 처음 요소로 돌아올 때까지만 누른다(고정 25번×2는 user.tab() 50번 — 무부하 3.1초로 기본 5초의 63%였고 부하에서 간헐 실패).
    // 돌아왔다는 것 자체가 "모달 밖으로 새지 않고 안에서 순환한다"의 증거라 검사는 더 강하다.
    const start = document.activeElement;
    for (const shift of [false, true]) {
      let presses = 0;
      do {
        await user.tab({ shift });
        presses += 1;
        expect(dlg.contains(document.activeElement)).toBe(true);
      } while (document.activeElement !== start && presses < 40);
      expect(document.activeElement, shift ? 'Shift+Tab도 처음 요소로 한 바퀴' : 'Tab은 처음 요소로 한 바퀴').toBe(start);
    }
    // 열 때 뒤 화면의 열기 버튼으로 새어 나가지 않는다
    expect(document.activeElement).not.toBe(screen.getByRole('button', { name: '열기' }));
  });

  it('2단 겹침: 변경 확인에서 `계속 입력`을 누르면 확인 창이 닫히고 초점은 그 창을 연 칸으로', async () => {
    const { env } = makeEnv();
    const { user, dlg } = await openActivity(env);
    const body = within(dlg).getByLabelText('내용');
    await user.type(body, '메모');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: '계속 입력' }));
    expect(screen.queryByRole('dialog', { name: '변경한 내용을 버리고 닫을까요?' })).toBeNull();
    expect(document.activeElement).toBe(body);
  });
});

describe('모달 교체(연속 업무) — 처음 연 요소로 초점', () => {
  it('활동 기록 → `기록 후 수락 기록`으로 같은 자리에서 수락 기록 모달, 그 모달을 닫으면 처음 연 `활동 기록` 버튼으로', async () => {
    const { env } = makeEnv();
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <DemoEnvProvider value={env}>
          <DevFormsApp />
        </DemoEnvProvider>
      </ToastProvider>,
    );
    const opener = screen.getByRole('button', { name: '활동 기록' });
    await user.click(opener);
    const dlg = screen.getByRole('dialog', { name: '활동을 기록합니다.' });
    await user.type(within(dlg).getByLabelText('제목'), '통화');
    await user.click(within(dlg).getByRole('button', { name: '기록 후 수락 기록' }));
    const accept = await screen.findByRole('dialog', { name: '고객 수락을 기록합니다.' });
    expect(screen.queryByRole('dialog', { name: '활동을 기록합니다.' })).toBeNull();
    expect(document.querySelectorAll('.c-layer[role="dialog"]')).toHaveLength(1);
    expect(accept.contains(document.activeElement)).toBe(true); // 새 모달이 초점을 쥔다
    expect(env.server.saved.activity).toBe(1);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

// ---------------------------------------------------------------- 콤보박스

function ComboHost({ search, onValue }: { search: (q: string, s: AbortSignal) => Promise<ComboOption[]>; onValue?: (v: ComboOption | null) => void }) {
  const form = useAppForm<{ account: ComboOption | null; note: string }, unknown>({
    defaultValues: { account: null, note: '' },
    prepare: () => {
      throw new Error('사용하지 않음');
    },
    onSuccess: () => {},
  });
  onValue?.(form.methods.watch('account'));
  return (
    <InlineForm form={form} submitLabel="저장" label="콤보박스 시험">
      <ComboboxField name="account" label="고객사" required search={search} debounceMs={0} />
      <TextField name="note" label="비고" />
    </InlineForm>
  );
}

const OPTS: ComboOption[] = [
  { value: 'A-1', label: '대성기계(주)', detail: 'A-1' },
  { value: 'A-2', label: '대성기계 A', detail: 'A-2' },
  { value: 'A-3', label: '세림전자', detail: 'A-3' },
];

describe('검색형 콤보박스', () => {
  it('↓로 열고 후보를 불러온다 → ↓↑로 이동 → Enter로 선택(폼 제출로 번지지 않음) → 필수가 채워진다. ARIA 속성', async () => {
    const user = userEvent.setup();
    let value: ComboOption | null = null;
    const search = vi.fn(async (q: string) => OPTS.filter((o) => o.label.includes(q)));
    render(<ComboHost search={search} onValue={(v) => (value = v)} />);
    const input = screen.getByRole('combobox', { name: '고객사' }) as HTMLInputElement;
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.getAttribute('aria-autocomplete')).toBe('list');
    const save = screen.getByRole('button', { name: '저장' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    input.focus();
    await user.keyboard('{ArrowDown}');
    const list = await screen.findByRole('listbox', { name: '고객사 후보' });
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-controls')).toBe(list.id);
    const opts = await screen.findAllByRole('option');
    expect(opts).toHaveLength(3);
    expect(input.getAttribute('aria-activedescendant')).toBe(opts[0]!.id);
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(input.getAttribute('aria-activedescendant')).toBe(opts[2]!.id);
    await user.keyboard('{ArrowDown}'); // 끝에서 처음으로
    expect(input.getAttribute('aria-activedescendant')).toBe(opts[0]!.id);
    await user.keyboard('{ArrowUp}'); // 처음에서 끝으로
    expect(input.getAttribute('aria-activedescendant')).toBe(opts[2]!.id);
    await user.keyboard('{Enter}');
    expect(value).toEqual(OPTS[2]);
    expect(input.value).toBe('세림전자');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(save.disabled).toBe(false);
    expect(document.activeElement).toBe(input);
    expect(screen.queryByRole('alert')).toBeNull(); // Enter가 폼을 제출하지 않았다
  });

  it('입력하면 후보가 걸러진다 · 일치 없음 안내 · 글자를 고치면 선택이 풀려 다시 필수가 비고, 칸을 벗어나면 선택하지 않은 글자는 지워진다', async () => {
    const user = userEvent.setup();
    let value: ComboOption | null = null;
    render(<ComboHost search={async (q) => OPTS.filter((o) => o.label.includes(q))} onValue={(v) => (value = v)} />);
    const input = screen.getByRole('combobox', { name: '고객사' }) as HTMLInputElement;
    await user.type(input, '대성');
    expect(await screen.findAllByRole('option')).toHaveLength(2);
    await user.click(screen.getAllByRole('option')[1]!);
    expect(value).toEqual(OPTS[1]);
    expect(input.value).toBe('대성기계 A');
    await user.type(input, 'X'); // 고치면 선택이 풀린다
    expect(value).toBeNull();
    expect((screen.getByRole('button', { name: '저장' }) as HTMLButtonElement).disabled).toBe(true);
    await user.clear(input);
    await user.type(input, '없는이름');
    expect(within(await screen.findByRole('listbox')).getByText('일치하는 항목이 없습니다.')).toBeTruthy();
    await user.tab();
    expect(input.value).toBe(''); // 선택하지 않은 글자는 버린다
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('Esc는 목록만 닫는다(모달은 닫지 않는다) — 같은 Esc를 한 번 더 누르면 모달이 닫힌다', async () => {
    const { env } = makeEnv();
    const user = userEvent.setup();
    const onClosed = vi.fn();
    render(
      <Host
        env={env}
        onClosed={onClosed}
        render={({ onClose }) => (
          <ConvertModal
            lead={{ id: 'L-1', version: 7, name: '박서연', title: '과장', company: '대성기계(주)', source: '웹 문의', receivedAt: '11-24', recent: [] }}
            owners={DEMO_USER_OPTIONS}
            onClose={onClose}
          />
        )}
      />,
    );
    await user.click(screen.getByRole('button', { name: '열기' }));
    const dlg = screen.getByRole('dialog', { name: 'Lead를 고객으로 전환합니다.' });
    await user.click(within(dlg).getByRole('radio', { name: '기존 고객사 연결' }));
    const input = within(dlg).getByRole('combobox', { name: '기존 고객사' });
    input.focus();
    await user.keyboard('{ArrowDown}');
    expect((await within(dlg).findAllByRole('option')).length).toBeGreaterThan(0);
    await user.keyboard('{Escape}');
    expect(within(dlg).queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Lead를 고객으로 전환합니다.' })).toBeTruthy(); // 모달은 살아 있다
    expect(document.activeElement).toBe(input);
    expect(onClosed).not.toHaveBeenCalled();
    await user.keyboard('{Escape}'); // 이제 모달(변경이 있어 확인) — 고객사 모드를 바꿔 변경 상태
    expect(screen.getByRole('dialog', { name: '변경한 내용을 버리고 닫을까요?' })).toBeTruthy();
  });

  it('늦게 도착한 옛 응답은 버린다(경합) + 검색 중·오류 상태 글자', async () => {
    const user = userEvent.setup();
    const resolvers: Record<string, (v: ComboOption[]) => void> = {};
    const aborted: string[] = [];
    const search = (q: string, signal: AbortSignal) =>
      new Promise<ComboOption[]>((resolve) => {
        resolvers[q] = resolve;
        signal.addEventListener('abort', () => aborted.push(q));
      });
    render(<ComboHost search={search} />);
    const input = screen.getByRole('combobox', { name: '고객사' });
    await user.type(input, '대');
    expect(within(await screen.findByRole('listbox')).getByText('검색 중…')).toBeTruthy();
    await user.type(input, '성');
    await waitFor(() => expect(resolvers['대성']).toBeDefined());
    await act(async () => {
      resolvers['대성']!([OPTS[0]!]);
    });
    await act(async () => {
      resolvers['대']!(OPTS); // 옛 응답이 늦게 도착
    });
    const opts = await screen.findAllByRole('option');
    expect(opts.map((o) => o.textContent)).toEqual(['대성기계(주)A-1']); // 최신 응답만
    expect(aborted).toContain('대');
  });

  it('후보를 불러오지 못하면 목록 안에 안내', async () => {
    const user = userEvent.setup();
    render(<ComboHost search={() => Promise.reject(new Error('x'))} />);
    await user.type(screen.getByRole('combobox', { name: '고객사' }), '가');
    expect(await screen.findByText('후보를 불러오지 못했습니다. 다시 입력해주세요.')).toBeTruthy();
  });
});

// ---------------------------------------------------------------- wide 분할

describe('wide 분할 모달 — 왼쪽 읽기 전용 맥락 패널', () => {
  it('860 폭 분할: `.p-modal.wide` > `.p-modal-split` > 맥락 패널(`aside`) + 입력, 조건부 필수(신규/기존 고객사)', async () => {
    const { env, server } = makeEnv();
    const user = userEvent.setup();
    const onClosed = vi.fn();
    render(
      <Host
        env={env}
        onClosed={onClosed}
        render={({ onClose }) => (
          <ConvertModal
            lead={{ id: 'L-1', version: 7, name: '박서연', title: '과장', company: '대성기계(주)', source: '웹 문의', receivedAt: '11-24', recent: [{ at: '11-25', text: '전화 — 요구 사양 확인' }] }}
            owners={DEMO_USER_OPTIONS}
            onClose={onClose}
          />
        )}
      />,
    );
    await user.click(screen.getByRole('button', { name: '열기' }));
    const dlg = screen.getByRole('dialog', { name: 'Lead를 고객으로 전환합니다.' });
    expect(dlg.classList.contains('wide')).toBe(true);
    const split = dlg.querySelector('.p-modal-split')!;
    const ctx = split.querySelector('aside.p-modal-ctx')!;
    expect(ctx.getAttribute('aria-label')).toBe('Lead 정보');
    expect(ctx.textContent).toContain('박서연 과장');
    expect(ctx.textContent).toContain('대성기계(주)');
    expect(ctx.textContent).toContain('전화 — 요구 사양 확인');
    expect(ctx.querySelector('input, select, textarea, button')).toBeNull(); // 읽기 전용
    expect(split.querySelector('.p-modal-b')).toBeTruthy();
    // 필수: 고객사 이름(신규, 기본값 있음) · 담당자 이름(기본값) · 연락 수단 · 기회명 · 소유자
    expect(reasonLine(dlg)).toBe('필수 항목(연락 수단, 기회명, 소유자)을 입력해주세요.');
    await user.type(within(dlg).getByLabelText('연락 수단'), '010-0000-0000');
    await user.type(within(dlg).getByLabelText('기회명'), '대성기계 컨베이어 부품');
    await user.selectOptions(within(dlg).getByLabelText('소유자'), 'u-eunsol');
    expect(submitBtn(dlg).disabled).toBe(false);
    await user.click(within(dlg).getByRole('radio', { name: '기존 고객사 연결' }));
    expect(reasonLine(dlg)).toBe('필수 항목(기존 고객사)을 입력해주세요.'); // 신규 칸은 필수에서 빠지고 기존 칸이 필수
    await user.click(within(dlg).getByRole('radio', { name: '신규 고객사 생성' }));
    await user.click(submitBtn(dlg));
    await waitFor(() => expect(onClosed).toHaveBeenCalled());
    expect(server.saved.convert).toBe(1);
  });
});

// ---------------------------------------------------------------- 이탈 보호(라우터)

describe('저장되지 않은 변경 — 화면 이탈 확인', () => {
  it('입력이 있는 폼에서 라우터 이동을 시도하면 확인 창: `계속 입력`은 머물고 `나가기`는 이동', async () => {
    const { env } = makeEnv();
    const user = userEvent.setup();
    const router = createMemoryRouter(
      [
        {
          path: '/form',
          element: (
            <DemoEnvProvider value={env}>
              <LinesExample />
            </DemoEnvProvider>
          ),
        },
        { path: '/other', element: <p>다른 화면</p> },
      ],
      { initialEntries: ['/form'] },
    );
    render(<RouterProvider router={router} />);
    await user.type(screen.getByLabelText('품목 1 수량'), '3');
    await act(async () => {
      await router.navigate('/other');
    });
    expect(router.state.location.pathname).toBe('/form'); // 막혔다
    expect(screen.getByRole('dialog', { name: '이 화면을 떠나면 입력한 내용이 사라집니다.' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '계속 입력' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(router.state.location.pathname).toBe('/form');
    expect((screen.getByLabelText('품목 1 수량') as HTMLInputElement).value).toBe('3');
    await act(async () => {
      await router.navigate('/other');
    });
    await user.click(screen.getByRole('button', { name: '나가기' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/other'));
  });

  it('입력이 없으면 이동을 막지 않는다', async () => {
    const { env } = makeEnv();
    const router = createMemoryRouter(
      [
        { path: '/form', element: <DemoEnvProvider value={env}><LinesExample /></DemoEnvProvider> },
        { path: '/other', element: <p>다른 화면</p> },
      ],
      { initialEntries: ['/form'] },
    );
    render(<RouterProvider router={router} />);
    await act(async () => {
      await router.navigate('/other');
    });
    expect(router.state.location.pathname).toBe('/other');
  });
});

// ---------------------------------------------------------------- StageMoveDialogs 교체

describe('StageMoveDialogs — 공통 확인 다이얼로그로 교체(props 동일)', () => {
  const req = { to: { id: 'st-2', label: '협상', category: 'OPEN' as const, order: 3 }, from: { id: 'st-1', label: '제안', category: 'OPEN' as const, order: 2 }, direction: 'backward' as const };
  const err422 = new ApiError(
    problemFromBody(422, { type: 't', title: 't', status: 422, code: 'VALIDATION_ERROR', detail: null, traceId: 'a'.repeat(32), errors: [{ field: 'reason', code: 'REASON_REQUIRED', message: '역행 사유를 입력해주세요.' }], nextAction: null, related: [] } as never, null),
    { method: 'POST', url: '/x' },
  );

  it('이전 단계: 사유 422 → 사유 칸 아래 서버 문구(창 유지), 다음 단계: 360 확인 창은 딤으로 닫히고 이전 단계 창은 안 닫힌다', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<StageMoveDialogs request={req} error={err422} onConfirm={() => {}} onCancel={onCancel} />);
    const dlg = screen.getByRole('dialog', { name: MOVE_TEXT.backwardTitle });
    expect(dlg.classList.contains('confirm')).toBe(true);
    const field = within(dlg).getByLabelText(MOVE_TEXT.reasonLabel);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(dlg.querySelector('[data-field-error]')!.textContent).toBe('역행 사유를 입력해주세요.');
    expect(document.activeElement).toBe(field);
    const overlay = document.querySelector('[data-layer="modal"]') as HTMLElement;
    await user.pointer([{ keys: '[MouseLeft>]', target: overlay }, { keys: '[/MouseLeft]', target: overlay }]);
    expect(onCancel).not.toHaveBeenCalled();
    cleanup();
    render(<StageMoveDialogs request={{ ...req, direction: 'forward' }} onConfirm={() => {}} onCancel={onCancel} />);
    const o2 = document.querySelector('[data-layer="modal"]') as HTMLElement;
    await user.pointer([{ keys: '[MouseLeft>]', target: o2 }, { keys: '[/MouseLeft]', target: o2 }]);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------- 시험용 폼(필수 아닌 일반 오류)

describe('그 밖의 오류 — 서버 500', () => {
  it('500: 문서 문구 + 요청 참조(복사), 입력 유지, 같은 입력으로 다시 누르면 새 키(서버가 응답한 실패)', async () => {
    const { env, server } = makeEnv('error500');
    const { user, dlg } = await openActivity(env);
    await user.type(within(dlg).getByLabelText('제목'), '통화');
    await user.click(submitBtn(dlg));
    const banner = await within(dlg).findByRole('alert');
    expect(banner.textContent).toContain('요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.');
    expect(within(banner).getByRole('button', { name: '복사' })).toBeTruthy();
    expect(within(banner).queryByRole('button', { name: '다시 시도' })).toBeNull(); // 응답을 받았으므로 같은 키 재전송 대상이 아니다
    await user.click(submitBtn(dlg));
    await within(dlg).findByRole('alert');
    const keys = posts(server).map((p) => p.key);
    expect(keys[0]).not.toBe(keys[1]);
  });
});

