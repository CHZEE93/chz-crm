// @vitest-environment jsdom
/**
 * V6-FE-b 견적 상태 전이 — 버튼 목록(screen-spec §7.2 표) · 전이 실행(If-Match = 개정 version, 사유 필수, 422·409·412) · 개정·상태 이력.
 * 응답은 계약(fc3849c) 기준 가짜 응답 계층(고정 시계) — **실서버 대조 아님**. 현재 날짜에 의존하지 않는다.
 */
import { useQuery } from '@tanstack/react-query';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { actionSpecs, buildQuotationActions, reasonText, type ActionContext } from '../src/quotation-flow/actions';
import { quotationPath, revisionPath, useApi, type QuotationDetail, type QuotationRevisionDetail } from '../src/quotation-flow/api';
import { QuotationHeaderActions, type ChangeResult } from '../src/quotation-flow/QuotationActions';
import { RevisionHistory } from '../src/quotation-flow/RevisionHistory';
import { createFakeQuotationServer, type FakeQuotationServer } from '../src/dev/quotation/fakeQuotationServer';
import { MANAGER, REP, posts, renderWith, setupDom } from './helpers/quotationFlowEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
type Rev = ActionContext['revision'];
const acts = (names: string[], over: Partial<Record<string, string>> = {}) => names.map((action) => ({ action, enabled: !over[action], reasonCode: over[action] ?? null }));
const rev = (status: Rev['status'], available: Rev['availableActions'], over: Partial<Rev> = {}): Rev => ({ status, effectiveStatus: status, isLatest: true, availableActions: available, ...over });
const names = (a: { action: string }[]) => a.map((x) => x.action);

describe('버튼 목록 — screen-spec §7.2 표 (순수 함수)', () => {
  const ALL = ['submit', 'approve', 'reject', 'send', 'decline', 'withdraw', 'revise'];

  it('작성중: 주 `▶ 승인 요청`, 보조 `철회`(위험 표기), 그 밖은 없음', () => {
    const a = buildQuotationActions({ revision: rev('DRAFT', acts(ALL)) });
    expect(a.primary).toMatchObject({ action: 'submit', label: '▶ 승인 요청', enabled: true });
    expect(a.secondary.map((x) => [x.action, x.label, !!x.danger])).toEqual([['withdraw', '철회', true]]);
    expect(a.more).toEqual([]);
  });

  it('승인대기(영업 관리자): 주 `승인`, 보조 `반려`(위험), `⋯` `철회`(위험)', () => {
    const a = buildQuotationActions({ revision: rev('PENDING_APPROVAL', acts(ALL)) });
    expect(a.primary).toMatchObject({ action: 'approve', label: '승인' });
    expect(a.secondary.map((x) => [x.label, !!x.danger])).toEqual([['반려', true]]);
    expect(a.more.map((x) => [x.label, !!x.danger])).toEqual([['철회', true]]);
  });

  it('승인대기(영업 담당자): 서버가 승인·반려를 주지 않으면 그리지 않는다 — 주 버튼 없음, `철회`만', () => {
    const a = buildQuotationActions({ revision: rev('PENDING_APPROVAL', acts(['submit', 'send', 'decline', 'withdraw', 'revise'])) });
    expect(a.primary).toBeNull();
    expect(a.secondary).toEqual([]);
    expect(names(a.more)).toEqual(['withdraw']);
  });

  it('자기 제출본: 승인·반려 둘 다 비활성 + `본인이 제출한 견적은 승인·반려할 수 없습니다.`', () => {
    const a = buildQuotationActions({ revision: rev('PENDING_APPROVAL', acts(ALL, { approve: 'SELF_DECISION_FORBIDDEN', reject: 'SELF_DECISION_FORBIDDEN' })) });
    expect(a.primary).toMatchObject({ action: 'approve', enabled: false, reason: '본인이 제출한 견적은 승인·반려할 수 없습니다.' });
    expect(a.secondary[0]).toMatchObject({ action: 'reject', enabled: false, reason: '본인이 제출한 견적은 승인·반려할 수 없습니다.' });
    expect(a.notice).toMatchObject({ action: 'approve', text: '본인이 제출한 견적은 승인·반려할 수 없습니다.', openOpportunity: false });
  });

  it('승인됨: 주 `▶ 발송 기록`, 보조 `철회`', () => {
    const a = buildQuotationActions({ revision: rev('APPROVED', acts(ALL)) });
    expect(a.primary).toMatchObject({ action: 'send', label: '▶ 발송 기록' });
    expect(names(a.secondary)).toEqual(['withdraw']);
  });

  it('발송 비활성 문구는 서버가 준 allowsQuoteSend 단계의 표시명으로 만든다(이름을 고정하지 않는다)', () => {
    const revision = rev('APPROVED', acts(ALL, { send: 'STAGE_NOT_ALLOWED' }));
    const a = buildQuotationActions({ revision, sendStageLabels: ['제안', '협상'] });
    expect(a.primary).toMatchObject({ action: 'send', enabled: false, reason: '영업기회를 제안 또는 협상 단계로 옮겨주세요.' });
    expect(a.notice?.openOpportunity).toBe(true);
    expect(buildQuotationActions({ revision, sendStageLabels: ['Stage A'] }).primary?.reason).toBe('영업기회를 Stage A 단계로 옮겨주세요.');
    expect(buildQuotationActions({ revision }).primary?.reason).toBe('영업기회를 발송할 수 있는 단계로 옮겨주세요.'); // 단계 목록 전에는 이름 없이
  });

  it('발송됨: 주 `▶ 고객 수락 기록`, 보조 `거절 기록`·`개정 작성`, `⋯` `철회`(위험)', () => {
    const a = buildQuotationActions({ revision: rev('SENT', acts([...ALL, 'accept'])) });
    expect(a.primary).toMatchObject({ action: 'accept', label: '▶ 고객 수락 기록', enabled: true });
    expect(names(a.secondary)).toEqual(['decline', 'revise']);
    expect(a.more.map((x) => [x.action, !!x.danger])).toEqual([['withdraw', true]]);
  });

  it.each(['REJECTED', 'DECLINED', 'WITHDRAWN', 'EXPIRED'] as const)('%s: 주 `개정 작성`뿐', (status) => {
    const a = buildQuotationActions({ revision: rev(status, acts(['revise'])) });
    expect(a.primary).toMatchObject({ action: 'revise', label: '개정 작성' });
    expect(a.secondary).toEqual([]);
    expect(a.more).toEqual([]);
  });

  it('수락됨·이전 개정: 버튼 없음', () => {
    const none = (r: Rev) => {
      const a = buildQuotationActions({ revision: r });
      return [a.primary, a.secondary, a.more].flat().filter(Boolean);
    };
    expect(none(rev('ACCEPTED', acts(ALL)))).toEqual([]);
    expect(none(rev('SENT', acts(ALL, { revise: 'NOT_LATEST_REVISION' }), { isLatest: false }))).toEqual([]);
    expect(actionSpecs('DRAFT', 'DRAFT', false)).toEqual([]);
  });

  it('유효기간이 지난 승인대기·승인됨·발송됨(서버 effectiveStatus = EXPIRED): `개정 작성`이 주 버튼, 승인·발송은 서버 사유와 함께 비활성', () => {
    const pending = buildQuotationActions({ revision: rev('PENDING_APPROVAL', acts(ALL, { approve: 'QUOTATION_EXPIRED', reject: 'QUOTATION_EXPIRED', submit: 'QUOTATION_EXPIRED' }), { effectiveStatus: 'EXPIRED' }) });
    expect(pending.primary).toMatchObject({ action: 'revise', enabled: true });
    expect(pending.secondary.find((x) => x.action === 'approve')).toMatchObject({ enabled: false, reason: '유효기한이 지난 견적입니다. 개정을 작성해주세요.' });
    const approved = buildQuotationActions({ revision: rev('APPROVED', acts(ALL, { send: 'QUOTATION_EXPIRED' }), { effectiveStatus: 'EXPIRED' }) });
    expect(approved.primary?.action).toBe('revise');
    expect(approved.secondary.find((x) => x.action === 'send')?.enabled).toBe(false);
    const sent = buildQuotationActions({ revision: rev('SENT', acts([...ALL, 'accept'], { accept: 'QUOTATION_EXPIRED' }), { effectiveStatus: 'EXPIRED' }) });
    expect(sent.primary?.action).toBe('revise');
    expect(names(sent.secondary)).toEqual(['decline', 'accept']);
    expect(sent.secondary[1]).toMatchObject({ enabled: false, reason: '유효기한이 지난 견적입니다. 개정을 작성해주세요.' });
  });

  it('작성중의 유효기한 경과·비활성 품목·품목 0건: 승인 요청 비활성 + 문서 문구', () => {
    const base = (code: string, lines?: Rev['lines']) => buildQuotationActions({ revision: rev('DRAFT', acts(ALL, { submit: code }), lines ? { lines } : {}) }).primary;
    expect(base('VALID_UNTIL_PASSED')).toMatchObject({ enabled: false, reason: '유효기한을 오늘 이후로 고쳐주세요.' });
    expect(base('INACTIVE_PRODUCT')?.reason).toBe('대체하거나 제거해주세요.');
    expect(base('QUOTATION_INCOMPLETE', [])?.reason).toBe('품목을 1개 이상 추가해주세요.');
    expect(reasonText('NOT_LATEST_REVISION', { revision: rev('DRAFT', []) })).toBe('최신 개정이 아닙니다. 최신 개정에서 진행해주세요.');
  });
});

// ---------------------------------------------------------------- 실행

function Harness({ id, rev: revNo, onChanged }: { id: string; rev?: number; onChanged?: (r: ChangeResult) => void }) {
  const api = useApi();
  const d = useQuery({ queryKey: ['quotations', id], queryFn: ({ signal }) => api.get<QuotationDetail>(quotationPath(id), { signal }) });
  const n = revNo ?? d.data?.data.latestRevisionNo;
  const r = useQuery({ queryKey: ['quotations', id, 'revision', n], enabled: n !== undefined, queryFn: ({ signal }) => api.get<QuotationRevisionDetail>(revisionPath(id, n!), { signal }) });
  if (!d.data || !r.data) return null;
  return (
    <div>
      <span data-slot="status">{r.data.data.status}</span>
      <div data-slot="header">
        <QuotationHeaderActions revision={r.data.data} lineage={{ id, version: d.data.data.version }} opportunityId={d.data.data.opportunity.id} account={d.data.data.account} onChanged={onChanged} />
      </div>
      <RevisionHistory lineageId={id} revisions={d.data.data.revisions} now={new Date('2026-11-29T03:00:00.000Z')} />
    </div>
  );
}

function setup(id: string, as: 'manager' | 'rep', opts: { rev?: number; onChanged?: (r: ChangeResult) => void; server?: FakeQuotationServer } = {}) {
  const server = opts.server ?? createFakeQuotationServer({ role: as });
  const env = renderWith(
    <StrictMode>
      <Harness id={id} rev={opts.rev} onChanged={opts.onChanged} />
    </StrictMode>,
    { user: as === 'manager' ? MANAGER : REP, server },
  );
  return { ...env, server };
}
const btn = (name: string) => within(document.querySelector('[data-slot="header"]') as HTMLElement).getByRole('button', { name });
const dlg = (name: string | RegExp) => screen.findByRole('dialog', { name });
const statusOf = () => document.querySelector('[data-slot="status"]')?.textContent;
const lineage = (server: FakeQuotationServer, id: string) => server.lineages.find((l) => l.id === id)!;
async function ready(name: string) {
  await screen.findByRole('button', { name });
}

describe('승인 · 반려(영업 관리자)', () => {
  it('승인: 확인 창에 공급가액·세액·합계 → POST approve, If-Match = 개정 version, 토스트, 갱신된 헤더의 다음 행위(발송 기록)로 초점', async () => {
    const u = user();
    const env = setup('q-1', 'manager');
    await ready('승인');
    await u.click(btn('승인'));
    const d = await dlg("'Q-0098 개정 2' 견적을 승인합니다.");
    expect(within(d).getByText(/공급가액 76,000,000원 · 세액 7,600,000원 · 합계 83,600,000원/)).toBeTruthy();
    await u.click(within(d).getByRole('button', { name: '승인' }));
    await waitFor(() => expect(statusOf()).toBe('APPROVED'));
    const req = posts(env.server, /actions\/approve$/);
    expect(req).toHaveLength(1);
    expect(req[0]!.path).toBe('/quotations/q-1/revisions/2/actions/approve');
    expect(req[0]!.headers.get('If-Match')).toBe('"2"'); // 개정 version(계보 version 3이 아니다)
    expect(req[0]!.headers.get('Idempotency-Key')).toBeTruthy();
    expect(screen.getByText('견적을 승인했습니다.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(btn('▶ 발송 기록')));
  });

  it('반려: 사유 필수(비면 확인 버튼 비활성) → POST reject {reason} + 사유가 이력에 남는다', async () => {
    const u = user();
    const env = setup('q-1', 'manager');
    await ready('승인');
    await u.click(btn('반려'));
    const d = await dlg("'Q-0098 개정 2' 견적을 반려합니다.");
    const ok = within(d).getByRole('button', { name: '반려' }) as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    await u.type(within(d).getByLabelText('반려 사유'), '  단가를 다시 산정해주세요.  ');
    await u.click(ok);
    await waitFor(() => expect(statusOf()).toBe('REJECTED'));
    const req = posts(env.server, /actions\/reject$/)[0]!;
    expect(req.body).toEqual({ reason: '단가를 다시 산정해주세요.' });
    expect(screen.getByText('견적을 반려했습니다.')).toBeTruthy();
    // 이력: 개정 2 펼치면 반려 사유
    await u.click(within(document.querySelector('[data-revision="2"]') as HTMLElement).getByRole('button', { name: '상태 이력 펼치기' }));
    await waitFor(() => expect(document.querySelector('[data-revision="2"]')!.textContent).toContain('단가를 다시 산정해주세요.'));
  });

  it('자기 제출본: 승인·반려는 비활성(눌러도 창이 열리지 않는다) + 사유 줄', async () => {
    const u = user();
    const env = setup('q-2', 'manager');
    await ready('승인');
    expect(btn('승인').getAttribute('aria-disabled')).toBe('true');
    expect(btn('반려').getAttribute('aria-disabled')).toBe('true');
    await u.click(btn('승인'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[data-slot="action-notice"]')?.textContent).toBe('본인이 제출한 견적은 승인·반려할 수 없습니다.');
    expect(posts(env.server, /actions/)).toHaveLength(0);
  });

  it('영업 담당자에게는 승인·반려가 아예 없다(서버 availableActions에 없음)', async () => {
    setup('q-1', 'rep');
    await screen.findByRole('button', { name: '더보기' });
    expect(screen.queryByRole('button', { name: '승인' })).toBeNull();
    expect(screen.queryByRole('button', { name: '반려' })).toBeNull();
  });
});

describe('승인 요청 · 발송 기록 · 거절 · 철회 · 개정', () => {
  it('승인 요청: 확인 창 상단 박스 + POST submit → 승인대기, 토스트', async () => {
    const u = user();
    const env = setup('q-3', 'rep');
    await ready('▶ 승인 요청');
    await u.click(btn('▶ 승인 요청'));
    const d = await dlg("'Q-0100 개정 1' 견적의 승인을 요청합니다.");
    expect(within(d).getByText(/합계 83,600,000원/)).toBeTruthy();
    await u.click(within(d).getByRole('button', { name: '승인 요청' }));
    await waitFor(() => expect(statusOf()).toBe('PENDING_APPROVAL'));
    expect(posts(env.server, /actions\/submit$/)[0]!.headers.get('If-Match')).toBe('"2"');
    expect(screen.getByText('승인을 요청했습니다.')).toBeTruthy();
  });

  it('승인 요청의 422 errors[](validUntil·lines[i].productId)는 창 안 배너에 문서 문구로, 창과 입력은 유지', async () => {
    const u = user();
    const server = createFakeQuotationServer({ role: 'rep' });
    server.failNext({ match: /submit/, status: 422, code: 'VALIDATION_ERROR', errors: [{ field: 'validUntil', code: 'VALID_UNTIL_PASSED' }, { field: 'lines[0].productId', code: 'INACTIVE_PRODUCT' }] });
    setup('q-3', 'rep', { server });
    await ready('▶ 승인 요청');
    await u.click(btn('▶ 승인 요청'));
    const d = await dlg(/승인을 요청합니다/);
    await u.click(within(d).getByRole('button', { name: '승인 요청' }));
    const banner = await within(d).findByRole('alert');
    expect(banner.textContent).toContain('2개 항목을 확인해주세요.');
    expect(banner.textContent).toContain('유효기한을 오늘 이후로 고쳐주세요.');
    expect(banner.textContent).toContain('대체하거나 제거해주세요.');
    expect(statusOf()).toBe('DRAFT');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('발송 기록: 시스템이 메일을 보내지 않는다는 안내, 비워 보내면 본문 {} / 방법 메모(30자) → POST send', async () => {
    const u = user();
    const env = setup('q-5', 'rep');
    await ready('▶ 발송 기록');
    await u.click(btn('▶ 발송 기록'));
    const d = await dlg("'Q-0102 개정 1' 견적의 발송을 기록합니다.");
    expect(d.textContent).toContain('시스템이 메일을 보내지 않습니다.');
    expect((within(d).getByLabelText('방법 메모') as HTMLInputElement).maxLength).toBe(30);
    await u.type(within(d).getByLabelText('방법 메모'), '이메일');
    await u.click(within(d).getByRole('button', { name: '발송 기록' }));
    await waitFor(() => expect(statusOf()).toBe('SENT'));
    const req = posts(env.server, /actions\/send$/)[0]!;
    expect(req.body).toEqual({ channel: '이메일' });
    expect(req.headers.get('If-Match')).toBe('"2"');
    expect(screen.getByText('발송을 기록했습니다.')).toBeTruthy();
    // 이력에 발송 기록(방법)이 보인다
    await u.click(within(document.querySelector('[data-revision="1"]') as HTMLElement).getByRole('button', { name: '상태 이력 펼치기' }));
    await waitFor(() => expect(document.querySelector('[data-slot="sent-record"]')?.textContent).toContain('방법 이메일'));
  });

  it('발송 기록의 발송 일시: 기업 시간대 입력 → UTC ISO로 보낸다', async () => {
    const u = user();
    const env = setup('q-5', 'rep');
    await ready('▶ 발송 기록');
    await u.click(btn('▶ 발송 기록'));
    const d = await dlg(/발송을 기록합니다/);
    await u.type(within(d).getByLabelText('발송 일시'), '2026-11-28T10:00');
    await u.click(within(d).getByRole('button', { name: '발송 기록' }));
    await waitFor(() => expect(statusOf()).toBe('SENT'));
    expect(posts(env.server, /actions\/send$/)[0]!.body).toEqual({ sentAt: '2026-11-28T01:00:00.000Z' });
  });

  it('발송 비활성(영업기회 단계): `영업기회를 제안 또는 협상 단계로 옮겨주세요.` + `기회 열기` — 단계 이름은 서버 allowsQuoteSend 단계 목록에서', async () => {
    const u = user();
    const env = setup('q-6', 'rep');
    await ready('▶ 발송 기록');
    expect(btn('▶ 발송 기록').getAttribute('aria-disabled')).toBe('true');
    await waitFor(() => expect(document.querySelector('[data-slot="action-notice"]')?.textContent).toContain('영업기회를 제안 또는 협상 단계로 옮겨주세요.'));
    expect(within(document.querySelector('[data-slot="action-notice"]') as HTMLElement).getByRole('link', { name: '기회 열기' }).getAttribute('href')).toBe('/opportunities/op-0103');
    await u.click(btn('▶ 발송 기록'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(posts(env.server, /actions/)).toHaveLength(0);
  });

  it('발송됨의 주 버튼 `▶ 고객 수락 기록`은 수락 모달(quotation-accept)을 열고, 취소하면 그 버튼으로 초점이 돌아온다', async () => {
    const u = user();
    const env = setup('q-7', 'rep');
    await ready('▶ 고객 수락 기록');
    await u.click(btn('▶ 고객 수락 기록'));
    const d = await dlg('고객 수락을 기록합니다.');
    expect(d.textContent).toContain('Q-0104 개정 1');
    await u.click(within(d).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(btn('▶ 고객 수락 기록'));
    expect(posts(env.server, /actions\/accept$/)).toHaveLength(0);
  });

  it('거절 기록(발송됨): 사유 필수 → POST decline, ⋯의 철회: 사유 필수 → POST withdraw', async () => {
    const u = user();
    const env = setup('q-7', 'rep');
    await ready('거절 기록');
    await u.click(btn('거절 기록'));
    const d = await dlg("'Q-0104 개정 1' 견적의 고객 거절을 기록합니다.");
    expect((within(d).getByRole('button', { name: '거절 기록' }) as HTMLButtonElement).disabled).toBe(true);
    await u.type(within(d).getByLabelText('거절 사유'), '예산 문제');
    await u.click(within(d).getByRole('button', { name: '거절 기록' }));
    await waitFor(() => expect(statusOf()).toBe('DECLINED'));
    expect(posts(env.server, /actions\/decline$/)[0]!.body).toEqual({ reason: '예산 문제' });
    expect(screen.getByText('거절을 기록했습니다.')).toBeTruthy();
  });

  it('철회: `⋯` 메뉴(위험 표기) → 사유 → POST withdraw → 철회됨(주 버튼 개정 작성)', async () => {
    const u = user();
    const env = setup('q-7', 'rep');
    await ready('거절 기록');
    await u.click(btn('더보기'));
    const item = await screen.findByRole('menuitem', { name: '철회' });
    expect(item.className).toContain('danger');
    await u.click(item);
    const d = await dlg("'Q-0104 개정 1' 견적을 철회합니다.");
    await u.type(within(d).getByLabelText('철회 사유'), '고객 요청');
    await u.click(within(d).getByRole('button', { name: '철회' }));
    await waitFor(() => expect(statusOf()).toBe('WITHDRAWN'));
    expect(posts(env.server, /actions\/withdraw$/)[0]!.body).toEqual({ reason: '고객 요청' });
    await screen.findByRole('button', { name: '개정 작성' });
  });

  it('개정 작성(발송됨): 철회 + 새 초안을 한 번에 — If-Match = 계보 version, 본문 {fromRevisionNo, reason}, onChanged(상세)', async () => {
    const u = user();
    const changed = vi.fn();
    const env = setup('q-7', 'rep', { onChanged: changed });
    await ready('개정 작성');
    await u.click(btn('개정 작성'));
    const d = await dlg('개정 2를 작성합니다.');
    expect(d.textContent).toContain("개정 1은 '철회됨'으로 보존됩니다.");
    await u.type(within(d).getByLabelText('철회 사유'), '조건 변경 요청');
    await u.click(within(d).getByRole('button', { name: '개정 작성' }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    const req = posts(env.server, /actions\/revise$/)[0]!;
    expect(req.path).toBe('/quotations/q-7/actions/revise');
    expect(req.headers.get('If-Match')).toBe('"3"'); // 계보 version
    expect(req.body).toEqual({ fromRevisionNo: 1, reason: '조건 변경 요청' });
    expect(changed.mock.calls[0]![0]).toMatchObject({ verb: 'revise', detail: { latestRevisionNo: 2 } });
    expect(lineage(env.server, 'q-7').revisions.map((r) => r.status)).toEqual(['WITHDRAWN', 'DRAFT']);
    expect(screen.getByText('개정 2를 작성했습니다.')).toBeTruthy();
  });

  it('더블 클릭해도 요청은 한 번(동기 가드), StrictMode에서도 한 번', async () => {
    const u = user();
    const server = createFakeQuotationServer({ role: 'manager' });
    server.setLatency(30);
    const env = setup('q-1', 'manager', { server });
    await ready('승인');
    await u.click(btn('승인'));
    const d = await dlg(/견적을 승인합니다/);
    const ok = within(d).getByRole('button', { name: '승인' });
    await u.dblClick(ok);
    await waitFor(() => expect(statusOf()).toBe('APPROVED'));
    expect(posts(env.server, /actions\/approve$/)).toHaveLength(1);
  });
});

describe('오류', () => {
  it('412: 입력(사유)을 둔 채 `최신 내용 불러오기` → 다음 제출은 새 개정 version으로 성공', async () => {
    const u = user();
    const env = setup('q-1', 'manager');
    await ready('반려');
    await u.click(btn('반려'));
    const d = await dlg(/견적을 반려합니다/);
    await u.type(within(d).getByLabelText('반려 사유'), '다시 확인');
    env.server.concurrentEdit('q-1', 2); // 다른 사용자가 먼저 수정 — 개정 version 2 → 3
    await u.click(within(d).getByRole('button', { name: '반려' }));
    const banner = await within(d).findByRole('alert');
    expect(banner.textContent).toContain('다른 사용자가 먼저 수정했습니다.');
    expect((within(d).getByLabelText('반려 사유') as HTMLTextAreaElement).value).toBe('다시 확인'); // 입력 유지
    await u.click(within(banner).getByRole('button', { name: '최신 내용 불러오기' }));
    await waitFor(() => expect(posts(env.server, /actions\/reject$/)).toHaveLength(1));
    await waitFor(() => expect(env.server.log.filter((r) => r.method === 'GET' && /revisions\/2$/.test(r.path)).length).toBeGreaterThan(1));
    await u.click(within(d).getByRole('button', { name: '반려' }));
    await waitFor(() => expect(statusOf()).toBe('REJECTED'));
    const reqs = posts(env.server, /actions\/reject$/);
    expect(reqs.map((r) => r.headers.get('If-Match'))).toEqual(['"2"', '"3"']);
  });

  it('409 QUOTATION_EXPIRED: 창이 개정 작성 안내(`유효기한이 지난 견적입니다. 개정을 작성해주세요.`)로 바뀐다', async () => {
    const u = user();
    const server = createFakeQuotationServer({ role: 'manager' });
    server.failNext({ match: /actions\/approve/, status: 409, code: 'QUOTATION_EXPIRED', nextAction: 'REVISE' });
    const env = setup('q-1', 'manager', { server });
    await ready('승인');
    await u.click(btn('승인'));
    const d = await dlg(/견적을 승인합니다/);
    await u.click(within(d).getByRole('button', { name: '승인' }));
    const r = await dlg('개정 3를 작성합니다.');
    expect(r.querySelector('[data-slot="expired-notice"]')?.textContent).toBe('유효기한이 지난 견적입니다. 개정을 작성해주세요.');
    expect(env.server.lineages.find((l) => l.id === 'q-1')!.revisions[1]!.status).toBe('PENDING_APPROVAL'); // 승인되지 않았다
  });

  it('409 INVALID_STATE_TRANSITION(다른 곳에서 먼저 처리): 창 안 배너 + `최신 내용 불러오기`, 요청 참조', async () => {
    const u = user();
    const server = createFakeQuotationServer({ role: 'manager' });
    server.failNext({ match: /actions\/approve/, status: 409, code: 'INVALID_STATE_TRANSITION', nextAction: 'RELOAD' });
    setup('q-1', 'manager', { server });
    await ready('승인');
    await u.click(btn('승인'));
    const d = await dlg(/견적을 승인합니다/);
    await u.click(within(d).getByRole('button', { name: '승인' }));
    const banner = await within(d).findByRole('alert');
    expect(banner.textContent).toContain('다른 변경으로 상태가 바뀌어 이 작업을 할 수 없습니다.');
    expect(banner.textContent).toContain('요청 참조');
    expect(statusOf()).toBe('PENDING_APPROVAL');
  });

  it('사유 누락 422 REASON_REQUIRED는 사유 칸 아래, 500은 창 유지 + 안내', async () => {
    const u = user();
    const server = createFakeQuotationServer({ role: 'manager' });
    server.failNext({ match: /actions\/reject/, status: 422, code: 'VALIDATION_ERROR', errors: [{ field: 'reason', code: 'REASON_REQUIRED' }] });
    server.failNext({ match: /actions\/reject/, status: 500 });
    setup('q-1', 'manager', { server });
    await ready('반려');
    await u.click(btn('반려'));
    const d = await dlg(/견적을 반려합니다/);
    await u.type(within(d).getByLabelText('반려 사유'), '사유');
    await u.click(within(d).getByRole('button', { name: '반려' }));
    await waitFor(() => expect(d.querySelector('[data-field-error]')).toBeTruthy());
    await u.click(within(d).getByRole('button', { name: '반려' }));
    const banner = await within(d).findByRole('alert');
    expect(banner.textContent).toContain('요청을 처리하지 못했습니다.');
    expect(statusOf()).toBe('PENDING_APPROVAL');
  });
});

describe('개정·상태 이력', () => {
  it('개정 항목: `개정 n (n일 전)` · 작성자 · 상태 칩, 번호 내림차순, 상태 이력 펼치기(사유 포함)', async () => {
    const u = user();
    setup('q-1', 'manager');
    await ready('승인');
    const items = [...document.querySelectorAll('[data-revision]')].map((li) => li.getAttribute('data-revision'));
    expect(items).toEqual(['2', '1']);
    const r1 = document.querySelector('[data-revision="1"]') as HTMLElement;
    expect(r1.textContent).toContain('개정 1 (9일 전)');
    expect(r1.textContent).toContain('반려됨');
    const toggle = within(r1).getByRole('button', { name: '상태 이력 펼치기' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await u.click(toggle);
    await waitFor(() => expect(r1.textContent).toContain('단가 근거가 부족합니다.'));
    expect(within(r1).getByRole('button', { name: '상태 이력 접기' }).getAttribute('aria-expanded')).toBe('true');
    const rows = [...r1.querySelectorAll('[data-slot="status-history"] tbody tr')].map((tr) => tr.textContent);
    expect(rows[0]).toContain('— → 작성중');
    expect(rows[2]).toContain('승인대기 → 반려됨');
    expect(rows[2]).toContain('한도윤');
    await u.click(within(r1).getByRole('button', { name: '상태 이력 접기' }));
    expect(r1.querySelector('table')).toBeNull();
  });

  it('개정이 하나뿐이면 `이전 개정이 없습니다.`', async () => {
    setup('q-3', 'rep');
    await ready('▶ 승인 요청');
    expect(document.querySelector('[data-slot="no-previous"]')?.textContent).toBe('이전 개정이 없습니다.');
  });

  it('만료: 서버 effectiveStatus(만료됨) 칩 + 펼치면 만료 효력 시각', async () => {
    const u = user();
    setup('q-8', 'rep');
    await ready('개정 작성');
    const r = document.querySelector('[data-revision="1"]') as HTMLElement;
    expect(r.textContent).toContain('만료됨');
    await u.click(within(r).getByRole('button', { name: '상태 이력 펼치기' }));
    await waitFor(() => expect(r.querySelector('[data-slot="expired-record"]')?.textContent).toContain('유효기간 만료 2026-11-25'));
  });
});
