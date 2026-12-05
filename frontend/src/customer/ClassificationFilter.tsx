/**
 * 고객사 목록 `분류 ⌄` 필터 (screen-spec §6, V1-FE-b) — 코드값 조회(`ACCOUNT_CLASS`)로 채우고 조건은 URL(`?classification=<코드값 id>`)에 둔다.
 *
 *   불러오는 중  비활성 버튼 `분류`
 *   오류         `분류 불러오기 실패 · 다시 시도` 버튼(목록·다른 필터는 그대로 쓸 수 있다) — 상태 영역 `classification-filter`
 *   성공         `전체` + 코드값 label(코드가 아니라 label). URL에 목록에 없는 값이 있으면 `알 수 없는 분류`로 남겨 걸린 조건이 보이게 한다
 */
import { DropFilter } from '../list/ListParts';
import { ACCOUNT_CLASS, useCodeValues } from '../lookups';
import { stateAttrs } from '../ui/states';
import { useApi } from './api';

export const CLASS_FILTER_LABEL = '분류';

export function ClassificationFilter({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const api = useApi();
  const q = useCodeValues(api, ACCOUNT_CLASS);
  if (q.isError) {
    return (
      <span {...stateAttrs('error', 'classification-filter')} data-filter="classification">
        <button className="p-btn" type="button" onClick={() => void q.refetch()} disabled={q.isFetching} data-action="classification-retry" title="분류 목록을 불러오지 못했습니다.">
          분류 불러오기 실패 · 다시 시도
        </button>
      </span>
    );
  }
  if (q.isPending) {
    return (
      <span {...stateAttrs('loading', 'classification-filter')} data-filter="classification">
        <button className="p-btn c-dropbtn" type="button" disabled>
          {CLASS_FILTER_LABEL}
        </button>
      </span>
    );
  }
  const options = [{ value: '', label: '전체' }, ...q.data.map((c) => ({ value: c.id, label: c.label }))];
  if (value && !options.some((o) => o.value === value)) options.push({ value, label: '알 수 없는 분류' });
  return <DropFilter name="classification" label={CLASS_FILTER_LABEL} options={options} value={value} onChange={onChange} />;
}
