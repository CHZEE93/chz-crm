import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import chz from './eslint-rules/tailwind-guard.js';

export default defineConfig([
  globalIgnores(['dist', 'node_modules', 'docs', 'src/styles/vendor', '.compare-tmp']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommended, reactHooks.configs.flat.recommended],
    languageOptions: { globals: globals.browser },
  },
  {
    // 화면 코드: 테마·색 단일 원천 규칙 (dark: 변형, 임의 색 값, style 속성 색 값 금지)
    files: ['src/**/*.{ts,tsx,js,jsx}'],
    plugins: { chz },
    rules: { 'chz/no-theme-escape': 'error' },
  },
  {
    // 색 리터럴 금지(FE-FU): 모든 TS/TSX. 테스트·검사 스크립트·규칙 자신은 색 문자열을 다뤄야 하므로 제외
    files: ['**/*.{ts,tsx}'],
    ignores: ['tests/**', 'scripts/**', 'eslint-rules/**'],
    plugins: { chz },
    rules: { 'chz/no-color-literal': 'error' },
  },
  {
    files: ['**/*.{js,mjs}'],
    extends: [js.configs.recommended],
  },
  {
    files: ['scripts/**', 'eslint-rules/**', 'tests/**', '*.config.{js,ts}'],
    languageOptions: { globals: globals.node },
  },
  {
    // page.evaluate()로 브라우저에서 실행되는 함수가 들어 있다
    files: ['scripts/compare.mjs', 'scripts/shell-check.mjs', 'scripts/contrast-in-page.mjs', 'scripts/list-check.mjs', 'scripts/detail-check.mjs', 'scripts/form-check.mjs', 'scripts/login-check.mjs', 'scripts/theme-check.mjs', 'scripts/customer-check.mjs', 'scripts/opportunity-check.mjs', 'scripts/lead-check.mjs', 'scripts/live-lead-flow.mjs', 'scripts/live-opportunity-flow.mjs', 'scripts/live-kanban-move-flow.mjs', 'scripts/live-customer-flow.mjs', 'scripts/catalog-check.mjs', 'scripts/live-catalog-flow.mjs', 'scripts/task-check.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ['public/**/*.js'],
    languageOptions: { sourceType: 'script', globals: globals.browser },
  },
]);
