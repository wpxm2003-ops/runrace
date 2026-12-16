# 런레이스 첫 이용 개선 A 작업 보고

2026년 12월 16일 KST · `afanc`

- 기준 `29a46c100379f0b8b2e74889313792ec34b72b5b`
- 구현 및 회귀 테스트 `3fb01a0f4bbe0b02feaedf81ecc376b98ec73f5e`

## 변경 사항

- 홈과 첫 방문 안내에서 GPS 기록과 실내 등록을 바로 선택한다. 온보딩을 한 장으로 줄이고 건너뛰기를 상시 표시한다. 두 진입점은 로그인 뒤 원래 선택한 화면으로 돌아온다.
- GPS 대기·권한 오류 화면에 위치 다시 확인, 기기에 맞는 설정 안내, 실내 등록을 제공한다. 0m 종료에서는 계속 기록, 0m 저장, 기록 버리기를 구분한다. 계속 기록을 누르면 재개하고, Escape·바깥 영역·앱 뒤로는 일시정지한 세션을 유지한다. 경로점이 없으면 저장 선택을 숨긴다. 저장은 기기 대기열에 먼저 기록하며, 명시 폐기는 현재 세션에만 적용한다.
- 짧은 GPS 기록의 완료 화면에 실제 저장 거리와 시간, GPS 신호를 확인하는 방법, 다시 도전, 실내 등록, 내일 예약, 상세 보기를 표시한다. 0m 상세에서는 지도 영역을 숨긴다. 탐험 API와 기존 50m 탐험 기준은 유지한다. 0m의 동일 좌표 경로는 새 서버에서 그대로 저장한다. 구버전 서버가 동일 좌표를 거부하면 같은 요청 ID로 첫 점만 보내고 기기의 원본 스냅숏은 그대로 유지한다.
- 홈·운동 전·저장 결과에서 주간 활동과 7일 도전을 구분한다. 도전·첫 GPS 배지·가입 3일 후보는 GPS 300m 이상과 양수 시간을 사용한다. 첫 GPS 알림 사전 안내는 저장 성과 또는 재시도 가능한 배지 수령 응답으로 연결한다. 현지 가입 3일에는 일반 3일 복귀 후보와 겹쳐도 첫 GPS 안내 한 종류만 선택하며 발송 이력을 확인한다. 푸시 수신 설정, 예약의 명시적 알림 선택, 시간대·오프셋·예약 버전 및 실내 사진과 레이스 승인 규칙을 유지한다.
- 카카오 콜백은 시도별 난수 상태를 한 번만 소비한다. 20초 제한 안에 자체 서버와 Firebase 인증을 확인하면 기존 앱 로그인에 반영한다. 취소나 시간 초과가 나면 임시 Firebase 세션을 버리고, 재시도는 사용자가 골랐던 목적지로 새 OAuth 시도를 시작한다.

## B 통합 시 연결 지점

| 흐름 | 위치와 전달할 상태 |
| --- | --- |
| 온보딩·홈 | `WelcomeOnboarding.tsx`에서 노출·GPS 선택·실내 선택·건너뛰기, `HomeContent.tsx`에서 첫 운동 링크 선택. 로그인용 이동 경로와 사용자 화면의 선택을 나눠 센다. |
| GPS 접근 | `WorkoutPageContent.tsx` 시작 버튼·카운트다운 성공, `useWorkoutGpsWarmup.ts` 권한 대기·거부·첫 위치·재시도. 기존 서버 시작 이력은 실제 `session.start` 성공 시에만 발생한다. 재렌더와 연속 위치 콜백을 중복 집계하지 않는다. |
| 종료·저장 | `useWorkoutStop.ts` 종료 선택 노출, 경로점 없음/0m, 계속·저장·폐기·닫기. `useWorkoutSave.ts`에서 최초 저장/대기열/재시도/서버 수락/영구 거절, 0m/1–299m/300m 이상, 배지 수령. 운동 멱등 저장 응답과 화면을 각각 한 번 세고, 대기열의 일시 실패를 최종 거절과 구분한다. |
| 완료·재방문 | `WorkoutCelebration.tsx` 짧은 저장 결과 노출·재도전·실내·상세, `PersonalRunCard.tsx` 예약 폼 열기·알림 선택 여부·서버 예약 결과·다음 날 카드. `PushPermissionPrompt.tsx`에서 동의·나중에·OS 결과를 구분한다. |
| OAuth | `login/page.tsx` 제공자 선택, `kakao/callback/page.tsx`에서 처리·완료·시간 초과·취소·재시도·이메일 충돌. 코드·상태 난수·토큰·원문 URL·이메일·GPS 좌표·증빙 사진은 전달하지 않는다. |

분석 호출과 SB는 B 브랜치 통합에서 연결한다. A는 기존 Flyway 이력과 API 계약 버전 3을 사용한다. 카카오 업데이트 전에 시작한 로그인 요청이 새 콜백 코드로 들어오면 새 시도로 복구해야 한다. 카카오 계약에서 외부 앱으로 상태를 넘기는 방식과 앱 안에서 목적지를 저장하는 방식은 통합 시 한 쌍으로 유지한다.

## 검증 환경

- `scripts/test-backend-postgres.mjs`가 생성한 별도 로컬 PostgreSQL 클러스터를 사용했다. 브라우저마다 임시 DB와 루프백 Spring 포트를 사용했다. OAuth·위치·시간·사진 저장소·푸시 게이트웨이는 합성으로 재현했다. 브라우저의 외부 지도·인증·분석 요청은 가로챘다.
- 프런트엔드 전체 단위 테스트 991건, 최종 변경 구간 단위 테스트 43건을 통과했다. 최종 정적 내보내기의 릴리스 표기는 구현 커밋 SHA와 계약 버전 3이었다.
- 모바일 레이아웃 테스트 20건을 통과했다. 한국어·영어·일본어·중국어·스페인어의 좁은 화면과 레이스 목록·상세를 확인했다. 첫 이용 브라우저에서는 한국어·영어 320/390px, 나머지 세 언어 320px에서 온보딩과 버튼을 확인했다.
- Spring·PostgreSQL 전체 실행에서 1,028건 중 기존 1,027건이 통과했다. 새 브라우저 묶음에서 페이지를 새로고침할 때 합성 권한이 다시 초기값으로 돌아가는 픽스처를 수정한 뒤, 별도 격리 DB에서 새 시나리오 5건이 모두 통과했다. 전체 실행의 실패 1건은 그 묶음이었다. 기존 탐험 브라우저 묶음 내부에서는 비교용 구버전 내보내기가 필요한 선택 사례 1건을 건너뛰었다.
- 새 브라우저는 19초·0m 저장, 경로점 없는 세션의 보존·명시 폐기, Escape·바깥 클릭 후 재개, 오프라인 저장 실패 후 페이지를 다시 열어 대기열 저장, 299m에서 0/2, 300m에서 1/2와 첫걸음, 다음 날 355m에서 2/2를 확인했다. 알림 권한이 없는 상태로 내일 일정을 저장하고 다음 날 홈에서 확인했다. 카카오 20초 제한·취소·콜백 재사용 차단·실내 복귀, 예정 레이스 참가, 사진을 첨부한 실내 저장도 확인했다.
- 기존 브라우저에서 고스트 결과·둘째 러닝, 예약 시각과 알림 해제·중복 발송 방지, NSM 플랜 없음과 가이드 운동의 저장 재시도, 탐험·원본 경로·운동 인사이트가 통과했다. NSM 플랜 조회 12초 재시도와 첫 GPS 배지 재수령 후 알림 사전 안내는 단위 테스트로도 확인했다. 기존 관리자 UID 제한과 GPS 레이스 반영은 Spring 통합 검사에 포함됐다.
- 실기기 Android 앱과 iOS Safari, 실제 카카오·Google OAuth, OS 권한 프롬프트와 FCM 배송은 검증 범위 밖이다. 로컬 커밋과 테스트까지 진행했다.

검증 명령은 프런트의 `npm test -- --maxWorkers=4`, `npm run build`, `npm run test:mobile-layout`과 루트의 `node scripts/test-backend-postgres.mjs --all --browser-prebuilt --pg-bin <로컬 PostgreSQL bin>`이다. 브라우저는 프로젝트에 있는 Playwright와 로컬 Chrome으로 실행했다.

## 합성 모바일 화면

Chrome의 기기 폭과 사용자 에이전트를 모사했다. 이미지와 [첫 이용 브라우저 TAP](../backend/target/first-workout-browser.tap)은 이 작업공간의 `backend/target` 아래에 있다.

| 확인 화면 | 캡처 |
| --- | --- |
| 첫 화면 GPS·실내 선택 | [한국어 320px](../backend/target/first-workout-screens/onboarding-ko-320.png) · [한국어 390px](../backend/target/first-workout-screens/onboarding-ko-390.png) · [영어 320px](../backend/target/first-workout-screens/onboarding-en-320.png) · [영어 390px](../backend/target/first-workout-screens/onboarding-en-390.png) |
| 위치 권한 거부와 기기별 설정 | [Android UA 한국어 320px](../backend/target/first-workout-screens/permission-denied-ko-320.png) · [iPhone UA 한국어 390px](../backend/target/first-workout-screens/permission-denied-ko-390.png) |
| 종료 선택과 19초·0m 저장 | [한국어 종료 320px](../backend/target/first-workout-screens/finish-zero-ko-320.png) · [한국어 저장 390px](../backend/target/first-workout-screens/saved-zero-ko-390.png) · [영어 저장 390px](../backend/target/first-workout-screens/saved-zero-en-390.png) |
| 도전 300m 경계와 다음 날 | [299m](../backend/target/first-workout-screens/saved-299-en-390.png) · [300m 첫걸음](../backend/target/first-workout-screens/saved-300-en-390.png) · [다음 날 홈](../backend/target/first-workout-screens/return-next-day-en-390.png) · [355m 둘째 러닝](../backend/target/first-workout-screens/saved-355-en-390.png) |
| 카카오와 실내 등록 | [카카오 지연 320px](../backend/target/first-workout-screens/kakao-timeout-en-320.png) · [합성 증빙 첨부 320px](../backend/target/first-workout-screens/indoor-with-proof-en-320.png) |
