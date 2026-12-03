// 렌더링 값 기반 대비 전수 검사 — page.evaluate(contrastInPage)로 브라우저 안에서 실행한다.
// FE-03a shell-check에서 옮겨 FE-03c list-check와 함께 쓴다. FE-03c 변경: aria-hidden 장식 글리프는 비텍스트 기준 3:1.
// 보이는 모든 텍스트 노드와 placeholder의 계산된 글자색 × 실효 배경색(조상 배경 합성, opacity 반영) → 대비.
// 승인 예외(비활성 컨트롤, Primary 버튼 글자, 상태 칩, 상태 글자, placeholder)는 exception에 이름을 남긴다.
export function contrastInPage() {
  const parse = (c) => {
    const m = /rgba?\(([^)]+)\)/.exec(c);
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const over = (top, bottom) => ({
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a),
    a: 1,
  });
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const hex = ({ r, g, b }) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
  const bgOf = (el) => {
    const layers = [];
    let image = false;
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') image = true;
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) {
        layers.push(c);
        if (c.a >= 1) break;
      }
    }
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    for (const l of layers.reverse()) bg = over(l, bg);
    return { bg, image };
  };
  const opacityOf = (el) => {
    let o = 1;
    for (let e = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
    return o;
  };
  const exceptionOf = (el) => {
    if (el.closest(':disabled, [aria-disabled="true"]')) return '비활성 컨트롤';
    if (el.closest('.p-btn.primary, .p-btn.strong')) return 'Primary 버튼 글자'; // .strong = 모달 확정용 Primary 강(스킬 원본 흰 글자, 라이트 3.98) — FE-03d
    if (el.closest('.p-chip')) return '상태 칩';
    if (el.closest('.p-st, [class*="p-tag"]')) return '상태 글자';
    return '';
  };
  const describe = (el) => {
    const cls = [...el.classList].slice(0, 3).join('.');
    const p = el.parentElement;
    const pc = p ? `${p.tagName.toLowerCase()}${p.classList.length ? '.' + [...p.classList].slice(0, 2).join('.') : ''} > ` : '';
    return `${pc}${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}`;
  };
  const measureEl = (el, text, kind) => {
    const cs = getComputedStyle(el);
    const fg0 = parse(kind === 'placeholder' ? getComputedStyle(el, '::placeholder').color : cs.color);
    const { bg, image } = bgOf(el);
    if (!fg0) return { text, where: describe(el), fg: cs.color, bg: hex(bg), ratio: null, need: 4.5, exception: 'unparsed' };
    const fg = over({ ...fg0, a: fg0.a * opacityOf(el) }, bg);
    const size = parseFloat(cs.fontSize);
    const bold = Number(cs.fontWeight) >= 700;
    // 보조 기술에서 숨긴 장식 글리프(⚠ 아이콘 등)는 글자가 아니라 그래픽 — 비텍스트 대비 3:1(WCAG 1.4.11). FE-03c에서 추가
    const decorative = !!el.closest('[aria-hidden="true"]');
    const need = decorative || size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
    return {
      text,
      where: describe(el),
      fg: hex(fg),
      bg: hex(bg) + (image ? ' (+배경 이미지)' : ''),
      size: `${size}px/${cs.fontWeight}`,
      ratio: Math.round(ratio(fg, bg) * 100) / 100,
      need,
      exception: kind === 'placeholder' ? 'placeholder' : exceptionOf(el),
    };
  };
  const out = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.textContent.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const el = n.parentElement;
    if (!el || el.closest('[hidden], script, style')) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility !== 'visible' || Number(cs.opacity) === 0) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
    if (!rects.length) continue; // display:none, 접힌 내비의 숨긴 이름, 시각적으로 숨긴 글자
    out.push(measureEl(el, text.slice(0, 40), 'text'));
  }
  for (const el of document.querySelectorAll('input[placeholder], textarea[placeholder]')) {
    if (!el.getClientRects().length || el.value) continue;
    out.push(measureEl(el, `(placeholder) ${el.placeholder}`, 'placeholder'));
  }
  return out;
}
