/**
 * 영업기회 등록·수정 모달 (screen-spec §4.3, V3-FE).
 *
 *   필수      기회명*, 고객사*(등록만 — 활성 고객 콤보박스, 수정에서는 바꿀 수 없다), 소유자*(등록만 — 구성원 조회, 기본값 = 로그인 사용자, 본인이면 `ownerUserId` 생략)
 *   선택      담당자(선택한 고객의 활성 담당자 — 고객을 바꾸면 비움), 예상 공급가액(Money — 통화는 기준 통화, Decimal 문자열 그대로), 예상 수주일
 *   시작 단계  첫 진행 단계 — **계약에 단계 선택 필드가 없다**(`OpportunityCreateIn`·`OpportunityPatchIn`). 이동은 상세의 단계 진행 바
 *   수정      PATCH — 바뀐 필드만(지운 칸은 `null`). 진행 중(OPEN)만(아니면 서버 409 — 화면은 `수정`을 그리지 않는다). 412는 입력을 둔 채 `최신 내용 불러오기`
 *   422       필드 경로 → 해당 칸(`accountId` → 고객사, `expectedAmount…` → 예상 공급가액, `expectedCloseDate` → 예상 수주일)
 *   409       `ACCOUNT_ARCHIVED`·`CONTACT_NOT_IN_ACCOUNT`·`INACTIVE_ASSIGNEE` — 공통 오류 배너/필드
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useWatch } from 'react-hook-form';
import { DEFAULT_MINOR_UNITS } from '../api/decimal';
import { detailQuery, listQuery } from '../api/query';
import { useCompanySettings, useCurrentUser } from '../auth/UserContext';
import { ComboboxField, DateField, DecimalField, ModalForm, SelectField, TextField, toFormPath, useAppForm, useFormScope, type ComboOption } from '../forms';
import { LookupSelect, memberLabel, useAssignableMembers } from '../lookups';
import type { ListPage } from '../list/useListQuery';
import type { FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import { eulReul } from '../customer/text';
import type { AccountRow, ContactRow } from '../customer/api';
import { prepareCreateOpportunity, prepareUpdateOpportunity, useApi, type Money, type OpportunityCreateIn, type OpportunityDetail, type OpportunityPatchIn } from './api';
import { moneyText } from './lists';

export interface OpportunityValues {
  name: string;
  account: ComboOption | null;
  /** 담당자(Contact) id(`''` = 선택 안 함) */
  primaryContactId: string;
  /** 등록 때 소유자(수정에서는 쓰지 않는다 — 이관은 따로) */
  ownerUserId: string;
  /** Decimal 문자열(`''` = 없음) — 숫자로 바꾸지 않는다 */
  amount: string;
  /** `YYYY-MM-DD`(`''` = 없음) */
  closeDate: string;
}

const t = (s: string | null | undefined) => (s ?? '').trim();

export function opportunityValuesOf(o: OpportunityDetail | null, ownerUserId = ''): OpportunityValues {
  return {
    name: o?.name ?? '',
    account: o ? { value: o.account.id, label: o.account.name } : null,
    primaryContactId: o?.primaryContact?.id ?? '',
    ownerUserId,
    amount: o?.expectedAmount?.amount ?? '',
    closeDate: o?.expectedCloseDate ?? '',
  };
}

const money = (amount: string, currency: string): Money => ({ currency, amount: amount.replace(/[,\s]/g, '') });

/** 등록 본문: 값이 있는 칸만 */
export function buildOpportunityCreate(v: OpportunityValues, currency: string, me?: string): OpportunityCreateIn {
  const body: OpportunityCreateIn = { accountId: v.account!.value, name: t(v.name) };
  if (v.ownerUserId && v.ownerUserId !== me) body.ownerUserId = v.ownerUserId;
  if (v.primaryContactId) body.primaryContactId = v.primaryContactId;
  if (t(v.amount)) body.expectedAmount = money(t(v.amount), currency);
  if (v.closeDate) body.expectedCloseDate = v.closeDate;
  return body;
}

/** 수정 본문: 바뀐 필드만(지운 칸은 null) */
export function buildOpportunityPatch(initial: OpportunityValues, v: OpportunityValues, currency: string): OpportunityPatchIn {
  const body: OpportunityPatchIn = {};
  if (t(v.name) !== t(initial.name)) body.name = t(v.name);
  if (t(v.amount) !== t(initial.amount)) body.expectedAmount = t(v.amount) ? money(t(v.amount), currency) : null;
  if (v.closeDate !== initial.closeDate) body.expectedCloseDate = v.closeDate || null;
  if (v.primaryContactId !== initial.primaryContactId) body.primaryContactId = v.primaryContactId || null;
  return body;
}

/** 서버 필드 경로 → 폼 칸 이름 */
export function mapOpportunityField(path: string): string | null {
  const key = path.split(/[.[]/)[0];
  if (key === 'accountId') return 'account';
  if (key === 'expectedAmount') return 'amount';
  if (key === 'expectedCloseDate') return 'closeDate';
  return toFormPath(path);
}

export interface OpportunityFormModalProps {
  /** 있으면 수정, 없으면 등록 */
  opportunity?: OpportunityDetail;
  /** 등록 때 고객을 미리 고른다(후속: 고객사 상세에서 열 때) */
  account?: { id: string; name: string } | null;
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  onSaved?: (o: OpportunityDetail) => void;
}

export function OpportunityFormModal({ opportunity, account, onClose, returnFocus, onSaved }: OpportunityFormModalProps) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const user = useCurrentUser();
  const settings = useCompanySettings();
  const editing = !!opportunity;
  const members = useAssignableMembers(api);
  const currency = opportunity?.expectedAmount?.currency ?? settings?.baseCurrency ?? 'KRW';
  const scale = currency === (settings?.baseCurrency ?? 'KRW') && settings?.currencyMinorUnit != null ? settings.currencyMinorUnit : (DEFAULT_MINOR_UNITS[currency] ?? 0);
  const [initial] = useState<OpportunityValues>(() => ({ ...opportunityValuesOf(opportunity ?? null, user.id), ...(account && !opportunity ? { account: { value: account.id, label: account.name } } : {}) }));
  const [version, setVersion] = useState(opportunity?.version ?? 0);
  const [latestNote, setLatestNote] = useState<string[]>([]);

  const form = useAppForm<OpportunityValues, OpportunityDetail>({
    defaultValues: initial,
    prepare: (v) =>
      editing ? prepareUpdateOpportunity(api, { id: opportunity.id, version }, buildOpportunityPatch(initial, v, currency)) : prepareCreateOpportunity(api, buildOpportunityCreate(v, currency, user.id)),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: ['opportunities'] });
      await qc.invalidateQueries({ queryKey: ['accounts'] }); // 고객 상세의 진행 중 영업기회
      toast(`${res.data.name}${eulReul(res.data.name)} ${editing ? '수정했습니다.' : '등록했습니다.'}`);
      onSaved?.(res.data);
    },
    mapField: mapOpportunityField,
    // 412: 입력은 그대로 두고 최신 상세를 불러와 다음 제출부터 새 버전으로 보낸다. 바뀐 값은 나란히 알린다
    onReload: async () => {
      if (!opportunity) return;
      // 캐시에 상세가 없어도(모달만 열린 경우) 읽어 오고, 상세 화면의 캐시도 함께 갱신한다
      const latest = (await qc.fetchQuery({ ...detailQuery<OpportunityDetail>(api, 'opportunities', opportunity.id), staleTime: 0 })).data;
      setVersion(latest.version);
      const now = opportunityValuesOf(latest);
      const notes: string[] = [];
      if (now.name !== initial.name) notes.push(`기회명 「${now.name}」`);
      if (now.amount !== initial.amount) notes.push(`예상 공급가액 「${moneyText(latest.expectedAmount)}」`);
      if (now.closeDate !== initial.closeDate) notes.push(`예상 수주일 「${now.closeDate || '없음'}」`);
      if (now.primaryContactId !== initial.primaryContactId) notes.push(`담당자 「${latest.primaryContact?.name ?? '없음'}」`);
      setLatestNote(notes);
    },
  });

  const watched = useWatch({ control: form.methods.control }) as OpportunityValues;
  const noChange = editing && Object.keys(buildOpportunityPatch(initial, watched, currency)).length === 0;

  const searchAccounts = async (q: string, signal: AbortSignal): Promise<readonly ComboOption[]> => {
    const res = await api.get<{ items: AccountRow[] }>('/accounts', { query: { q: q.trim() || undefined, status: 'ACTIVE', pageSize: 20, sort: 'name' }, signal });
    return res.data.items.map((a) => ({ value: a.id, label: a.name, detail: a.accountNumber }));
  };

  return (
    <ModalForm
      form={form}
      title={editing ? '영업기회를 수정합니다.' : '영업기회를 등록합니다.'}
      submitLabel={editing ? '저장' : '등록완료'}
      pendingLabel={editing ? '저장 중…' : '등록 중…'}
      blockedReason={noChange ? '변경한 내용이 없습니다.' : null}
      onClose={onClose}
      returnFocus={returnFocus}
    >
      {latestNote.length > 0 && (
        <p className="p-hint c-latest-note" data-slot="latest-values" role="status">
          다른 사용자가 바꾼 최신 값: {latestNote.join(', ')}. 입력한 내용은 그대로 남아 있습니다.
        </p>
      )}
      {editing ? (
        <div className="p-field" data-slot="account-fixed">
          <span className="c-field-label">고객사</span>
          <span className="c-static-value">{opportunity.account.name}</span>
          <span className="p-hint">영업기회의 고객사는 바꿀 수 없습니다.</span>
        </div>
      ) : (
        <ComboboxField name="account" label="고객사" required search={searchAccounts} placeholder="고객사 이름 또는 고객 코드" hint="활성 고객만 고를 수 있습니다." autoFocus={!account} />
      )}
      <TextField name="name" label="기회명" required maxLength={200} autoFocus={editing || !!account} />
      {!editing && (
        <LookupSelect
          name="ownerUserId"
          label="소유자"
          region="owner-select"
          noun="소유자 목록"
          required
          query={members}
          toOption={(m) => ({ value: m.userId, label: memberLabel(m) })}
          currentLabel={user.name}
          hint="기본값은 등록하는 나입니다. 등록 뒤에는 `소유자 이관`으로 바꿉니다."
        />
      )}
      <ContactSelect accountId={watched.account?.value ?? ''} current={opportunity?.primaryContact ?? null} />
      <DecimalField name="amount" label="예상 공급가액" scale={scale} suffix={currency === 'KRW' ? '원' : currency} />
      <DateField name="closeDate" label="예상 수주일" />
      {!editing && <p className="p-hint">시작 단계는 첫 진행 단계입니다. 단계는 등록 뒤 상세의 단계 진행 바에서 옮깁니다.</p>}
    </ModalForm>
  );
}


/** 선택한 고객의 활성 담당자. 고객을 바꾸면 고른 담당자를 비운다 */
function ContactSelect({ accountId, current }: { accountId: string; current: { id: string; name: string } | null }) {
  const api = useApi();
  const { methods } = useFormScope();
  // 이전 값과 비교한다 — `첫 실행 건너뛰기` 플래그는 개발 모드 StrictMode의 이중 실행에서 수정 모달의 담당자 선택을 지운다
  const prev = useRef(accountId);
  useEffect(() => {
    if (prev.current === accountId) return;
    prev.current = accountId;
    methods.setValue('primaryContactId', '', { shouldDirty: true });
  }, [accountId, methods]);
  const query = useQuery({
    ...listQuery<ListPage<ContactRow>>(api, 'contacts', { page: 1, pageSize: 100, sort: 'name', filters: { accountId, status: 'ACTIVE' } }),
    enabled: !!accountId,
    select: (r) => r.data.items,
  });
  if (!accountId) return <SelectField name="primaryContactId" label="담당자" options={[]} disabled placeholder="고객사를 먼저 선택하세요" />;
  return (
    <LookupSelect
      name="primaryContactId"
      label="담당자"
      region="contact-select"
      noun="담당자 목록"
      query={query}
      toOption={(c) => ({ value: c.id, label: c.accessLevel === 'FULL' && c.jobTitle ? `${c.name} · ${c.jobTitle}` : c.name })}
      currentLabel={current?.name}
      placeholder="선택 안 함"
    />
  );
}

