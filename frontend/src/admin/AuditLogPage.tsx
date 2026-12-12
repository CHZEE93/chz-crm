/**
 * Audit Log (V9-FE, screen-spec §9.6) — 전체 폭 읽기 전용 표. `/admin/audit-log`, 영역 이름 `audit-list`.
 * 열: 시각 · 행위자 · 대상 · 변경 요약 · 사유 · 요청 참조(복사). 필터: 기간 · 행위자 · 대상 종류 — 조건은 URL이 원천이다.
 * 커서 방식: `더 보기`가 다음 묶음을 이어 붙인다(건수·마지막 페이지 개념 없음). 수정·삭제 화면은 없다.
 * 민감 증빙 본문·연락처는 보이지 않는다(서버 `***` + 화면 이중 차단 — audit.ts). 대상 링크는 그 화면을 볼 권한이 있을 때만.
 */
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { useApi } from '../customer/api';
import { DropFilter, FilterBar, ListHead, RefreshButton } from '../list/ListParts';
import { EmptyContent, ErrorContent, LiveAnnouncer, LoadingRow, NoResultsContent } from '../ui/states';
import { AUDIT_RESOURCE, EMPTY_FILTERS, actionLabel, ENTITY_FILTER_OPTIONS, entityLabel, entityLink, fetchAuditPage, summarizeChanges, type AuditEntry, type AuditFilters } from './audit';
import { DASH, formatInstant } from './format';
import { useRoleChoices } from './UserForm';
import { USER_RESOURCE } from './users';

const KEYS: Record<keyof AuditFilters, string> = { from: 'from', to: 'to', actor: 'actor', entityType: 'type' };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9._-]{1,64}$/;

function readFilters(sp: URLSearchParams): AuditFilters {
  const get = (k: keyof AuditFilters, re: RegExp) => {
    const v = sp.get(KEYS[k]) ?? '';
    return re.test(v) ? v : '';
  };
  return { from: get('from', DAY), to: get('to', DAY), actor: get('actor', ID), entityType: get('entityType', ID) };
}

function RequestRef({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="c-ref">
      <code className="c-ref-code">{value}</code>{' '}
      <button className="p-link" type="button" aria-label={`요청 참조 복사: ${value}`} onClick={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true))}>
        {copied ? '복사됨' : '복사'}
      </button>
    </span>
  );
}

export function AuditLogPage() {
  const api = useApi();
  const user = useCurrentUser();
  const timezone = useCompanySettings()?.timezone;
  const [sp, setSp] = useSearchParams();
  const filters = readFilters(sp);
  const filtered = Object.values(filters).some(Boolean);

  const set = (patch: Partial<AuditFilters>) =>
    setSp(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch) as [keyof AuditFilters, string][]) {
          if (v) next.set(KEYS[k], v);
          else next.delete(KEYS[k]);
        }
        return next;
      },
      { preventScrollReset: true },
    );

  const q = useInfiniteQuery({
    queryKey: [AUDIT_RESOURCE, filters, timezone ?? null],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => fetchAuditPage(api, filters, timezone, pageParam, signal),
    getNextPageParam: (last) => last.data.nextCursor ?? undefined,
  });

  // 행위자 선택지: 사용자 조회(권한이 없으면 실패 — 그때는 이 필터만 숨긴다)
  const users = useQuery({
    queryKey: [USER_RESOURCE, 'audit-actors'],
    queryFn: ({ signal }) => api.get<{ items: { id: string; displayName: string }[] }>(`/${USER_RESOURCE}`, { signal, query: { pageSize: 200, sort: 'displayName' } }),
    retry: false,
  });
  const actorOptions = [{ value: '', label: '전체' }, ...(users.data?.data.items ?? []).map((u) => ({ value: u.id, label: u.displayName }))];

  const roleNames = Object.fromEntries((useRoleChoices(api).data ?? []).map((r) => [r.code, r.name]));
  const rows: AuditEntry[] = q.data?.pages.flatMap((p) => p.data.items) ?? [];
  const loading = q.isPending;
  const kind = q.isError && !q.isFetching ? 'error' : loading ? 'loading' : rows.length === 0 ? (filtered ? 'no-results' : 'empty') : undefined;

  return (
    <div className="c-page c-fill">
      <section className="p-card c-gridcard" aria-labelledby="pgTitle">
        <ListHead title="Audit Log" titleId="pgTitle" busy={q.isFetching && !loading} />
        <FilterBar>
          <label className="c-sub">
            시작일{' '}
            <input className="p-input" type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => set({ from: e.target.value })} data-filter="from" />
          </label>
          <label className="c-sub">
            종료일{' '}
            <input className="p-input" type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => set({ to: e.target.value })} data-filter="to" />
          </label>
          {users.isSuccess && <DropFilter name="actor" label="행위자" options={actorOptions} value={filters.actor} onChange={(v) => set({ actor: v })} />}
          <DropFilter name="entityType" label="대상 종류" options={ENTITY_FILTER_OPTIONS} value={filters.entityType} onChange={(v) => set({ entityType: v })} />
          <span className="c-spacer" />
          <RefreshButton onRefresh={() => void q.refetch()} />
        </FilterBar>
        <div
          className="c-gridbody"
          data-state-region="audit-list"
          data-state={kind}
          aria-busy={loading || undefined}
          role={kind === 'error' ? 'alert' : kind ? 'status' : undefined}
        >
          {kind === 'error' ? (
            <div className="c-gridbody-pad">
              <ErrorContent error={q.error} title="감사 기록을 불러오지 못했습니다." onRetry={() => void q.refetch()} />
            </div>
          ) : kind === 'empty' ? (
            <EmptyContent title="감사 기록이 없습니다." />
          ) : kind === 'no-results' ? (
            <NoResultsContent title="조건에 맞는 기록이 없습니다." onReset={() => set({ ...EMPTY_FILTERS })} />
          ) : (
            <table className="p-table" aria-labelledby="pgTitle">
              <thead>
                <tr>
                  <th scope="col">시각</th>
                  <th scope="col">행위자</th>
                  <th scope="col">대상</th>
                  <th scope="col">변경 요약</th>
                  <th scope="col" className="c-hide-sm">
                    사유
                  </th>
                  <th scope="col" className="c-hide-sm">
                    요청 참조
                  </th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <LoadingRow colSpan={6} text="감사 기록을 불러오는 중입니다." />
                ) : (
                  rows.map((r) => {
                    const to = entityLink(user, r.entityType, r.entityId);
                    const s = summarizeChanges(r.changes, { roleNames });
                    const ref = r.requestRef ?? r.traceId;
                    return (
                      <tr key={r.id} data-row-id={r.id}>
                        <td>{formatInstant(r.occurredAt, timezone)}</td>
                        <td>{r.actor.name ?? (r.actorType === 'USER' ? DASH : r.actorType === 'SYSTEM' ? '시스템' : '연동')}</td>
                        <td>
                          {to ? (
                            <Link className="p-link" to={to}>
                              {entityLabel(r.entityType)}
                            </Link>
                          ) : (
                            entityLabel(r.entityType)
                          )}
                        </td>
                        <td data-slot="changes">
                          <span className="p-chip line">{actionLabel(r.action)}</span> {s.text}
                        </td>
                        <td className="c-hide-sm">{r.reason ?? DASH}</td>
                        <td className="c-hide-sm">{ref ? <RequestRef value={ref} /> : DASH}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>
        {q.hasNextPage && !kind && (
          <div className="c-pager" data-slot="more">
            <span className="c-spacer" />
            <button className="p-btn" type="button" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()} data-action="load-more">
              {q.isFetchingNextPage ? '불러오는 중…' : '더 보기'}
            </button>
          </div>
        )}
        <LiveAnnouncer text={loading ? '감사 기록을 불러오는 중입니다.' : `감사 기록 ${rows.length}건을 보고 있습니다.${q.hasNextPage ? ' 더 있습니다.' : ''}`} />
      </section>
    </div>
  );
}
