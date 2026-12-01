/**
 * 개발 전용 가짜 데이터 (FE-03c 예시 화면·테스트). 회사·사람·금액은 모두 가상이다.
 * 결정적(난수 씨앗 고정) — 새로고침·테스트에서 같은 행이 같은 순서로 나온다.
 * 형태는 api-conventions §4·§5(목록 항목에 version, 참조 요약 `{ id, name, accountNumber }`, Decimal 문자열, 업무 날짜 YYYY-MM-DD).
 */

export const ME = { id: 'u-eunsol', name: '지은솔' } as const;
const OTHERS = [
  { id: 'u-minjae', name: '한민재' },
  { id: 'u-jihu', name: '오지후' },
] as const;

export const STAGES = [
  { id: 'st-qualify', name: '자격 확인' },
  { id: 'st-propose', name: '제안' },
  { id: 'st-negotiate', name: '협상' },
] as const;

export interface PersonRef {
  id: string;
  name: string;
}

export interface OpportunityItem {
  id: string;
  number: string;
  name: string;
  account: { id: string; name: string; accountNumber: string };
  status: 'OPEN' | 'WON' | 'LOST';
  stage: { id: string; name: string };
  expectedAmount: string;
  currency: string;
  expectedCloseDate: string;
  owner: PersonRef;
  lastActivityAt: string;
  closedAt: string | null;
  acceptedAmount: string | null;
  lostReason: string | null;
  version: number;
}

export interface AccountItem {
  id: string;
  accountNumber: string;
  name: string;
  category: '제조' | '유통' | '서비스';
  owner: PersonRef;
  status: 'ACTIVE' | 'ARCHIVED';
  lastActivityAt: string;
  domain: string;
  accessLevel: 'FULL' | 'SUMMARY';
  version: number;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const pad = (n: number, w: number) => String(n).padStart(w, '0');
function date(r: () => number, from: [number, number], spanDays: number): string {
  const base = Date.UTC(2026, from[0] - 1, from[1]);
  const d = new Date(base + Math.floor(r() * spanDays) * 86_400_000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1, 2)}-${pad(d.getUTCDate(), 2)}`;
}

const PRE = ['가람', '가온', '그린', '나래', '누리', '다온', '대성', '동해', '든솔', '미래', '보람', '새봄', '세림', '슬기', '아라', '우진', '청솔', '푸른', '한결', '한빛', '한울', '해솔', '햇살', '희망', '늘봄'];
const SUF = ['화학', '테크', '물산', '정밀', '산업', '금속', '유통', '전자', '기계(주)', '어패럴'];
const CAT: Record<string, AccountItem['category']> = { 화학: '제조', 테크: '서비스', 물산: '유통', 정밀: '제조', 산업: '제조', 금속: '제조', 유통: '유통', 전자: '제조', '기계(주)': '제조', 어패럴: '유통' };
const REGION = ['', '서울', '부산', '대구', '인천', '광주', '대전'];

/** 활성 1,248개 + 보관 37개(QA D05 fixture: 기본 조건 결과 1,248건, 50건씩) */
export const ACTIVE_ACCOUNTS = 1248;
export const ARCHIVED_ACCOUNTS = 37;

export function makeAccounts(): AccountItem[] {
  const r = rng(31);
  const out: AccountItem[] = [];
  let n = 0;
  for (const reg of REGION) {
    for (let i = 0; i < PRE.length; i++) {
      for (let j = 0; j < SUF.length; j++) {
        if (out.length >= ACTIVE_ACCOUNTS + ARCHIVED_ACCOUNTS) break;
        const suf = SUF[(j + i * 3) % SUF.length]!;
        const name = `${reg ? reg + ' ' : ''}${PRE[i]}${suf}`;
        n += 1;
        const ownerRoll = r();
        const owner = ownerRoll < 0.62 ? ME : ownerRoll < 0.85 ? OTHERS[0] : OTHERS[1];
        out.push({
          id: `A-${pad(n, 4)}`,
          accountNumber: `A-${pad(n, 4)}`,
          name,
          category: CAT[suf]!,
          owner: { ...owner },
          status: 'ACTIVE',
          lastActivityAt: date(r, [6, 1], 182),
          domain: `${['garam', 'gaon', 'green', 'narae', 'nuri'][n % 5]}${n}.example`,
          accessLevel: owner.id === ME.id ? 'FULL' : 'SUMMARY',
          version: 1 + Math.floor(r() * 4),
        });
      }
    }
  }
  // 뒤쪽 37개는 보관
  for (let k = out.length - ARCHIVED_ACCOUNTS; k < out.length; k++) out[k]!.status = 'ARCHIVED';
  // 목업 데이터와 같은 대표 고객
  out[30] = { ...out[30]!, name: '세림전자', category: '제조', owner: { ...ME }, accessLevel: 'FULL' };
  out[101] = { ...out[101]!, name: '대성기계(주)', category: '제조', owner: { ...OTHERS[0] }, accessLevel: 'SUMMARY' };
  return out;
}

const OPP_TITLES = ['라인 증설', '설비 교체 건', '공조 설비 개선', '포장 자동화', '모터 교체', '감속기 공급', '스마트 팩토리 1단계', '컨베이어 증설', '검사 장비 도입', '창고 자동화', '배전반 교체', '유지보수 계약 갱신'];
const LOST_REASON = ['가격', '경쟁사 선정', '예산 보류', '요구 사양 불일치'];

/** 영업기회 137건(진행중 약 60%) — 진행중 기본 조건에서 2페이지가 넘는다 */
export const OPPORTUNITY_COUNT = 137;

export function makeOpportunities(accounts: AccountItem[]): OpportunityItem[] {
  const r = rng(7);
  const out: OpportunityItem[] = [];
  for (let i = 0; i < OPPORTUNITY_COUNT; i++) {
    const acct = accounts[Math.floor(r() * 400)]!;
    const roll = r();
    const status: OpportunityItem['status'] = roll < 0.6 ? 'OPEN' : roll < 0.82 ? 'WON' : 'LOST';
    const stage = STAGES[Math.floor(r() * STAGES.length)]!;
    const amount = String(Math.round(r() * 180 + 4) * 500_000);
    const ownerRoll = r();
    const owner = ownerRoll < 0.55 ? ME : ownerRoll < 0.8 ? OTHERS[0] : OTHERS[1];
    const closedAt = status === 'OPEN' ? null : date(r, [8, 1], 120);
    out.push({
      id: `OP-${pad(301 + i, 4)}`,
      number: `OP-${pad(301 + i, 4)}`,
      name: `${OPP_TITLES[i % OPP_TITLES.length]}${i >= OPP_TITLES.length ? ` ${Math.floor(i / OPP_TITLES.length) + 1}차` : ''}`,
      account: { id: acct.id, name: acct.name, accountNumber: acct.accountNumber },
      status,
      stage: { ...stage },
      expectedAmount: amount,
      currency: 'KRW',
      expectedCloseDate: date(r, [11, 15], 120),
      owner: { ...owner },
      lastActivityAt: date(r, [9, 1], 91),
      closedAt,
      acceptedAmount: status === 'WON' ? String(Math.round(Number(amount) * 0.95)) : null,
      lostReason: status === 'LOST' ? LOST_REASON[i % LOST_REASON.length]! : null,
      version: 1 + Math.floor(r() * 5),
    });
  }
  // 목업 대표 기회
  out[0] = { ...out[0]!, id: 'OP-0412', number: 'OP-0412', name: '라인 증설', status: 'OPEN', stage: { ...STAGES[1] }, expectedAmount: '85000000', account: { id: 'A-0031', name: '세림전자', accountNumber: 'A-0031' }, owner: { ...ME }, closedAt: null, acceptedAmount: null, lostReason: null };
  return out;
}
