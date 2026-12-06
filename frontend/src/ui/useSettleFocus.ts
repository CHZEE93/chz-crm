/**
 * 행위가 성공해 연 버튼이 사라지는 경우의 초점 (screen-spec §1 키보드 행의 "대상이 사라졌으면" 규칙).
 *
 * 예: 영업기회 `실패 처리` 성공 → 버튼이 사라지고 헤더에는 `재개`가 나타난다. 초점은 "그 레코드에서 다음에 할 수 있는 행위"
 * = 헤더 액션 영역의 첫 초점 요소로 간다(없으면 레코드 이름). 종결 칩처럼 초점을 받을 대상이 아닌 요소에는 두지 않는다.
 *
 * 닫힘(Layer 복귀)과 화면 갱신(재조회 렌더)은 어느 쪽이 먼저일지 정해져 있지 않다. 그래서 순서에 기대지 않고
 *   1. 성공으로 닫는 쪽이 `settle()`을 불러 "내가 초점을 정한다"고 알리고(Layer의 자동 복귀는 `useModalFlow().close({ settled: true })`로 끈다),
 *   2. 이 훅이 "레이어가 닫혔고 + 레코드가 갱신됐다(version이 열 때와 다르다)"가 둘 다 참인 첫 커밋에서 한 번만 초점을 옮긴다.
 * 시간 지연(setTimeout)으로 순서를 맞추지 않는다 — 두 사건이 어떤 순서로 와도 같은 커밋 조건에서 같은 목적지가 된다.
 */
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { focusableIn } from './focus';

/** 기본 목적지: 헤더 액션 영역의 첫 초점 요소, 없으면 레코드 이름(제목)에 임시 초점 */
export function nextActionTarget(): HTMLElement | null {
  const actions = document.querySelector<HTMLElement>('[data-slot="record-actions"]');
  const first = actions ? focusableIn(actions)[0] : undefined;
  if (first) return first;
  const h = document.getElementById('rec-name');
  if (h) h.setAttribute('tabindex', '-1');
  return h;
}

export function useSettleFocus({ open, version, find = nextActionTarget }: { open: boolean; version: unknown; find?: () => HTMLElement | null }): () => void {
  const [pending, setPending] = useState(false);
  const openedAt = useRef(version);
  const wasOpen = useRef(open);
  const findRef = useRef(find);
  useLayoutEffect(() => {
    findRef.current = find;
    // 열리는 커밋의 version을 기억한다 — 행위 전의 레코드
    if (open && !wasOpen.current) openedAt.current = version;
    wasOpen.current = open;
  });
  useLayoutEffect(() => {
    if (!pending || open || Object.is(openedAt.current, version)) return;
    setPending(false);
    findRef.current()?.focus();
  }, [pending, open, version]);
  return useCallback(() => setPending(true), []);
}
