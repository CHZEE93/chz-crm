/**
 * 전체 폭 데이터 그리드 (FE-03c) — TanStack Table v9(headless) + 스킬 `.p-table` + 2차 목업 마크업.
 *
 * - 열 정의는 호출부가 넘긴다(`GridColumn`). 정렬 가능한 열의 id = API 정렬 필드 이름.
 * - **서버 정렬**: TanStack Table은 정렬 상태만 다루고(`manualSorting`) 행을 다시 정렬하지 않는다. 헤더 버튼을 누르면
 *   `onSortChange('-field')` → 목록 조건(URL)이 바뀌고 서버가 정렬한 결과가 온다. 정렬 열에는 `aria-sort`.
 * - 숫자·금액 열(`align: 'num'`)은 오른쪽 정렬. 금액 문자열 포맷은 호출부가 FE-03b `formatMoney`로.
 * - **행 클릭 = 상세 열기**: 행 어디를 눌러도 열리지만, 키보드·보조 기술에는 이름 칸의 링크 하나만 있다
 *   (행 자체에는 역할·tabindex 없음 → 한 번만 읽힌다). 행 안의 다른 버튼·링크(`⋯` 등)를 누르면 열리지 않는다.
 * - 행 끝 `⋯` 메뉴(항상 보임)는 `rowMenu`가 항목을 돌려줄 때만. 체크박스 열·열 표시 설정·내보내기는 없다(MVP 제외).
 * - 상태: 영역(`.c-gridbody`)에 `data-state-region`·`data-state`·`aria-busy`·역할을 붙인다(ui/states.tsx 규칙).
 *   재조회 중에는 이전 행을 그대로 두고 `data-state="loading"` + `aria-busy="true"`, 끝나면 해제한다.
 */
import { createColumnHelper, rowSortingFeature, tableFeatures, useTable, type RowData, type SortingState } from '@tanstack/react-table';
import { useMemo, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { Link, useNavigate } from 'react-router';
import { EmptyContent, ErrorContent, LoadingRow, NoResultsContent, type StateKind } from '../ui/states';
import { MenuButton, type MenuItem } from '../ui/Menu';
import { formatSort, parseSort } from './listState';
import type { GridStatus } from './useListQuery';

export interface RowLinkTarget {
  to: string;
  state?: unknown;
}

export interface CellContext {
  /** 행의 유일한 링크(상세 열기)로 감싼다 — 이름 칸에서 `ctx.link(row.name)` */
  link: (children: ReactNode) => ReactNode;
}

export interface GridColumn<T> {
  /** 정렬 가능한 열이면 API 정렬 필드 이름 */
  id: string;
  header: string;
  cell: (row: T, ctx: CellContext) => ReactNode;
  sortable?: boolean;
  /** 처음 누를 때 내림차순(금액·날짜). 기본 오름차순 */
  descFirst?: boolean;
  align?: 'num';
  /** 720px 미만에서 숨기는 우선순위 낮은 열(목업 `c-hide-sm`) */
  hideSm?: boolean;
  /** 고정 폭(px) */
  width?: number;
}

export interface GridStateViews {
  /** `고객사를 불러오는 중입니다.` */
  loadingText: string;
  empty: { title: string; hint?: string };
  noResults: { title: string; hint?: string; onReset?: () => void; cta?: ReactNode };
  onRetry: () => void;
}

export interface DataGridProps<T extends RowData> {
  /** data-state-region (예: `opportunity-list`) */
  region: string;
  labelledBy: string;
  describedBy?: string;
  columns: readonly GridColumn<T>[];
  rows: readonly T[];
  getRowId: (row: T) => string;
  /** 행 → 상세 링크(기록 상태에 목록 맥락) */
  rowTarget: (row: T, index: number) => RowLinkTarget;
  /** 상세로 가기 직전(복귀 위치 기억) */
  onRowOpen?: (row: T, index: number) => void;
  /** `⋯` 빠른 행위. 없거나 빈 배열이면 열을 그리지 않는다 */
  rowMenu?: (row: T) => readonly MenuItem[];
  rowMenuLabel?: (row: T) => string;
  /** 행 메뉴가 열리고 닫힐 때(열릴 때 단건 조회 등) */
  onRowMenuOpenChange?: (row: T, open: boolean) => void;
  sort: string;
  onSortChange: (sort: string) => void;
  status: GridStatus;
  error?: unknown;
  views: GridStateViews;
  selectedId?: string | null;
  containerRef?: RefObject<HTMLDivElement | null>;
}

const features = tableFeatures({ rowSortingFeature });

function dataStateOf(status: GridStatus): StateKind | undefined {
  switch (status) {
    case 'loading':
    case 'refetching':
      return 'loading';
    case 'ready':
      return undefined;
    default:
      return status;
  }
}

function isInteractive(target: EventTarget | null, row: HTMLElement): boolean {
  const el = (target as Element | null)?.closest?.('a, button, input, select, textarea, label, [role="menu"]');
  return !!el && row.contains(el);
}

export function DataGrid<T extends RowData>(props: DataGridProps<T>) {
  const { columns, rows, getRowId, rowTarget, onRowOpen, rowMenu, rowMenuLabel, onRowMenuOpenChange, sort, onSortChange, status, views, containerRef, region } = props;
  const navigate = useNavigate();

  const helper = useMemo(() => createColumnHelper<typeof features, T>(), []);
  const defs = useMemo(
    () =>
      helper.columns(
        columns.map((c) =>
          // 값은 쓰지 않는다(셀은 GridColumn.cell이 그림). 정렬 가능 판정에 accessor가 필요해 행 자체를 돌려준다
          helper.accessor((row: T) => row as unknown as string, {
            id: c.id,
            header: c.header,
            enableSorting: !!c.sortable,
            sortDescFirst: !!c.descFirst,
          }),
        ),
      ),
    [columns, helper],
  );
  const sorting = useMemo<SortingState>(() => {
    const s = parseSort(sort);
    return [{ id: s.key, desc: s.desc }];
  }, [sort]);
  const data = useMemo(() => [...rows], [rows]);

  const table = useTable(
    {
      features,
      columns: defs,
      data,
      getRowId: (row: T) => getRowId(row),
      manualSorting: true,
      enableMultiSort: false,
      enableSortingRemoval: false,
      state: { sorting },
      onSortingChange: (updater) => {
        const next = typeof updater === 'function' ? updater(sorting) : updater;
        const first = next[0];
        if (first) onSortChange(formatSort({ key: first.id, desc: first.desc }));
      },
    },
    (s) => ({ sorting: s.sorting }),
  );

  const colById = useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns]);
  const showMenu = !!rowMenu;
  const kind = dataStateOf(status);
  // 역할: 행이 보이지 않는 상태(첫 로딩·빈·결과 없음)는 status, 오류는 alert. 행이 보일 때(재조회 포함)는 역할 없음 —
  // 표 전체가 라이브 영역이 되지 않게 한다. 전환 알림은 호출부의 LiveAnnouncer가 맡는다.
  const role = status === 'error' ? 'alert' : status === 'loading' || status === 'empty' || status === 'no-results' ? 'status' : undefined;

  const open = (row: T, index: number) => {
    onRowOpen?.(row, index);
    const t = rowTarget(row, index);
    void navigate(t.to, { state: t.state });
  };

  const colSpan = columns.length + (showMenu ? 1 : 0);
  const head = (
    <thead>
      {table.getHeaderGroups().map((g) => (
        <tr key={g.id}>
          {g.headers.map((h) => {
            const c = colById.get(h.column.id)!;
            const cls = [c.align === 'num' ? 'num' : '', c.hideSm ? 'c-hide-sm' : ''].filter(Boolean).join(' ') || undefined;
            if (!c.sortable) {
              return (
                <th key={h.id} scope="col" className={cls} style={c.width ? { width: c.width } : undefined}>
                  {c.header}
                </th>
              );
            }
            const dir = h.column.getIsSorted();
            return (
              <th
                key={h.id}
                scope="col"
                className={cls}
                style={c.width ? { width: c.width } : undefined}
                aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}
              >
                <button className="c-sortbtn" type="button" data-sort={c.id} onClick={h.column.getToggleSortingHandler()}>
                  {c.header}{' '}
                  <span className="c-sort" aria-hidden="true">
                    {dir === 'asc' ? '↑' : dir === 'desc' ? '↓' : '↕'}
                  </span>
                </button>
              </th>
            );
          })}
          {showMenu && (
            <th scope="col" className="c-more-cell">
              <span className="c-sr">빠른 행위</span>
            </th>
          )}
        </tr>
      ))}
    </thead>
  );

  let body: ReactNode;
  if (status === 'loading') {
    body = (
      <table className="p-table" aria-labelledby={props.labelledBy}>
        {head}
        <tbody>
          <LoadingRow colSpan={colSpan} text={views.loadingText} />
        </tbody>
      </table>
    );
  } else if (status === 'empty') {
    body = <EmptyContent title={views.empty.title} hint={views.empty.hint} />;
  } else if (status === 'no-results') {
    body = <NoResultsContent title={views.noResults.title} hint={views.noResults.hint} onReset={views.noResults.onReset} />;
  } else if (status === 'error') {
    body = (
      <div className="c-gridbody-pad">
        <ErrorContent error={props.error} onRetry={views.onRetry} />
      </div>
    );
  } else {
    body = (
      <table className="p-table" aria-labelledby={props.labelledBy} aria-describedby={props.describedBy}>
        {head}
        <tbody>
          {table.getRowModel().rows.map((r, index) => {
            const row = r.original;
            const id = r.id;
            const target = rowTarget(row, index);
            const link = (children: ReactNode) => (
              <Link className="c-rowlink" to={target.to} state={target.state} onClick={() => onRowOpen?.(row, index)} data-row-link="">
                {children}
              </Link>
            );
            const onClick = (e: MouseEvent<HTMLTableRowElement>) => {
              if (isInteractive(e.target, e.currentTarget)) return;
              if (window.getSelection()?.toString()) return; // 글자를 끌어 선택한 경우
              open(row, index);
            };
            const items = rowMenu?.(row) ?? [];
            return (
              <tr key={id} data-row-id={id} aria-selected={props.selectedId === id ? true : undefined} onClick={onClick}>
                {r.getAllCells().map((cell) => {
                  const c = colById.get(cell.column.id)!;
                  const cls = [c.align === 'num' ? 'num' : '', c.hideSm ? 'c-hide-sm' : ''].filter(Boolean).join(' ') || undefined;
                  return (
                    <td key={cell.id} className={cls}>
                      {c.cell(row, { link })}
                    </td>
                  );
                })}
                {showMenu && (
                  <td className="c-more-cell">
                    {items.length > 0 && (
                      <MenuButton
                        className="c-iconbtn"
                        buttonLabel={rowMenuLabel ? rowMenuLabel(row) : '빠른 행위'}
                        menuLabel={rowMenuLabel ? rowMenuLabel(row) : '빠른 행위'}
                        alignEnd
                        items={items}
                        data-focus-key={`more-${id}`}
                        onOpenChange={onRowMenuOpenChange ? (open) => onRowMenuOpenChange(row, open) : undefined}
                      >
                        ⋯
                      </MenuButton>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  }

  return (
    <>
      <div
        ref={containerRef}
        className="c-gridbody"
        data-state-region={region}
        data-state={kind}
        aria-busy={status === 'loading' || status === 'refetching' ? true : undefined}
        role={role}
        aria-live={role === 'status' ? 'polite' : undefined}
      >
        {body}
      </div>
      {status === 'no-results' && views.noResults.cta}
    </>
  );
}
