/**
 * 전환 화면의 영업기회 부분 (screen-spec §3.2 `영업기회 (함께 생성됩니다)`, V2-FE).
 *
 * 계약 4cc1511(V3 계약 병합)에서 `ConvertOpportunity`·`OpportunityRefOut`이 확정됐다. 영업기회 부분은 이 파일 한 곳에만 둔다:
 *   - 입력 칸                 `ConvertOpportunityFields` (기회명*, 소유자, 예상 금액, 예상 종료일)
 *   - 폼 값 ↔ 요청 변환        `buildConvertOpportunity` (한 변환 함수) · 서버 필드 경로 → 폼 이름 `mapOpportunityField`
 *   - 결과 표시               `OpportunityResult` (응답 `conversion.opportunity` = id·이름·번호 → 영업기회 상세 링크)
 * 영업기회 계약이 바뀌면 이 파일만 고친다(전환 모달·상세·시험은 이 파일의 이름만 쓴다).
 *
 * 입력 규칙: 통화는 고르지 않는다 — 기업 기준 통화(`/auth/me` companySettings)를 고정 표시하고 보낸다(다르면 서버 422 `opportunity.expectedAmount.currency`). 금액은 Decimal 문자열(`Money` — 통화 코드 동반, 자릿수는 통화의 minor unit)이고 비우면 보내지 않는다. 소유자는 항상 명시해서 보낸다.
 */
import { useCompanySettings } from '../auth/UserContext';
import { DateField, DecimalField, TextField } from '../forms';
import { LookupSelect, memberLabel, useAssignableMembers } from '../lookups';
import type { ConvertOpportunity } from '../api/generated';
import { Link } from 'react-router';
import { opportunityPath } from '../opportunity/api';
import { useApi } from './api';

export interface OpportunityValues {
  opportunityName: string;
  opportunityOwnerId: string;
  /** Decimal 문자열(비면 `''`) */
  opportunityAmount: string;
  /** `YYYY-MM-DD`(비면 `''`) */
  opportunityCloseDate: string;
}

export const OPPORTUNITY_FIELDS = ['opportunityName', 'opportunityOwnerId', 'opportunityAmount', 'opportunityCloseDate'] as const;

export function defaultOpportunityValues(companyName: string, ownerUserId: string): OpportunityValues {
  return { opportunityName: companyName, opportunityOwnerId: ownerUserId, opportunityAmount: '', opportunityCloseDate: '' };
}

/** 통화 코드·소수 자릿수 — 기업 기준 통화(`/auth/me` companySettings), 없으면 KRW 0 */
export function useOpportunityCurrency(): { currency: string; scale: number } {
  const s = useCompanySettings();
  return { currency: s?.baseCurrency ?? 'KRW', scale: s?.currencyMinorUnit ?? 0 };
}

/** 폼 값 → 요청의 `opportunity`. 값이 있는 칸만(금액은 통화와 함께) */
export function buildConvertOpportunity(v: OpportunityValues, currency: string): ConvertOpportunity {
  const out: ConvertOpportunity = { name: v.opportunityName.trim() };
  if (v.opportunityOwnerId) out.ownerUserId = v.opportunityOwnerId;
  if (v.opportunityAmount.trim()) out.expectedAmount = { amount: v.opportunityAmount.trim(), currency };
  if (v.opportunityCloseDate) out.expectedCloseDate = v.opportunityCloseDate;
  return out;
}

/** 서버 필드 경로(`opportunity.expectedAmount.amount` 등) → 폼 필드 이름. 대응이 없으면 undefined */
export function mapOpportunityField(path: string): string | undefined {
  if (path === 'opportunity.name') return 'opportunityName';
  if (path === 'opportunity.ownerUserId') return 'opportunityOwnerId';
  if (path.startsWith('opportunity.expectedAmount')) return 'opportunityAmount';
  if (path === 'opportunity.expectedCloseDate') return 'opportunityCloseDate';
  return undefined;
}

export function ConvertOpportunityFields() {
  const api = useApi();
  const members = useAssignableMembers(api);
  const { currency, scale } = useOpportunityCurrency();
  return (
    <section className="c-convert-section" aria-labelledby="convert-opp-h" data-section="opportunity">
      <h3 className="c-form-sub-h" id="convert-opp-h">
        영업기회 (함께 생성됩니다)
      </h3>
      <TextField name="opportunityName" label="기회명" required maxLength={200} />
      <LookupSelect
        name="opportunityOwnerId"
        label="소유자"
        region="opportunity-owner-select"
        noun="소유자 목록"
        query={members}
        toOption={(m) => ({ value: m.userId, label: memberLabel(m) })}
        placeholder="구성원 선택"
      />
      <div className="c-form-row">
        <DecimalField name="opportunityAmount" label="예상 금액" scale={scale} suffix={currency} />
        <DateField name="opportunityCloseDate" label="예상 종료일" />
      </div>
    </section>
  );
}

/** 전환 결과의 영업기회 — 영업기회 상세(`/opportunities/:id`) 링크(번호 이름). 볼 권한 범위 밖이면 null → 안내 문구 */
export function OpportunityResult({ opportunity }: { opportunity: { id: string; name: string; opportunityNumber: string } | null }) {
  if (!opportunity) return <span data-slot="conversion-opportunity-hidden">확인할 수 있는 권한이 없습니다.</span>;
  return (
    <span data-slot="conversion-opportunity">
      <Link className="p-link" to={opportunityPath(opportunity.id)}>
        {opportunity.opportunityNumber} {opportunity.name}
      </Link>
    </span>
  );
}
