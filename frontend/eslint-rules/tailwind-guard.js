/**
 * ESLint 로컬 플러그인 `chz` — 테마·색의 단일 원천을 지키는 규칙 (ADR-004 v0.3·v1.0).
 *
 * chz/no-theme-escape
 *   1. Tailwind `dark:` 변형 금지 — 테마 전환 경로는 <html data-theme> 하나뿐이다.
 *      (`[@media(prefers-color-scheme:dark)]:` 같은 임의 변형도 같은 이유로 금지)
 *   2. 임의 색 값 금지 — `bg-[#fff]`, `text-[rgb(0_0_0)]`, `[color:red]`, `border-(color:--x)` 등.
 *      색 유틸리티에 var()/(--x) 를 직접 넣는 것도 금지한다. 테마 이름(bg-surface, text-text-2 …)을 쓴다.
 *   3. JSX style 속성 안의 색 값 금지 — style={{ color: '#fff' }}.
 *
 * 문자열 리터럴·템플릿 리터럴의 모든 토큰을 검사한다(className 조립 위치와 무관하게 잡기 위해).
 */

const COLOR_LITERAL = /#[0-9a-f]{3,8}(?![0-9a-z_-])|(?<![a-z0-9])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(/i;

// 색을 받는 Tailwind 유틸리티 접두사 (값 부분이 [..] 또는 (..)일 때만 검사)
const COLOR_UTILITY = /^-?(?:bg|text|border(?:-[xytrblse])?|outline|ring(?:-offset)?|inset-ring|fill|stroke|decoration|accent|caret|shadow|inset-shadow|drop-shadow|text-shadow|from|via|to|divide|placeholder|scrollbar(?:-thumb|-track)?)$/;

// 색을 받는 CSS 속성 (임의 속성 [prop:value])
const COLOR_PROPERTY = /^(?:color|background(?:-color)?|border(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?(?:-color)?|outline(?:-color)?|fill|stroke|box-shadow|text-shadow|text-decoration(?:-color)?|caret-color|accent-color|column-rule(?:-color)?|scrollbar-color|--[\w-]+)$/i;

// 색 유틸리티에서 허용하는 비색 타입 힌트 (예: text-[length:12px], bg-[url(...)])
const NON_COLOR_HINT = /^(?:length|size|percentage|number|integer|ratio|position|url|image|family-name|absolute-size|relative-size|line-width|bg-size|angle|vector):/i;
const NON_COLOR_VALUE = /^(?:\d|\.\d|calc\(|min\(|max\(|clamp\(|url\(|linear-gradient|radial-gradient|conic-gradient)/i;

/** 최상위(괄호 밖) 구분자로 나눈다. */
function splitTopLevel(str, sep) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of str) {
    if (ch === '[' || ch === '(') depth++;
    else if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/**
 * 한 토큰(클래스 하나)을 검사해 문제 목록을 돌려준다.
 * @param {string} token
 * @returns {{ messageId: string, data: Record<string,string> }[]}
 */
export function checkClassToken(token) {
  const problems = [];
  if (!token || token.length > 300) return problems;
  const parts = splitTopLevel(token, ':');
  if (parts.length < 1) return problems;
  const variants = parts.slice(0, -1);
  let base = parts[parts.length - 1] ?? '';

  for (const v of variants) {
    const name = v.replace(/^[!@]/, '');
    if (/^dark$/i.test(name) || /^dark\//i.test(name) || /prefers-color-scheme/i.test(name)) {
      problems.push({ messageId: 'darkVariant', data: { token } });
      break;
    }
  }

  base = base.replace(/^!|!$/g, '');

  // 임의 속성: [prop:value]
  const prop = /^\[([^:\]]+):(.+)\]$/.exec(base);
  if (prop) {
    const [, name, value] = prop;
    if (COLOR_PROPERTY.test(name.trim()) || COLOR_LITERAL.test(value)) {
      problems.push({ messageId: 'arbitraryColor', data: { token } });
    }
    return problems;
  }

  // 접두사-[값] 또는 접두사-(값)
  const arb = /^(-?[a-z][a-z0-9-]*?)-(\[(.+)\]|\((.+)\))(?:\/.*)?$/i.exec(base);
  if (arb) {
    const prefix = arb[1];
    const value = (arb[3] ?? arb[4] ?? '').trim();
    const isParenShorthand = arb[4] !== undefined;
    if (COLOR_LITERAL.test(value)) {
      problems.push({ messageId: 'arbitraryColor', data: { token } });
    } else if (COLOR_UTILITY.test(prefix)) {
      const v = value.replace(/^color:/i, '');
      const hintedColor = /^color:/i.test(value);
      const nonColor = NON_COLOR_HINT.test(value) || NON_COLOR_VALUE.test(value);
      if (hintedColor || (!nonColor && (isParenShorthand || /^var\(/i.test(v) || /^--/.test(v) || /^[a-z]+$/i.test(v)))) {
        problems.push({ messageId: 'arbitraryColor', data: { token } });
      }
    }
  }
  return problems;
}

/** 문자열 안의 모든 토큰을 검사한다. */
export function checkClassString(str) {
  const out = [];
  for (const token of str.split(/\s+/)) {
    for (const p of checkClassToken(token)) out.push(p);
  }
  return out;
}

function isInsideStyleAttribute(node) {
  for (let n = node.parent; n; n = n.parent) {
    if (n.type === 'JSXAttribute') return n.name && n.name.name === 'style';
    if (n.type === 'Program') return false;
  }
  return false;
}

const noThemeEscape = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Tailwind dark: 변형과 임의 색 값을 금지한다 — 색은 var(--p-*) 를 가리키는 테마 이름으로만 쓴다.',
    },
    schema: [],
    messages: {
      darkVariant:
        '"{{token}}": dark: 변형은 금지입니다. 테마는 <html data-theme> 하나로만 바꾸고 색은 var(--p-*) 테마 이름이 따라갑니다 (ADR-004 v1.0 테마 구조 2).',
      arbitraryColor:
        '"{{token}}": 임의 색 값은 금지입니다. bg-surface, text-text-2 처럼 var(--p-*)/var(--c-*)를 가리키는 테마 이름을 쓰세요 (ADR-004 v0.3).',
      inlineColor: 'style 속성에 색 값("{{value}}")을 직접 쓰지 마세요. var(--p-*) 또는 테마 이름 클래스를 쓰세요.',
    },
  },
  create(context) {
    function reportString(node, str) {
      for (const p of checkClassString(str)) context.report({ node, messageId: p.messageId, data: p.data });
      if (isInsideStyleAttribute(node) && COLOR_LITERAL.test(str)) {
        context.report({ node, messageId: 'inlineColor', data: { value: str } });
      }
    }
    return {
      Literal(node) {
        if (typeof node.value === 'string') reportString(node, node.value);
      },
      TemplateElement(node) {
        reportString(node, node.value.cooked ?? node.value.raw);
      },
    };
  },
};

const plugin = {
  meta: { name: 'chz', version: '0.1.0' },
  rules: { 'no-theme-escape': noThemeEscape },
};

export default plugin;
