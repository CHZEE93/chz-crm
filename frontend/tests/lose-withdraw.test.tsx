// @vitest-environment jsdom
/**
 * V6-FE-b 영업기회 실패 처리의 견적 철회 선택 — 서버가 409 OPEN_QUOTATION_EXISTS를 주면 `견적 철회 사유*` 칸이 나타나고,
 * 사유를 넣어 다시 보내면 lose 본문에 withdrawQuotation {reason}이 함께 간다(견적 철회 + 실패 처리를 한 트랜잭션으로 — 서버).
 * 응답은 가짜 응답 계층(영업기회: 계약 71d648d, 409는 fc3849c 계약 설명대로 주입) — **실서버 대조 아님**.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeOpportunityServer } from '../src/dev/opportunity/fakeOpportunityServer';
import { REP, posts, renderOpportunity, setupDom } from './helpers/opportunityEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const bar = () => document.querySelector<HTMLElement>('[data-slot="stage-bar"]')!;
async function openLose() {
  const server = createFakeOpportunityServer({ role: 'rep' });
  const env = renderOpportunity('/opportunities/op-0412', { user: REP, server });
  await screen.findByRole('heading', { level: 2, name: '라인 증설' });
  const u = user();
  await waitFor(() => expect(within(bar()).getByRole('button', { name: '실패 처리' })).toBeTruthy());
  await u.click(within(bar()).getByRole('button', { name: '실패 처리' }));
  const d = await screen.findByRole('dialog', { name: "'라인 증설' 영업기회를 실패 처리합니다." });
  await u.selectOptions(await within(d).findByLabelText('실패 사유'), 'lr-price');
  return { u, d, server, env };
}
const submit = (d: HTMLElement) => within(d).getByRole('button', { name: '실패 처리' }) as HTMLButtonElement;
const lose = (server: ReturnType<typeof createFakeOpportunityServer>) => posts(server, /actions\/lose$/);

describe('실패 처리 + 견적 철회', () => {
  it('처음에는 철회 사유 칸이 없다 — 미결 견적이 없으면 그대로 실패 처리(withdrawQuotation 없음)', async () => {
    const { u, d, server } = await openLose();
    expect(within(d).queryByLabelText('견적 철회 사유', { exact: false })).toBeNull();
    await u.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(lose(server)[0]!.body).toEqual({ lossReasonCode: 'lr-price' });
  });

  it('409 OPEN_QUOTATION_EXISTS → 안내 문구 + `견적 철회 사유*` 칸(필수) → 사유를 넣어 다시 보내면 withdrawQuotation {reason}', async () => {
    const { u, d, server } = await openLose();
    server.failNext({ match: /actions\/lose/, status: 409, code: 'OPEN_QUOTATION_EXISTS' });
    await u.click(submit(d));
    const banner = await within(d).findByRole('alert');
    expect(banner.textContent).toContain('진행 중인 견적이 있습니다. 견적 철회 사유를 함께 입력해 실패 처리해주세요.');
    const field = (await within(d).findByLabelText('견적 철회 사유', { exact: false })) as HTMLTextAreaElement;
    expect(submit(d).disabled).toBe(true); // 철회 사유 필수
    await u.type(field, '  고객이 계약을 보류했습니다.  ');
    expect(submit(d).disabled).toBe(false);
    await u.click(submit(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(lose(server)).toHaveLength(2);
    expect(lose(server)[1]!.body).toEqual({ lossReasonCode: 'lr-price', withdrawQuotation: { reason: '고객이 계약을 보류했습니다.' } });
    expect(await screen.findByText("'라인 증설' 영업기회를 실패 처리했습니다.")).toBeTruthy();
  });

  it('철회 사유 칸의 422(withdrawQuotation.reason)는 그 칸 아래에 표시되고 입력은 유지된다', async () => {
    const { u, d, server } = await openLose();
    server.failNext({ match: /actions\/lose/, status: 409, code: 'OPEN_QUOTATION_EXISTS' });
    await u.click(submit(d));
    const field = (await within(d).findByLabelText('견적 철회 사유', { exact: false })) as HTMLTextAreaElement;
    await u.type(field, '사유');
    server.failNext({ match: /actions\/lose/, status: 422, code: 'VALIDATION_ERROR', errors: [{ field: 'withdrawQuotation.reason', code: 'REASON_REQUIRED' }] });
    await u.click(submit(d));
    await waitFor(() => expect(d.querySelector('[data-field-error]')).toBeTruthy());
    expect((within(d).getByLabelText('견적 철회 사유', { exact: false }) as HTMLTextAreaElement).value).toBe('사유');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
