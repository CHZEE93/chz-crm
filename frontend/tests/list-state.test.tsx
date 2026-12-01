// @vitest-environment jsdom
/**
 * FE-03c 단위 — URL ↔ 목록 조건 왕복, 목록 맥락 도우미, 그리드 상태 계산, 상태 5종 속성, 페이지 범위.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatCount, pageRange, Pager } from '../src/list/ListParts';
import { listReturnHref, readListContext, returnRowId, withoutPage } from '../src/list/listContext';
import { defaultListState, isFiltered, parseListState, serializeListState, type ListStateDef } from '../src/list/listState';
import { gridStatusOf } from '../src/list/useListQuery';
import { accountList } from '../src/dev/list/defs';
import { stateAttrs, StateRegion } from '../src/ui/states';

afterEach(() => cleanup());

const def: ListStateDef<'status' | 'scope'> = {
  filters: { status: { values: ['open', 'won', 'lost'], default: 'open' }, scope: { values: ['mine', 'all'], default: 'all' } },
  sort: { default: '-lastActivityAt', keys: ['name', 'lastActivityAt', 'expectedAmount'] },
};

describe('URL ↔ 목록 조건', () => {
  it('기본값은 URL에 쓰지 않는다 — 기본 조건 = 빈 검색 문자열', () => {
    expect(serializeListState(def, defaultListState(def)).toString()).toBe('');
  });

  it('왕복: 조건 → URL → 조건이 같다(키 순서 고정: 필터 정의 순 → q → sort → page)', () => {
    const s = { filters: { status: 'won', scope: 'mine' }, q: '세림', sort: 'name', page: 3 };
    const sp = serializeListState(def, s);
    expect(sp.toString()).toBe('status=won&scope=mine&q=%EC%84%B8%EB%A6%BC&sort=name&page=3');
    expect(parseListState(def, sp)).toEqual(s);
  });

  it('정의 밖 키(view 등)는 남기고, 잘못된 값은 기본값으로 읽는다', () => {
    const keep = new URLSearchParams('view=table&status=nope&sort=-secret&page=-2&q=%20%20');
    expect(parseListState(def, keep)).toEqual(defaultListState(def));
    expect(serializeListState(def, { ...defaultListState(def), page: 2 }, keep).toString()).toBe('view=table&page=2');
  });

  it('검색어나 필터가 기본값과 다르면 filtered(빈 결과 = 검색 결과 없음), 정렬·페이지는 상관없다', () => {
    const base = defaultListState(def);
    expect(isFiltered(def, { ...base, sort: 'name', page: 4 })).toBe(false);
    expect(isFiltered(def, { ...base, q: 'x' })).toBe(true);
    expect(isFiltered(def, { ...base, filters: { ...base.filters, scope: 'mine' } })).toBe(true);
  });

  it('목록 정의 → API 파라미터: page·pageSize 50·sort·q·필터 매핑', () => {
    const s = parseListState(accountList.state, new URLSearchParams('status=archived&category=제조&q=가람&page=2'));
    expect(accountList.toParams(s)).toEqual({ page: 2, pageSize: 50, sort: 'name', q: '가람', filters: { status: 'ARCHIVED', category: '제조' } });
  });
});

describe('목록 맥락 도우미', () => {
  it('기록 상태 읽기: 형식이 맞고 같은 목록일 때만', () => {
    const ctx = { path: '/x', search: '?a=1', index: 3 };
    expect(readListContext({ chzList: ctx })).toEqual(ctx);
    expect(readListContext({ chzList: ctx }, '/y')).toBeNull();
    expect(readListContext({ chzList: { ...ctx, index: -1 } })).toBeNull();
    expect(readListContext(null)).toBeNull();
    expect(readListContext({ chzList: { path: '/x' } })).toBeNull();
  });

  it('복귀 링크: 목록 조건 + #r=, 정의를 주면 현재 순번의 페이지로 page를 맞춘다', () => {
    const ctx = { path: '/dev/list/accounts', search: '?category=제조&page=1', index: 120 };
    expect(listReturnHref(null, 'A-1', '/accounts')).toBe('/accounts');
    expect(listReturnHref(ctx, 'A 1', '/accounts')).toBe('/dev/list/accounts?category=제조&page=1#r=A%201');
    expect(listReturnHref(ctx, 'A-1', '/accounts', accountList as never, 120)).toBe('/dev/list/accounts?category=%EC%A0%9C%EC%A1%B0&page=3#r=A-1');
    expect(listReturnHref({ ...ctx, search: '' }, 'A-1', '/accounts', accountList as never, 10)).toBe('/dev/list/accounts#r=A-1');
    expect(returnRowId('#r=A%201')).toBe('A 1');
    expect(returnRowId('#x')).toBeNull();
    expect(withoutPage('?a=1&page=4')).toBe('a=1');
  });
});

describe('그리드 상태 계산', () => {
  const s = (status: 'pending' | 'success' | 'error', isFetching: boolean, itemCount: number | undefined, filtered = false) =>
    gridStatusOf({ status, isFetching, itemCount }, filtered);
  it.each([
    ['첫 조회', s('pending', true, undefined), 'loading'],
    ['재조회(이전 결과 있음)', s('success', true, 50), 'refetching'],
    ['결과', s('success', false, 50), 'ready'],
    ['최초 0건', s('success', false, 0), 'empty'],
    ['조건 0건', s('success', false, 0, true), 'no-results'],
    ['오류', s('error', false, undefined), 'error'],
    ['오류 뒤 다시 시도 중', s('error', true, undefined), 'loading'],
  ])('%s', (_, got, want) => expect(got).toBe(want));
});

describe('상태 5종 식별자·역할', () => {
  it.each([
    ['loading', 'status', 'true'],
    ['empty', 'status', undefined],
    ['no-results', 'status', undefined],
    ['error', 'alert', undefined],
    ['success', 'status', undefined],
  ] as const)('%s → role=%s, aria-busy=%s', (kind, role, busy) => {
    const a = stateAttrs(kind, 'r');
    expect(a.role).toBe(role);
    expect(a['data-state']).toBe(kind);
    expect(a['data-state-region']).toBe('r');
    expect(a['aria-busy'] === true ? 'true' : undefined).toBe(busy);
  });

  it('StateRegion: 속성을 붙인 틀(section 가능)', () => {
    render(
      <StateRegion as="section" kind="error" region="account-list" className="p-card">
        x
      </StateRegion>,
    );
    const el = screen.getByRole('alert');
    expect(el.tagName).toBe('SECTION');
    expect(el.getAttribute('data-state')).toBe('error');
    expect(el.getAttribute('data-state-region')).toBe('account-list');
  });
});

describe('페이지 범위·건수', () => {
  it('범위 계산과 경계', () => {
    expect(pageRange(1248, 1, 50)).toEqual({ pages: 25, page: 1, from: 1, to: 50 });
    expect(pageRange(1248, 25, 50)).toEqual({ pages: 25, page: 25, from: 1201, to: 1248 });
    expect(pageRange(0, 1, 50)).toEqual({ pages: 1, page: 1, from: 0, to: 0 });
    expect(pageRange(10, 9, 50).page).toBe(1);
    expect(formatCount(1248)).toBe('1,248');
  });

  it('Pager: 0건이면 두 버튼 비활성·`0건 중 0–0`, total을 모르면(첫 조회) 범위 없음', () => {
    render(<Pager total={0} page={1} pageSize={50} onPage={() => {}} textId="t" />);
    expect(document.getElementById('t')!.textContent).toBe('0건 중 0–0');
    expect((screen.getByRole('button', { name: '이전 페이지' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '다음 페이지' }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    render(<Pager total={undefined} page={2} pageSize={50} onPage={() => {}} textId="t" />);
    expect(document.getElementById('t')!.textContent).toBe('');
    expect(screen.getByText('–', { exact: false })).toBeTruthy();
  });
});
