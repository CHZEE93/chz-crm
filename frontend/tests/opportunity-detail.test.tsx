// @vitest-environment jsdom
/**
 * V3-FE 영업기회 상세 — availableActions, 단계 진행 바(다음 = 확인, 이전 = 사유, 성공 = 누를 수 없음), 실패·재개·이관, 단계 이력.
 * 응답은 계약(71d648d) 기준 가짜 응답 계층 — **실서버 대조 아님**.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeOpportunityServer, type FakeOpportunityServer } from '../src/dev/opportunity/fakeOpportunityServer';
import { MANAGER, REP, posts, region, renderOpportunity, setupDom } from './helpers/opportunityEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const header = () => document.querySelector<HTMLElement>('.c-rh-title')!;
const bar = () => document.querySelector<HTMLElement>('[data-slot="stage-bar"]')!;
const step = (name: RegExp) => within(bar()).getByRole('button', { name });
async function open(id: string, opts: Parameters<typeof renderOpportunity>[1] = {}) {
  const env = renderOpportunity(`/opportunities/${id}`, opts);
  await screen.findByRole('heading', { level: 2, name: env.server.opportunities.find((o) => o.id === id)!.name });
  await waitFor(() => expect(within(bar()).getAllByRole('button').length).toBeGreaterThan(1)).catch(() => undefined);
  return env;
}
async function openMore(u: ReturnType<typeof user>) {
  await u.click(within(header()).getByRole('button', { name: '더보기' }));
  return screen.getByRole('menu');
}
const sentBody = (server: FakeOpportunityServer, re: RegExp) => posts(server, re)[0]!.body;

describe('상세 — 헤더·액션(availableActions)', () => {
  it('진행 중(영업 담당자): 상태 칩 = 단계, 핵심 필드, 보조 `수정`, 바 끝 `실패 처리`, `재개`·`소유자 이관`·`⋯`은 없다', async () => {
    await open('op-0412');
    expect(header().textContent).toContain('제안');
    const fields = document.querySelector('[data-slot="record-fields"]')!.textContent!;
    expect(fields).toContain('세림전자');
    expect(fields).toContain('지은솔');
    expect(fields).toContain('85,000,000');
    expect(fields).toContain('2099-12-20');
    expect(fields).toContain('김서연');
    expect(fields).toContain('OP-0412');
    expect(within(header()).getByRole('button', { name: '수정' })).toBeTruthy();
    expect(within(bar()).getByRole('button', { name: '실패 처리' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '재개' })).toBeNull();
    expect(within(header()).queryByRole('button', { name: '더보기' })).toBeNull();
  });

  it('진행 중(영업 관리자): `⋯`에 `소유자 이관` — `재개`는 진행 중이라 그리지 않는다', async () => {
    const u = user();
    await open('op-0412', { user: MANAGER });
    expect(screen.queryByRole('button', { name: '재개' })).toBeNull();
    expect(within(await openMore(u)).getByRole('menuitem', { name: '소유자 이관' })).toBeTruthy();
  });

  it('enabled:false는 비활성 + 사유(메뉴 항목 옆 글자), 누르면 아무 일도 없다', async () => {
    const u = user();
    const server = createFakeOpportunityServer({ role: 'manager' });
    const orig = server.fetch;
    server.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await orig(input, init);
      if (/\/opportunities\/op-0412$/.test(String(input)) && (init?.method ?? 'GET') === 'GET') {
        const body = (await res.json()) as { availableActions: { action: string; enabled: boolean; reasonCode: string | null }[] };
        body.availableActions = body.availableActions.map((a) => (a.action === 'transfer' ? { ...a, enabled: false, reasonCode: 'ACCOUNT_ARCHIVED' } : a));
        return new Response(JSON.stringify(body), { status: 200, headers: res.headers });
      }
      return res;
    }) as typeof fetch;
    await open('op-0412', { server, user: MANAGER });
    const item = within(await openMore(u)).getByRole('menuitem', { name: /소유자 이관/ });
    expect(item.getAttribute('aria-disabled') ?? (item as HTMLButtonElement).disabled.toString()).toBe('true');
    expect(item.textContent).toContain('보관된 고객');
    await u.click(item);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('종결 — 성공: 수락 공급가액·종료일, 읽기 전용(`수정`·`실패 처리`·`재개` 없음), 바는 `✓ 성공` / 실패: 사유 표시, 영업 담당자는 재개 불가 안내', async () => {
    await open('op-0420');
    expect(header().textContent).toContain('성공');
    expect(header().querySelector('[data-slot="closed-summary"]')?.textContent).toContain('수락 공급가액 76,000,000');
    for (const n of ['수정', '실패 처리', '재개']) expect(screen.queryByRole('button', { name: n })).toBeNull();
    expect(bar().querySelector('[data-closed="WON"]')).toBeTruthy();
    cleanup();
    await open('op-0421');
    expect(header().textContent).toContain('실패');
    expect(header().querySelector('[data-slot="closed-summary"]')?.textContent).toContain('실패 사유 예산/가격');
    expect(header().querySelector('[data-slot="closed-summary"]')?.textContent).toContain('재개는 영업 관리자만');
    expect(screen.queryByRole('button', { name: '재개' })).toBeNull();
    expect(bar().querySelector('[data-closed="LOST"]')?.textContent).toContain('가격');
  });

  it('없는 대상·범위 밖(다른 담당자의 기회) = `영업기회를 찾을 수 없습니다.` + 목록으로', async () => {
    renderOpportunity('/opportunities/op-0415'); // 영업 담당자에게는 없는 것과 같다
    await waitFor(() => expect(region('opportunity-detail')?.getAttribute('data-state')).toBe('error'));
    expect(screen.getByText('영업기회를 찾을 수 없습니다.')).toBeTruthy();
    expect(screen.getByRole('link', { name: '목록으로' })).toBeTruthy();
  });
});

describe('단계 진행 바', () => {
  it('성공(Won)은 결과로만 — 누를 수 없고(aria-disabled) `성공 처리` 버튼은 어디에도 없다', async () => {
    const u = user();
    const { server } = await open('op-0414');
    const won = within(bar()).getByRole('button', { name: /성공/ });
    expect(won.getAttribute('aria-disabled')).toBe('true');
    expect(won.textContent).toContain('견적 수락 시');
    await u.click(won);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: /성공 처리|성공으로|수주 처리/ })).toBeNull();
    expect(server.log.filter((r) => r.method === 'POST')).toHaveLength(0);
    expect(screen.queryByText('되돌리기')).toBeNull();
  });

  it('다음 단계 = 확인 창(`\'협상\' 단계로 이동합니다.`) — 취소하면 아무것도 바뀌지 않고, 이동하면 change-stage(If-Match·멱등 키) + 토스트 + 새 단계', async () => {
    const u = user();
    const { server } = await open('op-0412');
    await u.click(step(/^협상/));
    const d = await screen.findByRole('dialog', { name: "'협상' 단계로 이동합니다." });
    expect(posts(server, /change-stage/)).toHaveLength(0); // 확인 전에는 호출하지 않는다
    await u.click(within(d).getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(posts(server, /change-stage/)).toHaveLength(0);
    expect(header().textContent).toContain('제안');

    await u.click(step(/^협상/));
    await u.click(within(await screen.findByRole('dialog', { name: "'협상' 단계로 이동합니다." })).getByRole('button', { name: '이동' }));
    expect(await screen.findByText("'협상' 단계로 이동했습니다.")).toBeTruthy();
    const req = posts(server, /opportunities\/op-0412\/actions\/change-stage$/)[0]!;
    expect(req.body).toEqual({ stageId: 's-nego' });
    expect(req.headers.get('If-Match')).toBe('"3"');
    expect(req.headers.get('Idempotency-Key')).toBeTruthy();
    await waitFor(() => expect(header().textContent).toContain('협상'));
    await waitFor(() => expect(within(bar()).getByRole('button', { name: /^협상/ }).getAttribute('aria-current')).toBe('step'));
  });

  it('이전 단계 = 사유* 입력(비면 이동 불가) → change-stage {stageId, reason}', async () => {
    const u = user();
    const { server } = await open('op-0412');
    await u.click(step(/^자격 확인 \(완료\)/));
    const d = await screen.findByRole('dialog', { name: '이전 단계로 되돌립니다.' });
    const move = within(d).getByRole('button', { name: '이동' }) as HTMLButtonElement;
    expect(move.disabled).toBe(true);
    await u.click(within(d).getByLabelText(/역행 사유/));
    await u.paste('요구사항 재확인');
    expect(move.disabled).toBe(false);
    await u.click(move);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /change-stage/)[0]!.body).toEqual({ stageId: 's-qual', reason: '요구사항 재확인' });
    await waitFor(() => expect(header().textContent).toContain('자격 확인'));
  });

  it('다른 사용자가 먼저 바꿨다(412) → 창이 닫히고 헤더 아래 한 줄(원인 + 요청 참조), 상태는 바뀌지 않는다', async () => {
    const u = user();
    const { server } = await open('op-0412');
    await u.click(step(/^협상/));
    const d = await screen.findByRole('dialog', { name: "'협상' 단계로 이동합니다." });
    server.concurrentEdit('op-0412', { name: '라인 증설 2차' });
    await u.click(within(d).getByRole('button', { name: '이동' }));
    const line = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.c-err-in-header');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(line.getAttribute('role')).toBe('alert');
    expect(line.textContent).toMatch(/요청 참조/);
    expect(server.opportunities.find((o) => o.id === 'op-0412')!.stageId).toBe('s-prop');
  });

  it('단계 목록을 못 불러오면 바 자리에 오류 + 다시 시도', async () => {
    const u = user();
    const server = createFakeOpportunityServer();
    server.failNext({ match: /pipeline-stages/, status: 500 });
    renderOpportunity('/opportunities/op-0412', { server });
    await screen.findByRole('heading', { level: 2, name: '라인 증설' });
    await waitFor(() => expect(document.querySelector('[data-slot="stage-bar-error"]')).toBeTruthy());
    await u.click(within(document.querySelector<HTMLElement>('[data-slot="stage-bar-error"]')!).getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(document.querySelector('[data-slot="stage-bar"]')).toBeTruthy());
  });
});

describe('실패 처리 · 재개 · 이관', () => {
  it('실패 처리: 사유* 선택 전에는 불가, `기타`는 메모* 필수 → lose {lossReasonCode, note?} — withdrawQuotation은 보내지 않는다 → 실패 상태', async () => {
    const u = user();
    const { server } = await open('op-0412');
    await u.click(within(bar()).getByRole('button', { name: '실패 처리' }));
    const d = await screen.findByRole('dialog', { name: "'라인 증설' 영업기회를 실패 처리합니다." });
    const submit = within(d).getByRole('button', { name: '실패 처리' }) as HTMLButtonElement;
    const select = (await within(d).findByLabelText('실패 사유')) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(['사유 선택', '예산/가격', '경쟁사', '프로젝트 보류·취소', '요구 불일치', '무응답', '기타']);
    expect(submit.disabled).toBe(true);
    await u.selectOptions(select, 'lr-etc');
    expect(submit.disabled).toBe(true); // 기타 = 메모 필수
    expect(d.textContent).toMatch(/필수 항목\(.*메모/);
    await u.click(within(d).getByLabelText('메모', { exact: false }));
    await u.paste('고객 사정');
    expect(submit.disabled).toBe(false);
    await u.selectOptions(select, 'lr-price'); // 메모는 이제 선택
    await u.click(submit);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const body = sentBody(server, /actions\/lose$/) as Record<string, unknown>;
    expect(body).toEqual({ lossReasonCode: 'lr-price', note: '고객 사정' });
    expect('withdrawQuotation' in body).toBe(false);
    expect(await screen.findByText("'라인 증설' 영업기회를 실패 처리했습니다.")).toBeTruthy();
    await waitFor(() => expect(header().textContent).toContain('실패'));
    expect(screen.queryByRole('button', { name: '실패 처리' })).toBeNull();
    expect(screen.queryByRole('button', { name: '수정' })).toBeNull();
  });

  it('재개(영업 관리자): 직전 진행 단계로 돌아간다는 안내 + 재개 사유* → reopen {reason}(단계는 서버가 정한다) → 진행 중', async () => {
    const u = user();
    const { server } = await open('op-0421', { user: MANAGER });
    await u.click(within(header()).getByRole('button', { name: '재개' }));
    const d = await screen.findByRole('dialog', { name: "'실패한 건' 영업기회를 재개합니다." });
    expect(d.querySelector('[data-slot="reopen-target"]')?.textContent).toBe("직전 진행 단계 '제안'(으)로 돌아갑니다.");
    const submit = within(d).getByRole('button', { name: '재개' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(within(d).queryByLabelText('재개할 단계')).toBeNull();
    await u.click(within(d).getByLabelText('재개 사유'));
    await u.paste('예산 재확보');
    await u.click(submit);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sentBody(server, /actions\/reopen$/)).toEqual({ reason: '예산 재확보' });
    expect(await screen.findByText("'실패한 건' 영업기회를 재개했습니다.")).toBeTruthy();
    await waitFor(() => expect(header().textContent).toContain('제안'));
    expect(within(bar()).getByRole('button', { name: /^제안/ }).getAttribute('aria-current')).toBe('step');
  });

  it('재개: 서버 422 REASON_REQUIRED(reason)는 재개 사유 칸 아래 필드 오류로, 창은 열려 있고 입력이 남는다', async () => {
    const u = user();
    const { server } = await open('op-0421', { user: MANAGER });
    await u.click(within(header()).getByRole('button', { name: '재개' }));
    const d = await screen.findByRole('dialog', { name: "'실패한 건' 영업기회를 재개합니다." });
    await u.click(within(d).getByLabelText('재개 사유'));
    await u.paste('예산 재확보');
    server.failNext({ match: /actions\/reopen$/, status: 422, errors: [{ field: 'reason', code: 'REASON_REQUIRED' }] });
    await u.click(within(d).getByRole('button', { name: '재개' }));
    await waitFor(() => expect(d.querySelector('[data-field="reason"] [data-field-error]')).toBeTruthy());
    expect(within(d).getByLabelText('재개 사유').getAttribute('aria-invalid')).toBe('true');
    expect((within(d).getByLabelText('재개 사유') as HTMLTextAreaElement).value).toBe('예산 재확보');
    expect(screen.getByRole('dialog', { name: "'실패한 건' 영업기회를 재개합니다." })).toBeTruthy();
  });

  it('재개: 직전 진행 단계를 쓸 수 없으면 활성 진행 단계를 고른다(targetStageId*) — 서버 규칙', async () => {
    const u = user();
    const server = createFakeOpportunityServer({ role: 'manager' });
    server.setStageActive('s-prop', false);
    await open('op-0421', { user: MANAGER, server });
    await u.click(within(header()).getByRole('button', { name: '재개' }));
    const d = await screen.findByRole('dialog', { name: "'실패한 건' 영업기회를 재개합니다." });
    const sel = (await within(d).findByLabelText('재개할 단계')) as HTMLSelectElement;
    expect([...sel.options].map((o) => o.textContent)).toEqual(['단계 선택', '자격 확인', '협상']);
    const submit = within(d).getByRole('button', { name: '재개' }) as HTMLButtonElement;
    await u.click(within(d).getByLabelText('재개 사유'));
    await u.paste('재개');
    expect(submit.disabled).toBe(true); // 단계 필수
    await u.selectOptions(sel, 's-nego');
    await u.click(submit);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sentBody(server, /actions\/reopen$/)).toEqual({ reason: '재개', targetStageId: 's-nego' });
  });

  it('소유자 이관(영업 관리자): V1-FE-b 이관 창 재사용 → transfer {ownerUserId} + If-Match + 토스트', async () => {
    const u = user();
    const { server } = await open('op-0412', { user: MANAGER });
    await u.click(await within(await openMore(u)).findByRole('menuitem', { name: '소유자 이관' }));
    const d = await screen.findByRole('dialog', { name: "'라인 증설' 영업기회의 소유자를 이관합니다." });
    expect(d.querySelector('[data-slot="current-owner"]')?.textContent).toContain('지은솔');
    const sel = (await within(d).findByLabelText('새 소유자')) as HTMLSelectElement;
    expect([...sel.options].map((o) => o.value)).not.toContain('u-eunsol'); // 현재 소유자는 뺀다
    await u.selectOptions(sel, 'u-minjae');
    await u.click(within(d).getByRole('button', { name: '이관' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = posts(server, /opportunities\/op-0412\/actions\/transfer$/)[0]!;
    expect(req.body).toEqual({ ownerUserId: 'u-minjae' });
    expect(req.headers.get('If-Match')).toBe('"3"');
    expect(await screen.findByText('라인 증설의 소유자를 한민재(으)로 이관했습니다.')).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[data-slot="record-fields"]')!.textContent).toContain('한민재'));
  });
});

describe('단계 이력', () => {
  it('탭 `단계 이력` — 시각·변경(이전 → 다음 단계)·행위자·사유, 최신이 위, 이동하면 새 줄이 생긴다', async () => {
    const u = user();
    await open('op-0412');
    await u.click(screen.getByRole('tab', { name: '단계 이력' }));
    const rows = () => [...document.querySelectorAll<HTMLElement>('[data-state-region="opportunity-stage-history"] tbody tr')];
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]!.textContent).toContain('자격 확인 → 제안');
    expect(rows()[0]!.textContent).toContain('지은솔');
    expect(screen.getByText('조회만으로는 이력이 생기지 않습니다.')).toBeTruthy();
    await u.click(screen.getByRole('tab', { name: '개요' }));
    await u.click(step(/^협상/));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '이동' }));
    await screen.findByText("'협상' 단계로 이동했습니다.");
    await u.click(screen.getByRole('tab', { name: '단계 이력' }));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[0]!.textContent).toContain('제안 → 협상');
    expect(rows()[0]!.dataset.transition).toBe('ADVANCE');
  });

  it('빈 이력·오류 → 상태 문구', async () => {
    const u = user();
    await open('op-0413');
    await u.click(screen.getByRole('tab', { name: '단계 이력' }));
    await waitFor(() => expect(region('opportunity-stage-history')?.getAttribute('data-state')).toBe('empty'));
    expect(screen.getByText('기록된 단계 변경이 없습니다.')).toBeTruthy();
    cleanup();
    const bad = createFakeOpportunityServer();
    bad.failNext({ match: /stage-history/, status: 500 });
    renderOpportunity('/opportunities/op-0412?tab=history', { server: bad });
    await waitFor(() => expect(region('opportunity-stage-history')?.getAttribute('data-state')).toBe('error'));
    expect(screen.getByText('단계 이력을 불러오지 못했습니다.')).toBeTruthy();
    expect(REP.id).toBe('u-eunsol');
  });
});
