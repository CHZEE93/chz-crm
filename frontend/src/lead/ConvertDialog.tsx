/**
 * Lead 전환 모달 (screen-spec §3.2, 폭 wide 860 좌우 분할, V2-FE) — 상세 헤더 주 버튼 `▶ 전환`(적격일 때만)·진행 바 `전환` 단계에서 연다.
 *
 *   왼쪽(맥락)   Lead 요약(회사·담당자·출처·등록일) — 읽기 전용
 *   고객사*      `새 고객 등록`(V1-FE 고객사 등록 필드 — 표시명*·분류·등록번호 3칸·웹 도메인·전화, 같은 중복 확인 규칙) | `기존 고객 연결`(검색형 — 활성 고객)
 *   담당자*      `새 담당자`(이름*·직책·전화·이메일) | `기존 담당자`(선택한 고객의 활성 담당자 `/contacts?accountId`). 새 고객이면 기존 담당자는 고를 수 없다
 *   영업기회     이름*·소유자·예상 금액(기업 기준 통화 고정)·예상 종료일 — `ConvertOpportunity.tsx` 한 곳에 모았다(계약 4cc1511에서 확정)
 *   제출         `POST /leads/{id}/actions/convert` — If-Match + **Idempotency-Key 필수**(같은 입력의 재시도는 같은 키 — forms/core `Submission.resend`). 기존 고객·담당자 값은 덮어쓰지 않는다
 *   오류         409 `DUPLICATE_ACCOUNT`: 등록번호 아래 안내 + 배너 `기존 고객 연결로 바꾸기`(후보를 골라 EXISTING으로 전환) · 약한 후보는 `이 고객에 연결` 또는 사유 입력 ·
 *                409 `ALREADY_CONVERTED`: 배너 `전환 결과 보기`(모달을 닫고 상세를 새로 불러온다) · 409 `CONTACT_NOT_IN_ACCOUNT`·422 필드 아래 · 412 `최신 내용 불러오기`
 *   성공         토스트 + 조회 캐시 무효화 → 호출부가 모달을 내린다. Lead는 `전환`으로 잠기고 상세에 전환 결과가 보인다
 * 상태 영역: `account-search`(고객 검색 콤보박스), `convert-contacts`(기존 담당자 조회), `owner-select`·`classification-select`·`opportunity-owner-select`.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useWatch } from 'react-hook-form';
import type { ContactItem, ContactSummary, LeadConvertIn } from '../api/generated';
import type { UseFormReturn } from 'react-hook-form';
import { ComboboxField, ModalForm, SegmentField, SelectField, TextField, useAppForm, useFormScope, type ComboOption } from '../forms';
import { JURISDICTIONS, REGISTRATION_TYPES } from '../customer/AccountForm';
import { DUP_TEXT, DuplicateNote, dupFromError, useAccountDuplicateCheck, type DupModel } from '../customer/duplicates';
import { ACCOUNT_CLASS, LookupSelect, useCodeValues } from '../lookups';
import { useCurrentUser } from '../auth/UserContext';
import type { FocusTarget } from '../ui/focus';
import { useToast } from '../ui/toast';
import { dayIn } from '../customer/lists';
import type { AccountRow } from '../customer/api';
import type { ListPage } from '../list/useListQuery';
import {
  ConvertOpportunityFields,
  buildConvertOpportunity,
  defaultOpportunityValues,
  mapOpportunityField,
  useOpportunityCurrency,
  type OpportunityValues,
} from './ConvertOpportunity';
import { prepareConvert, useApi, type LeadDetail } from './api';

export interface ConvertValues extends OpportunityValues {
  accountMode: 'NEW' | 'EXISTING';
  /** 기존 고객 연결 — 검색형 콤보박스 값 */
  existingAccount: ComboOption | null;
  accountName: string;
  classificationId: string;
  jurisdiction: 'KR' | '';
  registrationType: 'BRN' | '';
  registrationNo: string;
  websiteDomain: string;
  phone: string;
  duplicateOverrideReason: string;
  contactMode: 'NEW' | 'EXISTING';
  existingContactId: string;
  contactName: string;
  contactJobTitle: string;
  contactPhone: string;
  contactEmail: string;
}

const t = (s: string | null | undefined) => (s ?? '').trim();

export function defaultConvertValues(lead: LeadDetail, userId: string): ConvertValues {
  return {
    accountMode: 'NEW',
    existingAccount: null,
    accountName: lead.companyName,
    classificationId: '',
    jurisdiction: 'KR',
    registrationType: 'BRN',
    registrationNo: '',
    websiteDomain: '',
    phone: '',
    duplicateOverrideReason: '',
    contactMode: 'NEW',
    existingContactId: '',
    contactName: lead.contactName ?? '',
    contactJobTitle: '',
    contactPhone: lead.phone ?? '',
    contactEmail: lead.email ?? '',
    ...defaultOpportunityValues(lead.companyName, lead.owner.id || userId),
  };
}

/** 폼 값 → `LeadConvertIn`. 값이 있는 칸만(등록번호 3칸은 번호가 있을 때만 함께) */
export function buildConvertBody(v: ConvertValues, opts: { currency: string; withReason: boolean }): LeadConvertIn {
  const account: LeadConvertIn['account'] =
    v.accountMode === 'EXISTING'
      ? { mode: 'EXISTING', accountId: v.existingAccount?.value ?? '' }
      : {
          mode: 'NEW',
          name: t(v.accountName),
          ...(v.classificationId ? { classificationCode: v.classificationId } : {}),
          ...(t(v.registrationNo) ? { registrationNo: t(v.registrationNo), registrationType: v.registrationType || null, jurisdiction: v.jurisdiction || null } : {}),
          ...(t(v.websiteDomain) ? { websiteDomain: t(v.websiteDomain) } : {}),
          ...(t(v.phone) ? { phone: t(v.phone) } : {}),
          ...(opts.withReason && t(v.duplicateOverrideReason) ? { duplicateOverrideReason: t(v.duplicateOverrideReason) } : {}),
        };
  const contact: LeadConvertIn['contact'] =
    v.contactMode === 'EXISTING'
      ? { mode: 'EXISTING', contactId: v.existingContactId }
      : {
          mode: 'NEW',
          name: t(v.contactName),
          ...(t(v.contactJobTitle) ? { jobTitle: t(v.contactJobTitle) } : {}),
          ...(t(v.contactPhone) ? { businessPhone: t(v.contactPhone) } : {}),
          ...(t(v.contactEmail) ? { businessEmail: t(v.contactEmail) } : {}),
        };
  return { account, contact, opportunity: buildConvertOpportunity(v, opts.currency) };
}

/** 서버 필드 경로 → 폼 필드 이름(없으면 null — 배너로) */
export function mapConvertField(path: string): string | null {
  const direct: Record<string, string> = {
    'account.accountId': 'existingAccount',
    'account.name': 'accountName',
    'account.classificationCode': 'classificationId',
    'account.jurisdiction': 'jurisdiction',
    'account.registrationType': 'registrationType',
    'account.registrationNo': 'registrationNo',
    'account.websiteDomain': 'websiteDomain',
    'account.phone': 'phone',
    'account.duplicateOverrideReason': 'duplicateOverrideReason',
    'contact.contactId': 'existingContactId',
    'contact.name': 'contactName',
    'contact.jobTitle': 'contactJobTitle',
    'contact.businessPhone': 'contactPhone',
    'contact.businessEmail': 'contactEmail',
  };
  return direct[path] ?? mapOpportunityField(path) ?? null;
}

export const CONVERT_TEXT = {
  title: 'Lead를 고객으로 전환합니다.',
  submit: '전환',
  pending: '전환 중…',
  done: (name: string) => `${name} Lead를 전환했습니다.`,
  accountMode: '고객사',
  accountNew: '새 고객 등록',
  accountExisting: '기존 고객 연결',
  contactMode: '담당자',
  contactNew: '새 담당자',
  contactExisting: '기존 담당자',
  noOverwrite: '기존 고객·담당자의 값은 덮어쓰지 않습니다.',
  newAccountNoExisting: '새 고객에는 기존 담당자를 연결할 수 없습니다.',
  pickAccountFirst: '고객을 먼저 선택하세요.',
  noContacts: '이 고객에 연결할 수 있는 활성 담당자가 없습니다. 새 담당자를 등록하세요.',
  link: '이 고객에 연결',
  linkTitle: '같은 고객이라면 새로 만들지 않고 연결할 수 있습니다.',
} as const;

const PAGE = 20;

export interface ConvertDialogProps {
  lead: LeadDetail;
  onClose: () => void;
  returnFocus?: FocusTarget | null;
  /** 성공 — 호출부가 모달을 내린다 */
  onDone?: (lead: LeadDetail) => void;
}

export function ConvertDialog({ lead, onClose, returnFocus, onDone }: ConvertDialogProps) {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const user = useCurrentUser();
  const { currency } = useOpportunityCurrency();
  const withReason = useRef(false);
  const versionRef = useRef(lead.version);

  const form = useAppForm<ConvertValues, LeadDetail>({
    defaultValues: defaultConvertValues(lead, user.id),
    prepare: (v) => prepareConvert(api, { id: lead.id, version: versionRef.current }, buildConvertBody(v, { currency, withReason: withReason.current })),
    onSuccess: async (res) => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['leads'] }), qc.invalidateQueries({ queryKey: ['accounts'] }), qc.invalidateQueries({ queryKey: ['contacts'] })]);
      toast(CONVERT_TEXT.done(lead.contactName || lead.companyName));
      onDone?.(res.data);
    },
    mapField: mapConvertField,
    // 412: 최신 상세를 다시 읽고 다음 제출부터 새 버전으로(입력은 그대로)
    onReload: async () => {
      await qc.refetchQueries({ queryKey: ['leads', 'detail', lead.id], exact: true });
      const latest = qc.getQueryData<{ data: LeadDetail }>(['leads', 'detail', lead.id])?.data;
      if (latest) versionRef.current = latest.version;
    },
    onNextAction: (a, err) => {
      // 409 DUPLICATE_ACCOUNT → 후보를 골라 EXISTING으로 바꾼다(후보가 하나뿐이면 바로)
      const firm = dupFromError(err)?.firmActive;
      if (a.nextAction === 'SELECT_EXISTING' && firm) {
        linkExisting(firm);
        return;
      }
      // 409 ALREADY_CONVERTED → 모달을 닫고 상세를 새로 불러와 전환 결과를 보인다
      if (a.nextAction === 'OPEN_RESULT') {
        void qc.invalidateQueries({ queryKey: ['leads'] });
        onClose();
      }
    },
  });

  const values = useWatch({ control: form.methods.control }) as ConvertValues;
  const linkExisting = (c: { id: string; name: string; accountNumber: string }) => {
    form.methods.setValue('accountMode', 'EXISTING', { shouldDirty: true });
    form.methods.setValue('existingAccount', { value: c.id, label: c.name, detail: c.accountNumber }, { shouldDirty: true });
    form.dismissProblem();
  };

  const check = useAccountDuplicateCheck(
    values.accountMode === 'NEW'
      ? { name: values.accountName, jurisdiction: values.jurisdiction, registrationType: values.registrationType, registrationNo: values.registrationNo, websiteDomain: values.websiteDomain, phone: values.phone }
      : {},
  );
  // 저장 때 받은 409(같은 정보)가 확인 결과보다 나중이면 그 결과를 우선한다
  const server = values.accountMode === 'NEW' ? dupFromError(form.problem?.error) : null;
  const model = server ?? check.model;
  const askedReason = !!form.problem?.extra.some((m) => m.field === 'account.duplicateOverrideReason');
  const showReason = values.accountMode === 'NEW' && (model.needsReason || askedReason);
  useEffect(() => {
    withReason.current = showReason;
  });
  // 입력 중 확인이 놓친 약한 중복을 저장 때 서버가 422로 알린 경우: 사유 칸은 그때서야 나타나므로(등록 전에는 칸이 없어 오류가 배너로 갔다) 칸이 생긴 뒤 그 아래에 오류를 단다
  const reasonMessage = form.problem?.extra.find((m) => m.field === 'account.duplicateOverrideReason')?.message;
  const setFieldError = form.methods.setError;
  useEffect(() => {
    if (showReason && reasonMessage) setFieldError('duplicateOverrideReason', { type: 'server', message: reasonMessage });
  }, [showReason, reasonMessage, setFieldError]);

  return (
    <ModalForm
      form={form}
      size="wide"
      title={CONVERT_TEXT.title}
      submitLabel={CONVERT_TEXT.submit}
      pendingLabel={CONVERT_TEXT.pending}
      blockedReason={values.accountMode === 'NEW' ? model.blockedReason : null}
      onClose={onClose}
      returnFocus={returnFocus}
      contextLabel="Lead 요약"
      context={<LeadSummary lead={lead} />}
    >
      <ConvertFields model={model} showReason={showReason} normalized={check.normalizedRegistrationNo} onLink={linkExisting} />
    </ModalForm>
  );
}

function LeadSummary({ lead }: { lead: LeadDetail }) {
  return (
    <div className="c-convert-ctx" data-slot="convert-lead-summary">
      <p>
        <b>{lead.contactName ?? lead.companyName}</b>
      </p>
      {lead.contactName && <p>{lead.companyName}</p>}
      <p className="p-hint">
        {[lead.source?.label, dayIn(lead.createdAt)].filter(Boolean).join(' · ')}
      </p>
      {(lead.phone || lead.email) && <p className="p-hint">{[lead.phone, lead.email].filter(Boolean).join(' · ')}</p>}
    </div>
  );
}

interface FieldsProps {
  model: DupModel;
  showReason: boolean;
  normalized: string | null;
  onLink: (c: { id: string; name: string; accountNumber: string }) => void;
}

function ConvertFields({ model, showReason, normalized, onLink }: FieldsProps) {
  const api = useApi();
  const classes = useCodeValues(api, ACCOUNT_CLASS);
  const methods = useFormScope().methods as unknown as UseFormReturn<ConvertValues>;
  const accountMode = useWatch({ control: methods.control, name: 'accountMode' });
  const contactMode = useWatch({ control: methods.control, name: 'contactMode' });
  const existingAccount = useWatch({ control: methods.control, name: 'existingAccount' }) as ComboOption | null;
  const registrationNo = useWatch({ control: methods.control, name: 'registrationNo' }) as string;
  const accountId = existingAccount?.value ?? '';
  const hasNo = t(registrationNo) !== '';

  // 새 고객이면 담당자도 새로 — 기존 담당자는 고를 수 없다
  useEffect(() => {
    if (accountMode === 'NEW' && contactMode === 'EXISTING') methods.setValue('contactMode', 'NEW');
  }, [accountMode, contactMode, methods]);
  // 고객을 바꾸면 고른 기존 담당자는 비운다(다른 고객 소속일 수 있다)
  const prevAccount = useRef(accountId);
  useEffect(() => {
    if (prevAccount.current !== accountId) {
      prevAccount.current = accountId;
      methods.setValue('existingContactId', '');
    }
  }, [accountId, methods]);

  const searchAccounts = async (q: string, signal: AbortSignal): Promise<ComboOption[]> => {
    const res = await api.get<ListPage<AccountRow>>('/accounts', { signal, query: { q, status: 'ACTIVE', pageSize: PAGE, sort: 'name' } });
    return res.data.items.map((a) => ({ value: a.id, label: a.name, detail: a.accountNumber }));
  };

  const contacts = useQuery({
    queryKey: ['contacts', 'list', 'convert', accountId],
    enabled: accountMode === 'EXISTING' && !!accountId,
    queryFn: async ({ signal }) =>
      (await api.get<{ items: (ContactItem | ContactSummary)[] }>('/contacts', { signal, query: { accountId, status: 'ACTIVE', pageSize: 100, sort: 'name' } })).data.items,
  });

  const candidates = [...(model.firmActive ? [model.firmActive] : []), ...model.weak.filter((c) => c.active)];

  return (
    <>
      <section className="c-convert-section" aria-label="고객사" data-section="account">
        <SegmentField
          name="accountMode"
          label={CONVERT_TEXT.accountMode}
          required
          options={[
            { value: 'NEW', label: CONVERT_TEXT.accountNew },
            { value: 'EXISTING', label: CONVERT_TEXT.accountExisting },
          ]}
        />
        {accountMode === 'EXISTING' ? (
          <>
            <ComboboxField name="existingAccount" label="연결할 고객" required search={searchAccounts} placeholder="표시명·고객 코드·도메인으로 검색" minChars={0} hint={CONVERT_TEXT.noOverwrite} />
          </>
        ) : (
          <>
            <TextField name="accountName" label="표시명" required maxLength={200} />
            <DuplicateNote model={model} field="name" />
            <LookupSelect
              name="classificationId"
              label="분류"
              region="classification-select"
              noun="분류 목록"
              emptyText="등록된 분류가 없습니다."
              query={classes}
              toOption={(c) => ({ value: c.id, label: c.label })}
              placeholder="선택 안 함"
            />
            <fieldset className="c-form-group">
              <legend className="c-form-sub-h">등록번호</legend>
              <div className="c-form-row">
                <SelectField name="jurisdiction" label="관할" options={JURISDICTIONS} placeholder="선택" required={hasNo} />
                <SelectField name="registrationType" label="식별자 유형" options={REGISTRATION_TYPES} placeholder="선택" required={hasNo} />
              </div>
              <TextField name="registrationNo" label="등록번호" maxLength={40} autoComplete="off" hint="하이픈은 있어도 없어도 됩니다." />
              <DuplicateNote model={model} field="registration" normalized={normalized} />
            </fieldset>
            <TextField name="websiteDomain" label="웹 도메인" maxLength={200} inputMode="url" autoComplete="off" placeholder="example.co.kr" />
            <DuplicateNote model={model} field="websiteDomain" />
            <TextField name="phone" label="전화" maxLength={40} inputMode="tel" autoComplete="off" />
            <DuplicateNote model={model} field="phone" />
            {candidates.length > 0 && (
              <div className="c-dup" data-slot="link-candidates">
                <ul className="c-dup-list">
                  {candidates.map((c) => (
                    <li className="c-dup-row" key={c.id} data-candidate-id={c.id}>
                      <span className="c-dup-name">{c.name}</span>
                      <span className="p-hint">{c.accountNumber}</span>
                      <button className="p-btn outline" type="button" title={CONVERT_TEXT.linkTitle} aria-label={`${c.name} ${c.accountNumber} ${CONVERT_TEXT.link}`} onClick={() => onLink(c)} data-action="link-existing">
                        {CONVERT_TEXT.link}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {showReason && <TextField name="duplicateOverrideReason" label={DUP_TEXT.reasonLabel} required maxLength={500} hint={DUP_TEXT.reasonHint} />}
          </>
        )}
      </section>

      <section className="c-convert-section" aria-label="담당자" data-section="contact">
        <SegmentField
          name="contactMode"
          label={CONVERT_TEXT.contactMode}
          required
          hint={accountMode === 'NEW' ? CONVERT_TEXT.newAccountNoExisting : undefined}
          options={[
            { value: 'NEW', label: CONVERT_TEXT.contactNew },
            { value: 'EXISTING', label: CONVERT_TEXT.contactExisting, disabled: accountMode === 'NEW' },
          ]}
        />
        {contactMode === 'EXISTING' ? (
          !accountId ? (
            <SelectField name="existingContactId" label="연결할 담당자" required options={[]} disabled placeholder={CONVERT_TEXT.pickAccountFirst} />
          ) : (
            <>
              <LookupSelect
                name="existingContactId"
                label="연결할 담당자"
                region="convert-contacts"
                noun="담당자 목록"
                required
                query={contacts}
                toOption={(c) => ({ value: c.id, label: c.businessEmail ? `${c.name} · ${c.businessEmail}` : c.name })}
                placeholder="담당자 선택"
                hint={CONVERT_TEXT.noOverwrite}
              />
              {contacts.data?.length === 0 && <p className="p-hint" data-slot="no-contacts">{CONVERT_TEXT.noContacts}</p>}
            </>
          )
        ) : (
          <>
            <TextField name="contactName" label="이름" required maxLength={100} />
            <TextField name="contactJobTitle" label="직책" maxLength={100} />
            <div className="c-form-row">
              <TextField name="contactPhone" label="전화" maxLength={40} inputMode="tel" autoComplete="off" />
              <TextField name="contactEmail" label="이메일" maxLength={200} inputMode="email" autoComplete="off" />
            </div>
          </>
        )}
      </section>

      <ConvertOpportunityFields />
    </>
  );
}
