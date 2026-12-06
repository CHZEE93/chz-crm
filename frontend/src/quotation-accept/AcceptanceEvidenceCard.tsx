/**
 * 수락 증빙 카드 (screen-spec §7 머리 표 `수락 증빙`, §7.3 마지막 줄, V6-FE-c) — 수락됨 견적의 `견적서` 탭 맨 아래.
 *
 * 보여 주는 것: 증빙 참조 문자열 · 고객 담당자 · 채널(기타면 사유) · 실제 수락 시각 · 기록 시각 · 기록자.
 * 증빙 문자열은 `quotation.evidence.read` 권한이 있을 때만 서버가 채운다(소유 담당자·영업 관리자). 권한이 없으면 `acceptanceEvidenceRef`가 비어 오고,
 * 이 카드는 그 자리에 `권한 없음`을 쓴다 — 값을 추측해 채우지 않는다. 나머지 필드는 권한과 무관하게 내려온다.
 * 증빙은 문자열이므로 링크로 열지 않고 글자 그대로 보여 준다(파일 없음). 콘솔·URL·저장소에 남기지 않는다.
 * 수락되지 않은 개정(수락 필드가 비어 있음)에는 아무것도 그리지 않는다.
 */
import { useCompanySettings } from '../auth/UserContext';
import { isoToZonedLocal } from '../task/tasks';
import { CHANNEL_LABEL, type QuotationRevisionDetail } from './api';

export const EVIDENCE_TEXT = {
  title: '수락 증빙',
  evidence: '증빙 참조',
  noPermission: '권한 없음',
  noPermissionHint: '증빙 참조는 소유 담당자와 영업 관리자만 볼 수 있습니다.',
  contact: '고객 담당자',
  channel: '채널',
  acceptedAt: '실제 수락 시각',
  recordedAt: '기록 시각',
  recordedBy: '기록자',
} as const;

type EvidenceFields = Pick<QuotationRevisionDetail, 'acceptedContact' | 'acceptanceChannel' | 'acceptanceChannelNote' | 'customerAcceptedAt' | 'acceptedRecordedAt' | 'acceptedRecordedBy' | 'acceptanceEvidenceRef'>;

/** 기업 시간대의 `YYYY-MM-DD HH:mm` */
const stamp = (iso: string | null, tz?: string) => (iso ? isoToZonedLocal(iso, tz).replace('T', ' ') : '—');

export function AcceptanceEvidenceCard({ revision, timezone }: { revision: EvidenceFields; /** 기본: 회사 설정 */ timezone?: string }) {
  const companyTz = useCompanySettings()?.timezone;
  const tz = timezone ?? companyTz;
  // 수락 기록이 없으면(= 수락 전 개정) 그리지 않는다
  if (!revision.acceptanceChannel && !revision.customerAcceptedAt) return null;
  const ref = revision.acceptanceEvidenceRef;
  const hasRef = ref !== null && ref !== undefined && ref !== '';
  const channel = revision.acceptanceChannel ? CHANNEL_LABEL[revision.acceptanceChannel] : '—';
  return (
    <section className="p-card c-accept-evidence" aria-labelledby="accept-evidence-h" data-slot="accept-evidence">
      <div className="p-card-h">
        <h2 id="accept-evidence-h">{EVIDENCE_TEXT.title}</h2>
      </div>
      <dl className="c-kv">
        <dt>{EVIDENCE_TEXT.evidence}</dt>
        <dd data-slot="evidence-ref" data-state={hasRef ? 'value' : 'no-permission'}>
          {hasRef ? (
            <span className="c-evidence-ref">{ref}</span>
          ) : (
            <>
              <span>{EVIDENCE_TEXT.noPermission}</span> <span className="p-hint">{EVIDENCE_TEXT.noPermissionHint}</span>
            </>
          )}
        </dd>
        <dt>{EVIDENCE_TEXT.contact}</dt>
        <dd>{revision.acceptedContact?.name ?? '—'}</dd>
        <dt>{EVIDENCE_TEXT.channel}</dt>
        <dd>
          {channel}
          {revision.acceptanceChannelNote ? ` — ${revision.acceptanceChannelNote}` : ''}
        </dd>
        <dt>{EVIDENCE_TEXT.acceptedAt}</dt>
        <dd>{stamp(revision.customerAcceptedAt, tz)}</dd>
        <dt>{EVIDENCE_TEXT.recordedAt}</dt>
        <dd>{stamp(revision.acceptedRecordedAt, tz)}</dd>
        <dt>{EVIDENCE_TEXT.recordedBy}</dt>
        <dd>{revision.acceptedRecordedBy?.name ?? '—'}</dd>
      </dl>
    </section>
  );
}
