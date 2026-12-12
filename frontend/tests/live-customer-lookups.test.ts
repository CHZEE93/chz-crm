/**
 * 실제 백엔드 — 조회(lookups)·소유자 지정·이관·분류·담당자 비활성화/재활성 (V1-FE-b). ci.sh live 단계에서 돈다(live-backend.test.ts와 함께).
 *
 * 역할별 시드 사용자(ci.sh live가 만든다): 시드 관리자(ADMIN) + 개발 사용자 SALES_REP·SALES_MANAGER·INTEGRATION_OPERATOR.
 * 이메일·비밀번호는 환경 변수로만 받는다(CRM_LIVE_ADMIN_EMAIL/PASSWORD, CRM_LIVE_DEV_PASSWORD, 선택 CRM_LIVE_REP_EMAIL·CRM_LIVE_MANAGER_EMAIL·CRM_LIVE_OPERATOR_EMAIL).
 *   CRM_LIVE_API=… CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_ADMIN_PASSWORD=… CRM_LIVE_DEV_PASSWORD=… npx vitest run tests/live-customer-lookups.test.ts
 * 반복 실행해도 겹치지 않게 이름은 무작위 꼬리표를 붙인다. 기준: 계약 `backend/openapi/openapi.json`(V1-BE-b 최종).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { ApiError, createApiClient, describeError, type ApiClient } from '../src/api';
import type { AssignableMemberList, CodeValueList, MeOut } from '../src/api/generated';
import {
  prepareAccountAction,
  prepareContactReasonAction,
  prepareContactTransfer,
  prepareCreateAccount,
  prepareCreateContact,
  prepareUpdateAccount,
  prepareUpdateContact,
  type AccountDetail,
  type ContactDetail,
} from '../src/customer/api';

const base = process.env.CRM_LIVE_API;
const adminEmail = process.env.CRM_LIVE_ADMIN_EMAIL;
const adminPassword = process.env.CRM_LIVE_ADMIN_PASSWORD;
const devPassword = process.env.CRM_LIVE_DEV_PASSWORD;
const repEmail = process.env.CRM_LIVE_REP_EMAIL ?? 'sales-rep@example.invalid';
const managerEmail = process.env.CRM_LIVE_MANAGER_EMAIL ?? 'sales-manager@example.invalid';
const operatorEmail = process.env.CRM_LIVE_OPERATOR_EMAIL ?? 'integration-operator@example.invalid';

async function failure(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error('실패해야 하는데 성공했습니다');
}

interface Session {
  api: ApiClient;
  me: MeOut;
}
async function signIn(email: string, password: string): Promise<Session> {
  let cookie = '';
  let csrf: string | null = null;
  const origin = new URL(base!).origin;
  const f: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    if (cookie) headers.set('Cookie', cookie);
    headers.set('Origin', origin);
    const res = await fetch(input, { ...init, headers });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const [name, value] = pair!.split('=');
      cookie = /max-age=0|expires=thu, 01 jan 1970/i.test(c) || !value ? '' : `${name}=${value}`;
    }
    return res;
  };
  const api = createApiClient({ baseUrl: `${base}/api/v1`, fetch: f, getCsrfToken: () => csrf, onUnauthenticated: () => {} });
  const me = (await api.post<MeOut>('/auth/login', { email, password })).data;
  csrf = me.csrfToken;
  return { api, me };
}

const actionMap = (d: { availableActions: Array<{ action: string; enabled: boolean; reasonCode?: string | null }> }) => Object.fromEntries(d.availableActions.map((a) => [a.action, a]));
const tag = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

describe.skipIf(!base || !adminEmail || !adminPassword || !devPassword)('실제 백엔드 — 조회·소유자·이관·분류·담당자 비활성화 (V1-FE-b)', () => {
  let admin: Session;
  let rep: Session;
  let manager: Session;
  let operator: Session;
  let classId = '';
  let classLabel = '';

  const createAccount = async (s: Session, body: Parameters<typeof prepareCreateAccount>[1]) => (await prepareCreateAccount(s.api, body).send()).data;
  const getAccount = async (s: Session, id: string) => (await s.api.get<AccountDetail | { accessLevel: 'SUMMARY' }>(`/accounts/${id}`)).data;
  const createContact = async (s: Session, accountId: string, name: string) => (await prepareCreateContact(s.api, { accountId, name }).send()).data;
  const getContact = async (s: Session, id: string) => (await s.api.get<ContactDetail>(`/contacts/${id}`)).data;

  beforeAll(async () => {
    admin = await signIn(adminEmail!, adminPassword!);
    rep = await signIn(repEmail, devPassword!);
    manager = await signIn(managerEmail, devPassword!);
    operator = await signIn(operatorEmail, devPassword!);
  });

  // ------------------------------------------------------------ 조회
  it('assignable-members: 4개 역할 모두 로그인만으로 200, {userId, displayName, roles:[{code,name}]}, 시드 사용자와 역할이 보인다', async () => {
    for (const s of [admin, rep, manager, operator]) {
      const res = await s.api.get<AssignableMemberList>('/lookups/assignable-members');
      expect(res.status).toBe(200);
      expect(Object.keys(res.data)).toEqual(['items']);
      for (const m of res.data.items) {
        expect(Object.keys(m).sort()).toEqual(['displayName', 'roles', 'userId']);
        expect(typeof m.displayName).toBe('string');
        for (const r of m.roles) expect(Object.keys(r).sort()).toEqual(['code', 'name']);
      }
    }
    const items = (await rep.api.get<AssignableMemberList>('/lookups/assignable-members')).data.items;
    const byId = new Map(items.map((m) => [m.userId, m]));
    expect(byId.get(rep.me.user.id)!.roles.map((r) => r.code)).toContain('SALES_REP');
    expect(byId.get(manager.me.user.id)!.roles.map((r) => r.code)).toContain('SALES_MANAGER');
    expect(byId.get(admin.me.user.id)!.roles.map((r) => r.code)).toContain('ADMIN');
    expect(byId.get(rep.me.user.id)!.roles[0]!.name.length).toBeGreaterThan(0); // 역할 표시 이름
  });

  it('code-sets/ACCOUNT_CLASS: 실제 값·정렬 순서·requiresNote, 없는 코드셋은 404', async () => {
    for (const s of [admin, rep, manager, operator]) {
      const res = await s.api.get<CodeValueList>('/lookups/code-sets/ACCOUNT_CLASS/values');
      expect(res.status).toBe(200);
      expect(res.data.items.length).toBeGreaterThan(0);
      for (const v of res.data.items) {
        expect(Object.keys(v).sort()).toEqual(['code', 'id', 'label', 'requiresNote', 'sortOrder']);
        expect(typeof v.requiresNote).toBe('boolean');
        expect(v.label.length).toBeGreaterThan(0);
      }
    }
    const items = (await rep.api.get<CodeValueList>('/lookups/code-sets/ACCOUNT_CLASS/values')).data.items;
    const orders = items.map((v) => v.sortOrder);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    classId = items[0]!.id;
    classLabel = items[0]!.label;
    const err = await failure(rep.api.get('/lookups/code-sets/NO_SUCH_SET/values'));
    expect(err.problem).toMatchObject({ kind: 'notFound', status: 404, code: 'NOT_FOUND' });
  });

  it('조회는 세션 없이는 401', async () => {
    const anon = createApiClient({ baseUrl: `${base}/api/v1`, onUnauthenticated: () => {} });
    const err = await failure(anon.get('/lookups/assignable-members'));
    expect(err.problem.status).toBe(401);
  });

  // ------------------------------------------------------------ 소유자 지정·분류
  describe('소유자 지정·분류', () => {
    let classified: AccountDetail;
    beforeAll(async () => {
      classified = await createAccount(admin, { name: `대조분류${tag()}`, classificationCode: classId });
    }, 30_000);

    it('등록: ownerUserId 지정 → 그 사람이 소유자, 분류 id 저장 → label, 목록 classificationCode 필터로 실제로 걸러진다', async () => {
      const name = `대조소유${tag()}`;
      const a = await createAccount(admin, { name, ownerUserId: rep.me.user.id, classificationCode: classId });
      expect(a.owner.id).toBe(rep.me.user.id);
      expect(a.classification).toMatchObject({ id: classId, label: classLabel });
      // 기본값(생략)은 요청자
      const mine = await createAccount(rep, { name: `대조기본${tag()}` });
      expect(mine.owner.id).toBe(rep.me.user.id);
      expect(mine.classification).toBeNull();
      // 분류 필터: 같은 id만, 실제로 걸러진다
      const filtered = (await admin.api.get<{ items: AccountDetail[] }>('/accounts', { query: { classificationCode: classId, pageSize: 200 } })).data.items;
      expect(filtered.map((x) => x.id)).toContain(a.id);
      expect(filtered.every((x) => x.classification?.id === classId)).toBe(true);
      const all = (await admin.api.get<{ items: AccountDetail[] }>('/accounts', { query: { q: '대조기본', pageSize: 200 } })).data.items;
      expect(all.map((x) => x.id)).toContain(mine.id);
      const none = (await admin.api.get<{ items: AccountDetail[] }>('/accounts', { query: { classificationCode: classId, q: '대조기본', pageSize: 200 } })).data.items;
      expect(none.map((x) => x.id)).not.toContain(mine.id);
    });

    it('수정: 분류 해제(null) → classification null, version +1', async () => {
      const cleared = (await prepareUpdateAccount(admin.api, classified, { classificationCode: null }).send()).data;
      expect(cleared.classification).toBeNull();
      expect(cleared.version).toBe(classified.version + 1);
    });
  });

  it('등록: 존재하지 않는 소유자·분류 id는 거부(422 또는 409 INACTIVE_ASSIGNEE)', async () => {
    const e1 = await failure(prepareCreateAccount(admin.api, { name: `대조오류${tag()}`, ownerUserId: '00000000-0000-4000-8000-000000000000' }).send());
    expect([409, 422]).toContain(e1.problem.status);
    const e2 = await failure(prepareCreateAccount(admin.api, { name: `대조오류${tag()}`, classificationCode: '00000000-0000-4000-8000-000000000000' }).send());
    expect(e2.problem.status).toBe(422);
    expect(describeError(e2).fieldMessages.some((m) => m.field === 'classificationCode')).toBe(true);
  });

  // ------------------------------------------------------------ 이관
  describe('고객 이관', () => {
    let a: AccountDetail;
    beforeAll(async () => {
      a = await createAccount(rep, { name: `대조이관${tag()}` });
    }, 30_000);

    it('영업 담당자는 transfer 행위가 없고 호출은 403, 영업 관리자는 200(If-Match·version+1), 낡은 If-Match는 412', async () => {
      expect(actionMap(a).transfer).toBeUndefined();
      const denied = await failure(prepareAccountAction(rep.api, a, 'transfer', { ownerUserId: manager.me.user.id }).send());
      expect(denied.problem.status).toBe(403);
      const asManager = (await getAccount(manager, a.id)) as AccountDetail;
      expect(actionMap(asManager).transfer).toMatchObject({ enabled: true });
      const stale = await failure(prepareAccountAction(manager.api, { id: a.id, version: a.version + 5 }, 'transfer', { ownerUserId: manager.me.user.id }).send());
      expect(stale.problem).toMatchObject({ status: 412, code: 'VERSION_CONFLICT' });
      const done = (await prepareAccountAction(manager.api, asManager, 'transfer', { ownerUserId: manager.me.user.id }).send()).data;
      expect(done.owner.id).toBe(manager.me.user.id);
      expect(done.version).toBe(a.version + 1);
    });
  });

  describe('이관 뒤 접근 수준', () => {
    let owned: AccountDetail; // 이관하지 않은 고객
    let moved: AccountDetail; // 영업 관리자가 관리자에게 이관한 고객
    let c: ContactDetail; // moved 아래 담당자(아직 이관 전)
    beforeAll(async () => {
      owned = await createAccount(rep, { name: `대조요약${tag()}` });
      moved = await createAccount(rep, { name: `대조요약이관${tag()}` });
      c = await createContact(rep, moved.id, '대조담당');
      // 영업 관리자가 다른 사람(관리자)에게 이관 → 영업 담당자는 요약 보기
      const asManager = (await getAccount(manager, moved.id)) as AccountDetail;
      await prepareAccountAction(manager.api, asManager, 'transfer', { ownerUserId: admin.me.user.id }).send();
    }, 30_000);

    it('넘긴 영업 담당자는 FULL → SUMMARY(코드·표시명·활성만)', async () => {
      expect(((await getAccount(rep, owned.id)) as AccountDetail).accessLevel).toBe('FULL');
      const view = (await rep.api.get<Record<string, unknown>>(`/accounts/${moved.id}`)).data;
      expect(view).toMatchObject({ accessLevel: 'SUMMARY', id: moved.id, name: moved.name, status: 'ACTIVE' });
      expect(view.availableActions).toBeUndefined();
    });

    it('담당자 이관: 낡은 버전 412, 성공 200, 넘긴 영업 담당자는 SUMMARY·다시 이관하면 403 또는 404', async () => {
      const cm = await getContact(manager, c.id);
      expect(actionMap(cm).transfer).toMatchObject({ enabled: true });
      const stale = await failure(prepareContactTransfer(manager.api, { id: c.id, version: c.version + 5 }, { ownerUserId: admin.me.user.id }).send());
      expect(stale.problem.status).toBe(412);
      const done = (await prepareContactTransfer(manager.api, cm, { ownerUserId: admin.me.user.id }).send()).data;
      expect(done.owner.id).toBe(admin.me.user.id);
      expect((await rep.api.get<Record<string, unknown>>(`/contacts/${c.id}`)).data.accessLevel).toBe('SUMMARY');
      const denied = await failure(prepareContactTransfer(rep.api, { id: c.id, version: done.version }, { ownerUserId: rep.me.user.id }).send());
      expect([403, 404]).toContain(denied.problem.status);
    });
  });

  // ------------------------------------------------------------ 담당자 비활성화·재활성
  describe('담당자 비활성화', () => {
    let c: ContactDetail;
    beforeAll(async () => {
      const a = await createAccount(rep, { name: `대조비활성${tag()}` });
      c = await createContact(rep, a.id, '비활성대상');
    }, 30_000);

    it('사유 필수(422 field reason / REASON_REQUIRED), 낡은 If-Match 412', async () => {
      expect(c.status).toBe('ACTIVE');
      const acts = actionMap(c);
      expect(acts.update).toMatchObject({ enabled: true });
      expect(acts.deactivate).toMatchObject({ enabled: true });
      expect(acts.reactivate === undefined || acts.reactivate.enabled === false).toBe(true);
      const blank = await failure(prepareContactReasonAction(rep.api, c, 'deactivate', { reason: '   ' }).send());
      expect(blank.problem.status).toBe(422);
      expect(describeError(blank).fieldMessages).toEqual([expect.objectContaining({ field: 'reason', display: 'field' })]);
      expect(blank.problem.errors[0]!.code).toBe('REASON_REQUIRED');
      const stale = await failure(prepareContactReasonAction(rep.api, { id: c.id, version: c.version + 5 }, 'deactivate', { reason: '퇴사' }).send());
      expect(stale.problem.status).toBe(412);
    });

    it('성공 시 INACTIVE·version+1·availableActions 바뀜, 비활성 담당자 수정·재비활성화는 409', async () => {
      const off = (await prepareContactReasonAction(rep.api, c, 'deactivate', { reason: '퇴사' }).send()).data;
      expect(off.status).toBe('INACTIVE');
      expect(off.version).toBe(c.version + 1);
      const offActs = actionMap(off);
      expect(offActs.update).toMatchObject({ enabled: false });
      expect(offActs.update!.reasonCode).toBe('INVALID_STATE_TRANSITION'); // 화면은 이 코드를 `비활성 담당자는 수정할 수 없습니다.`로 바꿔 보인다
      expect(offActs.deactivate === undefined || offActs.deactivate.enabled === false).toBe(true);
      // 비활성 담당자 수정은 409
      const edit = await failure(prepareUpdateContact(rep.api, off, { jobTitle: '이사' }).send());
      expect(edit.problem).toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
      // 같은 상태에서 다시 비활성화 409
      const again = await failure(prepareContactReasonAction(rep.api, off, 'deactivate', { reason: '또' }).send());
      expect(again.problem).toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
    });
  });

  describe('재활성', () => {
    let c: ContactDetail;
    let off: ContactDetail;
    beforeAll(async () => {
      const a = await createAccount(rep, { name: `대조재활성${tag()}` });
      c = await createContact(rep, a.id, '재활성대상');
      off = (await prepareContactReasonAction(rep.api, c, 'deactivate', { reason: '휴직' }).send()).data;
    }, 30_000);

    it('영업 담당자·운영 관리자는 403(권한 없음, 운영 관리자는 행위 목록에도 없다)', async () => {
      const denied = await failure(prepareContactReasonAction(rep.api, off, 'reactivate', { reason: '복직' }).send());
      expect(denied.problem.status).toBe(403);
      // 운영 관리자(ADMIN)는 contact.deactivate·reactivate 권한이 없다(RBAC 표) — 행위 목록에도 없고 호출은 403
      const asAdmin = await getContact(admin, c.id);
      expect(actionMap(asAdmin).reactivate).toBeUndefined();
      expect(actionMap(asAdmin).deactivate).toBeUndefined();
      const adminDenied = await failure(prepareContactReasonAction(admin.api, asAdmin, 'reactivate', { reason: '복직' }).send());
      expect(adminDenied.problem.status).toBe(403);
    });

    it('영업 관리자는 사유 필수 → 200 ACTIVE, 활성에 다시 재활성은 409', async () => {
      const asManager = await getContact(manager, c.id);
      expect(actionMap(asManager).reactivate).toMatchObject({ enabled: true });
      expect(actionMap(asManager).deactivate === undefined || actionMap(asManager).deactivate!.enabled === false).toBe(true);
      const blank = await failure(prepareContactReasonAction(manager.api, asManager, 'reactivate', { reason: '' }).send());
      expect(blank.problem.status).toBe(422);
      expect(blank.problem.errors[0]).toMatchObject({ field: 'reason', code: 'REASON_REQUIRED' });
      const on = (await prepareContactReasonAction(manager.api, asManager, 'reactivate', { reason: '복직' }).send()).data;
      expect(on.status).toBe('ACTIVE');
      const again = await failure(prepareContactReasonAction(manager.api, on, 'reactivate', { reason: '또' }).send());
      expect(again.problem).toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
    });
  });

  describe('권한 범위', () => {
    let c: ContactDetail;
    beforeAll(async () => {
      const a = await createAccount(admin, { name: `대조남의${tag()}` });
      c = await createContact(admin, a.id, '남의담당');
    }, 30_000);

    it('영업 담당자는 남의 담당자를 비활성화할 수 없고(요약 보기라 404·403), 영업 관리자는 기업 전체', async () => {
      const err = await failure(prepareContactReasonAction(rep.api, c, 'deactivate', { reason: '시도' }).send());
      expect([403, 404]).toContain(err.problem.status);
      const off = (await prepareContactReasonAction(manager.api, await getContact(manager, c.id), 'deactivate', { reason: '관리자 정리' }).send()).data;
      expect(off.status).toBe('INACTIVE');
    });
  });

  describe('보관 고객 아래 담당자', () => {
    let a: AccountDetail;
    let primary: ContactDetail;
    let archivedC: ContactDetail;
    beforeAll(async () => {
      a = await createAccount(admin, { name: `대조대표${tag()}` });
      primary = await createContact(admin, a.id, '대표담당');
      const b = await createAccount(admin, { name: `대조보관${tag()}` });
      archivedC = await createContact(admin, b.id, '보관담당');
      await prepareAccountAction(admin.api, b, 'archive').send();
    }, 30_000);

    it('대표 담당자 비활성화는 대표 지정 해제(고객 version +1)', async () => {
      const withPrimary = (await prepareUpdateAccount(admin.api, a, { primaryContactId: primary.id }).send()).data;
      expect(withPrimary.primaryContact?.id).toBe(primary.id);
      const off = (await prepareContactReasonAction(manager.api, await getContact(manager, primary.id), 'deactivate', { reason: '대표 교체' }).send()).data;
      expect(off.status).toBe('INACTIVE');
      const after = (await getAccount(admin, a.id)) as AccountDetail;
      expect(after.primaryContact).toBeNull();
      expect(after.version).toBe(withPrimary.version + 1);
    });

    it('update·deactivate는 enabled:false + ACCOUNT_ARCHIVED, 호출은 409 ACCOUNT_ARCHIVED', async () => {
      const acts = actionMap(await getContact(manager, archivedC.id));
      expect(acts.update).toMatchObject({ enabled: false, reasonCode: 'ACCOUNT_ARCHIVED' });
      expect(acts.deactivate).toMatchObject({ enabled: false, reasonCode: 'ACCOUNT_ARCHIVED' });
      const err = await failure(prepareContactReasonAction(manager.api, await getContact(manager, archivedC.id), 'deactivate', { reason: '보관 중' }).send());
      expect(err.problem).toMatchObject({ status: 409, code: 'ACCOUNT_ARCHIVED' });
    });
  });
});
