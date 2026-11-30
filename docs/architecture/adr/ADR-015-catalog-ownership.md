# ADR-015: 상품 카탈로그 소유권과 ERP 품목 마스터 ID 매핑

- 상태: **Accepted · 2026-11-30 (오너 결정 반영)** · 제안 2026-11-29 · 오너 결정 D-8

## 맥락
- [사실] master-prompt §5-E: 영업용 품목·서비스, CRM 카탈로그와 ERP 품목 마스터 간 소유권·ID 매핑 정책 필요, BOM/MRP 없음.
- `[DE mvp-scope 경계]`: CRM은 영업명·설명·표시가·선택 여부·견적 스냅샷, ERP는 Item ID·운영 단위·재고/생산 속성. `[DE E2]` 매핑 = 기업·연동 대상·품목 ID와 대상 Item/UOM 조합, 단위 불일치는 자동 변환 없이 조치 필요.

## 결정
1. **MVP(ERP 없음)**: CRM `product`가 원본(`master_source='CRM'`), 코드 기업 내 유일.
2. **매핑**: 공통 `external_ref(company, system, target_id, entity_type='PRODUCT', entity_id, external_id, external_code, external_uom)`. MVP에서도 Mock ERP용 가상 매핑을 시드해 매핑 점검(P1 "ERP 매핑 점검")과 미매핑 ACTION_REQUIRED를 검증.
3. **ERP 도입 시**: ERP 품목 마스터가 원본. 코드 기준 초기 매칭 → 매핑 생성 → `master_source='ERP'` 전환, 미매칭은 관리자 검토. 이후 ERP 원본 필드(코드·명칭·단위·기준가·활성)는 CRM에서 읽기 전용, `erp.item.upserted`로 갱신. CRM은 영업 속성만 소유.
4. 견적 라인은 항상 스냅샷 → 이관 전후 과거 견적 불변. 수주 요청 라인에 `productCrmId`·`erpItemId`·`productCode`·단위를 모두 보냄.

## 대안
- 처음부터 "ERP 마스터의 사본"으로 설계(CRM에서 품목 생성 불가): ERP가 없는 MVP에서 품목을 만들 수 없음.
- CRM이 영구 원본 + ERP로 전파: ERP의 재고·생산 속성 소유와 충돌, master-prompt §6 방향 위배.

## 결과
- (+) MVP 독립 동작, ERP 도입 시 단계적 이관 경로 명확.
- (−) 이관 시점에 데이터 정합 작업(매칭·검토) 필요. 가격 원본 결정(ERP 가격표 vs CRM 표시가)은 ERP 설계 때 확정.

## v0.3 변경
- 수주 요청 페이로드에서 ERP 품목·단위 ID는 상업 스냅샷이 아니라 **전달 시점에 조회하는 매핑 부분**에 둔다(V-17). 매핑을 고친 뒤 재시도하면 상업 스냅샷은 그대로, 매핑만 다시 확인.
- P0 매핑 수단: 연동 요청 상세에서 오류 품목의 Item/UOM 매핑 등록·정정 + 같은 요청 재시도(`PUT /integration/requests/{id}/mappings`). 전체 매핑 관리 화면은 P1(DE 화면 규칙 7).
