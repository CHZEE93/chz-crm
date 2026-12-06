/**
 * 활동 타임라인 (screen-spec §5 활동, V4-FE-a) — 고객사·담당자·Lead·영업기회 상세의 `활동` 탭과 `/activities` 화면이 **같은 컴포넌트**를 쓴다.
 *
 *   정렬   최신순(발생 시각 내림차순, 동률은 서버가 ID 순) · 날짜 묶음 머리(`2026-11-30 · 3일 전`, 기업 시간대)
 *   항목   유형(글자 + 모양, 색만으로 구분하지 않는다) · 제목(누르면 상세 보기) · 본문 요약 · 작성자 · 시각 · 연결 대상 링크(그 화면의 레코드 자신은 뺀다)
 *          원본 Lead의 활동(`fromLead`)은 `Lead에서` 칩 [DE B2]
 *   필터   유형 세그먼트 `전체 | 통화 | 이메일 | 방문 | 미팅 | 메모`(`activityType`). 연결 대상·작성자·기간·검색은 호출부가 `query`로 준다
 *   더 보기 버튼으로 cursor 다음 쪽을 이어 붙인다(무한 스크롤 아님). 누른 뒤 초점은 새로 붙은 첫 항목으로
 * 상태 영역: `activity-timeline` — 불러오는 중·오류·없음(`기록된 활동이 없습니다.`)·검색 결과 없음(필터가 걸렸을 때)
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { PERM, canAny } from '../auth/user';
import { accountPath, contactPath } from '../customer/api';
import { leadPath } from '../lead/api';
import { opportunityPath } from '../opportunity/api';
import { SegmentFilter } from '../list/ListParts';
import { EmptyContent, ErrorContent, LiveAnnouncer, LoadingBox, NoResultsContent, stateAttrs } from '../ui/states';
import { TYPE_GLYPH, TYPE_LABEL, ACTIVITY_TYPES, useActivityFeed, useApi, type ActivityItem, type ActivityQuery, type ActivityType, type LinkKind } from './api';
import { clockIn, dayKey, relativeDay } from './time';

export const TIMELINE_REGION = 'activity-timeline';

export const TIMELINE_TEXT = {
  loading: '활동을 불러오는 중입니다.',
  empty: '기록된 활동이 없습니다.',
  emptyHint: '활동 기록으로 통화·방문·미팅·메모를 남겨보세요.',
  noResults: '조건에 맞는 활동이 없습니다.',
  error: '활동을 불러오지 못했습니다.',
  more: '더 보기',
  moreBusy: '불러오는 중…',
  moreError: '다음 활동을 불러오지 못했습니다.',
  fromLead: 'Lead에서',
} as const;

/** 유형 필터 선택지(`''` = 전체) */
export const TYPE_FILTER_OPTIONS = [{ value: '', label: '전체' }, ...ACTIVITY_TYPES.map((v) => ({ value: v, label: TYPE_LABEL[v] }))];

const SUMMARY_MAX = 140;
const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);

/** 항목 제목 — 제목이 없는 메모는 본문 앞부분 */
export function titleOf(a: Pick<ActivityItem, 'subject' | 'body' | 'activityType'>): string {
  const subject = a.subject?.trim();
  if (subject) return subject;
  const body = collapse(a.body ?? '');
  return body ? cut(body, 60) : TYPE_LABEL[a.activityType];
}

/** 본문 요약 — 제목이 본문에서 따온 것이면 중복이라 생략 */
export function summaryOf(a: Pick<ActivityItem, 'subject' | 'body'>): string | null {
  const body = collapse(a.body ?? '');
  if (!body) return null;
  if (!a.subject?.trim()) return body.length > 60 ? cut(body, SUMMARY_MAX) : null;
  return cut(body, SUMMARY_MAX);
}

export interface DayGroup {
  day: string;
  items: ActivityItem[];
}

/** 발생 날짜(기업 시간대)별 묶음. 서버 순서를 그대로 유지한다 */
export function groupByDay(items: readonly ActivityItem[], timezone?: string): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const a of items) {
    const day = dayKey(a.occurredAt, timezone) ?? a.occurredAt;
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(a);
    else groups.push({ day, items: [a] });
  }
  return groups;
}

export interface ActivityTimelineProps {
  /** 조회 조건(연결 키·작성자·기간·검색). 유형은 이 컴포넌트의 세그먼트가 더한다 */
  query?: Omit<ActivityQuery, 'type'>;
  /** 이 화면의 레코드 — 연결 링크에서 자신은 뺀다 */
  context?: { kind: LinkKind; id: string };
  /** 항목 제목 클릭 = 상세 보기 */
  onOpen: (a: ActivityItem, el: HTMLElement) => void;
  /** 검색 조건이 걸려 있는지(없음 문구를 갈라 준다) */
  filtered?: boolean;
  /** 이 화면에서 활동을 기록할 수 있는지 — 참일 때만 빈 상태에 `남겨보세요` 권유를 보인다(기록할 수 없는데 권하지 않는다). 사유는 버튼 옆에 이미 보인다 */
  canLog?: boolean;
  /** 필터 초기화(`검색 결과 없음`의 링크) */
  onReset?: () => void;
  /** 유형 세그먼트 앞에 둘 요소(주 버튼 등은 호출부가 따로) */
  toolbar?: React.ReactNode;
  /** 지금 시각(`n일 전`) — 테스트·점검이 고정한다 */
  now?: Date;
  /** 영역 접근 이름 */
  label?: string;
  /** 유형 값을 바깥에서 쥘 때(URL 등) */
  type?: ActivityType | '';
  onTypeChange?: (t: ActivityType | '') => void;
}

export function ActivityTimeline({ query, context, onOpen, filtered, canLog, onReset, toolbar, now, label = '활동 타임라인', type: typeProp, onTypeChange }: ActivityTimelineProps) {
  const api = useApi();
  const tz = useCompanySettings()?.timezone;
  const [typeState, setTypeState] = useState<ActivityType | ''>('');
  const type = typeProp ?? typeState;
  const setType = (t: string) => (onTypeChange ?? setTypeState)(t as ActivityType | '');
  const q = useActivityFeed(api, { ...query, type });
  const items = useMemo(() => q.data?.pages.flatMap((p) => p.data.items) ?? [], [q.data]);
  const groups = useMemo(() => groupByDay(items, tz), [items, tz]);
  const today = dayKey((now ?? new Date()).toISOString(), tz) ?? '';
  const listRef = useRef<HTMLDivElement>(null);
  const [announce, setAnnounce] = useState('');
  const beforeMore = useRef<number | null>(null);

  const hasFilter = !!type || !!filtered;
  const kind = q.isPending ? 'loading' : q.isError && !q.data ? 'error' : items.length === 0 ? (hasFilter ? 'no-results' : 'empty') : undefined;

  // `더 보기` 뒤: 새로 붙은 첫 항목으로 초점(누른 버튼은 마지막 쪽이면 사라진다) + 알림
  useEffect(() => {
    if (beforeMore.current === null || q.isFetchingNextPage) return;
    const from = beforeMore.current;
    beforeMore.current = null;
    if (q.isFetchNextPageError || items.length <= from) return;
    setAnnounce(`활동 ${items.length - from}건을 더 불러왔습니다.`);
    listRef.current?.querySelectorAll<HTMLElement>('[data-activity-open]')[from]?.focus();
  }, [q.isFetchingNextPage, q.isFetchNextPageError, items.length]);

  const more = () => {
    beforeMore.current = items.length;
    void q.fetchNextPage();
  };

  return (
    <div className="c-act" data-slot="activity-timeline" role="region" aria-label={label}>
      <div className="c-act-bar">
        <SegmentFilter name="activityType" label="활동 유형" options={TYPE_FILTER_OPTIONS} value={type} onChange={setType} />
        {toolbar}
      </div>
      <div ref={listRef} {...stateAttrs(kind, TIMELINE_REGION)} className="c-act-body" aria-busy={q.isPending || undefined}>
        {kind === 'loading' ? (
          <LoadingBox text={TIMELINE_TEXT.loading} />
        ) : kind === 'error' ? (
          <ErrorContent error={q.error} title={TIMELINE_TEXT.error} onRetry={() => void q.refetch()} />
        ) : kind === 'empty' ? (
          <EmptyContent title={TIMELINE_TEXT.empty} hint={canLog ? TIMELINE_TEXT.emptyHint : undefined} icon={false} />
        ) : kind === 'no-results' ? (
          <NoResultsContent title={TIMELINE_TEXT.noResults} onReset={onReset ?? (() => setType(''))} />
        ) : (
          <>
            {groups.map((g) => (
              <section key={g.day} className="c-act-day" aria-label={g.day} data-day={g.day}>
                <h3 className="c-act-dayh">
                  <time dateTime={g.day}>{g.day}</time>
                  {today && /^\d{4}-/.test(g.day) && <small>{relativeDay(g.day, today)}</small>}
                </h3>
                <ul className="c-tl c-act-list">
                  {g.items.map((a) => (
                    <ActivityRow key={a.id} a={a} tz={tz} context={context} onOpen={onOpen} />
                  ))}
                </ul>
              </section>
            ))}
            {q.hasNextPage && (
              <div className="c-act-more">
                <button className="p-btn" type="button" onClick={more} disabled={q.isFetchingNextPage} data-action="more-activities">
                  {q.isFetchingNextPage ? TIMELINE_TEXT.moreBusy : TIMELINE_TEXT.more}
                </button>
                {q.isFetchNextPageError && (
                  <span className="p-hint err" role="alert">
                    {TIMELINE_TEXT.moreError}
                  </span>
                )}
              </div>
            )}
          </>
        )}
      </div>
      <LiveAnnouncer text={announce} />
    </div>
  );
}

function ActivityRow({ a, tz, context, onOpen }: { a: ActivityItem; tz?: string; context?: { kind: LinkKind; id: string }; onOpen: ActivityTimelineProps['onOpen'] }) {
  const user = useCurrentUser();
  const links = linksOf(a, context).filter((l) => canAny(user, [l.perm]));
  const summary = summaryOf(a);
  return (
    <li data-activity-id={a.id} data-type={a.activityType} data-from-lead={a.fromLead || undefined}>
      <time dateTime={a.occurredAt}>{clockIn(a.occurredAt, tz)}</time>
      <div className="c-tl-h">
        <span className="p-chip line c-act-type" data-type={a.activityType}>
          <span aria-hidden="true">{TYPE_GLYPH[a.activityType]}</span> {TYPE_LABEL[a.activityType]}
        </span>
        {a.fromLead && <span className="p-chip gray" data-slot="from-lead">{TIMELINE_TEXT.fromLead}</span>}
        <button className="c-act-title" type="button" onClick={(e) => onOpen(a, e.currentTarget)} data-activity-open={a.id} data-focus-key={`activity-${a.id}`}>
          {titleOf(a)}
        </button>
        <span className="p-hint" data-slot="author">
          {a.author.name ?? '—'}
        </span>
      </div>
      {summary && <p className="c-act-sum">{summary}</p>}
      {links.length > 0 && (
        <p className="c-act-links p-hint" data-slot="links">
          {links.map((l, i) => (
            <span key={l.key}>
              {i > 0 && ' · '}
              {l.noun} <Link className="p-link" to={l.to}>{l.text}</Link>
            </span>
          ))}
        </p>
      )}
    </li>
  );
}

interface LinkOf {
  key: string;
  noun: string;
  text: string;
  to: string;
  perm: string;
}

/** 항목의 연결 대상 링크(그 화면의 레코드 자신은 뺀다). 보는 권한이 없는 대상은 호출부가 거른다 */
export function linksOf(a: ActivityItem, context?: { kind: LinkKind; id: string }): LinkOf[] {
  const out: LinkOf[] = [];
  const skip = (kind: LinkKind, id: string) => context?.kind === kind && context.id === id;
  if (a.account && !skip('account', a.account.id)) out.push({ key: 'account', noun: '고객사', text: a.account.name, to: accountPath(a.account.id), perm: PERM.accountRead });
  if (a.contact && !skip('contact', a.contact.id)) out.push({ key: 'contact', noun: '담당자', text: a.contact.name, to: contactPath(a.contact.id), perm: PERM.contactRead });
  if (a.lead && !skip('lead', a.lead.id)) out.push({ key: 'lead', noun: 'Lead', text: a.lead.companyName, to: leadPath(a.lead.id), perm: PERM.leadRead });
  if (a.opportunity && !skip('opportunity', a.opportunity.id)) out.push({ key: 'opportunity', noun: '영업기회', text: a.opportunity.name, to: opportunityPath(a.opportunity.id), perm: PERM.opportunityRead });
  return out;
}
