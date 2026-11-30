import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * 빌드 결과에만 CSP meta를 넣어 "인라인 스크립트 없음"을 브라우저에서 확인한다.
 * (개발 서버는 HMR용 인라인 스크립트를 쓰므로 넣지 않는다.)
 * 운영 CSP는 F-01/배포 단계에서 HTTP 헤더로 옮기는 것을 권한다. meta로는 frame-ancestors를 지정할 수 없다.
 * img-src data: — pallet.css의 .p-input.under 돋보기 아이콘이 data URI SVG이다.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

function cspMeta(): Plugin {
  return {
    name: 'chz-csp-meta',
    apply: 'build',
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }];
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), cspMeta()],
  build: {
    // 브라우저 기본값으로 작은 에셋을 data URI로 인라인하지 않게 한다(CSP 확인을 단순하게).
    assetsInlineLimit: 0,
  },
});
