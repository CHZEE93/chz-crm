/** 한글 조사 — 받침이 있으면 `을`, 없으면 `를`(토스트 `세림전자를 등록했습니다.`) */
export function eulReul(word: string): '을' | '를' {
  // 끝의 괄호·따옴표·공백은 읽지 않는다(`한빛정밀(보관)` → 보관 → 을)
  const last = word.replace(/[\s)\]}」』>'"’”.,]+$/u, '').slice(-1);
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 === 0 ? '를' : '을';
  if ('013678'.includes(last) && last !== '') return '을'; // 영·일·삼·육·칠·팔
  return '를';
}
