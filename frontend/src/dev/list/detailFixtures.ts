/**
 * 개발 전용 영업기회 상세 가짜 데이터 (FE-03d 예시 화면·테스트). 회사·사람·금액은 모두 가상이다.
 * 목록 항목(fixtures.ts `OpportunityItem`)에서 결정적으로 만든다 — 같은 기회는 늘 같은 상세가 나온다.
 *
 * 응답 형태는 api-conventions §3.1(`availableActions` — 권한 없는 행위는 목록에서 빠지고, 상태·규칙 때문에 안 되는 행위는
 * `enabled: false` + `reasonCode`)과 단계 `category`(data-model `pipeline_stage`: OPEN|WON|LOST)를 따른다.
 * 표시명·순서는 서버 값이다 — 화면 코드는 단계 이름을 모른다(screen-spec §1 표시명).
 */
import type { AvailableAction } from '../../detail/actions';
import { ME, type AccountItem, type OpportunityItem, type PersonRef } from './fixtures';

export const TODAY = '2026-12-01';

export interface PipelineStage {
  id: string;
  label: string;
  category: 'OPEN' | 'WON' | 'LOST';
  sortOrder: number;
}

export const PIPELINE: readonly PipelineStage[] = [
  { id: 'st-qualify', label: '자격 확인', category: 'OPEN', sortOrder: 1 },
  { id: 'st-propose', label: '제안', category: 'OPEN', sortOrder: 2 },
  { id: 'st-negotiate', label: '협상', category: 'OPEN', sortOrder: 3 },
  { id: 'st-won', label: '성공', category: 'WON', sortOrder: 4 },
  { id: 'st-lost', label: '실패', category: 'LOST', sortOrder: 5 },
];

export interface ContactRef {
  name: string;
  title: string;
  mobile: string;
}
export interface ActivityEntry {
  id: string;
  at: string;
  type: '통화' | '이메일' | '방문' | '미팅';
  by: string;
  title: string;
  body: string;
  fromLead?: boolean;
}
export interface TaskEntry {
  id: string;
  title: string;
  due: string;
  late?: boolean;
  assignee: string;
  body: string;
}
export interface QuotationSummary {
  number: string;
  revision: number;
  status: 'DRAFT' | 'SENT' | 'ACCEPTED';
  supplyAmount: string;
  totalAmount: string;
  validUntil: string;
  erpRequest: string | null;
  revisions: { revision: number; status: 'DRAFT' | 'SENT' | 'ACCEPTED' | 'WITHDRAWN'; createdAt: string; validUntil: string; supplyAmount: string; totalAmount: string; latest?: boolean }[];
}
export type LogEntry = [at: string, text: string, by: string];

export interface OpportunityDetail extends OpportunityItem {
  availableActions: AvailableAction[];
  stages: PipelineStage[];
  requirement: string;
  source: string;
  contact: ContactRef;
  account: OpportunityItem['account'] & { category: string; owner: PersonRef; phone: string; status: 'ACTIVE'; contacts: ContactRef[] };
  activities: ActivityEntry[];
  activityTotal: number;
  tasks: TaskEntry[];
  quotation: QuotationSummary | null;
  changeLog: LogEntry[];
}

const CONTACTS: ContactRef[] = [
  { name: '김도윤', title: '부장', mobile: '010-5550-0112' },
  { name: '이서아', title: '대리', mobile: '010-5550-0187' },
];

function quotationOf(o: OpportunityItem, index: number): QuotationSummary | null {
  const supply = o.expectedAmount;
  const total = String(Math.round(Number(supply) * 1.1));
  if (o.status === 'WON') {
    return {
      number: `Q-${String(900 + index).padStart(4, '0')}`,
      revision: 2,
      status: 'ACCEPTED',
      supplyAmount: o.acceptedAmount ?? supply,
      totalAmount: total,
      validUntil: '2026-12-15',
      erpRequest: 'ERP 요청 대기',
      revisions: [
        { revision: 2, status: 'ACCEPTED', createdAt: '2026-11-21', validUntil: '2026-12-15', supplyAmount: o.acceptedAmount ?? supply, totalAmount: total, latest: true },
        { revision: 1, status: 'WITHDRAWN', createdAt: '2026-11-18', validUntil: '2026-12-01', supplyAmount: '80500000', totalAmount: '88550000' },
      ],
    };
  }
  // 진행중·실패: 0번 기회(OP-0412)는 발송된 견적, 나머지는 3개 중 하나꼴로 견적 없음·작성중·발송됨
  const kind = index === 0 ? 'SENT' : (['SENT', 'NONE', 'DRAFT'] as const)[index % 3]!;
  if (kind === 'NONE') return null;
  return {
    number: index === 0 ? 'Q-0098' : `Q-${String(900 + index).padStart(4, '0')}`,
    revision: kind === 'DRAFT' ? 1 : 2,
    status: kind,
    supplyAmount: index === 0 ? '76000000' : supply,
    totalAmount: index === 0 ? '83600000' : total,
    validUntil: '2026-12-15',
    erpRequest: null,
    revisions:
      kind === 'DRAFT'
        ? [{ revision: 1, status: 'DRAFT', createdAt: '2026-11-25', validUntil: '2026-12-15', supplyAmount: supply, totalAmount: total, latest: true }]
        : [
            { revision: 2, status: 'SENT', createdAt: '2026-11-21', validUntil: '2026-12-15', supplyAmount: index === 0 ? '76000000' : supply, totalAmount: index === 0 ? '83600000' : total, latest: true },
            { revision: 1, status: 'WITHDRAWN', createdAt: '2026-11-18', validUntil: '2026-12-01', supplyAmount: '80500000', totalAmount: '88550000' },
          ],
  };
}

function actionsOf(o: OpportunityItem, q: QuotationSummary | null): AvailableAction[] {
  const mine = o.owner.id === ME.id;
  if (o.status === 'WON') return [{ action: 'openAcceptedQuotation', enabled: true }];
  if (o.status === 'LOST') return [{ action: 'logActivity', enabled: true }];
  const out: AvailableAction[] = [{ action: 'logActivity', enabled: true }];
  // 다른 담당자 소유: 수정·Task 추가·수락 기록·견적 작성은 권한이 없어 목록에서 빠진다(존재를 드러내지 않는다)
  if (mine) {
    out.push({ action: 'edit', enabled: true });
    if (q?.status === 'SENT') out.push({ action: 'acceptLatestQuotation', enabled: true, quotation: q.number, revision: q.revision });
    out.push({ action: 'addTask', enabled: true });
    // 견적 계보는 하나뿐 — 이미 있으면 상태 때문에 안 된다(enabled:false + 사유)
    out.push(q ? { action: 'createQuotation', enabled: false, reasonCode: 'SECOND_QUOTATION_LINEAGE' } : { action: 'createQuotation', enabled: true });
  }
  out.push({ action: 'fail', enabled: true });
  return out;
}

export function buildOpportunityDetail(o: OpportunityItem, accounts: readonly AccountItem[], index: number, extraLog: readonly LogEntry[]): OpportunityDetail {
  const acct = accounts.find((a) => a.id === o.account.id);
  const quotation = quotationOf(o, index);
  const first = index === 0;
  const activities: ActivityEntry[] = first
    ? [
        { id: 'a1', at: '2026-11-30', type: '미팅', by: ME.name, title: '사양 협의 미팅', body: '2라인 모터 출력 조건 확정. 설치는 12월 둘째 주 희망.' },
        { id: 'a2', at: '2026-11-28', type: '이메일', by: ME.name, title: '견적서 개정 2 발송', body: '김도윤 부장에게 Q-0098 개정 2 발송.' },
        { id: 'a3', at: '2026-11-26', type: '통화', by: ME.name, title: '예산 범위 확인', body: '상반기 설비 예산 안에서 진행 가능하다는 답변.' },
        { id: 'a4', at: '2026-11-24', type: '통화', by: ME.name, title: '최초 문의 응대', body: '웹 문의 후 요구 사양 확인.', fromLead: true },
      ]
    : index % 7 === 3
      ? [] // 활동이 없는 기회 — 빈 화면
      : [
          { id: 'a1', at: o.lastActivityAt, type: '통화', by: o.owner.name, title: '진행 상황 확인', body: `${CONTACTS[0]!.name}과 일정 확인.` },
          { id: 'a2', at: '2026-11-12', type: '이메일', by: o.owner.name, title: '제품 소개 자료 발송', body: '카탈로그와 사례 자료 발송.' },
        ];
  const tasks: TaskEntry[] = first
    ? [
        { id: 't1', title: '사양서 재확인', due: '2026-11-27', late: true, assignee: ME.name, body: '2라인 모터 출력 조건을 사양서와 대조해 달라고 고객에게 요청한 건의 회신을 확인한다.' },
        { id: 't2', title: '견적 회신 확인', due: '2026-11-30', assignee: ME.name, body: '발송한 견적(Q-0098 개정 2)에 대한 고객 회신 여부를 확인한다.' },
        { id: 't3', title: '설치 일정 협의', due: '2026-12-05', assignee: ME.name, body: '12월 둘째 주 설치 희망 일정을 현장 담당자와 조율한다.' },
      ]
    : o.status === 'OPEN' && index % 5 !== 2
      ? [{ id: 't1', title: '후속 연락', due: '2026-12-04', assignee: o.owner.name, body: '진행 상황을 전화로 확인한다.' }]
      : [];
  const changeLog: LogEntry[] = [
    ...extraLog,
    ...(first
      ? ([
          ['2026-11-26 16:20', '예상 공급가액 80,000,000 → 85,000,000', ME.name],
          ['2026-11-25 10:02', '단계 자격 확인 → 제안', ME.name],
          ['2026-11-24 15:31', 'Lead L-0219에서 전환되어 생성', ME.name],
        ] as LogEntry[])
      : ([['2026-11-10 09:00', '영업기회 생성', o.owner.name]] as LogEntry[])),
  ];
  return {
    ...o,
    availableActions: actionsOf(o, quotation),
    stages: PIPELINE.map((s) => ({ ...s })),
    requirement: first ? '2라인 증설용 모터·감속기 각 10대, 설치 포함' : '—',
    source: first ? 'Lead L-0219 전환' : '직접 등록',
    contact: CONTACTS[0]!,
    account: {
      ...o.account,
      category: acct?.category ?? '제조',
      owner: acct?.owner ?? { ...ME },
      phone: '02-555-0131',
      status: 'ACTIVE',
      contacts: CONTACTS,
    },
    activities,
    activityTotal: first ? 12 : activities.length,
    tasks,
    quotation,
    changeLog,
  };
}
