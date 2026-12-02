/**
 * 초점 복귀 (screen-spec §1 키보드, FE-03d): 모달·서랍·확인 창을 닫은 뒤 초점을 연 요소로 돌린다.
 *
 *   1. 연 요소가 아직 화면에 있으면 그 요소로.
 *   2. 다시 그려져 없어졌으면 같은 대상의 새 요소로 — `data-focus-key`가 같은 요소.
 *   3. 대상이 사라졌으면 소속 영역(`data-focus-region`)의 첫 초점 요소로(없으면 영역 자체).
 *
 * 메뉴(`ui/Menu.tsx`)의 닫은 뒤 초점 규칙과 같은 뿌리다. 연 요소 표시(`data-focus-key`·`data-focus-region`)는 호출부가 붙인다.
 */

export interface FocusTarget {
  el: HTMLElement;
  key: string | null;
  region: HTMLElement | null;
}

export const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** 지금 초점이 있는 요소를 기억한다(레이어가 열리기 직전에 부른다) */
export function captureFocus(el: Element | null = document.activeElement): FocusTarget | null {
  if (!(el instanceof HTMLElement) || el === document.body) return null;
  return { el, key: el.getAttribute('data-focus-key'), region: el.closest<HTMLElement>('[data-focus-region]') };
}

export function focusableIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)]
    .filter((el) => !el.closest('[hidden], [aria-hidden="true"]'))
    .sort((a, b) => (a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)); // 문서 순서(jsdom은 쉼표 선택자 결과를 선택자 순으로 줄 수 있다)
}

export function restoreFocus(target: FocusTarget | null): void {
  if (!target) return;
  const { el, key, region } = target;
  if (el.isConnected) {
    el.focus();
    return;
  }
  if (key) {
    const same = [...document.querySelectorAll<HTMLElement>('[data-focus-key]')].find((n) => n.getAttribute('data-focus-key') === key);
    if (same) {
      same.focus();
      return;
    }
  }
  const area = region?.isConnected ? region : null;
  if (area) {
    const first = focusableIn(area)[0];
    if (first) first.focus();
    else {
      if (!area.hasAttribute('tabindex')) area.setAttribute('tabindex', '-1');
      area.focus();
    }
  }
}
