/**
 * 테마 전환의 유일한 경로: <html data-theme> + color-scheme (ADR-004 v1.0 테마 구조 1·4).
 * 색은 CSS 변수(--p-*, --c-*)가 바꾼다. 컴포넌트는 테마로 분기하지 않는다.
 *
 * FE-02 범위: 속성 전환만. 3선택지 UI·localStorage 저장·OS 변경 감지·인쇄 라이트 고정은 FE-05.
 */
export type Theme = 'light' | 'dark';
export type ThemePreference = Theme | 'system';

export function systemTheme(win: Pick<Window, 'matchMedia'> = window): Theme {
  return win.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function resolveTheme(pref: ThemePreference, win: Pick<Window, 'matchMedia'> = window): Theme {
  return pref === 'system' ? systemTheme(win) : pref;
}

export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}

export function currentTheme(root: HTMLElement = document.documentElement): Theme {
  return root.dataset.theme === 'dark' ? 'dark' : 'light';
}
