// pallet.css 원본 무수정 검증용 공용 함수 (scripts/verify-pallet.mjs, tests에서 사용)
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const VENDOR_DIR = fileURLToPath(new URL('../src/styles/vendor/web-design-pallet/', import.meta.url));
export const PALLET_PATH = `${VENDOR_DIR}pallet.css`;
export const SOURCE_PATH = `${VENDOR_DIR}source.json`;

export function readSource() {
  return JSON.parse(readFileSync(SOURCE_PATH, 'utf8'));
}

export function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/** git hash-object 와 같은 값(GitHub contents API의 sha). */
export function gitBlobSha1(buf) {
  return createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
}

export function checkLocal() {
  const buf = readFileSync(PALLET_PATH);
  const src = readSource();
  const actual = { sha256: sha256(buf), gitBlobSha1: gitBlobSha1(buf), bytes: buf.length };
  const problems = [];
  for (const key of ['sha256', 'gitBlobSha1', 'bytes']) {
    if (actual[key] !== src[key]) problems.push(`${key}: expected ${src[key]}, got ${actual[key]}`);
  }
  return { ok: problems.length === 0, actual, expected: src, problems };
}
