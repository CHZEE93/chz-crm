/**
 * 조회 목록으로 채우는 폼 선택 칸 (V1-FE-b). 기존 `SelectField`를 그대로 쓰고, 조회 상태만 더한다.
 *
 *   불러오는 중  비활성 선택 칸 + `불러오는 중…`
 *   선택지 없음  빈 목록·없는 코드셋(404) → 선택 칸 대신 `ⓘ 등록된 …가 없습니다.` 안내(현재 값이 있으면 그 값만 남긴 선택 칸) — `data-state="empty"`
 *   오류         선택 칸 대신 오류 문구 + `다시 시도`(폼의 다른 입력·현재 값은 그대로) — `data-state-region="<region>"` `data-state="error"`
 *   성공         `SelectField` — 현재 값이 목록에 없으면(사용 중지된 코드값 등) 그 값도 선택지에 남겨 값이 사라지지 않게 한다
 * 오류 문구는 FE-03b `describeError`(원인 + 요청 참조)를 따른다.
 */
import type { UseQueryResult } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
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
  /** 선택지가 없을 때(빈 목록·없는 코드셋 404) 보일 안내. 기본 `선택할 수 있는 항목이 없습니다.` */
  emptyText?: string;
}

export function LookupSelect<T>({ name, label, region, query, toOption, noun, required, placeholder, hint, autoFocus, currentLabel, exclude, emptyText }: LookupSelectProps<T>) {
  const scope = useFormScope();
  const { field } = useController({ name, control: scope.methods.control });
  const value = (field.value as string | undefined) ?? '';
  const ready = !query.isPending && !query.isError;
  const focused = useRef(false);
  // 조회가 늦게 끝나면 모달이 열릴 때 이 칸은 비활성이라 처음 초점이 창 틀·닫기 버튼에 가 있다 — 준비되는 순간 한 번 이 칸으로(이미 값을 입력한 칸에 있으면 건드리지 않는다 — 비어 있는 첫 칸에 초점이 가 있던 경우는 이 칸으로 옮긴다)
  useEffect(() => {
    if (!autoFocus || !ready || focused.current) return;
    focused.current = true;
    const el = document.querySelector<HTMLElement>(`[data-state-region="${region}"] select`);
    const a = document.activeElement;
    const typing = a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement ? a.value !== '' : a instanceof HTMLSelectElement;
    const idle = !a || a === document.body || (a instanceof HTMLElement && !!a.closest('.c-layer') && !typing);
    if (el && idle) el.focus();
  }, [autoFocus, ready, region]);

  // 코드셋 자체가 없는 404(기준 정보 시드 전)는 조회 실패가 아니라 `선택지 없음`이다 — 오류 상태·`다시 시도`로 보이지 않게 한다
  const missing = query.isError && describeError(query.error).status === 404;
  if (query.isError && !missing) {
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

  const options = (missing ? [] : (query.data ?? []).map(toOption)).filter((o) => o.value !== exclude);
  // 고를 값이 하나도 없고 현재 값도 없으면 빈 선택 칸 대신 안내 한 줄(선택 항목이면 비워 둔 채 저장할 수 있다)
  if (options.length === 0 && !value) {
    return (
      <FieldShell id={`${region}-empty`} label={label} required={required} hintId={`${region}-hint`} error={null} errId={`${region}-e`} name={name} group>
        <div {...stateAttrs('empty', region)}>
          <span className="p-hint">ⓘ {emptyText ?? '선택할 수 있는 항목이 없습니다.'}</span>
        </div>
      </FieldShell>
    );
  }
  if (value && value !== exclude && !options.some((o) => o.value === value)) options.unshift({ value, label: currentLabel ?? '현재 값' });
  return (
    <div data-state-region={region} data-state="ready">
      <SelectField name={name} label={label} required={required} options={options} placeholder={placeholder} hint={hint} autoFocus={autoFocus} />
    </div>
  );
}
