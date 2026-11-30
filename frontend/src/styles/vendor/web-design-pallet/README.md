# Web_Design_Pallet `pallet.css` (원본 그대로)

이 폴더의 `pallet.css`는 디자인 스킬 원본을 **한 글자도 고치지 않고** 복사한 파일이다. 고치지 않는다. 바꿀 것이 생기면 `frontend/src/styles/crm-ext.css`(`c-` 접두사, `--c-*` 변수)에 둔다.

| 항목 | 값 |
|---|---|
| 저장소 | `CHZEE93/CHZ_SKILLS` |
| 경로 | `Web_Design_Pallet/assets/pallet.css` |
| 커밋 SHA | `dfa09e815d7250a78b20f3b7de0d95b740849c73` |
| git blob SHA-1 | `4bb3c3a05ab92c4426c0918f946621eb289b52ff` (GitHub contents API의 `sha`와 같음) |
| SHA-256 | `df8665cfe84a7b6c6a03eb37c5ea8c0d291cf933dfb20c2c735b7943e4d42741` |
| 크기 | 21,809 bytes, LF 줄 끝 |
| 가져온 날 | 2026-11-30 |

값은 `source.json`에도 같은 내용으로 있다. 검증:

- `npm run verify:pallet` — 로컬 파일의 SHA-256·git blob SHA-1을 `source.json`과 비교한다.
- `npm run verify:pallet -- --remote` — 위 커밋의 원본을 `gh api`로 다시 받아 바이트 단위로 비교한다(`gh` 로그인 필요).
- `npm test` — `tests/pallet-integrity.test.ts`가 같은 해시 검증을 한다.

줄 끝 변환으로 해시가 깨지지 않도록 `frontend/.gitattributes`에서 이 폴더를 `-text`로 지정했다(이 저장소는 Windows `core.autocrlf=true` 환경에서도 작업된다).

## 받는 방법 (갱신 시)

```sh
gh api "repos/CHZEE93/CHZ_SKILLS/contents/Web_Design_Pallet/assets/pallet.css?ref=<커밋 SHA>" \
  -H "Accept: application/vnd.github.raw" > pallet.css
```

갱신할 때는 이전 SHA와 diff를 검토하고, `source.json`·이 README의 값을 함께 바꾸고, `npm run compare`로 스킬 예제와 다시 비교한다.
