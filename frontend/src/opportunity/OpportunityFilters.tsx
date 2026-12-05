/**
 * 영업기회 목록의 조회 기반 필터 (screen-spec §4 `담당자 ⌄`, V3-FE) — 구성원 조회·단계 조회로 채우고 조건은 URL(`?owner=<구성원 id>`·`?stage=<단계 id>`)에 둔다.
 *
 *   불러오는 중  비활성 버튼
 *   오류         `<이름> 불러오기 실패 · 다시 시도` 버튼(목록·다른 필터는 그대로 쓸 수 있다) — 상태 영역 `owner-filter`·`stage-filter`
 *   성공         `전체` + 항목. URL에 목록에 없는 값이 있으면 `알 수 없는 담당자·단계`로 남겨 걸린 조건이 보이게 한다
 */
import type { UseQueryResult } from '@tanstack/react-query';
import { DropFilter } from '../list/ListParts';
import { useAssignableMembers } from '../lookups';
import { stateAttrs } from '../ui/states';
import { openStages, usePipelineStages, useApi } from './api';

function LookupDrop<T>({
  name,
  label,
  query,
  toOption,
  value,
  onChange,
  unknown,
}: {
  name: string;
  label: string;
  query: UseQueryResult<T[]>;
  toOption: (x: T) => { value: string; label: string };
  value: string;
  onChange: (v: string) => void;
  unknown: string;
}) {
  if (query.isError) {
    return (
      <span {...stateAttrs('error', `${name}-filter`)} data-filter={name}>
        <button className="p-btn" type="button" onClick={() => void query.refetch()} disabled={query.isFetching} data-action={`${name}-retry`} title={`${label} 목록을 불러오지 못했습니다.`}>
          {label} 불러오기 실패 · 다시 시도
        </button>
      </span>
    );
  }
  if (query.isPending) {
    return (
      <span {...stateAttrs('loading', `${name}-filter`)} data-filter={name}>
        <button className="p-btn c-dropbtn" type="button" disabled>
          {label}
        </button>
      </span>
    );
  }
  const options = [{ value: '', label: '전체' }, ...query.data.map(toOption)];
  if (value && !options.some((o) => o.value === value)) options.push({ value, label: unknown });
  return <DropFilter name={name} label={label} options={options} value={value} onChange={onChange} />;
}

export function OwnerFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const api = useApi();
  const q = useAssignableMembers(api);
  return <LookupDrop name="owner" label="담당자" query={q} toOption={(m) => ({ value: m.userId, label: m.displayName })} value={value} onChange={onChange} unknown="알 수 없는 담당자" />;
}

export function StageFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const api = useApi();
  const q = usePipelineStages(api);
  // 진행 단계만(성공·실패는 상태 필터가 맡는다)
  const open = { ...q, data: q.data ? openStages(q.data) : q.data } as typeof q;
  return <LookupDrop name="stage" label="단계" query={open} toOption={(s) => ({ value: s.id, label: s.label })} value={value} onChange={onChange} unknown="알 수 없는 단계" />;
}
