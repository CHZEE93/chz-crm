// @vitest-environment jsdom
/**
 * V5-FE 상품 카탈로그 — 목록(조건 ↔ URL)·상세(행위 계산·활성/비활성)·수정·등록 폼(코드 중복 필드 오류·412)·권한별 버튼·상태 5종.
 * 데이터는 이 파일 안의 작은 가짜 서버(fetch 대역, 상품 4건). 실제 서버 대조는 live-backend.test.ts.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../src/api/query';
import { buildRoutes } from '../src/app/routes';
import { FAKE_USERS } from '../src/auth/fakeUsers';
import { PERM, type CurrentUser } from '../src/auth/user';
import { UserProvider } from '../src/auth/UserContext';
import { formatTaxRate } from '../src/lookups/catalog';
import { productList, type Product, type ProductDetail } from '../src/catalog/products';
import { json, problem } from './helpers/fakeFetch';

const ADMIN: CurrentUser = FAKE_USERS.ADMIN;
const READER: CurrentUser = FAKE_USERS.SALES_REP;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const UOM = { uomId: ID(9), uomCode: 'EA', uomName: '개' };

function product(n: number, over: Partial<Product> = {}): Product {
  return {
    version: 3,
    id: ID(n),
    code: `P-00${n}`,
    name: `상품 ${n}`,
    type: 'GOODS',
    ...UOM,
    basePrice: `${n}000.0000`,
    defaultTaxRateId: null,
    defaultTaxRateCode: null,
    defaultTaxRate: null,
    isActive: true,
    isSellable: true,
    masterSource: 'CRM',
    ...over,
  };
}

/** 서버가 주는 availableActions를 경우별로 바꿔 끼운다(null = 기본: 수정 + 상태 전환) */
let serverActions: ProductDetail['availableActions'] | null = null;

/** 계약: 단건·POST·PATCH·행위 응답(ProductOut)은 availableActions를 포함한다(화면은 아직 쓰지 않음 — V5-FE-b). */
function detail(p: Product): ProductDetail {
  const actions: ProductDetail['availableActions'] = [{ action: 'update', enabled: true, reasonCode: null }, { action: p.isActive ? 'deactivate' : 'activate', enabled: true, reasonCode: null }];
  return { ...p, availableActions: serverActions ?? actions };
}

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: unknown;
}

/** 작은 가짜 서버: 목록(isActive·type·q·sort·페이지)·단건(ETag)·PATCH(If-Match → 412, 코드 중복 → 422)·행위 */
function fakeServer(initial: Product[] = [product(1), product(2), product(3, { isActive: false }), product(4, { masterSource: 'ERP' })]) {
  const rows = initial.map((p) => ({ ...p }));
  const calls: Call[] = [];
  const mode = { listFail: false, lookupFail: false, noUnits: false, getStatus: 0, patchFail: null as null | 'conflict' | 'duplicate' };
  const fetchFake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const path = url.pathname.replace('/api/v1', '');
    calls.push({ method, path, query: url.searchParams, headers, body });
    if (path === '/lookups/units-of-measure' && mode.noUnits) return json({ items: [] });
    if (path === '/lookups/units-of-measure') return mode.lookupFail ? problem(500, 'INTERNAL_ERROR') : json({ items: [{ id: ID(9), code: 'EA', name: '개', decimalPlaces: 0 }, { id: ID(7), code: 'BOX', name: '박스', decimalPlaces: 0 }] });
    if (path === '/lookups/tax-rates') return mode.lookupFail ? problem(500, 'INTERNAL_ERROR') : json({ items: [{ id: ID(8), code: 'VAT10', rate: '10.0000', isDefault: true }, { id: ID(6), code: 'ZERO', rate: '0.0000', isDefault: false }] });
    const one = /^\/products\/([^/]+)(?:\/actions\/(activate|deactivate))?$/.exec(path);
    if (path === '/products' && method === 'GET') {
      if (mode.listFail) return problem(500, 'INTERNAL_ERROR');
      let list = rows.filter((p) => {
        const a = url.searchParams.getAll('isActive');
        const t = url.searchParams.getAll('type');
        const q = url.searchParams.get('q')?.toLowerCase();
        return (!a.length || a.includes(String(p.isActive))) && (!t.length || t.includes(p.type)) && (!q || p.code.toLowerCase().includes(q) || p.name.toLowerCase().includes(q));
      });
      const sort = url.searchParams.get('sort') ?? 'code';
      const key = sort.replace('-', '') as 'code' | 'name' | 'basePrice';
      list = [...list].sort((x, y) => (sort.startsWith('-') ? -1 : 1) * String(x[key]).localeCompare(String(y[key]), 'en', { numeric: true }));
      return json({ items: list, page: 1, pageSize: 50, total: list.length });
    }
    if (one) {
      const p = rows.find((r) => r.id === one[1]);
      if (mode.getStatus && method === 'GET') return problem(mode.getStatus, mode.getStatus === 404 ? 'NOT_FOUND' : 'INTERNAL_ERROR');
      if (!p) return problem(404, 'NOT_FOUND');
      if (method === 'GET') return json(detail(p), 200, { ETag: `"${p.version}"` });
      const ifMatch = headers.get('If-Match');
      if (mode.patchFail === 'conflict' && method === 'PATCH') {
        mode.patchFail = null;
        p.version += 1; // 다른 사용자가 먼저 수정
        p.name = '다른 사용자가 바꾼 이름';
        return problem(412, 'VERSION_CONFLICT', { currentVersion: p.version });
      }
      if (ifMatch !== `"${p.version}"`) return problem(412, 'VERSION_CONFLICT', { currentVersion: p.version });
      if (method === 'PATCH') {
        const b = body as Partial<Product>;
        if (b.code && rows.some((r) => r.id !== p.id && r.code === b.code)) {
          return problem(422, 'VALIDATION_ERROR', { errors: [{ field: 'code', code: 'INVALID_VALUE', message: '이미 사용 중인 상품 코드입니다.' }], nextAction: 'FIX_FIELDS' });
        }
        Object.assign(p, b, { version: p.version + 1 });
        return json(detail(p), 200, { ETag: `"${p.version}"` });
      }
      p.isActive = one[2] === 'activate';
      p.version += 1;
      return json(detail(p), 200, { ETag: `"${p.version}"` });
    }
    if (path === '/products' && method === 'POST') {
      const b = body as Product;
      if (rows.some((r) => r.code === b.code)) {
        return problem(422, 'VALIDATION_ERROR', { errors: [{ field: 'code', code: 'INVALID_VALUE', message: '이미 사용 중인 상품 코드입니다.' }], nextAction: 'FIX_FIELDS' });
      }
      const created = { ...product(5), ...b, id: ID(5), version: 1 };
      rows.push(created);
      return json(detail(created), 201, { ETag: '"1"' });
    }
    return problem(404, 'NOT_FOUND');
  }) as typeof fetch;
  return { rows, calls, mode, fetch: fetchFake };
}

let server: ReturnType<typeof fakeServer>;

function renderAt(path: string, user: CurrentUser = ADMIN) {
  vi.stubGlobal('fetch', server.fetch);
  const router = createMemoryRouter(buildRoutes([], [], { auth: false }), { initialEntries: [path] });
  const utils = render(
    <QueryClientProvider client={createQueryClient()}>
      <UserProvider initialUser={user}>
        <RouterProvider router={router} />
      </UserProvider>
    </QueryClientProvider>,
  );
  return { router, ...utils };
}

const region = (name: string) => document.querySelector<HTMLElement>(`[data-state-region="${name}"]`)!;
const rowIds = () => [...document.querySelectorAll<HTMLElement>('tr[data-row-id]')].map((tr) => tr.dataset.rowId!);
const lastList = () => server.calls.filter((c) => c.method === 'GET' && c.path === '/products').at(-1)!.query;

beforeAll(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
});
beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  sessionStorage.clear();
  serverActions = null;
  server = fakeServer();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('상품 목록', () => {
  it('기본: 활성 상품만 코드순, 열·건수, 관리자에게 신규 상품 버튼', async () => {
    renderAt('/products');
    await waitFor(() => expect(rowIds()).toHaveLength(3));
    expect(rowIds()).toEqual([ID(1), ID(2), ID(4)]);
    expect(lastList().get('isActive')).toBe('true');
    expect(lastList().get('sort')).toBe('code');
    const heads = [...document.querySelectorAll('.c-gridbody thead th')].map((th) => th.textContent!.replace(/[↑↓↕]/g, '').trim());
    expect(heads).toEqual(['코드', '명칭', '유형', '판매 단위', '기준가', '판매 가능', '원본']);
    expect(region('product-list')).toBeTruthy();
    expect(screen.getByRole('button', { name: /신규 상품/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /삭제/ })).toBeNull();
  });

  it('권한별: catalog.manage가 없으면 신규 상품 버튼이 없다', async () => {
    renderAt('/products', READER);
    await waitFor(() => expect(rowIds()).toHaveLength(3));
    expect(screen.queryByRole('button', { name: /신규 상품/ })).toBeNull();
  });

  it('조건 ↔ URL: 비활성·유형·검색어·정렬이 URL과 요청에 오간다', async () => {
    const user = userEvent.setup();
    const { router } = renderAt('/products');
    await waitFor(() => expect(rowIds()).toHaveLength(3));
    await user.click(screen.getByRole('radio', { name: '비활성' }));
    await waitFor(() => expect(rowIds()).toEqual([ID(3)]));
    expect(router.state.location.search).toBe('?active=inactive');
    expect(lastList().get('isActive')).toBe('false');
    await user.click(screen.getByRole('radio', { name: '전체' }));
    await waitFor(() => expect(rowIds()).toHaveLength(4));
    expect(lastList().has('isActive')).toBe(false);
    const box = screen.getByRole('textbox', { name: '상품 검색' });
    await user.type(box, 'p-002{Enter}');
    await waitFor(() => expect(rowIds()).toEqual([ID(2)]));
    expect(router.state.location.search).toBe('?active=all&q=p-002');
    await user.clear(box);
    await user.type(box, 'zzz{Enter}');
    await waitFor(() => expect(region('product-list').dataset.state).toBe('no-results'));
    await user.click(screen.getByRole('button', { name: '필터 초기화' }));
    await waitFor(() => expect(rowIds()).toHaveLength(3));
  });

  it('정렬: 기준가 헤더 → sort=-basePrice(내림차순 먼저)', async () => {
    const user = userEvent.setup();
    const { router } = renderAt('/products');
    await waitFor(() => expect(rowIds()).toHaveLength(3));
    await user.click(screen.getByRole('button', { name: /기준가/ }));
    await waitFor(() => expect(rowIds()).toEqual([ID(4), ID(2), ID(1)]));
    expect(router.state.location.search).toBe('?sort=-basePrice');
  });

  it('행 클릭 → 상세 페이지, 비활성 행에는 회색 칩', async () => {
    const user = userEvent.setup();
    const { router } = renderAt('/products?active=all');
    await waitFor(() => expect(rowIds()).toHaveLength(4));
    expect(within(document.querySelector(`tr[data-row-id="${ID(3)}"]`)!).getByText('비활성').className).toContain('gray');
    await user.click(document.querySelector(`tr[data-row-id="${ID(2)}"]`)!.querySelector('td:nth-child(2)')!);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/products/${ID(2)}`));
  });

  it('상태: 빈 화면 · 검색 결과 없음 · 오류(다시 시도) · 로딩', async () => {
    server = fakeServer([]);
    const user = userEvent.setup();
    renderAt('/products');
    expect(region('product-list').dataset.state).toBe('loading');
    await waitFor(() => expect(region('product-list').dataset.state).toBe('empty'));
    expect(within(region('product-list')).getByText('등록된 상품이 없습니다.')).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: '상품 검색' }), 'zzz{Enter}');
    await waitFor(() => expect(region('product-list').dataset.state).toBe('no-results'));
    expect(within(region('product-list')).getByText(/조건에 맞는 상품이 없습니다/)).toBeTruthy();
    cleanup();
    server = fakeServer();
    server.mode.listFail = true;
    renderAt('/products');
    await waitFor(() => expect(region('product-list').dataset.state).toBe('error'));
    expect(region('product-list').getAttribute('role')).toBe('alert');
    server.mode.listFail = false;
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(rowIds()).toHaveLength(3));
  });

  it('권한 없음: catalog.read가 없으면 권한 없음 화면(목록·상세 모두)', async () => {
    const none: CurrentUser = { ...READER, permissions: [PERM.leadRead] };
    renderAt('/products', none);
    await waitFor(() => expect(document.querySelector('[data-error="forbidden"]')).toBeTruthy());
    expect(document.querySelector('[data-state-region="page"]')!.getAttribute('data-state')).toBe('error');
    expect(server.calls.filter((c) => c.path.startsWith('/products'))).toHaveLength(0);
    cleanup();
    renderAt(`/products/${ID(1)}`, none);
    await waitFor(() => expect(document.querySelector('[data-error="forbidden"]')).toBeTruthy());
  });
});

describe('상품 상세', () => {
  it('운영 관리자: 수정·비활성 버튼, 헤더 필드, 탭 없음', async () => {
    renderAt(`/products/${ID(1)}`);
    await screen.findByRole('heading', { level: 2, name: 'P-001 상품 1' });
    expect(screen.getByRole('button', { name: '수정' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '비활성' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /되돌리기|삭제/ })).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(document.querySelector('.p-chip.success')!.textContent).toBe('활성');
    expect(document.querySelector('[data-slot="record-fields"]')!.textContent).toContain('1,000.0000');
  });

  it('availableActions 경우별: enabled:false → 비활성 버튼, 활성 상태에 맞는 전환 하나', async () => {
    serverActions = [{ action: 'update', enabled: false, reasonCode: 'ERP_OWNED' }, { action: 'deactivate', enabled: true, reasonCode: null }];
    renderAt(`/products/${ID(1)}`);
    await screen.findByRole('heading', { level: 2, name: 'P-001 상품 1' });
    const edit = screen.getByRole('button', { name: '수정' });
    expect(edit.hasAttribute('disabled') || edit.getAttribute('aria-disabled') === 'true').toBe(true);
    expect(screen.getByRole('button', { name: '비활성' }).hasAttribute('disabled')).toBe(false);
    expect(screen.queryByRole('button', { name: '활성으로 전환' })).toBeNull();
  });

  it('읽기 전용 역할: 서버가 행위를 주지 않으면 편집 버튼을 그리지 않는다', async () => {
    serverActions = [];
    renderAt(`/products/${ID(1)}`, READER);
    await screen.findByRole('heading', { level: 2, name: 'P-001 상품 1' });
    expect(screen.queryByRole('button', { name: '수정' })).toBeNull();
    expect(screen.queryByRole('button', { name: '비활성' })).toBeNull();
    expect(screen.queryByRole('button', { name: '활성으로 전환' })).toBeNull();
  });

  it('비활성 상품: 회색 칩·안내, 활성으로 전환 버튼', async () => {
    renderAt(`/products/${ID(3)}`);
    await screen.findByRole('heading', { level: 2, name: 'P-003 상품 3' });
    expect(document.querySelector('.p-chip.gray')!.textContent).toBe('비활성');
    expect(screen.getByText(/비활성 상품은 새 견적 행에서 선택할 수 없습니다/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '활성으로 전환' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '비활성' })).toBeNull();
  });

  it('비활성 확인 → 취소하면 호출 없음, 확인하면 POST(If-Match·멱등 키) 뒤 활성→비활성 표시·토스트', async () => {
    const user = userEvent.setup();
    renderAt(`/products/${ID(1)}`);
    await screen.findByRole('heading', { level: 2, name: 'P-001 상품 1' });
    const opener = screen.getByRole('button', { name: '비활성' });
    await user.click(opener);
    const dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(server.calls.some((c) => c.path.includes('/actions/'))).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '비활성' })); // 닫은 뒤 초점 복귀
    await user.click(screen.getByRole('button', { name: '비활성' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '비활성으로 바꾸기' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '활성으로 전환' })).toBeTruthy());
    const post = server.calls.find((c) => c.path.endsWith('/actions/deactivate'))!;
    expect(post.method).toBe('POST');
    expect(post.headers.get('If-Match')).toBe('"3"');
    expect(post.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.getByText("'상품 1' 상품을 비활성으로 바꿨습니다.")).toBeTruthy();
    expect(document.querySelector('.p-chip.gray')!.textContent).toBe('비활성');
  });

  it('상태: 로딩 → 정상, 없음(404), 오류(500, 다시 시도)', async () => {
    renderAt(`/products/${ID(1)}`);
    expect(region('product-detail').dataset.state).toBe('loading');
    await screen.findByRole('heading', { level: 2, name: 'P-001 상품 1' });
    cleanup();
    server.mode.getStatus = 404;
    renderAt(`/products/${ID(1)}`);
    await screen.findByText('상품을 찾을 수 없습니다.');
    expect(region('product-detail').dataset.state).toBe('error');
    cleanup();
    server.mode.getStatus = 500;
    renderAt(`/products/${ID(1)}`);
    await screen.findByText('상품을 불러오지 못했습니다.');
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeTruthy();
  });
});

describe('상품 수정 폼', () => {
  async function openEdit(id = 1) {
    const user = userEvent.setup();
    renderAt(`/products/${ID(id)}`);
    await screen.findByRole('heading', { level: 2, name: new RegExp(`P-00${id}`) });
    await user.click(screen.getByRole('button', { name: '수정' }));
    const dlg = await screen.findByRole('dialog');
    return { user, dlg };
  }

  it('판매 단위·기본 세율은 선택 칸(현재 값), 변경 없으면 저장 비활성, 필수가 비면 사유', async () => {
    const { user, dlg } = await openEdit();
    const uom = await within(dlg).findByRole('combobox', { name: /판매 단위/ });
    expect((uom as HTMLSelectElement).value).toBe(ID(9));
    expect(within(dlg).getByRole('combobox', { name: /기본 세율/ })).toBeTruthy();
    expect(dlg.querySelector('[data-readonly-field]')).toBeNull();
    const save = within(dlg).getByRole('button', { name: '저장' });
    expect(save.hasAttribute('disabled')).toBe(true);
    expect(within(dlg).getByText('변경한 내용이 없습니다.')).toBeTruthy();
    await user.clear(within(dlg).getByRole('textbox', { name: /명칭/ }));
    expect(within(dlg).getByText(/필수 항목\(명칭\)/)).toBeTruthy();
  });

  it('바꾼 필드만 PATCH(If-Match = 상세 version, uomId 없음) → 상세 갱신·토스트', async () => {
    const { user, dlg } = await openEdit();
    const name = within(dlg).getByRole('textbox', { name: /명칭/ });
    await user.clear(name);
    await user.type(name, '새 이름');
    await user.click(within(dlg).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const patch = server.calls.find((c) => c.method === 'PATCH')!;
    expect(patch.body).toEqual({ name: '새 이름' });
    expect(patch.headers.get('If-Match')).toBe('"3"');
    expect(patch.headers.has('Idempotency-Key')).toBe(false);
    await screen.findByRole('heading', { level: 2, name: 'P-001 새 이름' });
    expect(screen.getByText("'새 이름' 상품을 수정했습니다.")).toBeTruthy();
  });

  it('단위·세율을 바꾸면 PATCH에 uomId·defaultTaxRateId, 세율을 없음으로 비우면 null', async () => {
    server.rows[0].defaultTaxRateId = ID(8);
    const { user, dlg } = await openEdit();
    await user.selectOptions(await within(dlg).findByRole('combobox', { name: /판매 단위/ }), ID(7));
    await user.selectOptions(within(dlg).getByRole('combobox', { name: /기본 세율/ }), '');
    await user.click(within(dlg).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(server.calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(server.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ uomId: ID(7), defaultTaxRateId: null });
  });

  it('기준가는 문자열 Decimal 그대로 보낸다(Number 변환 없음)', async () => {
    const { user, dlg } = await openEdit();
    const price = within(dlg).getByRole('textbox', { name: /기준가/ });
    await user.clear(price);
    await user.type(price, '1234.5');
    await user.click(within(dlg).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(server.calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(server.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ basePrice: '1234.5' });
  });

  it('코드 중복: 422 INVALID_VALUE가 코드 입력 아래 필드 오류로(서버 문구), 초점은 코드 칸, 입력 유지', async () => {
    const { user, dlg } = await openEdit();
    const code = within(dlg).getByRole('textbox', { name: /코드/ });
    await user.clear(code);
    await user.type(code, 'P-002');
    await user.click(within(dlg).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(code.getAttribute('aria-invalid')).toBe('true'));
    const err = document.getElementById(code.getAttribute('aria-describedby')!.split(' ').at(-1)!)!;
    expect(err.textContent).toContain('이미 사용 중인 상품 코드입니다.');
    expect(document.activeElement).toBe(code);
    expect((code as HTMLInputElement).value).toBe('P-002');
    expect(screen.getByRole('dialog')).toBeTruthy(); // 모달은 열린 채
  });

  it('412: 입력은 그대로, 배너 + 최신 내용 불러오기 뒤 다시 저장하면 새 version으로 성공', async () => {
    server.mode.patchFail = 'conflict';
    const { user, dlg } = await openEdit();
    const price = within(dlg).getByRole('textbox', { name: /기준가/ });
    await user.clear(price);
    await user.type(price, '777');
    await user.click(within(dlg).getByRole('button', { name: '저장' }));
    await within(dlg).findByText(/다른 사용자가 먼저 수정했습니다/);
    expect((price as HTMLInputElement).value).toBe('777'); // 입력 유지
    await user.click(within(dlg).getByRole('button', { name: '최신 내용 불러오기' }));
    await waitFor(() => expect(within(dlg).queryByText(/다른 사용자가 먼저 수정했습니다/)).toBeNull());
    await user.click(within(dlg).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const patches = server.calls.filter((c) => c.method === 'PATCH');
    expect(patches.map((c) => c.headers.get('If-Match'))).toEqual(['"3"', '"4"']);
    expect(server.rows[0]!.basePrice).toBe('777');
  });

  it('ERP 원본: 코드·명칭·유형·판매 단위·기준가는 잠기고 판매 가능(과 기본 세율)만 바꾼다', async () => {
    const { user, dlg } = await openEdit(4);
    expect(within(dlg).getByRole('textbox', { name: /코드/ }).hasAttribute('disabled')).toBe(true);
    expect(within(dlg).getByRole('textbox', { name: /명칭/ }).hasAttribute('disabled')).toBe(true);
    expect(within(dlg).getByRole('textbox', { name: /기준가/ }).hasAttribute('disabled')).toBe(true);
    expect(dlg.querySelector('[data-readonly-field="판매 단위"]')).toBeTruthy();
    await user.click(within(dlg).getByRole('checkbox', { name: /판매 가능/ }));
    await user.click(within(dlg).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(server.calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(server.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ isSellable: false });
  });
});

describe('상품 등록(목록의 신규 상품 → 모달)', () => {
  async function openCreate() {
    const user = userEvent.setup();
    const utils = renderAt('/products');
    await waitFor(() => expect(rowIds()).toHaveLength(3));
    await user.click(screen.getByRole('button', { name: /신규 상품/ }));
    const dlg = await screen.findByRole('dialog');
    return { user, dlg, ...utils };
  }

  it('필수(코드·명칭·판매 단위·기준가)가 비면 저장 비활성 + 사유, 기본 세율은 isDefault 세율', async () => {
    const { dlg } = await openCreate();
    expect(within(dlg).getByRole('button', { name: '저장' }).hasAttribute('disabled')).toBe(true);
    expect(within(dlg).getByText(/필수 항목\(코드, 명칭, 기준가 외 1개\)/)).toBeTruthy();
    const tax = (await within(dlg).findByRole('combobox', { name: /기본 세율/ })) as HTMLSelectElement;
    await waitFor(() => expect(tax.value).toBe(ID(8)));
    const uom = within(dlg).getByRole('combobox', { name: /판매 단위/ });
    expect(within(uom).getByRole('option', { name: '개 (EA)' })).toBeTruthy();
    expect(within(tax).getByRole('option', { name: 'VAT10 10%' })).toBeTruthy();
  });

  it('판매 단위 선택지가 하나도 없으면: 안내가 보이고 저장은 막힌다', async () => {
    server.mode.noUnits = true;
    const { user, dlg } = await openCreate();
    await waitFor(() => expect(dlg.querySelector('[data-state-region="product-uom"][data-state="empty"]')).toBeTruthy());
    expect(within(dlg).getByText(/등록된 판매 단위가 없어/)).toBeTruthy();
    await user.type(within(dlg).getByRole('textbox', { name: /코드/ }), 'P-1');
    await user.type(within(dlg).getByRole('textbox', { name: /명칭/ }), '이름');
    await user.type(within(dlg).getByRole('textbox', { name: /기준가/ }), '10');
    expect(within(dlg).getByRole('button', { name: '저장' }).hasAttribute('disabled')).toBe(true);
    expect(within(dlg).getByText(/판매 단위가 없어 저장할 수 없습니다/)).toBeTruthy();
  });

  it('세율 표시: 문자열 뒤 0만 뺀다(10.0000 → 10%, 10.5000 → 10.5%, 0.0000 → 0%)', () => {
    expect(formatTaxRate('10.0000')).toBe('10%');
    expect(formatTaxRate('10.5000')).toBe('10.5%');
    expect(formatTaxRate('0.0000')).toBe('0%');
    expect(formatTaxRate('10')).toBe('10%');
  });

  it('조회 실패: 선택 칸에 오류 + 다시 시도, 다른 입력 유지, 다시 시도하면 복구', async () => {
    server.mode.lookupFail = true;
    const { user, dlg } = await openCreate();
    await user.type(within(dlg).getByRole('textbox', { name: /코드/ }), 'P-900');
    await waitFor(() => expect(dlg.querySelector('[data-state-region="product-uom"][data-state="error"]')).toBeTruthy());
    server.mode.lookupFail = false;
    await user.click(within(dlg).getAllByRole('button', { name: '다시 시도' })[0]);
    await waitFor(() => expect(within(dlg).getByRole('combobox', { name: /판매 단위/ })).toBeTruthy());
    expect((within(dlg).getByRole('textbox', { name: /코드/ }) as HTMLInputElement).value).toBe('P-900');
  });

  it('입력 → POST(멱등 키, 문자열 Decimal, 선택한 단위·세율) / 코드 중복은 코드 칸 필드 오류 → 고치면 성공해 상세로 이동 + 토스트', async () => {
    const { user, dlg, router } = await openCreate();
    await user.type(within(dlg).getByRole('textbox', { name: /코드/ }), 'P-001'); // 이미 있는 코드
    await user.type(within(dlg).getByRole('textbox', { name: /명칭/ }), '새 상품');
    await user.selectOptions(await within(dlg).findByRole('combobox', { name: /판매 단위/ }), ID(9));
    await user.type(within(dlg).getByRole('textbox', { name: /기준가/ }), '1500.25');
    await user.click(within(dlg).getByRole('button', { name: '저장' }));
    const code = within(dlg).getByRole('textbox', { name: /코드/ });
    await waitFor(() => expect(code.getAttribute('aria-invalid')).toBe('true'));
    expect(within(dlg).getByText('이미 사용 중인 상품 코드입니다.')).toBeTruthy();
    const first = server.calls.find((c) => c.method === 'POST')!;
    expect(first.headers.get('Idempotency-Key')).toBeTruthy();
    expect(first.body).toEqual({ code: 'P-001', name: '새 상품', type: 'GOODS', uomId: ID(9), basePrice: '1500.25', isSellable: true, defaultTaxRateId: ID(8) });
    await user.clear(code);
    await user.type(code, 'P-777');
    await user.click(within(dlg).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/products/${ID(5)}`));
    const keys = server.calls.filter((c) => c.method === 'POST').map((c) => c.headers.get('Idempotency-Key'));
    expect(new Set(keys).size).toBe(2);
    expect(await screen.findByText("'새 상품' 상품을 등록했습니다.")).toBeTruthy();
  });
});

describe('목록 정의', () => {
  it('toParams: 활성 여부·유형 → 계약 필터(isActive·type), 전체는 필터 없음', () => {
    const base = { q: '', sort: 'code', page: 1 };
    expect(productList.toParams({ ...base, filters: { active: 'active', type: '' } }).filters).toEqual({ isActive: true });
    expect(productList.toParams({ ...base, filters: { active: 'inactive', type: 'SERVICE' } }).filters).toEqual({ isActive: false, type: 'SERVICE' });
    expect(productList.toParams({ ...base, filters: { active: 'all', type: '' } }).filters).toEqual({});
  });
});
