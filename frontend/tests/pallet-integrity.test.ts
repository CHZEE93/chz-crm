import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PALLET_PATH, checkLocal, gitBlobSha1, readSource, sha256 } from '../scripts/pallet-integrity.mjs';

describe('pallet.css 원본 무수정', () => {
  it('SHA-256·git blob SHA-1·크기가 source.json(스킬 커밋 dfa09e8)과 같다', () => {
    const result = checkLocal();
    expect(result.problems).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('source.json이 가리키는 커밋이 ADR-004에 기록된 dfa09e8이다', () => {
    const src = readSource();
    expect(src.commit).toBe('dfa09e815d7250a78b20f3b7de0d95b740849c73');
    expect(src.path).toBe('Web_Design_Pallet/assets/pallet.css');
  });

  it('해시 함수가 git hash-object와 같은 방식으로 계산된다', () => {
    // git hash-object 로 확인한 값: 빈 blob
    expect(gitBlobSha1(Buffer.from(''))).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
    expect(sha256(Buffer.from(''))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('한 글자만 바뀌어도 해시가 달라진다(검증이 실제로 동작함)', () => {
    const buf = readFileSync(PALLET_PATH);
    const changed = Buffer.from(buf);
    changed[changed.length - 2] = changed[changed.length - 2] === 0x7d ? 0x7b : 0x7d;
    expect(sha256(changed)).not.toBe(readSource().sha256);
  });

  it('줄 끝이 LF 그대로다(CRLF 변환 없음)', () => {
    expect(readFileSync(PALLET_PATH).includes(0x0d)).toBe(false);
  });
});
