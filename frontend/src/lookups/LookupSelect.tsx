/**
 * 조회 목록으로 채우는 폼 선택 칸 (V1-FE-b). 기존 `SelectField`를 그대로 쓰고, 조회 상태만 더한다.
 *
 *   불러오는 중  비활성 선택 칸 + `불러오는 중…`
 *   오류         선택 칸 대신 오류 문구 + `다시 시도`(폼의 다른 입력·현재 값은 그대로) — `data-state-region="<region>"` `data-state="error"`
 *   성공         `SelectField` — 현재 값이 목록에 없으면(사용 중지된 코드값 등) 그 값도 선택지에 남겨 값이 사라지지 않게 한다
 * 오류 문구는 FE-03b `describeError`(원인 + 요청 참조)를 따른다.
 */
import type { UseQueryResult } from '@tanstack/react-query';
import { useController } from 'react-hook-form';
import { describeError } from '../api/errorCatalog';
import { FieldShell, RequestRef, SelectField, useFormScope, type Option } from '../forms';
import { stateAttrs } from '../ui/states';

export interface LookupSelectProps<T> {
  name: string;
  label: string;
  region: string;
  query: UseQueryResult<T[]>;
  toOption: (item: T) => Option;
  /** 오류 문구의 대상(`소유자 목록`) */
  noun: string;
  required?: boolean;
  placeholder?: string;
  hint?: React.ReactNode;
  autoFocus?: boolean;
  /** 현재 값이 목록에 없을 때 보일 이름(없으면 값 자체를 숨기지 않고 `현재 값`으로) */
  currentLabel?: string;
  /** 선택지에서 뺄 값(예: 이관의 현재 소유자) */
  exclude?: string;
}

export function LookupSelect<T>({ name, label, region, query, toOption, noun, required, placeholder, hint, autoFocus, currentLabel, exclude }: LookupSelectProps<T>) {
  const scope = useFormScope();
  const { field } = useController({ name, control: scope.methods.control });
  const value = (field.value as string | undefined) ?? '';

  if (query.isError) {
    const d = describeError(query.error);
    return (
      <FieldShell id={`${region}-err`} label={label} required={required} hintId={`${region}-hint`} error={null} errId={`${region}-e`} name={name} group>
        <div {...stateAttrs('error', region)} className="c-lookup-error" data-error-code={d.code ?? undefined}>
          <span className="p-hint err">
            {noun}을 불러오지 못했습니다. {d.message}
          </span>
          {d.traceId && <RequestRef traceId={d.traceId} />}
          <button className="p-btn outline" type="button" onClick={() => void query.refetch()} disabled={query.isFetching} data-action={`${region}-retry`}>
            {query.isFetching ? '불러오는 중…' : '다시 시도'}
          </button>
        </div>
      </FieldShell>
    );
  }

  if (query.isPending) {
    return (
      <div data-state-region={region} data-state="loading" aria-busy="true">
        <SelectField name={name} label={label} required={required} options={[]} disabled placeholder="불러오는 중…" hint={hint} />
      </div>
    );
  }

  const options = query.data.map(toOption).filter((o) => o.value !== exclude);
  if (value && value !== exclude && !options.some((o) => o.value === value)) options.unshift({ value, label: currentLabel ?? '현재 값' });
  return (
    <div data-state-region={region} data-state="ready">
      <SelectField name={name} label={label} required={required} options={options} placeholder={placeholder} hint={hint} autoFocus={autoFocus} />
    </div>
  );
}
