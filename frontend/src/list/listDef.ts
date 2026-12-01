/**
 * 목록 정의 — 목록 화면과 그 상세 화면(이전·다음)이 함께 쓴다. 화면 단위(PHASE 3)가 목록마다 하나 만든다.
 */
import type { ListParams } from '../api/list';
import type { ListState, ListStateDef } from './listState';

export interface ListDefinition<T, F extends string = string> {
  /** 목록 경로(`/opportunities`). 행의 상세 경로와 복귀 링크의 기준 */
  path: string;
  /** API 리소스(`opportunities` → `GET /api/v1/opportunities`, 캐시 키 첫 조각) */
  resource: string;
  /** 레코드 명사(버튼 이름 `이전 영업기회: …`, 안내 문구) */
  noun: string;
  /** URL 조건 정의 */
  state: ListStateDef<F>;
  /** 조건 → API 목록 파라미터(필터·범위 매핑). 공통 부분은 `baseListParams` */
  toParams: (state: ListState<F>) => ListParams;
  getId: (row: T) => string;
  /** 이전·다음 버튼 이름, 브레드크럼 현재 항목에 쓰는 레코드 이름 */
  getLabel: (row: T) => string;
  detailPath: (id: string) => string;
  /** 목록 맥락 이름(`목록(진행중)에 없는 영업기회입니다`의 괄호 안). 없으면 괄호 없이 */
  describe?: (state: ListState<F>) => string;
}
