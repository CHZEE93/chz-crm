/*
 * 첫 그리기 전에 테마를 정한다 (ADR-004 v1.0 테마 구조 4).
 * index.html <head>에서 CSS·앱 스크립트보다 먼저, 인라인이 아닌 정적 파일로 불러온다 — CSP script-src 'self'로 허용.
 * 하는 일: <html data-theme="light|dark">, data-theme-pref, color-scheme 을 정한다. 이 외의 일은 하지 않는다.
 * 규칙(FE-05): 저장값 localStorage['chz-crm-theme']('system'|'light'|'dark', 그 외 값은 무시) → 없으면 system.
 *   system = prefers-color-scheme. 저장소 접근이 막혀 있거나 matchMedia가 없으면 오류 없이 system → 라이트.
 * 이 규칙은 src/theme/theme.ts(initialPreference·resolveTheme·applyPreference)와 같아야 한다.
 * tests/theme.test.ts가 두 파일의 결과를 같은 입력으로 비교한다 — 한쪽만 고치지 않는다.
 * OS 설정 변경 감지·전환은 앱(src/theme/theme.ts)이 맡는다.
 */
(function () {
  var root = document.documentElement;
  var pref = 'system';
  try {
    var stored = window.localStorage.getItem('chz-crm-theme');
    if (stored === 'system' || stored === 'light' || stored === 'dark') pref = stored;
  } catch {
    /* 저장소를 쓸 수 없으면 시스템 설정을 따른다 */
  }
  var theme = pref;
  if (pref === 'system') {
    try {
      theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      theme = 'light';
    }
  }
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-theme-pref', pref);
  root.style.colorScheme = theme;
})();
