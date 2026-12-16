# 런레이스 신규 이용 계측 · B 통합 안내

기준은 `origin/main`의 `29a46c100379f0b8b2e74889313792ec34b72b5b`다. B는 수집 API, 개인정보 선택 처리, 집계, 관리자 `/sb`를 구현했다. 홈·온보딩·인증·운동·재방문 화면과 훅의 연결은 A+B 통합에서 이 문서의 체크리스트를 적용한다.

## 관리자 화면

- 오늘·7일·30일은 조회 시각을 포함한 **한국 달력일의 신규 가입 코호트**다. 가입은 제공자와 상관없이 `users.created_at`을 쓴다. 현행 대시보드 제외 이름, 활성 관리자 허용 UID, 추가 시험 UID를 제외한다. 신규 패널에서는 탈퇴와 명시적 분석 거부도 제외한다. 기존 목록·유입·재방문 API는 기존 정의를 사용하므로 분모가 다를 수 있다.
- GPS 실제 시작은 서버의 `WORKOUT_STARTED`다. GPS 저장과 실내 저장은 보존된 직접 등록 운동의 저장 시각을 쓴다. 유효 GPS는 300m 이상이면서 운동 시간이 양수인 기록이다. 유효 실내는 거리와 시간이 각각 양수인 기록이다. 가져온 건강 운동과 삭제된 운동은 집계 범위 밖이다. 레이스 참가는 성공 이력과 남아 있는 참가 행을 확인하고, 생성자의 자동 참가와 동일 레이스의 이력·참가 행 이중 계산을 제외한다.
- **첫 화면 → 첫 버튼**, **가입 완료 → 첫 버튼**, **가입 완료 → 첫 확인 행동**의 관측 인원을 시간 구간별로 표시한다. 마지막 지표는 GPS 시작·직접 저장·레이스 참가·성공한 예약의 최초 관측을 쓴다. 버튼 이벤트는 실제 사용자 선택에만 발행한다. 저장 성공·화면 노출·자동 요청·딥링크는 버튼 선택과 별도로 취급한다. 마지막 관측 단계로 앱 종료나 이탈 원인을 판단할 수 없다.
- **0m 후 24시간**의 대상은 첫 유효 GPS 전 0m GPS를 저장한 계정이다. 0m 다음의 실제 GPS 시작과 첫 유효 GPS 저장을 각각 센다. 기존 시작 이력은 1분 안의 시작을 합치므로, 0m 완료 안내에서 실제로 이어진 GPS 시작은 승인된 `ZERO_RETRY_STARTED` 관측이 보완한다. 화면 이벤트 5초 구간과 저장 시각이 겹치는 경우엔 같은 구간도 포함한다. 운동 시간은 기록 자체의 시간이다. 다음 날 일일 방문은 가입자의 현지 달력 기준 다음 날의 포그라운드 핑이다. 첫 관측 핑 전부터 시작하는 현지 D1은 수집 범위 밖으로 표시한다. 첫 핑 이후의 개별 누락과 당시 여행·시간대 변경은 집계로 복구할 수 없다.
- **가입 후 7일 재운동**은 가입 시각부터 168시간 미만에 저장한 유효 GPS 중 첫 기록과 다른 더 늦은 현지 운동 날짜에 유효 GPS가 한 건 더 있는 계정이다. 운동 날짜는 각 원본의 `started_at_local`을 사용한다. 실내는 별도 전환으로 표시한다.
- 24시간, D1, 168시간의 관측 기간을 채운 계정만 해당 비율의 분모에 들어간다. 5명 미만이면 분자·분모와 소표본 표시만 제공한다. 화면·버튼 데이터는 수집 기준일·해당 기간 가입 수·실제 이벤트가 관측된 가입 수를 함께 표시한다. 구버전 사용, 동의 미선택, 브라우저 저장소 차단, 전송 누락 여부는 이 집계에서 확인할 수 없다.
- 예약 성공은 `PUT /api/personal-running/plan`이 성공한 직후 기록할 수 있다. 이전 예약 테이블에는 예약을 선택한 시각과 취소 전 과거 저장 이력이 없으므로 예약 전환은 연결 이후에만 관측된다.

## A 호출부 연결

`frontend/src/lib/firstUseEvents.ts`의 `FirstUseKind`는 파라미터 없는 이벤트 목록이다. 화면과 실제 클릭 핸들러에서 기존 상태·API 동작과 독립적으로 호출한다. 권한 결과는 권한 상태 전이, 신호 결과는 GPS 신호 상태 전이에서 한 번씩 호출한다. 새로고침과 React 재실행 시 동일 노출의 재발행을 피하도록 화면 생명주기에서 중복을 제어한다.

| 화면·처리 | 호출 예 |
| --- | --- |
| 첫 홈이 실제로 표시됨 | `HOME_VIEW`. 기존 버튼의 사용자 클릭에서 `HOME_GPS_TAP`, `HOME_INDOOR_TAP`, `HOME_RACE_TAP`. |
| 온보딩 | `ONBOARDING_VIEW`, `ONBOARDING_COMPLETE`. 실제 클릭은 `ONBOARDING_NEXT_TAP`, `ONBOARDING_SKIP_TAP`, `ONBOARDING_GPS_TAP`, `ONBOARDING_INDOOR_TAP`, `ONBOARDING_RACE_TAP`. 건너뛰기를 완료로 중복 발행할지는 완료의 UI 정의에 맞추되 단계 전환마다 발행하지 않는다. |
| 로그인·신규 가입 | 실제 사용자 선택에 `LOGIN_KAKAO_TAP`, `LOGIN_GOOGLE_TAP`, `LOGIN_RETRY_TAP`. 신규 흐름의 OAuth/카카오 및 자체 JWT 교환 성공 이후에만 같은 탭의 승인된 사전 동의를 `handoffFirstUseSignup`으로 넘긴다. 가입 완료와 운동 시작 결과는 서버에서 확인한다. |
| 위치·GPS | `LOCATION_GRANTED`, `LOCATION_DENIED`, `LOCATION_UNAVAILABLE`과 `GPS_FIX_READY`, `GPS_FIX_TIMEOUT`, `GPS_FIX_UNAVAILABLE`을 구분한다. 실제 버튼에 `GPS_START_TAP`, `LOCATION_RETRY_TAP`, `LOCATION_SETTINGS_TAP`, `INDOOR_FALLBACK_TAP`. 웜업·자동 권한 조회·카운트다운·NSM 요청은 클릭을 발생시키지 않는다. |
| 실내 | 실제 화면 진입 시 `INDOOR_VIEW`. 유효 저장은 기존 서버의 운동 행으로 확인한다. |
| 운동 종료 선택 | 0m 대화상자에서 실제 선택에 `ZERO_KEEP_TAP`, `ZERO_DISCARD_TAP`, `ZERO_SAVE_TAP`. 1–299m 안내가 열리는 구현이라면 같은 사용자 선택에 `SHORT_KEEP_TAP`, `SHORT_DISCARD_TAP`, `SHORT_SAVE_TAP`. 저장 후 다시 시작·실내 이동 클릭에는 `ZERO_RETRY_TAP`, `ZERO_INDOOR_TAP`. 0m 완료 안내에서 GPS 재시작을 골랐고 이후 카운트다운을 거쳐 실제 시작에 성공했을 때 `ZERO_RETRY_STARTED`를 발행한다. 시작 취소·실패에는 발행하지 않는다. 최초 GPS 시작과 저장은 서버 기록을 사용한다. |
| 러닝 예약·레이스 | `RESERVATION_OPEN_TAP`, `RESERVATION_SAVE_TAP`, `RACE_JOIN_TAP`은 실제 클릭. `RESERVATION_SAVED`는 예약 API 성공 응답으로 확정한 뒤 한 번 발행한다. 레이스 참가 성공은 서버 데이터로 확인한다. |
| 앱 복귀·연결 복구·로그아웃 | 승인 상태를 읽은 뒤 `flushFirstUseEvents`로 대기 이벤트를 재전송한다. 실패한 가입과 로그아웃·계정 변경에는 `clearFirstUseEvents`를 적용한다. 다음 날 방문은 기존 일일 핑이 집계한다. 앱 종료 추정 이벤트는 사용하지 않는다. |

```ts
// 승인된 선택적 분석 설정을 읽어 전달한다. 저장되지 않은 상태는 null이다.
const context = { user, consent: optionalAnalyticsConsent, internal: isInternalTest };
trackFirstUse("GPS_START_TAP", context); // 실제 클릭 핸들러
trackFirstUse("LOCATION_DENIED", context); // 관측한 권한 결과

// 가입 전에 같은 탭에서 승인된 경우의 예
trackFirstUse("ONBOARDING_GPS_TAP", { consent: optionalAnalyticsConsent });
void handoffFirstUseSignup({ user: provisionedUser, consent: optionalAnalyticsConsent })
  .then((accepted) => { /* 다음 이벤트에 사용할 동의 상태 동기화 */ });

// authenticated settings 화면
const current = await getFirstUseConsent(user);
void setFirstUseConsent(user, false).then((confirmed) => {
  /* 기기에서는 바로 거부 유지. 미확정이면 다음 인증·연결 시 서버 철회를 재시도. */
});
```

- 서버는 같은 탭 사전 동의 전달 시 활성 RunRace 계정 생성 30분 이내인지 확인한다. 기존 거부를 사전 동의로 덮어쓰지 않는다. 기존 로그인 응답에는 서버 신규 여부 플래그가 없으므로 연결부는 확정된 신규 흐름에서 이 헬퍼를 호출한다. 신규 여부를 확정할 수 있는 플래그를 A에서 제공하지 않는 경로에서는 서버 계정 생성 시각 검증으로 오래된 계정의 전달을 제한하되, 사전 이벤트 전달이 필요한 흐름의 가입 판정은 통합 테스트로 확인한다.
- 인증 후 기기와 서버가 모두 승인한 상태에서만 전송한다. 승인 확인 전엔 `null`을 사용한다. 설정 저장의 실패·오프라인 상태에서 UI 행동을 대기시키지 않는다. 사용자가 거부를 누르면 기기 선택은 즉시 거부로 저장하고 큐를 비운 뒤, 서버 확인까지 연결 복구 때 재요청한다. 동의 변경 호출은 같은 UI에서 순서대로 처리한다. GPC·DNT와 내부 표시도 클라이언트·서버의 해당 범위에서 수집을 막는다.
- 로그인 전 이벤트는 같은 탭 `sessionStorage`에 최대 16건을 두고, 30분 지난 항목은 꺼낼 때 버린다. 확인된 가입 뒤 승인된 흐름에서만 넘긴다. 브라우저 탭을 새로 시작하거나 WebView가 바뀌면 해당 연결은 관측되지 않을 수 있다. 인증 후 큐는 메모리 최대 48건, 재시도 가능 시간 24시간이다. 기존 자체 JWT를 인증 헤더에만 쓰며 계측이 토큰 교환을 시작하지 않는다.

## 수집 및 마이그레이션

- `V96__first_use_measurement.sql`은 동의와 이벤트 전용 테이블을 추가한다. 통합 전 A의 Flyway 번호와 겹치는지 확인한다. 충돌하면 아직 운영에서 적용되지 않은 통합 측 파일의 버전만 조정하고 전체 마이그레이션을 빈 격리 DB에서 다시 검증한다.
- `GET /api/admin/first-use`는 기존 활성 계정·관리자 Firebase UID 검증을 사용한다. 응답은 집계이며 `Cache-Control: no-store`다. 기존 API 계약 및 NSM 12초, 탐험 50m, 운동 기록 저장 형식에는 변경이 없다.
- `/api/activity/first-use/{consent,events}`는 기존 인증을 사용한다. 클라이언트 이벤트는 무작위 이벤트 ID, 허용 목록의 유형, 5초 단위 시각만 전달한다. 서버는 이벤트를 기존 내부 계정 UUID에 연결한다. 요청 2 KiB·배치 16건·계정당 120건, 가입 후 첫 7일, 조회 대상 최대 30일을 적용한다. 이벤트의 원문 보존은 일일 정리로 최대 37일 기준이며, 거부·탈퇴 시 해당 이벤트를 삭제한다. 좌표·GPS 경로·사진·이메일·원문 URL·자유 입력·기기 식별자·인증 자격증명은 이벤트에 저장하지 않는다. 외부 분석 SDK와 새 외부 분석 목적지는 없다.
- 기본값에서는 선택 행동 수집이 꺼져 있다. 통합 검증용 격리 환경에서만 `RUNRACE_FIRST_USE_COLLECTION_FROM`에 수집 기준 ISO 시각을, 프런트 빌드에 `NEXT_PUBLIC_FIRST_USE_ANALYTICS_ENABLED=1`을 설정한다. `RUNRACE_FIRST_USE_EXCLUDED_FIREBASE_UIDS`에는 쉼표로 구분한 추가 내부·테스트 UID를 지정할 수 있다. 등록되지 않은 일반 시험 계정은 운영 데이터와 자동 구분할 수 없으므로 테스트 UID를 명시한다.
- 최종 연결 검증에서는 카카오·Google 및 앱 경로의 신규 판정, 승인·거부·철회, 0m·짧은 운동 버튼을 누른 뒤 실제 서버 결과, 오프라인 복구와 탭·계정 전환을 각각 확인한다. 기존 자체 JWT가 준비된 이후 연결한다. 기존 GA4 및 기존 재방문 집계의 정책은 이 변경 범위에 포함하지 않았다.
