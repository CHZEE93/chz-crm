// @vitest-environment jsdom
// FE-05: 3선택지 저장·복원, OS 설정 변경 감지, 인쇄 라이트 고정, 저장소 차단, theme-init.js ↔ theme.ts 규칙 일치.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  THEME_STORAGE_KEY,
  applyPreference,
  getPreference,
  initialPreference,
  readStoredPreference,
  resetThemeState,
  setPreference,
  startThemeSync,
  writeStoredPreference,
} from '../src/theme/theme';

const INIT_JS = readFileSync(path.resolve(__dirname, '../public/theme-init.js'), 'utf8');
const root = () => document.documentElement;

/** 리스너를 받는 가짜 matchMedia — OS 설정(dark)과 인쇄(print)를 바꿀 수 있다 */
function mediaController(initial: { dark: boolean; print?: boolean }) {
  const state = { dark: initial.dark, print: initial.print ?? false };
  const lists: { q: string; ls: Set<(e: MediaQueryListEvent) => void> }[] = [];
  window.matchMedia = ((q: string) => {
    const ls = new Set<(e: MediaQueryListEvent) => void>();
    lists.push({ q, ls });
    return {
      get matches() {
        return q.includes('dark') ? state.dark : q.includes('print') ? state.print : false;
      },
      media: q,
      addEventListener: (_: string, l: (e: MediaQueryListEvent) => void) => ls.add(l),
      removeEventListener: (_: string, l: (e: MediaQueryListEvent) => void) => ls.delete(l),
    } as unknown as MediaQueryList;
  }) as typeof window.matchMedia;
  const fire = (kind: 'dark' | 'print', value: boolean) => {
    state[kind] = value;
    for (const l of lists.filter((x) => x.q.includes(kind))) for (const f of l.ls) f({ matches: value } as MediaQueryListEvent);
  };
  return { fire };
}

function runInit(dark: boolean) {
  window.matchMedia = ((q: string) => ({ matches: q.includes('dark') ? dark : !dark, media: q }) as unknown as MediaQueryList) as typeof window.matchMedia;
  new Function(INIT_JS)();
}

function blockStorage() {
  const desc = Object.getOwnPropertyDescriptor(window, 'localStorage');
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get() {
      throw new DOMException('denied', 'SecurityError');
    },
  });
  return () => {
    if (desc) Object.defineProperty(window, 'localStorage', desc);
  };
}

beforeEach(() => {
  window.localStorage.clear();
  resetThemeState();
});
afterEach(() => {
  window.localStorage.clear();
  resetThemeState();
  delete root().dataset.theme;
  delete root().dataset.themePref;
  root().style.colorScheme = '';
});

describe('3선택지 저장·복원', () => {
  it('선택을 저장하고 되읽는다(system·light·dark), 올바르지 않은 값은 무시한다', () => {
    expect(readStoredPreference()).toBeNull();
    for (const p of ['system', 'light', 'dark'] as const) {
      expect(writeStoredPreference(p)).toBe(true);
      expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe(p);
      expect(readStoredPreference()).toBe(p);
    }
    window.localStorage.setItem(THEME_STORAGE_KEY, 'purple');
    expect(readStoredPreference()).toBeNull();
    expect(initialPreference()).toBe('system');
  });

  it('setPreference: 저장 + data-theme·color-scheme·data-theme-pref 반영 + getPreference', () => {
    mediaController({ dark: false });
    setPreference('dark');
    expect([root().dataset.theme, root().style.colorScheme, root().dataset.themePref]).toEqual(['dark', 'dark', 'dark']);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(getPreference()).toBe('dark');
    setPreference('system');
    expect([root().dataset.theme, root().dataset.themePref]).toEqual(['light', 'system']);
  });

  it('저장된 선택이 새로 시작한 앱에서 복원된다', () => {
    mediaController({ dark: false });
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    const stop = startThemeSync();
    expect(getPreference()).toBe('dark');
    expect(root().dataset.theme).toBe('dark');
    stop();
  });
});

describe('OS 설정 변경 감지 — 시스템 선택일 때만', () => {
  it('시스템 선택이면 OS 변경을 따라가고, 라이트·다크 고정이면 무시한다', () => {
    const mc = mediaController({ dark: false });
    const stop = startThemeSync();
    expect(root().dataset.theme).toBe('light');
    mc.fire('dark', true);
    expect([root().dataset.theme, root().style.colorScheme]).toEqual(['dark', 'dark']);
    mc.fire('dark', false);
    expect(root().dataset.theme).toBe('light');
    setPreference('light');
    mc.fire('dark', true);
    expect(root().dataset.theme).toBe('light');
    setPreference('dark');
    mc.fire('dark', false);
    expect(root().dataset.theme).toBe('dark');
    stop();
  });

  it('해제 뒤에는 따라가지 않는다', () => {
    const mc = mediaController({ dark: false });
    const stop = startThemeSync();
    stop();
    mc.fire('dark', true);
    expect(root().dataset.theme).toBe('light');
  });

  it('다른 탭의 변경(storage 이벤트)을 따라간다', () => {
    mediaController({ dark: false });
    const stop = startThemeSync();
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'dark' }));
    expect(root().dataset.theme).toBe('dark');
    expect(getPreference()).toBe('dark');
    stop();
  });
});

describe('인쇄 — 라이트 고정(선택·저장값은 그대로)', () => {
  it('beforeprint/afterprint: 인쇄 중 light, 끝나면 선택대로', () => {
    mediaController({ dark: true });
    const stop = startThemeSync();
    setPreference('dark');
    window.dispatchEvent(new Event('beforeprint'));
    expect([root().dataset.theme, root().style.colorScheme]).toEqual(['light', 'light']);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    window.dispatchEvent(new Event('afterprint'));
    expect(root().dataset.theme).toBe('dark');
    stop();
  });

  it('print 미디어 변경도 같게 처리하고, 인쇄 중 OS 변경은 라이트를 깨지 않는다', () => {
    const mc = mediaController({ dark: true });
    const stop = startThemeSync();
    expect(root().dataset.theme).toBe('dark'); // 시스템 = 다크
    mc.fire('print', true);
    expect(root().dataset.theme).toBe('light');
    mc.fire('dark', false);
    mc.fire('dark', true);
    expect(root().dataset.theme).toBe('light');
    mc.fire('print', false);
    expect(root().dataset.theme).toBe('dark');
    stop();
  });
});

describe('저장소 접근이 막힌 환경', () => {
  it('읽기·쓰기가 던져도 오류 없이 시스템 설정을 따르고, 이번 화면에는 전환된다', () => {
    mediaController({ dark: true });
    const restore = blockStorage();
    try {
      expect(readStoredPreference()).toBeNull();
      expect(writeStoredPreference('light')).toBe(false);
      expect(initialPreference()).toBe('system');
      const stop = startThemeSync();
      expect(root().dataset.theme).toBe('dark');
      expect(() => setPreference('light')).not.toThrow();
      expect(root().dataset.theme).toBe('light');
      stop();
    } finally {
      restore();
    }
  });

  it('theme-init.js도 던지지 않고 시스템 설정을 따른다', () => {
    const restore = blockStorage();
    try {
      runInit(true);
      expect(root().dataset.theme).toBe('dark');
      expect(root().dataset.themePref).toBe('system');
    } finally {
      restore();
    }
  });
});

describe('theme-init.js ↔ theme.ts 규칙 일치 (저장값 × OS 설정 전수)', () => {
  const STORED: (string | null)[] = [null, 'system', 'light', 'dark', 'purple', '', 'DARK'];
  for (const stored of STORED) {
    for (const dark of [true, false]) {
      it(`저장값 ${JSON.stringify(stored)} · OS ${dark ? '다크' : '라이트'} → 두 경로의 결과가 같다`, () => {
        if (stored !== null) window.localStorage.setItem(THEME_STORAGE_KEY, stored);
        runInit(dark);
        const fromInit = [root().dataset.theme, root().dataset.themePref, root().style.colorScheme];
        delete root().dataset.theme;
        delete root().dataset.themePref;
        root().style.colorScheme = '';
        applyPreference(initialPreference(window), window, root());
        expect([root().dataset.theme, root().dataset.themePref, root().style.colorScheme]).toEqual(fromInit);
        // 기대값 자체도 규칙대로: 올바른 저장값은 그대로, 아니면 시스템
        expect(fromInit[0]).toBe(stored === 'light' || stored === 'dark' ? stored : dark ? 'dark' : 'light');
      });
    }
  }

  it('저장 키가 두 파일에서 같다', () => {
    expect(INIT_JS).toContain(`'${THEME_STORAGE_KEY}'`);
  });
});
