/**
 * Lead 목록 `소유자 ⌄`·`출처 ⌄` 필터 (screen-spec §3, V2-FE) — 조회 계층(구성원·코드값)으로 채우고 조건은 URL에 둔다
 * (`?owner=<구성원 id>`, `?source=<코드값 id>`). `분류 ⌄`(ClassificationFilter)와 같은 처리:
 *
 *   불러오는 중  비활성 버튼
 *   오류         `<이름> 불러오기 실패 · 다시 시도` 버튼(목록·다른 필터는 그대로) — 상태 영역 `owner-filter`·`source-filter`
 *   성공         `전체` + 선택지. URL에 목록에 없는 값이 있으면 `알 수 없는 …`으로 남겨 걸린 조건이 보이게 한다
 * 영업 담당자는 서버가 자기 소유만 돌려주므로 소유자 필터가 의미 없지만, 같은 화면을 쓰려고 그대로 둔다(내 이름에 `(나)`).
 */
import type { UseQueryResult } from '@tanstack/react-query';
import { useCurrentUser } from '../auth/UserContext';
import { DropFilter } from '../list/ListParts';
import { memberLabel, useAssignableMembers, useCodeValues } from '../lookups';
import { stateAttrs } from '../ui/states';
import { LEAD_SOURCE, useApi } from './api';

function Frame({
  query,
  region,
  label,
  build,
  value,
  onChange,
  name,
}: {
  query: UseQueryResult<unknown>;
  region: string;
  label: string;
  build: () => { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
  name: string;
}) {
  if (query.isError) {
    return (
      <span {...stateAttrs('error', region)} data-filter={name}>
        <button className="p-btn" type="button" onClick={() => void query.refetch()} disabled={query.isFetching} data-action={`${name}-retry`} title={`${label} 목록을 불러오지 못했습니다.`}>
          {label} 불러오기 실패 · 다시 시도
        </button>
      </span>
    );
  }
  if (query.isPending) {
    return (
      <span {...stateAttrs('loading', region)} data-filter={name}>
        <button className="p-btn c-dropbtn" type="button" disabled>
          {label}
        </button>
      </span>
    );
  }
  const options = [{ value: '', label: '전체' }, ...build()];
  if (value && !options.some((o) => o.value === value)) options.push({ value, label: `알 수 없는 ${label}` });
  return <DropFilter name={name} label={label} options={options} value={value} onChange={onChange} />;
}

function OwnerFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const api = useApi();
  const me = useCurrentUser();
  const q = useAssignableMembers(api);
  return (
    <Frame
      query={q}
      region="owner-filter"
      label="소유자"
      name="owner"
      value={value}
      onChange={onChange}
      build={() => (q.data ?? []).map((m) => ({ value: m.userId, label: m.userId === me.id ? `${m.displayName} (나)` : memberLabel(m) }))}
    />
  );
}

function SourceFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const api = useApi();
  const q = useCodeValues(api, LEAD_SOURCE);
  return <Frame query={q} region="source-filter" label="출처" name="source" value={value} onChange={onChange} build={() => (q.data ?? []).map((c) => ({ value: c.id, label: c.label }))} />;
}

/** 소유자·출처 필터 한 쌍(목록 화면이 한 번에 쓴다) */
export function LeadFilters({ owner, source, onOwner, onSource }: { owner: string; source: string; onOwner: (v: string) => void; onSource: (v: string) => void }) {
  return (
    <>
      <OwnerFilter value={owner} onChange={onOwner} />
      <SourceFilter value={source} onChange={onSource} />
    </>
  );
}
