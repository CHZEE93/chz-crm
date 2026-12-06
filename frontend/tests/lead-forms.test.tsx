// @vitest-environment jsdom
/**
 * V2-FE Lead 등록·수정 폼 — 필수·본문(값이 있는 칸만)·소유자 기본값/지정·출처(코드값 id)·422 필드 매핑·412 입력 유지·변경 없음·초점 복귀.
 * 응답은 계약 기준 가짜 응답 계층(실서버 대조 아님).
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeLeadServer } from '../src/dev/lead/fakeLeadServer';
import { LeadFormModal, buildLeadCreate, buildLeadPatch, leadValues } from '../src/lead/LeadForm';
import type { LeadDetail } from '../src/lead/api';
import { fill, leadLoaded, listLoaded, patches, posts, renderLead, renderLeadModal, setupDom } from './helpers/leadEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const NEW_LEAD = 'Lead를 등록합니다.';
const submit = (d: HTMLElement, name = '등록완료') => within(d).getByRole('button', { name }) as HTMLButtonElement;

async function openNew() {
  const env = renderLeadModal((close) => <LeadFormModal onClose={close} onSaved={close} />);
  return { ...env, d: await screen.findByRole('dialog', { name: NEW_LEAD }) };
}

describe('Lead 등록 폼', () => {
  it('회사*가 비면 등록완료 비활성 + 사유, 입력하면 활성 → POST(멱등 키·If-Match 없음)·토스트·모달 닫힘', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openNew();
    expect(submit(d).disabled).toBe(true);
    expect(d.textContent).toContain('필수 항목(회사)을 입력해주세요.');
    expect((await within(d).findByLabelText('소유자') as HTMLSelectElement).value).toBe('u-eunsol'); // 기본 = 로그인 사용자
    await fill(user, within(d).getByLabelText('회사'), '새로운상사');
    expect(submit(d).disabled).toBe(false);
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = posts(server, /^\/leads$/)[0]!;
    expect(req.body).toEqual({ companyName: '새로운상사' }); // 값이 있는 칸만, 본인 소유자는 생략
    expect(req.headers.get('Idempotency-Key')).toBeTruthy();
    expect(req.headers.get('If-Match')).toBeNull();
    expect(await screen.findByText('새로운상사 Lead를 등록했습니다.')).toBeTruthy();
    expect(server.leads[0]!.status).toBe('NEW');
  });

  it('담당자 이름·전화·이메일·출처(코드값 id)·다른 소유자를 본문에 담는다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openNew();
    await fill(user, within(d).getByLabelText('회사'), '다담상사');
    await fill(user, within(d).getByLabelText('담당자 이름'), '오세라');
    await fill(user, within(d).getByLabelText('전화'), '010-2222-3333');
    await fill(user, within(d).getByLabelText('이메일'), 'sera@dadam.example.com');
    await user.selectOptions(await within(d).findByLabelText('출처'), '소개');
    await user.selectOptions(within(d).getByLabelText('소유자'), '한민재 · 영업 담당자');
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /^\/leads$/)[0]!.body).toEqual({
      companyName: '다담상사',
      contactName: '오세라',
      phone: '010-2222-3333',
      email: 'sera@dadam.example.com',
      sourceCode: 's2',
      ownerUserId: 'u-minjae',
    });
  });

  it('422: 서버가 이메일 형식을 거부하면 그 필드 아래에 표시하고 입력을 유지한다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openNew();
    await fill(user, within(d).getByLabelText('회사'), '다담상사');
    await fill(user, within(d).getByLabelText('이메일'), 'not-an-email');
    await user.click(submit(d));
    await waitFor(() => expect(d.querySelector('[data-field="email"] [data-field-error]')).toBeTruthy());
    expect(within(d.querySelector('[data-field="email"]') as HTMLElement).getByLabelText('이메일').getAttribute('aria-invalid')).toBe('true');
    expect(d.textContent).toContain('1개 항목을 확인해주세요.');
    expect((within(d).getByLabelText('회사') as HTMLInputElement).value).toBe('다담상사');
    expect(document.activeElement).toBe(within(d).getByLabelText('이메일')); // 첫 오류 필드로 초점
    expect(server.leads.some((l) => l.companyName === '다담상사')).toBe(false);
  });

  it('422 여러 건: 회사 빈값 + 이메일 형식 오류가 각 칸 아래에 한 번에, 상단 2개, 초점은 첫 오류(회사)', async () => {
    const user = userEvent.setup({ delay: null });
    const { server, d } = await openNew();
    server.failNext({ match: /POST \/leads$/, status: 422, errors: [{ field: 'companyName', code: 'REQUIRED' }, { field: 'email', code: 'INVALID_FORMAT' }] });
    await fill(user, within(d).getByLabelText('회사'), '다담상사');
    await fill(user, within(d).getByLabelText('이메일'), 'x@y.z');
    await user.click(submit(d));
    await waitFor(() => expect(d.querySelector('[data-field="companyName"] [data-field-error]')).toBeTruthy());
    expect(d.querySelector('[data-field="email"] [data-field-error]')).toBeTruthy();
    expect(d.textContent).toContain('2개 항목을 확인해주세요.');
    expect(document.activeElement).toBe(within(d).getByLabelText('회사'));
  });

  it('조회(출처) 실패해도 폼은 쓸 수 있고 `다시 시도`로 복구', async () => {
    const user = userEvent.setup({ delay: null });
    const server = createFakeLeadServer();
    server.failNext({ match: /code-sets\/LEAD_SOURCE/, status: 500, times: 1 });
    renderLeadModal((close) => <LeadFormModal onClose={close} onSaved={close} />, { server });
    const d = await screen.findByRole('dialog', { name: NEW_LEAD });
    const err = await waitFor(() => {
      const el = d.querySelector<HTMLElement>('[data-state-region="source-select"][data-state="error"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(err.textContent).toContain('출처 목록을 불러오지 못했습니다.');
    expect(within(d).getByLabelText('회사')).toBeTruthy();
    await user.click(within(err).getByRole('button', { name: '다시 시도' }));
    expect(await within(d).findByLabelText('출처')).toBeTruthy();
  });

  it('buildLeadCreate: 값이 있는 칸만(공백 제거), 본인 소유자는 생략', () => {
    const v = leadValues(null, 'u-1');
    expect(buildLeadCreate({ ...v, companyName: ' 가나 ', contactName: ' ' }, 'u-1')).toEqual({ companyName: '가나' });
    expect(buildLeadCreate({ ...v, companyName: '가나', ownerUserId: 'u-2', sourceId: 's1' }, 'u-1')).toEqual({ companyName: '가나', sourceCode: 's1', ownerUserId: 'u-2' });
  });
});

describe('Lead 수정 폼', () => {
  const lead = (over: Partial<LeadDetail> = {}): LeadDetail =>
    ({
      id: 'l-0233',
      version: 1,
      companyName: '한울테크',
      contactName: '정하늘',
      email: null,
      phone: null,
      source: { id: 's3', code: 'EXPO', label: '전시회' },
      owner: { id: 'u-eunsol', name: '지은솔' },
      status: 'CONTACTING',
      availableActions: [],
      ...over,
    }) as unknown as LeadDetail;

  it('buildLeadPatch: 바뀐 필드만, 지운 칸은 null, 출처 비우기 null', () => {
    const a = leadValues(lead());
    expect(buildLeadPatch(a, { ...a })).toEqual({});
    expect(buildLeadPatch(a, { ...a, contactName: '', phone: '02-1', sourceId: '' })).toEqual({ contactName: null, phone: '02-1', sourceCode: null });
    expect(buildLeadPatch(a, { ...a, companyName: '한울테크놀로지' })).toEqual({ companyName: '한울테크놀로지' });
  });

  it('상세의 `수정`: 현재 값이 채워져 있고, 바뀐 필드만 PATCH(If-Match, 멱등 키 없음), 변경 없으면 저장 비활성 + 사유', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderLead('/leads/l-0233');
    await leadLoaded('한울테크');
    await user.click(within(document.querySelector('.c-rh-title') as HTMLElement).getByRole('button', { name: '수정' }));
    const d = await screen.findByRole('dialog', { name: 'Lead를 수정합니다.' });
    expect((within(d).getByLabelText('회사') as HTMLInputElement).value).toBe('한울테크');
    expect((await within(d).findByLabelText('출처') as HTMLSelectElement).value).toBe('s3');
    expect(within(d).queryByLabelText('소유자')).toBeNull(); // 소유자는 이관으로만
    expect(submit(d, '저장').disabled).toBe(true);
    expect(d.textContent).toContain('변경한 내용이 없습니다.');
    await fill(user, within(d).getByLabelText('전화'), '031-777-0000');
    expect(submit(d, '저장').disabled).toBe(false);
    await user.click(submit(d, '저장'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = patches(server)[0]!;
    expect(req.body).toEqual({ phone: '031-777-0000' });
    expect(req.headers.get('If-Match')).toBe('"1"');
    expect(req.headers.get('Idempotency-Key')).toBeNull();
    expect(await screen.findByText('한울테크 Lead를 수정했습니다.')).toBeTruthy();
    await waitFor(() => expect(document.querySelector('.c-fields')!.textContent).toContain('031-777-0000'));
  });

  it('412: 입력을 둔 채 최신 값을 나란히 알리고, `최신 내용 불러오기` 뒤 새 버전으로 저장된다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderLead('/leads/l-0233');
    await leadLoaded('한울테크');
    await user.click(within(document.querySelector('.c-rh-title') as HTMLElement).getByRole('button', { name: '수정' }));
    const d = await screen.findByRole('dialog', { name: 'Lead를 수정합니다.' });
    await fill(user, within(d).getByLabelText('전화'), '031-777-0000');
    server.concurrentLeadEdit('l-0233', { contactName: '정하늘(변경)' });
    await user.click(submit(d, '저장'));
    const banner = await waitFor(() => {
      const el = d.querySelector<HTMLElement>('[role="alert"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(banner.textContent).toContain('다른 사용자가 먼저 수정했습니다.');
    expect((within(d).getByLabelText('전화') as HTMLInputElement).value).toBe('031-777-0000'); // 입력 유지
    await user.click(within(banner).getByRole('button', { name: '최신 내용 불러오기' }));
    await waitFor(() => expect(d.querySelector('[data-slot="latest-values"]')).toBeTruthy());
    expect(d.querySelector('[data-slot="latest-values"]')!.textContent).toContain('정하늘(변경)');
    await user.click(submit(d, '저장'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches(server).map((r) => r.headers.get('If-Match'))).toEqual(['"1"', '"2"']);
  });

  it('목록의 `＋ 신규 Lead` 등록 뒤 목록에 새 Lead가 보이고 모달 연 버튼으로 초점이 돌아간다', async () => {
    const user = userEvent.setup({ delay: null });
    renderLead('/leads');
    await listLoaded();
    const opener = screen.getByRole('button', { name: '＋ 신규 Lead' });
    await user.click(opener);
    const d = await screen.findByRole('dialog', { name: NEW_LEAD });
    await fill(user, within(d).getByLabelText('회사'), '목록확인상사');
    await user.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(screen.getByRole('link', { name: '목록확인상사' })).toBeTruthy());
    expect(document.activeElement).toBe(opener);
  });
});
