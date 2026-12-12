/**
 * 기업 설정 (V9-FE, screen-spec §9.6) — 내용 폭 카드: 기업명 · 시간대 · 기준 통화(+ 읽기 전용 표시: 통화 소수 자리 · 로캘).
 * `/admin/company`, 영역 이름 `company-settings`. 값을 바꾸면 카드 머리에 `변경사항 저장`이 켜진다(바꾼 필드만 PATCH, If-Match).
 * 영향이 큰 변경(기준 통화·시간대)은 확인 다이얼로그를 거친다. 409 BASE_CURRENCY_LOCKED · 422 INVALID_CHOICE(칸 아래) · 412(최신 내용 불러오기).
 * 기본 정보를 바꿔도 다른 화면의 기업 설정(`/auth/me`)은 새로 고침한 뒤 반영된다 — 저장 토스트에 알린다.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useMemo, useRef } from 'react';
import type { ApiClient, ApiResponse } from '../api/client';
import { describeError } from '../api/errorCatalog';
import type { AdminCompanyOut, CompanyPatchIn } from '../api/generated';
import { isApiErrorOf } from '../api/problem';
import { useApi } from '../customer/api';
import { resolveActions, type ActionSpec } from '../detail/actions';
import { ConfirmDialog, FormBanner, FormScope, LeaveGuard, SelectField, TextField, useAppForm, useModalFlow, type Option } from '../forms';
import { ForbiddenState } from '../pages/states';
import { ErrorContent, LoadingBox } from '../ui/states';
import { useToast } from '../ui/toast';

const RESOURCE = 'admin/company';

export const companyQuery = (api: ApiClient) => ({
  queryKey: [RESOURCE, 'detail'] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) => api.get<AdminCompanyOut>('/' + RESOURCE, { signal }),
});
const SPEC: readonly ActionSpec[] = [{ action: 'update', label: '변경사항 저장', placement: 'primary' }];

interface Values {
  name: string;
  timezone: string;
  baseCurrency: string;
}

function timezoneOptions(current: string): Option[] {
  let names: string[];
  try {
    names = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    names = [];
  }
  if (!names.includes(current)) names = [current, ...names];
  return names.map((n) => ({ value: n, label: n }));
}

export function CompanyPage() {
  const api = useApi();
  const q = useQuery({ ...companyQuery(api) });
  const c = q.data?.data;
  if (!c) {
    if (isApiErrorOf(q.error, 'forbidden')) return <ForbiddenState traceId={describeError(q.error).traceId ?? undefined} />;
    return (
      <div className="c-page" data-state-region="company-settings" data-state={q.isError ? 'error' : 'loading'}>
        <section className="p-card c-settings">
          {q.isError ? <ErrorContent error={q.error} title="기업 설정을 불러오지 못했습니다." onRetry={() => void q.refetch()} /> : <LoadingBox text="기업 설정을 불러오고 있습니다…" />}
        </section>
      </div>
    );
  }
  return <Loaded c={c} api={api} />;
}

function Loaded({ c, api }: { c: AdminCompanyOut; api: ApiClient }) {
  const qc = useQueryClient();
  const toast = useToast();
  const flow = useModalFlow<'confirm'>();
  const latest = useRef(c);
  useLayoutEffect(() => {
    latest.current = c;
  });
  const tzOptions = useMemo(() => timezoneOptions(c.timezone), [c.timezone]);
  const canEdit = !!resolveActions(SPEC, c.availableActions).primary;

  const form = useAppForm<Values, AdminCompanyOut>({
    defaultValues: { name: c.name, timezone: c.timezone, baseCurrency: c.baseCurrency },
    prepare: (v) => {
      const cur = latest.current;
      const body: CompanyPatchIn = {};
      if (v.name.trim() !== cur.name) body.name = v.name.trim();
      if (v.timezone !== cur.timezone) body.timezone = v.timezone;
      const currency = v.baseCurrency.trim().toUpperCase();
      if (currency !== cur.baseCurrency) body.baseCurrency = currency;
      const send = (): Promise<ApiResponse<AdminCompanyOut>> => api.patch<AdminCompanyOut>(`/${RESOURCE}`, cur, body);
      return { send, resend: send, canResend: false };
    },
    onSuccess: (res) => {
      qc.setQueryData(companyQuery(api).queryKey, res);
      toast('기업 설정을 저장했습니다. 다른 화면에는 새로 고침한 뒤 반영됩니다.');
    },
    onReload: async () => {
      const fresh = await qc.fetchQuery({ ...companyQuery(api), staleTime: 0 });
      latest.current = fresh.data;
      qc.setQueryData(companyQuery(api).queryKey, fresh); // 내 입력은 그대로 — 저장하면 최신 버전으로 보낸다
    },
  });

  const vals = form.methods.watch();
  const currencyChanged = vals.baseCurrency.trim().toUpperCase() !== c.baseCurrency;
  const timezoneChanged = vals.timezone !== c.timezone;
  const dirty = form.dirty;

  const save = () => {
    if (currencyChanged || timezoneChanged) flow.open('confirm');
    else form.onSubmit();
  };

  return (
    <div className="c-page" data-record="company">
      <FormScope form={form}>
        <form
          className="p-card c-settings"
          id={form.formId}
          aria-labelledby="company-title"
          data-state-region="company-settings"
          noValidate
          aria-busy={form.busy || undefined}
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="p-card-h">
            <h2 id="company-title">기업 설정</h2>
            <span className="c-spacer" />
            {canEdit && (
              <button className="p-btn primary" type="submit" disabled={!dirty || form.busy || form.missing.length > 0} data-action="save-company" data-focus-key="save-company">
                {form.busy ? '저장 중…' : '변경사항 저장'}
              </button>
            )}
          </div>
          <fieldset className="c-fieldset" disabled={form.busy || !canEdit}>
            <FormBanner form={form} />
            <TextField name="name" label="기업명" required maxLength={200} />
            <SelectField name="timezone" label="시간대" required options={tzOptions} hint="기한·일정이 이 시간대 기준으로 표시됩니다." />
            <TextField name="baseCurrency" label="기준 통화" required maxLength={3} hint="ISO 4217 3자리 코드(예: KRW). 금액 데이터가 있으면 바꿀 수 없습니다." />
          </fieldset>
          <dl className="c-kv c-narrow" data-slot="company-readonly">
            <dt>통화 소수 자리</dt>
            <dd data-slot="minor-unit">{c.baseCurrencyMinorUnit}</dd>
            <dt>로캘</dt>
            <dd data-slot="locale">{c.locale}</dd>
          </dl>
          {!canEdit && <span className="p-hint">이 설정을 바꿀 권한이 없습니다.</span>}
        </form>
        <LeaveGuard when={dirty && !form.busy} />
      </FormScope>
      {flow.key === 'confirm' && (
        <ConfirmDialog
          title="기업 설정을 변경합니다."
          icon
          body={
            <>
              {currencyChanged && <p>기준 통화를 {c.baseCurrency}에서 {vals.baseCurrency.trim().toUpperCase()}(으)로 바꿉니다. 이후 새로 입력하는 금액의 기준이 달라집니다. 금액 데이터가 있으면 바꿀 수 없습니다.</p>}
              {timezoneChanged && <p>시간대를 {c.timezone}에서 {vals.timezone}(으)로 바꿉니다. 모든 사용자의 기한·일정 표시와 기한 묶음이 달라집니다.</p>}
            </>
          }
          confirmLabel="변경하기"
          onConfirm={() => {
            flow.close();
            form.onSubmit();
          }}
          onCancel={flow.close}
          returnFocus={flow.returnFocus}
          actions={{ confirm: 'company-confirm', cancel: 'company-cancel' }}
        />
      )}
    </div>
  );
}
