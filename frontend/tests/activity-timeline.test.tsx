// @vitest-environment jsdom
/**
 * V4-FE-a 활동 타임라인 — 정렬·날짜 묶음·유형 필터·더 보기·fromLead 표식·빈/오류 상태, 시각 보조 함수.
 * 응답은 계약(de45e33) 기준 가짜 응답 계층(고정 시각) — **실서버 대조 아님**.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ActivityTab } from '../src/activity/ActivityTab';
import { groupByDay, linksOf, summaryOf, titleOf } from '../src/activity/Timeline';
import { clockIn, dayKey, isoToLocalInput, localInputToIso, nextDay, relativeDay, stampIn } from '../src/activity/time';
import type { ActivityItem } from '../src/api/generated';
import { FIXED_NOW, dayHeads, feedGets, itemIds, lastFeedQuery, manyActivities, newServer, region, renderActivity, renderPiece, setupDom, timelineLoaded } from './helpers/activityEnv';

beforeEach(setupDom);
afterEach(() => cleanup());

const user = () => userEvent.setup({ delay: null });
const item = (x: Partial<ActivityItem> & Pick<ActivityItem, 'id' | 'occurredAt'>): ActivityItem => ({
  activityType: 'CALL',
  subject: null,
  body: null,
  durationMin: null,
  author: { id: 'u', name: '지은솔' },
  account: null,
  contact: null,
  lead: null,
  opportunity: null,
  fromLead: false,
  version: 1,
  createdAt: x.occurredAt,
  updatedAt: x.occurredAt,
  ...x,
});

describe('시각 보조(기업 시간대, 현재 시각 비의존)', () => {
  it('UTC → 기업 시간대 날짜·시각, 자정 경계에서 날짜가 넘어간다', () => {
    expect(dayKey('2026-11-30T15:30:00Z', 'Asia/Seoul')).toBe('2026-12-01');
    expect(dayKey('2026-11-30T14:30:00Z', 'Asia/Seoul')).toBe('2026-11-30');
    expect(clockIn('2026-11-30T05:30:00Z', 'Asia/Seoul')).toBe('14:30');
    expect(stampIn('2026-11-30T05:30:00Z', 'Asia/Seoul')).toBe('2026-11-30 14:30');
  });
  it('datetime-local ↔ ISO 왕복', () => {
    expect(localInputToIso('2026-12-01T14:00', 'Asia/Seoul')).toBe('2026-12-01T05:00:00.000Z');
    expect(localInputToIso('2026-12-01T14:00', 'UTC')).toBe('2026-12-01T14:00:00.000Z');
    expect(isoToLocalInput('2026-12-01T05:00:00.000Z', 'Asia/Seoul')).toBe('2026-12-01T14:00');
    expect(localInputToIso('', 'Asia/Seoul')).toBeNull();
    expect(nextDay('2026-12-31')).toBe('2027-01-01');
  });
  it('상대 표기는 날짜 두 개의 차(오늘·n일 전)', () => {
    expect(relativeDay('2026-12-01', '2026-12-01')).toBe('오늘');
    expect(relativeDay('2026-11-30', '2026-12-01')).toBe('1일 전');
    expect(relativeDay('2026-11-01', '2026-12-01')).toBe('30일 전');
  });
});

describe('항목 표시 보조', () => {
  it('제목 없는 메모는 본문 앞부분이 제목, 요약은 중복을 피한다', () => {
    const short = item({ id: '1', occurredAt: '2026-11-30T00:00:00Z', activityType: 'NOTE', body: '짧은 메모' });
    expect(titleOf(short)).toBe('짧은 메모');
    expect(summaryOf(short)).toBeNull();
    const long = item({ id: '2', occurredAt: '2026-11-30T00:00:00Z', activityType: 'NOTE', body: '가'.repeat(100) });
    expect(titleOf(long)).toHaveLength(61);
    expect(summaryOf(long)).toContain('가');
    const withSubject = item({ id: '3', occurredAt: '2026-11-30T00:00:00Z', subject: '제목', body: '본문\n둘째 줄' });
    expect(titleOf(withSubject)).toBe('제목');
    expect(summaryOf(withSubject)).toBe('본문 둘째 줄');
  });

  it('날짜 묶음은 서버 순서를 유지하고 기업 시간대로 가른다', () => {
    const groups = groupByDay(
      [item({ id: 'a', occurredAt: '2026-11-30T15:30:00Z' }), item({ id: 'b', occurredAt: '2026-11-30T14:30:00Z' }), item({ id: 'c', occurredAt: '2026-11-30T01:00:00Z' })],
      'Asia/Seoul',
    );
    expect(groups.map((g) => [g.day, g.items.map((i) => i.id)])).toEqual([
      ['2026-12-01', ['a']],
      ['2026-11-30', ['b', 'c']],
    ]);
  });

  it('연결 링크는 그 화면의 레코드 자신을 뺀다', () => {
    const a = item({ id: 'x', occurredAt: '2026-11-30T00:00:00Z', account: { id: 'a-1', accountNumber: 'A-1', name: '세림전자' }, opportunity: { id: 'op-1', name: '라인 증설', opportunityNumber: 'OP-1' } });
    expect(linksOf(a).map((l) => l.key)).toEqual(['account', 'opportunity']);
    expect(linksOf(a, { kind: 'opportunity', id: 'op-1' }).map((l) => l.key)).toEqual(['account']);
  });
});

describe('타임라인 — 영업기회 활동 탭(원본 Lead 활동 포함)', () => {
  async function open() {
    const env = renderActivity('/opportunities/op-0412?tab=activity', { base: 'opportunity' });
    await timelineLoaded();
    return env;
  }

  it('최신순 + 날짜 묶음 머리, 동률 없이 안정 정렬', async () => {
    await open();
    expect(itemIds()).toEqual(['ac-01', 'ac-02', 'ac-03', 'ac-04']);
    expect(dayHeads()).toEqual(['2026-11-30', '2026-11-26']);
    const first = document.querySelector('[data-activity-id="ac-01"]')!;
    expect(first.textContent).toContain('미팅');
    expect(first.textContent).toContain('사양 협의 미팅');
    expect(first.textContent).toContain('지은솔');
    expect(first.querySelector('time')!.textContent).toBe('14:30');
  });

  it('유형은 글자로 보인다(모양은 장식) — 색만으로 구분하지 않는다', async () => {
    await open();
    const chip = document.querySelector('[data-activity-id="ac-02"] .c-act-type')!;
    expect(chip.textContent).toContain('통화');
    expect(chip.querySelector('[aria-hidden="true"]')).toBeTruthy();
  });

  it('원본 Lead의 활동(fromLead)에만 `Lead에서` 표식', async () => {
    const { server } = await open();
    expect(document.querySelector('[data-activity-id="ac-04"] [data-slot="from-lead"]')?.textContent).toBe('Lead에서');
    expect(document.querySelectorAll('[data-slot="from-lead"]')).toHaveLength(1);
    // 조회 키는 opportunityId
    expect(lastFeedQuery(server).get('opportunityId')).toBe('op-0412');
  });

  it('연결 링크: 영업기회 화면에서는 영업기회 자신을 빼고 고객사·담당자·Lead를 보인다', async () => {
    await open();
    const links = document.querySelector('[data-activity-id="ac-01"] [data-slot="links"]')!;
    expect(links.textContent).toContain('고객사');
    expect(links.textContent).toContain('세림전자');
    expect(links.textContent).toContain('김서연');
    expect(links.textContent).not.toContain('영업기회');
    expect(within(links as HTMLElement).getByRole('link', { name: '세림전자' }).getAttribute('href')).toBe('/accounts/a-0031');
    const leadLinks = document.querySelector('[data-activity-id="ac-04"] [data-slot="links"]')!;
    expect(within(leadLinks as HTMLElement).getByRole('link', { name: '대성기계(주)' }).getAttribute('href')).toBe('/leads/l-0231');
  });

  it('유형 필터: 메모만 → activityType=NOTE로 조회, 전체로 되돌리면 모두', async () => {
    const u = user();
    const { server } = await open();
    const seg = screen.getByRole('radiogroup', { name: '활동 유형' });
    expect(within(seg).getAllByRole('radio').map((r) => r.textContent)).toEqual(['전체', '통화', '이메일', '방문', '미팅', '메모']);
    await u.click(within(seg).getByRole('radio', { name: '메모' }));
    await waitFor(() => expect(itemIds()).toEqual(['ac-03']));
    expect(lastFeedQuery(server).getAll('activityType')).toEqual(['NOTE']);
    expect(lastFeedQuery(server).get('opportunityId')).toBe('op-0412');
    await u.click(within(seg).getByRole('radio', { name: '전체' }));
    await waitFor(() => expect(itemIds()).toHaveLength(4));
    expect(lastFeedQuery(server).has('activityType')).toBe(false);
  });

  it('필터 결과가 없으면 `조건에 맞는 활동이 없습니다.` + 초기화, 기록이 없을 때와 문구가 다르다', async () => {
    const u = user();
    await open();
    await u.click(within(screen.getByRole('radiogroup', { name: '활동 유형' })).getByRole('radio', { name: '이메일' }));
    await waitFor(() => expect(region()?.getAttribute('data-state')).toBe('no-results'));
    expect(region()!.textContent).toContain('조건에 맞는 활동이 없습니다.');
    await u.click(within(region()!).getByRole('button', { name: '필터 초기화' }));
    await waitFor(() => expect(itemIds()).toHaveLength(4));
  });
});

describe('타임라인 — 더 보기·빈 상태·오류', () => {
  const target = { kind: 'account' as const, id: 'a-0031', label: '세림전자' };

  it('cursor 더 보기: 20건 + 버튼 → 다음 쪽을 이어 붙이고 초점은 새 첫 항목, 마지막 쪽이면 버튼이 사라진다', async () => {
    const u = user();
    const { server } = renderPiece(<ActivityTab target={target} now={FIXED_NOW} />, { activities: manyActivities(25) });
    await timelineLoaded();
    expect(itemIds()).toHaveLength(20);
    expect(itemIds()[0]).toBe('m-025'); // 최신 먼저
    const more = screen.getByRole('button', { name: '더 보기' });
    await u.click(more);
    await waitFor(() => expect(itemIds()).toHaveLength(25));
    expect(feedGets(server)).toHaveLength(2);
    expect(feedGets(server)[1]!.query.get('cursor')).toBe('cur:20');
    expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull();
    await waitFor(() => expect((document.activeElement as HTMLElement).getAttribute('data-activity-open')).toBe(itemIds()[20]));
    expect(itemIds()[24]).toBe('m-001');
  });

  it('더 보기 버튼은 키보드로 누를 수 있다(Enter)', async () => {
    const u = user();
    renderPiece(<ActivityTab target={target} now={FIXED_NOW} />, { activities: manyActivities(25) });
    await timelineLoaded();
    screen.getByRole('button', { name: '더 보기' }).focus();
    await u.keyboard('{Enter}');
    await waitFor(() => expect(itemIds()).toHaveLength(25));
  });

  it('다음 쪽 조회 실패는 목록을 지키고 그 자리에 안내', async () => {
    const u = user();
    const { server } = renderPiece(<ActivityTab target={target} now={FIXED_NOW} />, { activities: manyActivities(25) });
    await timelineLoaded();
    server.failNext({ match: /^\/activities$/, status: 500 });
    await u.click(screen.getByRole('button', { name: '더 보기' }));
    await screen.findByText('다음 활동을 불러오지 못했습니다.');
    expect(itemIds()).toHaveLength(20);
    await u.click(screen.getByRole('button', { name: '더 보기' }));
    await waitFor(() => expect(itemIds()).toHaveLength(25));
  });

  it('기록이 없으면 `기록된 활동이 없습니다.`(영역 activity-timeline, data-state=empty)', async () => {
    renderPiece(<ActivityTab target={target} now={FIXED_NOW} />, { activities: [] });
    await timelineLoaded();
    expect(region()!.getAttribute('data-state')).toBe('empty');
    expect(region()!.textContent).toContain('기록된 활동이 없습니다.');
  });

  it('불러오는 중 → 오류(요청 참조) → 다시 시도', async () => {
    const u = user();
    const { server } = renderPiece(<ActivityTab target={target} now={FIXED_NOW} />);
    expect(region()!.getAttribute('data-state')).toBe('loading');
    await timelineLoaded();
    cleanup();
    const failing = newServer();
    failing.failNext({ match: /^\/activities$/, status: 500 });
    renderPiece(<ActivityTab target={target} now={FIXED_NOW} />, { server: failing });
    await waitFor(() => expect(region()!.getAttribute('data-state')).toBe('error'));
    expect(region()!.textContent).toContain('활동을 불러오지 못했습니다.');
    await u.click(within(region()!).getByRole('button', { name: '다시 시도' }));
    await timelineLoaded();
    expect(itemIds().length).toBeGreaterThan(0);
    void server;
  });
});
