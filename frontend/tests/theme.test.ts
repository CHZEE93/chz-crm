// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyTheme, currentTheme, resolveTheme, systemTheme } from '../src/theme/theme';

const ROOT = path.resolve(__dirname, '..');
const INIT_JS = readFileSync(path.join(ROOT, 'public/theme-init.js'), 'utf8');

function fakeMatchMedia(dark: boolean) {
  return (query: string) =>
    ({ matches: query.includes('dark') ? dark : !dark, media: query }) as unknown as MediaQueryList;
}

function runInit({ dark, search = '' }: { dark: boolean; search?: string }) {
  window.history.replaceState(null, '', `/${search}`);
  window.matchMedia = fakeMatchMedia(dark);
  // 정적 파일을 그대로 실행한다(브라우저에서 <script src>로 실행되는 것과 같은 코드)
  new Function(INIT_JS)();
}

afterEach(() => {
  const root = document.documentElement;
  delete root.dataset.theme;
  root.style.colorScheme = '';
  window.history.replaceState(null, '', '/');
});

describe('applyTheme — 전환 경로는 data-theme + color-scheme 하나', () => {
  it('dark ↔ light 전환 시 data-theme과 color-scheme이 함께 바뀐다', () => {
    const root = document.documentElement;
    applyTheme('dark');
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(root.style.colorScheme).toBe('dark');
    expect(currentTheme()).toBe('dark');

    applyTheme('light');
    expect(root.getAttribute('data-theme')).toBe('light');
    expect(root.style.colorScheme).toBe('light');
    expect(currentTheme()).toBe('light');
  });

  it('class 등 다른 전환 수단을 건드리지 않는다', () => {
    const root = document.documentElement;
    const before = root.className;
    applyTheme('dark');
    expect(root.className).toBe(before);
    expect(root.classList.contains('dark')).toBe(false);
  });

  it("'system'은 prefers-color-scheme을 따른다", () => {
    expect(resolveTheme('system', { matchMedia: fakeMatchMedia(true) })).toBe('dark');
    expect(resolveTheme('system', { matchMedia: fakeMatchMedia(false) })).toBe('light');
    expect(resolveTheme('light', { matchMedia: fakeMatchMedia(true) })).toBe('light');
    expect(systemTheme({ matchMedia: fakeMatchMedia(true) })).toBe('dark');
  });
});

describe('public/theme-init.js — 첫 그리기 전 초기화(정적 파일)', () => {
  it('시스템 다크면 data-theme=dark, color-scheme=dark', () => {
    runInit({ dark: true });
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('시스템 라이트면 data-theme=light, color-scheme=light', () => {
    runInit({ dark: false });
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  it('URL 등 다른 입력은 보지 않는다(저장값·시스템 설정만 — FE-05)', () => {
    runInit({ dark: false, search: '?theme=dark' });
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('matchMedia가 없는 환경에서도 라이트로 정하고 오류를 내지 않는다', () => {
    window.history.replaceState(null, '', '/');
    const saved = window.matchMedia;
    // @ts-expect-error 일부러 지운다
    delete window.matchMedia;
    expect(() => new Function(INIT_JS)()).not.toThrow();
    expect(document.documentElement.dataset.theme).toBe('light');
    window.matchMedia = saved;
  });

  it('applyTheme과 같은 결과를 만든다(두 경로가 어긋나지 않음)', () => {
    for (const dark of [true, false]) {
      runInit({ dark });
      const fromInit = [document.documentElement.dataset.theme, document.documentElement.style.colorScheme];
      applyTheme(dark ? 'light' : 'dark');
      applyTheme(dark ? 'dark' : 'light');
      expect([document.documentElement.dataset.theme, document.documentElement.style.colorScheme]).toEqual(fromInit);
    }
  });

  it('인라인이 아니라 <head>에서 CSS·앱 스크립트보다 먼저 불러온다', () => {
    const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const head = html.slice(0, html.indexOf('</head>'));
    expect(head).toMatch(/<script src="\/theme-init\.js"><\/script>/);
    expect(head.indexOf('theme-init.js')).toBeLessThan(html.indexOf('/src/main.tsx'));
    // theme-init 외의 인라인 스크립트가 없다
    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)];
    expect(inline).toEqual([]);
  });
});
