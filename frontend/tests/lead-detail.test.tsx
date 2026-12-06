// @vitest-environment jsdom
/**
 * V2-FE Lead 상세 — 상태별 `availableActions`(없음·enabled:false·enabled:true), 단계 진행 바(확인 다이얼로그·건너뛰기/역행 불가·전환 단계),
 * 부적격(사유 필수·requiresNote)·재개·이관, 전환·부적격 읽기 전용, 권한별 버튼, 상태 영역, 412 충돌. 응답은 계약 기준 가짜 응답 계층(실서버 대조 아님).
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeLeadServer, type FakeLeadServer } from '../src/dev/lead/fakeLeadServer';
import { LEAD_READER, MANAGER, REP, asManager, header, leadLoaded, openMore, pathBar, posts, region, renderLead, setupDom, step } from './helpers/leadEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const btn = (root: HTMLElement, name: string | RegExp) => within(root).queryByRole('button', { name });
const status = (s: FakeLeadServer, id: string) => s.leads.find((l) => l.id === id)!.status;

/** 서버 응답의 `availableActions`에서 일부를 뺀다(권한 없는 행위는 목록에서 빠진다) */
function withoutActions(server: FakeLeadServer, ...names: string[]): FakeLeadServer {
  const inner = server.fetch;
  const wrapped = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await inner(input, init);
    if (!/\/leads\/[^/?]+$/.test(new URL(String(input), 'http://x').pathname) || (init?.method ?? 'GET') !== 'GET') return res;
    const body = (await res.json()) as { availableActions: { action: string }[] };
    body.availableActions = body.availableActions.filter((a) => !names.includes(a.action));
    return new Response(JSON.stringify(body), { status: res.status, headers: res.headers });
  }) as typeof fetch;
  return { ...server, fetch: wrapped } as FakeLeadServer;
}

describe('Lead 상세 — 헤더·개요', () => {
  it('헤더: 회사명·상태 칩·핵심 필드, 탭 개요·활동, 브레드크럼 Lead › 회사', async () => {
    renderLead('/leads/l-0233');
    await leadLoaded('한울테크');
    expect(within(header()).getByText('접촉중').className).toContain('p-st');
    const fields = document.querySelector('.c-fields')!.textContent!;
    expect(fields).toContain('정하늘');
    expect(fields).toContain('전시회');
    expect(fields).toContain('지은솔');
    expect(screen.getAllByRole('tab').map((t) => t.textContent!.trim())).toEqual(['개요', '활동']); // 활동 탭(V4-FE-a) — 건수는 relatedCounts.activities가 null이라 없다
    expect(screen.getByRole('navigation', { name: '위치' }).textContent).toContain('Lead');
    expect(document.querySelector('.c-rec-main')!.textContent).toContain('기본 정보');
  });

  it('없는 Lead·남의 Lead(영업 담당자)는 같은 `찾을 수 없습니다` 화면 + 목록으로', async () => {
    renderLead('/leads/l-nope');
    await waitFor(() => expect(region('lead-detail')!.textContent).toContain('찾을 수 없습니다.'));
    expect(screen.getByRole('link', { name: '목록으로' })).toBeTruthy();
    cleanup();
    renderLead('/leads/l-0236');
    await waitFor(() => expect(region('lead-detail')!.textContent).toContain('찾을 수 없습니다.'));
  });

  it('불러오는 중 → 영역 data-state=loading, 오류 → 다시 시도', async () => {
    const user = userEvent.setup({ delay: null });
    const server = createFakeLeadServer({ latencyMs: 40 });
    renderLead('/leads/l-0231', { server });
    expect(region('lead-detail')!.getAttribute('data-state')).toBe('loading');
    await leadLoaded('대성기계(주)');
    cleanup();
    const s2 = createFakeLeadServer();
    s2.failNext({ match: /GET \/leads\/l-0231$/, status: 500, times: 1 });
    renderLead('/leads/l-0231', { server: s2 });
    await waitFor(() => expect(region('lead-detail')!.getAttribute('data-state')).toBe('error'));
    await user.click(within(region('lead-detail')!).getByRole('button', { name: '다시 시도' }));
    await leadLoaded('대성기계(주)');
  });
});

describe('Lead 상세 — 신규: 액션과 진행 바', () => {
  it('헤더에 접촉 시작·적격 버튼은 없고, 주 버튼 `▶ 전환`은 비활성 + `적격 상태에서 전환할 수 있습니다.`', async () => {
    renderLead('/leads/l-0232');
    await leadLoaded('새빛산업');
    const h = header();
    expect(btn(h, '접촉 시작')).toBeNull();
    expect(btn(h, '적격 처리')).toBeNull();
    const convert = btn(h, '▶ 전환')!;
    expect(convert.className).toContain('primary');
    expect(convert.getAttribute('aria-disabled')).toBe('true');
    expect(convert.getAttribute('title')).toBe('적격 상태에서 전환할 수 있습니다.');
    expect(btn(h, '수정')).toBeTruthy();
  });

  it('진행 바: 신규 현재 · 접촉중 누를 수 있음 · 적격은 건너뛰기라 aria-disabled(LEAD_STEP_SKIPPED 문구) · 전환은 사유와 함께 비활성', async () => {
    renderLead('/leads/l-0232');
    await leadLoaded('새빛산업');
    expect(step('NEW').getAttribute('aria-current')).toBe('step');
    expect(step('NEW').textContent).toContain('현재');
    expect(step('CONTACTING').getAttribute('aria-disabled')).toBeNull();
    expect(step('QUALIFIED').getAttribute('aria-disabled')).toBe('true');
    expect(step('QUALIFIED').getAttribute('title')).toBe('접촉을 시작한 뒤에 적격 처리할 수 있습니다.');
    expect(step('QUALIFIED').getAttribute('aria-label')).toContain('접촉을 시작한 뒤에 적격 처리할 수 있습니다.');
    expect(step('CONVERTED').getAttribute('aria-disabled')).toBe('true');
    expect(step('CONVERTED').getAttribute('title')).toBe('적격 상태에서 전환할 수 있습니다.');
  });

  it('건너뛰기: 적격 단계를 눌러도 확인 창이 열리지 않고 요청도 없다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderLead('/leads/l-0232');
    await leadLoaded('새빛산업');
    await user.click(step('QUALIFIED'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(posts(server, /actions/)).toHaveLength(0);
    expect(status(server, 'l-0232')).toBe('NEW');
  });

  it("접촉중 단계 클릭 → 확인 `'접촉중' 단계로 이동합니다.` → 이동: POST start-contact(If-Match·멱등 키), 칩 접촉중, 토스트", async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderLead('/leads/l-0232');
    await leadLoaded('새빛산업');
    await user.click(step('CONTACTING'));
    const d = await screen.findByRole('dialog', { name: "'접촉중' 단계로 이동합니다." });
    expect(within(d).getByRole('button', { name: '취소' })).toBeTruthy();
    await user.click(within(d).getByRole('button', { name: '이동' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = posts(server, /\/leads\/l-0232\/actions\/start-contact$/)[0]!;
    expect(req.headers.get('If-Match')).toBe('"1"');
    expect(req.headers.get('Idempotency-Key')).toBeTruthy();
    expect(req.body).toBeUndefined();
    await waitFor(() => expect(within(header()).getByText('접촉중')).toBeTruthy());
    expect(await screen.findByText("새빛산업 Lead를 '접촉중' 단계로 옮겼습니다.")).toBeTruthy();
    expect(step('CONTACTING').getAttribute('aria-current')).toBe('step');
    expect(step('NEW').getAttribute('aria-disabled')).toBe('true'); // 이전 단계로는 돌아갈 수 없다
  });

  it('취소하면 요청 없이 닫히고 초점은 눌렀던 단계로 돌아간다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderLead('/leads/l-0232');
    await leadLoaded('새빛산업');
    await user.click(step('CONTACTING'));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /actions/)).toHaveLength(0);
    expect(document.activeElement).toBe(step('CONTACTING'));
  });

  it('`부적격 처리`는 진행 바 오른쪽 끝(위험 행위), 헤더에는 없다', async () => {
    renderLead('/leads/l-0232');
    await leadLoaded('새빛산업');
    expect(btn(pathBar(), '부적격 처리')!.className).toContain('danger');
    expect(btn(header(), '부적격 처리')).toBeNull();
  });
});

describe('Lead 상세 — 접촉중·적격', () => {
  it('접촉중: 적격 단계 클릭 → 확인 → POST qualify → 적격 칩, 이제 `▶ 전환` 활성', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderLead('/leads/l-0233');
    await leadLoaded('한울테크');
    expect(step('NEW').getAttribute('aria-disabled')).toBe('true');
    expect(step('NEW').className).toContain('c-done');
    await user.click(step('QUALIFIED'));
    await user.click(within(await screen.findByRole('dialog', { name: "'적격' 단계로 이동합니다." })).getByRole('button', { name: '이동' }));
    await waitFor(() => expect(posts(server, /\/actions\/qualify$/)).toHaveLength(1));
    await waitFor(() => expect(within(header()).getByText('적격')).toBeTruthy());
    expect(btn(header(), '▶ 전환')!.getAttribute('aria-disabled')).toBeNull();
  });

  it('적격: `▶ 전환`·전환 단계가 활성이고 누르면 전환 화면(모달)이 열린다. 이전 단계는 누를 수 없다', async () => {
    const user = userEvent.setup({ delay: null });
    renderLead('/leads/l-0231');
    await leadLoaded('대성기계(주)');
    expect(step('CONVERTED').getAttribute('aria-disabled')).toBeNull();
    expect(step('CONTACTING').getAttribute('aria-disabled')).toBe('true');
    await user.click(step('CONTACTING'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(btn(header(), '▶ 전환')!);
    expect(await screen.findByRole('dialog', { name: 'Lead를 고객으로 전환합니다.' })).toBeTruthy();
  });

  it('전환 단계를 눌러도 이동 확인 창이 아니라 전환 화면이 열린다(막대에서 바로 실행하지 않는다)', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderLead('/leads/l-0231');
    await leadLoaded('대성기계(주)');
    await user.click(step('CONVERTED'));
    expect(await screen.findByRole('dialog', { name: 'Lead를 고객으로 전환합니다.' })).toBeTruthy();
    expect(posts(server, /actions/)).toHaveLength(0);
  });

  it('진행 바 키보드: ← → Home End로 단계 사이를 옮긴다(로빙 초점)', async () => {
    const user = userEvent.setup({ delay: null });
    renderLead('/leads/l-0233');
    await leadLoaded('한울테크');
    step('CONTACTING').focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(step('QUALIFIED'));
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(step('CONVERTED'));
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(step('NEW'));
  });

  it('권한: start-contact가 목록에 없으면 접촉중 단계는 `권한이 없습니다.`로 비활성', async () => {
    const server = withoutActions(createFakeLeadServer(), 'start-contact', 'update');
    renderLead('/leads/l-0232', { server });
    await leadLoaded('새빛산업');
    expect(step('CONTACTING').getAttribute('aria-disabled')).toBe('true');
    expect(step('CONTACTING').getAttribute('title')).toBe('권한이 없습니다.');
    expect(btn(header(), '수정')).toBeNull(); // 권한 없는 행위는 그리지 않는다
  });

  it('409 상태가 먼저 바뀐 경우(412 포함): 확인 창이 닫히고 헤더 아래 오류 한 줄 + 최신 내용 불러오기', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderLead('/leads/l-0232');
    await leadLoaded('새빛산업');
    server.concurrentLeadEdit('l-0232', { companyName: '새빛산업(주)' });
    await user.click(step('CONTACTING'));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '이동' }));
    const line = await waitFor(() => {
      const el = region('lead-detail');
      expect(el!.getAttribute('role')).toBe('alert');
      return el!;
    });
    expect(line.textContent).toContain('다른 사용자가 먼저 수정했습니다.');
    await user.click(within(line).getByRole('button', { name: '최신 내용 불러오기' }));
    await leadLoaded('새빛산업(주)');
    expect(region('lead-detail')).toBeNull();
  });
});

describe('Lead 상세 — 부적격·재개', () => {
  it('사유가 비면 `부적격 처리` 비활성 + 사유 한 줄, 사유(코드값 id)만 보내면 비고 없이 POST', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderLead('/leads/l-0233');
    await leadLoaded('한울테크');
    await user.click(btn(pathBar(), '부적격 처리')!);
    const d = await screen.findByRole('dialog', { name: "'한울테크' Lead를 부적격 처리합니다." });
    const submit = within(d).getByRole('button', { name: '부적격 처리' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(d.textContent).toContain('필수 항목(사유)을 입력해주세요.');
    await user.selectOptions(await within(d).findByLabelText('사유'), '예산 없음');
    expect(submit.disabled).toBe(false);
    await user.click(submit);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = posts(server, /\/actions\/disqualify$/)[0]!;
    expect(req.body).toEqual({ reasonCode: 'd1' });
    expect(req.headers.get('If-Match')).toBe('"1"');
    expect(req.headers.get('Idempotency-Key')).toBeTruthy();
    await waitFor(() => expect(within(header()).getByText('부적격')).toBeTruthy());
    expect(await screen.findByText('한울테크 Lead를 부적격 처리했습니다.')).toBeTruthy();
  });

  it('requiresNote 사유(기타)를 고르면 비고가 필수가 되고, 비고를 적으면 본문에 담긴다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderLead('/leads/l-0233');
    await leadLoaded('한울테크');
    await user.click(btn(pathBar(), '부적격 처리')!);
    const d = await screen.findByRole('dialog');
    const submit = within(d).getByRole('button', { name: '부적격 처리' }) as HTMLButtonElement;
    await user.selectOptions(await within(d).findByLabelText('사유'), '기타');
    expect(submit.disabled).toBe(true);
    expect(d.textContent).toContain('필수 항목(비고)을 입력해주세요.');
    expect(d.textContent).toContain('이 사유는 비고를 함께 적어야 합니다.');
    await user.click(within(d).getByLabelText('비고'));
    await user.paste('경쟁사와 계약 완료');
    expect(submit.disabled).toBe(false);
    await user.click(submit);
    await waitFor(() => expect(posts(server, /disqualify$/)).toHaveLength(1));
    expect(posts(server, /disqualify$/)[0]!.body).toEqual({ reasonCode: 'd3', note: '경쟁사와 계약 완료' });
    await waitFor(() => expect(status(server, 'l-0233')).toBe('DISQUALIFIED'));
  });

  it('다른 사유로 바꾸면 비고는 다시 선택이 된다', async () => {
    const user = userEvent.setup({ delay: null });
    renderLead('/leads/l-0233');
    await leadLoaded('한울테크');
    await user.click(btn(pathBar(), '부적격 처리')!);
    const d = await screen.findByRole('dialog');
    const reason = await within(d).findByLabelText('사유');
    await user.selectOptions(reason, '기타');
    expect((within(d).getByRole('button', { name: '부적격 처리' }) as HTMLButtonElement).disabled).toBe(true);
    await user.selectOptions(reason, '필요 없음');
    expect((within(d).getByRole('button', { name: '부적격 처리' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('부적격 Lead: 읽기 전용(수정·진행·전환·이관 없음), 사유·비고 표시, 영업 담당자에게 재개 없음', async () => {
    renderLead('/leads/l-0234');
    await leadLoaded('남산정밀');
    expect(within(header()).getByText('부적격').className).toContain('p-chip');
    const info = document.querySelector('[data-slot="disqualified-info"]')!;
    expect(info.textContent).toContain('예산 없음');
    expect(info.textContent).toContain('올해 예산 소진');
    expect(header().querySelector('.p-btn.primary')).toBeNull();
    for (const name of ['수정', '▶ 전환', '재개', '부적격 처리', '더보기']) expect(btn(header(), name) ?? btn(pathBar(), name)).toBeNull();
    expect(pathBar().querySelector('[data-closed="LOST"]')!.textContent).toContain('부적격');
    expect(pathBar().querySelector('[data-stage-id="NEW"]')!.className).not.toContain('c-done'); // 어디까지 갔는지 모르므로 ✓를 두지 않는다
  });

  it('영업 관리자에게는 헤더에 `재개`: 사유* 필수 → POST reopen {reason} → 접촉중', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderLead('/leads/l-0234', asManager());
    await leadLoaded('남산정밀');
    await user.click(btn(header(), '재개')!);
    const d = await screen.findByRole('dialog', { name: "'남산정밀' Lead를 재개합니다." });
    const submit = within(d).getByRole('button', { name: '재개' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(d.textContent).toContain('필수 항목(재개 사유)을 입력해주세요.');
    await user.click(within(d).getByLabelText('재개 사유'));
    await user.paste('고객이 다시 문의함');
    await user.click(submit);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(server, /\/actions\/reopen$/)[0]!.body).toEqual({ reason: '고객이 다시 문의함' });
    expect(status(server, 'l-0234')).toBe('CONTACTING');
    await waitFor(() => expect(within(header()).getByText('접촉중')).toBeTruthy());
    expect(await screen.findByText('남산정밀 Lead를 재개했습니다.')).toBeTruthy();
    expect(document.querySelector('[data-slot="disqualified-info"]')).toBeNull();
  });
});

describe('Lead 상세 — 재개 서버 오류', () => {
  it('재개: 서버 422 REASON_REQUIRED(reason)는 재개 사유 칸 아래 필드 오류로, 창은 열려 있고 입력이 남는다', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderLead('/leads/l-0234', asManager());
    await leadLoaded('남산정밀');
    await user.click(btn(header(), '재개')!);
    const d = await screen.findByRole('dialog', { name: "'남산정밀' Lead를 재개합니다." });
    await user.click(within(d).getByLabelText('재개 사유'));
    await user.paste('고객이 다시 문의함');
    server.failNext({ match: /POST \/leads\/l-0234\/actions\/reopen$/, status: 422, errors: [{ field: 'reason', code: 'REASON_REQUIRED' }] });
    await user.click(within(d).getByRole('button', { name: '재개' }));
    await waitFor(() => expect(d.querySelector('[data-field-error]')).toBeTruthy());
    expect(within(d).getByLabelText('재개 사유').getAttribute('aria-invalid')).toBe('true');
    expect((within(d).getByLabelText('재개 사유') as HTMLTextAreaElement).value).toBe('고객이 다시 문의함');
    expect(screen.getByRole('dialog', { name: "'남산정밀' Lead를 재개합니다." })).toBeTruthy();
  });
});

describe('Lead 상세 — 이관·권한', () => {
  it('`소유자 이관`은 영업 관리자에게만 보인다(영업 담당자의 `⋯`에는 없고, 남은 행위가 없으면 `⋯` 자체가 없다)', async () => {
    const user = userEvent.setup({ delay: null });
    renderLead('/leads/l-0233');
    await leadLoaded('한울테크');
    expect(btn(header(), '더보기')).toBeNull();
    cleanup();
    renderLead('/leads/l-0233', asManager());
    await leadLoaded('한울테크');
    expect(within(await openMore(user)).getByRole('menuitem', { name: '소유자 이관' })).toBeTruthy();
  });

  it('이관: 새 소유자* 선택 → POST transfer {ownerUserId}(If-Match) → 소유자 갱신·토스트', async () => {
    const user = userEvent.setup({ delay: null });
    const { server } = renderLead('/leads/l-0233', asManager());
    await leadLoaded('한울테크');
    await openMore(user);
    await user.click(screen.getByRole('menuitem', { name: '소유자 이관' }));
    const d = await screen.findByRole('dialog', { name: "'한울테크' Lead의 소유자를 이관합니다." });
    expect(d.textContent).toContain('현재 소유자: 지은솔');
    const submit = within(d).getByRole('button', { name: '이관' }) as HTMLButtonElement;
    const sel = (await within(d).findByLabelText('새 소유자')) as HTMLSelectElement;
    expect([...sel.options].some((o) => o.text.startsWith('지은솔'))).toBe(false); // 현재 소유자는 선택지에서 뺀다
    expect(submit.disabled).toBe(true);
    await user.selectOptions(sel, '한민재 · 영업 담당자');
    await user.click(submit);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const req = posts(server, /\/leads\/l-0233\/actions\/transfer$/)[0]!;
    expect(req.body).toEqual({ ownerUserId: 'u-minjae' });
    expect(req.headers.get('If-Match')).toBe('"1"');
    expect(await screen.findByText('한울테크의 소유자를 한민재(으)로 이관했습니다.')).toBeTruthy();
    await waitFor(() => expect(document.querySelector('.c-fields')!.textContent).toContain('한민재'));
  });

  it('조회만 있는 사용자(응답에 행위 없음): 액션 버튼이 없고 진행 바 단계는 모두 비활성', async () => {
    const server = withoutActions(createFakeLeadServer(), 'update', 'start-contact', 'qualify', 'disqualify', 'convert');
    renderLead('/leads/l-0233', { server, user: LEAD_READER });
    await leadLoaded('한울테크');
    expect(header().querySelector('.p-btn')).toBeNull();
    expect(pathBar().querySelectorAll('button[aria-disabled="true"]').length).toBeGreaterThanOrEqual(3);
    expect(btn(pathBar(), '부적격 처리')).toBeNull();
  });
});

describe('Lead 상세 — 전환·수정 모달의 초점', () => {
  it('수정 모달을 닫으면(Esc) 초점이 `수정` 버튼으로 돌아간다', async () => {
    const user = userEvent.setup({ delay: null });
    renderLead('/leads/l-0233');
    await leadLoaded('한울테크');
    const edit = btn(header(), '수정')!;
    await user.click(edit);
    await screen.findByRole('dialog', { name: 'Lead를 수정합니다.' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(edit);
  });

  it('MANAGER·REP 사용자 객체는 서로 다른 id를 가진다(시험 환경 확인)', () => {
    expect(MANAGER.id).not.toBe(REP.id);
  });
});
