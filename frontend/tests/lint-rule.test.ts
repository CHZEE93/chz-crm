import { ESLint, RuleTester } from 'eslint';
import { fileURLToPath } from 'node:url';
import tseslint from 'typescript-eslint';
import { afterAll, describe, expect, it } from 'vitest';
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
    const eslint = new ESLint({ cwd });
    const [result] = await eslint.lintText(violating, { filePath: 'src/__lint_fixture__.tsx' });
    const ours = result!.messages.filter((m) => m.ruleId === 'chz/no-theme-escape');
    expect(ours.map((m) => m.messageId).sort()).toEqual(
      ['arbitraryColor', 'arbitraryColor', 'arbitraryColor', 'arbitraryColor', 'darkVariant', 'inlineColor'].sort(),
    );
    expect(ours.every((m) => m.severity === 2)).toBe(true);
  });

  it('같은 설정에서 위반이 없는 코드는 통과한다', async () => {
    const eslint = new ESLint({ cwd });
    const ok = 'export const Ok = () => <div className="grid gap-2 bg-surface text-text-2 p-btn primary" />;';
    const [result] = await eslint.lintText(ok, { filePath: 'src/__lint_fixture_ok__.tsx' });
    expect(result!.messages.filter((m) => m.ruleId === 'chz/no-theme-escape')).toEqual([]);
  });
});
