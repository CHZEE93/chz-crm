/*
 * 첫 그리기 전에 테마를 정한다 (ADR-004 v1.0 테마 구조 4).
 * index.html <head>에서 CSS·앱 스크립트보다 먼저, 인라인이 아닌 정적 파일로 불러온다 — CSP script-src 'self'로 허용.
 * 하는 일: <html data-theme="light|dark"> 와 color-scheme 을 정한다. 이 외의 일은 하지 않는다.
 * FE-02 최소판: 시스템 설정(prefers-color-scheme)만 따른다.
 * 저장값(localStorage)·3선택지·OS 변경 감지는 FE-05에서 이 파일과 src/theme/theme.ts에 함께 넣는다.
 * src/theme/theme.ts 의 applyTheme 과 같은 결과를 내야 한다(tests/theme.test.ts가 비교).
 */
(function () {
  var root = document.documentElement;
  var dark = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  var theme = dark ? 'dark' : 'light';
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;
})();
