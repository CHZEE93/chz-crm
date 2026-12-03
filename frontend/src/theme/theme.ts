/**
 * 테마 전환의 유일한 경로: <html data-theme> + color-scheme (ADR-004 v1.0 테마 구조 1·4).
 * 색은 CSS 변수(--p-*, --c-*)가 바꾼다. 컴포넌트는 테마로 분기하지 않는다.
 *
 * 선택지 3가지(system | light | dark) — 선택은 localStorage(`chz-crm-theme`)에 둔다. 서버 저장 없음.
 * 규칙(저장 키·값 검사·system 해석·실패 시 라이트)은 public/theme-init.js(첫 그리기 전)와 같아야 한다.
 * tests/theme.test.ts 가 두 파일의 결과가 같은지 비교한다 — 한쪽만 고치지 않는다.
 */
export type Theme = 'light' | 'dark';
export type ThemePreference = Theme | 'system';

export const THEME_STORAGE_KEY = 'chz-crm-theme';
export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark'];

type MediaWin = Pick<Window, 'matchMedia'>;

export function isThemePreference(v: unknown): v is ThemePreference {
  return v === 'system' || v === 'light' || v === 'dark';
}

export function systemTheme(win: MediaWin = window): Theme {
  try {
    return win.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light'; // matchMedia가 없거나 실패하면 라이트
  }
}

export function resolveTheme(pref: ThemePreference, win: MediaWin = window): Theme {
  return pref === 'system' ? systemTheme(win) : pref;
}

/** 저장소를 얻는다. 접근 자체가 막힌 환경(SecurityError 등)에서는 null. */
function storageOf(win: Pick<Window, 'localStorage'>): Storage | null {
  try {
    return win.localStorage ?? null;
  } catch {
    return null;
  }
}

/** 저장된 선택. 없거나 값이 올바르지 않거나 저장소를 못 쓰면 null. */
export function readStoredPreference(win: Pick<Window, 'localStorage'> = window): ThemePreference | null {
  try {
    const v = storageOf(win)?.getItem(THEME_STORAGE_KEY);
    return isThemePreference(v) ? v : null;
  } catch {
    return null;
  }
}

/** 선택을 저장한다. 저장소를 못 쓰면 false — 이번 화면에서만 적용된다. */
export function writeStoredPreference(pref: ThemePreference, win: Pick<Window, 'localStorage'> = window): boolean {
  try {
    const s = storageOf(win);
    if (!s) return false;
    s.setItem(THEME_STORAGE_KEY, pref);
    return true;
  } catch {
    return false;
  }
}

export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}

export function currentTheme(root: HTMLElement = document.documentElement): Theme {
  return root.dataset.theme === 'dark' ? 'dark' : 'light';
}

/** 선택을 해석해 속성에 반영한다. `data-theme-pref`는 선택(system 포함)을 남기는 참고용 속성이다. */
export function applyPreference(pref: ThemePreference, win: Window = window, root: HTMLElement = document.documentElement): Theme {
  const theme = resolveTheme(pref, win);
  applyTheme(theme, root);
  root.dataset.themePref = pref;
  return theme;
}

/** 첫 그리기 전 규칙과 같다: 저장값(올바른 것만) → 없으면 system. */
export function initialPreference(win: Window = window): ThemePreference {
  return readStoredPreference(win) ?? 'system';
}

/** OS 색 설정 변경 감지. `system` 선택일 때만 호출자가 반영한다. 해제 함수를 돌려준다. */
export function watchSystemTheme(onChange: () => void, win: MediaWin = window): () => void {
  let mq: MediaQueryList;
  try {
    mq = win.matchMedia('(prefers-color-scheme: dark)');
  } catch {
    return () => {};
  }
  mq.addEventListener?.('change', onChange);
  return () => mq.removeEventListener?.('change', onChange);
}

/* ---------- 앱 안의 현재 선택 (React는 useThemePreference로 구독) ---------- */
let preference: ThemePreference | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function getPreference(): ThemePreference {
  preference ??= initialPreference();
  return preference;
}

/** 사용자가 고른 선택: 저장 + 반영 + 구독자 알림. */
export function setPreference(pref: ThemePreference): void {
  preference = pref;
  writeStoredPreference(pref);
  applyPreference(pref);
  emit();
}

/**
 * 앱 시작 때 한 번 호출: OS 설정 변경(system 선택일 때)과 다른 탭의 변경(storage 이벤트)을 따라간다.
 * 해제 함수를 돌려준다(테스트용 — 앱은 해제하지 않는다).
 */
export function startThemeSync(win: Window = window): () => void {
  let printing = false;
  const sync = () => {
    preference = initialPreference(win);
    if (printing) applyTheme('light');
    else applyPreference(preference, win);
    emit();
  };
  const onSystem = () => {
    if (getPreference() === 'system' && !printing) {
      applyPreference('system', win);
      emit();
    }
  };
  // 인쇄는 선택과 관계없이 라이트(ADR-004 테마 구조 4). 인쇄가 끝나면 선택대로 되돌린다. 선택 값(저장·상태)은 건드리지 않는다.
  const setPrinting = (on: boolean) => {
    if (on === printing) return;
    printing = on;
    if (on) applyTheme('light');
    else applyPreference(getPreference(), win);
  };
  const onBeforePrint = () => setPrinting(true);
  const onAfterPrint = () => setPrinting(false);
  let printMq: MediaQueryList | null = null;
  const onPrintMq = (e: MediaQueryListEvent) => setPrinting(e.matches);
  try {
    printMq = win.matchMedia('print');
    printMq.addEventListener?.('change', onPrintMq);
  } catch {
    printMq = null;
  }
  win.addEventListener('beforeprint', onBeforePrint);
  win.addEventListener('afterprint', onAfterPrint);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === THEME_STORAGE_KEY) sync();
  };
  sync(); // 첫 그리기 전 스크립트와 같은 결과여야 한다(같은 규칙) — 어긋나 있으면 여기서 맞춘다
  const stop = watchSystemTheme(onSystem, win);
  win.addEventListener('storage', onStorage);
  return () => {
    stop();
    win.removeEventListener('storage', onStorage);
    win.removeEventListener('beforeprint', onBeforePrint);
    win.removeEventListener('afterprint', onAfterPrint);
    printMq?.removeEventListener?.('change', onPrintMq);
  };
}

export function subscribePreference(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** 테스트용: 모듈 상태를 비운다. */
export function resetThemeState(): void {
  preference = null;
  listeners.clear();
}
