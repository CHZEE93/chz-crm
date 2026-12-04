import { ESLint, RuleTester } from 'eslint';
import { fileURLToPath } from 'node:url';
import tseslint from 'typescript-eslint';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import chz, { checkClassToken } from '../eslint-rules/tailwind-guard.js';

(RuleTester as unknown as { afterAll: typeof afterAll }).afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const rule = chz.rules['no-theme-escape'];
const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
});

tester.run('chz/no-theme-escape', rule as never, {
  valid: [
    '<div className="grid grid-cols-3 gap-3 p-3" />',
    '<div className="bg-surface text-text-2 border-line rounded-card shadow-float" />',
    '<button className="p-btn primary w-full justify-center" />',
    '<div className="w-[var(--p-list-w)] max-w-[1200px] h-[calc(100vh-56px)] text-[13px]" />',
    '<div className="bg-[url(/x.png)] text-(length:--x) grid-cols-[240px_1fr]" />',
    'const c = cond ? "bg-tint" : "bg-surface";',
    '<div style={{ gridTemplateColumns: "var(--p-list-w) 1fr", color: "var(--p-text)" }} />',
    '<a href="#fade">링크</a>',
    'const label = "dark 모드";',
  ],
  invalid: [
    { code: '<div className="dark:bg-surface" />', errors: [{ messageId: 'darkVariant' }] },
    { code: '<div className="md:dark:hover:text-text" />', errors: [{ messageId: 'darkVariant' }] },
    { code: '<div className="[@media(prefers-color-scheme:dark)]:bg-surface" />', errors: [{ messageId: 'darkVariant' }] },
    { code: '<div className="bg-[#fff]" />', errors: [{ messageId: 'arbitraryColor' }] },
    { code: '<div className="text-[#2B2F36]/50" />', errors: [{ messageId: 'arbitraryColor' }] },
    { code: '<div className="border-[rgb(0_0_0)]" />', errors: [{ messageId: 'arbitraryColor' }] },
    { code: '<div className="shadow-[0_0_0_2px_rgba(0,0,0,.2)]" />', errors: [{ messageId: 'arbitraryColor' }] },
    { code: '<div className="[color:red]" />', errors: [{ messageId: 'arbitraryColor' }] },
    { code: '<div className="[background-color:var(--x)]" />', errors: [{ messageId: 'arbitraryColor' }] },
    { code: '<div className="bg-[var(--p-surface)]" />', errors: [{ messageId: 'arbitraryColor' }] },
    { code: '<div className="bg-(--p-surface)" />', errors: [{ messageId: 'arbitraryColor' }] },
    { code: '<div className="text-[color:var(--p-text)]" />', errors: [{ messageId: 'arbitraryColor' }] },
    { code: '<div className="bg-[red]" />', errors: [{ messageId: 'arbitraryColor' }] },
    { code: '<div className="fill-[oklch(60%_0.1_200)]" />', errors: [{ messageId: 'arbitraryColor' }] },
    { code: 'const cls = `p-3 ${on ? "dark:bg-tint" : ""}`;', errors: [{ messageId: 'darkVariant' }] },
    { code: 'const cls = `bg-[#000] ${x}`;', errors: [{ messageId: 'arbitraryColor' }] },
    { code: '<div style={{ color: "#fff" }} />', errors: [{ messageId: 'inlineColor' }] },
    { code: '<div style={{ background: "rgba(0,0,0,.4)" }} />', errors: [{ messageId: 'inlineColor' }] },
  ],
});

describe('checkClassToken 단위', () => {
  it.each([
    ['dark:p-3', 'darkVariant'],
    ['!bg-[#abc]', 'arbitraryColor'],
    ['ring-offset-[#fff]', 'arbitraryColor'],
    ['decoration-[hsl(0_0%_0%)]', 'arbitraryColor'],
  ])('%s → %s', (token, id) => {
    expect(checkClassToken(token).map((p) => p.messageId)).toContain(id);
  });

  it.each(['p-4', 'gap-2', 'w-[232px]', 'text-[12px]', 'bg-surface-box', 'darkness', 'p-btn', 'outline-2'])(
    '%s → 문제 없음',
    (token) => {
      expect(checkClassToken(token)).toEqual([]);
    },
  );
});

describe('저장소 ESLint 설정에서 실제로 잡히는지 (위반 예제 실행 결과)', () => {
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  // 느린 부분은 규칙 검사가 아니라 저장소 설정(eslint.config.js)·플러그인(typescript-eslint, react-hooks) 로딩이다 — 이 테스트가 확인하려는
  // 대상이 "저장소 설정에서 규칙이 켜져 있는가"라 설정을 가볍게 바꿀 수 없다. 그래서 준비를 테스트 본문 밖(beforeAll, 한 번)으로 옮겼다.
  // 이전에는 첫 lintText가 테스트 본문(기본 5초)에 들어가 병렬 부하에서 간헐 실패했다(부하 하 24회 중 13회, 모두 이 테스트 하나).
  // 준비 시간 실측(이 PC, 12코어, 준비만 따로 잼): 부하 없음 약 0.65초(3회 0.64~0.65) · 전체 스위트 4개 동시 실행(약 8배 느려짐) 24회 중
  // 최소 2.8초·중앙값 약 6.4초·최대 21.3초. hook 제한 시간 30초는 그 최대값에 약 40% 여유 — 필요한 최소로 잡은 값이다(전역 제한 시간·재시도는 건드리지 않는다).
  let eslint: ESLint;
  beforeAll(async () => {
    eslint = new ESLint({ cwd });
    await eslint.lintText('export const Warm = 1;', { filePath: 'src/__lint_warmup__.tsx' });
    // 아래 위반 예제와 같은 구문 경로(함수 컴포넌트·JSX·템플릿 리터럴)도 훅에서 한 번 지나간다 — 부하 실측: 준비 뒤에도 첫 테스트 본문이 5~7초
    await eslint.lintText(violating, { filePath: 'src/__lint_warmup2__.tsx' });
  }, 30_000);
  const violating = [
    'export function Bad({ on }: { on: boolean }) {',
    '  return (',
    '    <div className={`p-3 dark:bg-surface ${on ? "bg-[#ff0000]" : ""}`}>',
    '      <span className="text-[rgb(0_0_0)] [color:red] bg-(--p-tint)" style={{ color: "#fff" }}>x</span>',
    '    </div>',
    '  );',
    '}',
  ].join('\n');

  it('src/ 아래 .tsx 위반 예제에서 chz/no-theme-escape 오류 6건', async () => {
    const [result] = await eslint.lintText(violating, { filePath: 'src/__lint_fixture__.tsx' });
    const ours = result!.messages.filter((m) => m.ruleId === 'chz/no-theme-escape');
    expect(ours.map((m) => m.messageId).sort()).toEqual(
      ['arbitraryColor', 'arbitraryColor', 'arbitraryColor', 'arbitraryColor', 'darkVariant', 'inlineColor'].sort(),
    );
    expect(ours.every((m) => m.severity === 2)).toBe(true);
  });

  it('같은 설정에서 위반이 없는 코드는 통과한다', async () => {
    const ok = 'export const Ok = () => <div className="grid gap-2 bg-surface text-text-2 p-btn primary" />;';
    const [result] = await eslint.lintText(ok, { filePath: 'src/__lint_fixture_ok__.tsx' });
    expect(result!.messages.filter((m) => m.ruleId === 'chz/no-theme-escape')).toEqual([]);
  });
});
