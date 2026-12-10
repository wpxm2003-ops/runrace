# 분석 이벤트·측정 정리

RunRace가 남기는 사용 측정값을 한곳에 모은 문서다. 측정은 두 갈래로 나뉜다.

| 갈래 | 어디에 쌓이나 | 무엇을 보나 |
| --- | --- | --- |
| GA4(Firebase Analytics 웹 SDK) | Google Analytics | 이벤트 흐름, 세션, 플랫폼별 사용 |
| 서버 일일 활성 기록 | `user_daily_active`(Flyway V75) | DAU·WAU·MAU, 가입 코호트 재방문율(관리자 화면 `/sb`) |
| 서버 가입 경로 기록 | `users.signup_*`(Flyway V77) | 경로별 가입 수, 가입 7일 안 첫 운동(관리자 화면 `/sb`) |
| 서버 대결 초대 기록 | `race_invite`(Flyway V79) | 초대로 가입한 사람, 데려온 초대자, 초대받은 레이스 참가(관리자 화면 `/sb`), 내가 데려온 친구 수(마이 페이지) |

GA4 코드는 `frontend/src/lib/analytics.ts` 하나에 있다. 앱(Android)도 WebView에서 같은 웹 SDK를 쓰므로 프론트 배포만으로 앱에 반영된다. `NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID`가 없으면 전부 아무 일도 하지 않는다.

## 1. 부팅·세션 (2026-11 추가)

`AnalyticsBootstrap`(`frontend/src/app/_components/AnalyticsBootstrap.tsx`)이 `AppShell`에 한 번 마운트되어 아래 일을 한다.

| 항목 | 언제 | 내용 |
| --- | --- | --- |
| GA4 초기화 | 앱 부팅(첫 렌더 직후) | `initializeAnalytics`. `session_start`·`first_visit`을 만든다. 자동 `page_view`는 `send_page_view: false`로 끄고, 첫 `page_view`는 아래 `trackPageView`가 정제한 주소로 보낸다. 예전에는 첫 `track()` 때야 초기화돼 이벤트 없이 나간 방문이 DAU에서 빠졌다. |
| 사용자 속성 `platform` | 초기화 config에 포함 | `android_app`(Capacitor Android 앱) · `ios_web`(아이폰·아이패드 브라우저/PWA) · `web`(그 밖의 브라우저, 안드로이드 모바일 웹 포함). 판정: `frontend/src/lib/clientPlatform.ts`. iOS 네이티브 앱은 없다. |
| 사용자 ID | 로그인 상태가 정해질 때마다 | `setAnalyticsUser(Firebase UID)`. 로그인 순간뿐 아니라 자동 로그인 복원 때도 호출하고, 로그아웃이면 `null`로 해제한다. 로그인 화면들의 기존 호출도 그대로 남아 있다(중복 호출은 무해). |
| 일일 활성 핑 | 부팅 + 포그라운드 복귀 | 아래 2절. 로그인 사용자만. |

`page_view`는 코드가 직접 보낸다(2026-12-04부터). `AnalyticsBootstrap`이 첫 화면과 경로가 바뀔 때마다 `trackPageView`를 부르고, `page_location`·`page_referrer`는 `sanitizeAnalyticsUrl`로 정제한다(경로 인코딩을 최대 2겹 풀고 운동 경로는 `/workouts/_`·`/workouts/_/share` 템플릿으로, 그 밖의 ID 세그먼트는 `_`로(`/challenges/_/edit`·`/crew/_`·`/training/report/_`), 더 깊거나 잘못된 인코딩이면 경로를 버림. 쿼리는 `utm_source`·`utm_medium`·`utm_campaign`의 고정 캠페인 코드만 — 아래 허용 목록. 프래그먼트 제거). 같은 값을 `setDefaultEventParameters`로 이후 이벤트의 기본값에도 넣는다. 중복 판정은 GA4로 보내지 않는 원본 경로(pathname)로 메모리에서 한다 — 서로 다른 두 기록 상세는 정제 주소가 같아도 각각 page_view다. 같은 경로에서 쿼리(UTM)만 바뀌면 새 page_view로 보지 않는다.

**주인 GA4 설정 필요**: GA4 관리 → 데이터 스트림 → 웹 스트림 → 향상된 측정 → 페이지 조회수 → 고급 설정에서 **"브라우저 기록 이벤트 기반 페이지 변경"을 끈다.** 코드로는 끌 수 없다. 켜 두면 SPA 이동 때 GA4가 정제 안 된 주소로 page_view를 한 번 더 보낸다(중복 집계 + 기록 ID 노출).

`platform`을 GA4 보고서에서 쓰려면 GA4 관리 → 맞춤 정의에서 **사용자 범위 맞춤 측정기준**으로 `platform`을 등록해야 한다(표시 이름은 기본 측정기준 "플랫폼"과 헷갈리지 않게 "클라이언트 플랫폼" 등으로). 등록 전 데이터도 속성 자체는 수집된다.

### 내부 트래픽 제외 (2026-12-10 추가)

운영자 기기에서 나가는 GA4 이벤트에는 `traffic_type=internal`을 붙여 보고서에서 뺀다. 사용자 수가 적어 운영자 사용이 숫자를 크게 흔들기 때문이다.

- 판정: 로그인하면 `AnalyticsBootstrap`이 `detectInternalTraffic`(`frontend/src/lib/internalTraffic.ts`)을 부른다. `GET /api/admin/access`가 204면 운영자다(`/sb`와 같은 기준: `runrace.admin.firebase-uids` 또는 `display-names`). 403이면 그 UID를 `runrace_internal_traffic_checked`에 남겨 다시 묻지 않는다. 네트워크 오류면 남기지 않고 다음 부팅 때 다시 묻는다.
- 표시: 기기 `localStorage`의 `runrace_internal_traffic`. `1`=내부, `0`=운영자가 끔, 없음=판정 전. **기기 단위**라서 운영자가 로그아웃한 뒤의 방문이나 같은 기기의 테스트 계정 사용도 내부로 빠진다.
- 전송: 내부 기기는 GA4 초기화 config에 `traffic_type: "internal"`을 싣고, 세션 중에 판정되면 `setDefaultEventParameters`로 그 뒤 이벤트에 붙인다.
- 끄기: `/sb`의 "이 기기의 GA4 내부 트래픽" 카드. 끄면 `0`으로 남고 새로고침한다(일반 사용자처럼 집계되는지 확인할 때).
- 서버 측정(`user_daily_active`·가입 경로·초대)은 이미 운영자 이름 목록으로 따로 빼므로 이 표시와 무관하다.

**주인 GA4 설정 필요**: GA4 관리 → 데이터 수집 및 수정 → **데이터 필터** → "Internal Traffic" 필터(조건 `traffic_type` = `internal`, 작업 "제외")를 **활성**으로 바꾼다. 처음에는 "테스트" 상태라 걸러지지 않는다. 활성화는 되돌릴 수 없고 지난 데이터에는 적용되지 않는다. 테스트 상태에서는 보고서의 "테스트 데이터 필터 이름" 측정기준으로 미리 확인할 수 있다.

## 2. 서버 일일 활성 핑

- 엔드포인트: `POST /api/activity/ping` (인증 필수), 본문 `{ "platform": "android_app" | "web" | "ios_web", "timeZone": "<기기 IANA 시간대, 선택>" }`
- 응답: `{ "localDate": "yyyy-MM-dd", "recorded": true|false }` — `recorded=false`면 그 날 이미 기록된 것
- 클라이언트(`frontend/src/lib/activityPing.ts`): 부팅·포그라운드 복귀(앱 `appStateChange`, 웹 `visibilitychange`) 때 부르되, 마지막 성공을 `localStorage`의 `runrace_activity_ping`(`uid|기기 현지 날짜`)에 기억해 하루 한 번만 보낸다. 실패하면 기억하지 않아 다음 복귀 때 다시 보낸다. 401이어도 로그인 화면으로 보내지 않는다.
- 서버: 사용자 현지 날짜로 `(user_id, local_date, platform)` 한 행을 `insert … on conflict do nothing`. 같은 날 여러 번, 동시에 와도 한 행이다.
  - 현지 날짜의 시간대는 **핑에 실린 기기 시간대 → `users.time_zone` → `Asia/Seoul`** 순. 기기 값을 먼저 보는 이유: 가입 직후 `users.time_zone`은 기본값 `Asia/Seoul`이고 `LanguageSync`가 기기 값으로 고치기 전에 첫 핑이 먼저 오기 때문이다. 저장값만 쓰면 해외 가입자의 가입 당일 방문이 KST 날짜(대개 다음 날)로 박혀 D1 재방문으로 잘못 잡힌다.
  - 탈퇴하지 않은 사용자만 기록한다. 사용자 행을 `for share`로 읽어, 탈퇴 트랜잭션이 진행 중이면 커밋을 기다린 뒤 건너뛴다(삭제 뒤에 핑 한 행이 남는 경쟁 방지).
- 저장 값: 사용자 ID, 현지 날짜, 플랫폼, 그 날 첫 핑을 받은 서버 시각. **기기 시간대는 날짜 계산에만 쓰고 저장하지 않는다. IP·기기 정보·위치·정확한 사용 시각 흐름도 저장하지 않는다.**
- 보존: 활동 이력과 같은 `runrace.history.retention-days`(기본 365일). `DailyActiveRetentionScheduler`가 매일 04:30 UTC에 정리한다.
- 탈퇴: 탈퇴 익명화 트랜잭션(`AccountWithdrawalTx`)에서 그 사용자의 행을 모두 지운다(개인정보처리방침의 "탈퇴 시 지체 없이 파기"). 그래서 방문 기준 과거 수치는 탈퇴가 생기면 소급해 조금 줄 수 있다.

### 관리자 화면 `/sb` 지표 정의

`GET /api/admin/retention`(관리자 전용)이 계산하고 화면에도 같은 정의를 적어 두었다.

- 날짜는 모두 **사용자 현지 날짜**, "오늘"은 KST 기준. 운영자 계정(대시보드 목록과 같은 이름 목록)은 뺀다.
- 두 기준을 나란히 낸다.
  - **방문 기준**: `user_daily_active` — 로그인 상태로 앱·웹을 연 날. 배포 이후부터 쌓인다.
  - **달리기 기준**: `workout_session.started_at_local`의 날짜 — 운동을 시작한 날. 과거 데이터로 바로 계산된다.
- 오늘 DAU: 오늘 활동한 사용자 수(오늘은 진행 중).
- 최근 7일 평균 DAU: 오늘을 뺀 어제(KST)까지 7일의 일평균. 방문 기준은 수집이 완결되지 않은 날(첫 핑 전 시간이 섞인 날)을 빼고 평균한다. KST 오후 이전에는 서쪽 시간대 사용자에게 "어제"가 아직 진행 중이라 그 몫이 약간 덜 잡힐 수 있다(사용자 대부분이 KST라 영향은 작다).
- WAU / MAU: 오늘 포함 최근 7일 / 30일 동안 한 번이라도 활동한 사용자 수. 창의 첫날이 방문 기준 판정 첫 날(`visitCompleteFromDate`)보다 이르면 화면에 "부분값"으로 표시한다.
- 방문 수집 시작일: 운영자를 뺀 가장 이른 핑의 KST 날짜. 운영자의 배포 전 확인 핑이 시작을 앞당기지 않는다.
- 최근 7일 신규 가입: 현지 가입일이 오늘 포함 최근 7일인 가입자.
- 가입 주 코호트: 현지 가입일 기준 월~일, 최근 8주. 탈퇴 회원 포함.
- **D-n 재방문율**: 가입 후 **정확히 n일째**(가입일 다음 날이 D1) 현지 날짜에 활동한 가입자 비율. 그 사이 다른 날 활동은 세지 않는다.
  - 그 날이 사용자 현지 기준으로 아직 끝나지 않았으면 분모에서 뺀다.
  - 방문 기준은 수집 시작(첫 핑) 전 시간이 섞인 날짜도 판정하지 않는다. 구체적으로 첫 핑 시각을 UTC+14로 본 날짜의 다음 날부터 판정한다 — 보통 배포 당일까지 빠지고, KST 19시 이후에 배포하면 다음 날까지 빠진다.
  - 판정할 사람이 없으면 `—`(0%가 아님). 칸에는 `비율 (활동/판정 가능)`을 함께 쓴다.

## 2-1. 가입 경로(유입 출처) (2026-12 추가)

- 클라이언트(`frontend/src/lib/acquisition.ts`, `AnalyticsBootstrap`이 부름)
  - 앱 부팅 때 들어온 주소의 `utm_source`·`utm_medium`·`utm_campaign`과 바깥 referrer **도메인**을 `localStorage`의 `runrace_acq_touch`에 보관한다. 앱 링크로 앱이 열리면(`DeepLinkBootstrap`) 그 주소의 UTM도 보관한다.
  - 첫 방문 우선이다. 다만 30일이 지났거나, 보관한 값이 직접 유입(빈 값)인데 출처 있는 방문이 오면 바꾼다.
  - 우리 사이트 안 이동과 로그인 중계 사이트(Google·Kakao 로그인, `*.firebaseapp.com` 등)는 referrer로 치지 않는다.
  - 로그인하면 `POST /api/me/acquisition`(인증 필수, 본문 `{ source, medium, campaign, referrerDomain }`)을 계정당 한 번 보낸다(`runrace_acq_reported`에 uid 기억). 실패하면 다음 부팅 때 다시 보낸다.
- 서버: 가입 24시간 안이고 아직 기록 전인, 기능 배포 뒤 가입한 탈퇴 전 계정에만 저장한다. 기존 회원은 소급하지 않고, 한 번 저장한 값은 덮지 않는다. 값은 다시 다듬는다(공백·제어 문자 제거, 길이 제한, source·medium 소문자, referrer는 호스트 이름 형식만).
- 저장 값: 위 네 값과 보고 시각. **전체 referrer 주소·검색어·IP·기기 정보·광고 ID는 저장하지 않는다.** 탈퇴 익명화 뒤에도 집계용으로 남는다(개인 식별 불가).
- 앱 안에서 만든 링크도 같은 칸을 쓴다. 링크에 `?utm_source=invite&utm_campaign=race:<id>`를 붙이거나 코드에서 `rememberAcquisitionTouch({ source: "invite", campaign: "race:<id>" })`를 부른다.
- 하지 않는 것: Play Install Referrer(APK 필요). 그래서 Play 스토어에서 설치해 앱으로 바로 가입하면 직접 유입으로 잡힌다. Play 설치 출처는 아래 링크 꼬리표로 Play Console 획득 보고서에서 본다.

### 링크 꼬리표 규칙

| 위치 | 주소 |
| --- | --- |
| 커뮤니티 글의 웹 링크 | `https://runrace.co.kr/?utm_source=<사이트>&utm_medium=community` (예: `blind`, `dcinside`) |
| 커뮤니티 글의 Play 링크 | `…details?id=com.runrace.app&referrer=utm_source%3D<사이트>%26utm_medium%3Dcommunity` |
| 홈 소개의 Play 링크 | `playStoreUrl("home_intro")` → `utm_source=runrace_web&utm_medium=home_intro` |
| 앱 열기 배너(미설치 시 Play) | `playStoreUrl("app_banner")` → `utm_source=runrace_web&utm_medium=app_banner` |

### 관리자 화면 `/sb` 가입 경로 표

`GET /api/admin/acquisition`(관리자 전용). 기능 배포(V77) 뒤 가입자만 센다. 탈퇴 회원 포함, 운영자 제외.

- 경로: 출처(source) → 없으면 바깥 referrer 도메인("링크 유입") → 둘 다 없으면 "직접 유입". 클라이언트 보고가 없으면 "기록 없음". 같은 출처라도 매체(medium)가 다르면 다른 행.
- 7일 안 첫 운동: 가입 시각부터 7×24시간 안에 시작한(`workout_session.started_at`) 운동 기록이 있는 가입자 수. 시각 비교라 시간대와 무관하다. 아직 7일이 안 지난 사람도 이미 달렸으면 센다.
- 비율: 7일이 지나 판정이 끝난 가입자만으로 낸다. 판정할 사람이 없으면 `—`.

## 2-2. 대결 초대(데려온 사람) (2026-12 추가)

레이스 공유 링크가 곧 초대 링크다. 따로 만든 초대 페이지·보상은 없다.

- 링크: 로그인한 사람이 레이스를 공유하면(상세 머리의 공유 버튼, 1:1 레이스의 "친구에게 대결 신청 보내기") `https://runrace.co.kr/api/share/challenges/<id>?inv=<보낸 사람 users.id>`가 나간다(`lib/raceInvite.ts` `raceShareUrl`). 서버 미리보기 페이지(`SharePageController`)는 `inv`가 표준 UUID 형식일 때만 `/challenges/<id>?inv=...`로 이어 보낸다. 앱 링크로 앱이 열려도(`lib/deepLink.ts`) `inv`를 이어 붙인다.
- 클라이언트 보관: 앱 부팅(`AnalyticsBootstrap`)·앱 링크(`DeepLinkBootstrap`)·레이스 상세 진입 때 주소에서 초대를 읽어 `localStorage`의 `runrace_race_invite`에 보관한다(30일, 마지막 링크 우선). 로그인 화면 주소(`/login?return=/challenges/<id>?inv=...`)의 돌아갈 경로도 읽어, 인앱 브라우저에서 바깥 브라우저로 로그인을 이어 가도 잃지 않는다.
- 가입 경로: 초대를 읽으면 `rememberAcquisitionTouch({ source: "invite", campaign: "race:<id>" }, …, { overrideUnsourced: true })`로 2-1절 가입 경로를 남긴다. 보관한 값에 출처(UTM)가 없으면(직접 유입·바깥 referrer만) 초대로 바꾸고 referrer 도메인은 잇는다. 먼저 온 UTM 출처는 첫 방문 우선대로 둔다(초대자는 아래에 따로 남는다).
- 로그인 뒤 복귀: 참가 버튼 → 로그인 화면 → 그 레이스 상세(`return`에 `inv`까지 실음). 로그인 화면은 로그인되면 `return` 경로로 보낸다(없으면 `/my`).
- 보고: 로그인하면 `POST /api/me/invite`(인증 필수, 본문 `{ inviterId, challengeId }`)를 보낸다. 응답을 받으면(저장·거절 모두) 보관한 초대를 지우고, 네트워크 실패면 남겨 두고 다시 보낸다. 상세 화면에서 자기 링크를 연 것이 보이면 보내지 않고 지운다.
- 서버 저장 조건(`race_invite`, 초대받은 사람당 1행): 가입 24시간 안·탈퇴 전 계정, 초대자는 다른 탈퇴 전 계정, 처음 한 번만(두 번째 초대자·재전송·동시 요청은 무시). 자기 초대는 서비스와 DB 검사 제약 둘 다 막는다. 레이스가 없거나 지워졌으면 레이스 칸만 비운다.
- 저장 값: 초대받은 사람·초대자 id, 레이스 id, 기록 시각. 두 계정의 관계 정보라 둘 중 한 명이 탈퇴하면 행을 지운다(가입 경로 집계 `source=invite`는 남는다).
- 마이 페이지: `GET /api/me/invites` → `{ invitedCount }`(탈퇴한 사람 제외). 1명 이상일 때만 "내가 데려온 친구 N명"을 보인다.
- `/sb` 대결 초대 카드: `GET /api/admin/invites`. 초대로 가입, 데려온 초대자, 초대자 1명당 가입자, 초대받은 레이스 참가 비율. 운영자가 초대받은 행은 빼고 운영자가 보낸 초대는 센다. 링크 방문 수는 GA4 `race_invite_opened`로 본다.
- 하지 않는 것: 보상·포인트·상품, 연락처 초대, 초대 순위표, 카카오 SDK 공유 카드, 앱 미설치 상태를 이어 주는 디퍼드 딥링크(APK 필요). Play 스토어에서 설치해 앱으로 바로 가입하면 초대가 이어지지 않는다.

## 3. GA4 이벤트 목록

기존 이벤트 이름은 바꾸지 않는다. 새 이벤트를 더할 때는 이 표에도 한 줄 더한다. 파일 경로는 `frontend/src/` 기준.

### 로그인·가입

| 이벤트 | 파라미터 | 발생 위치 | 시점 |
| --- | --- | --- | --- |
| `sign_up` | `method`: `google` \| `kakao` | `app/login/page.tsx`, `app/_components/AuthRedirectHandler.tsx`(google), `lib/kakaoAuth.ts`(kakao, 앱) | 로그인 직후 Firebase 계정 생성 시각과 마지막 로그인 시각이 10초 이내일 때 |
| `login` | `method`: `google` \| `kakao` | 위 세 곳 + `app/kakao/callback/page.tsx`(kakao, 웹) | 로그인 완료 |

알려진 빈틈: 웹 카카오 로그인(`app/kakao/callback/page.tsx`)은 `login`만 보내고 `sign_up`은 보내지 않는다. 신규 가입 수는 서버 `users.created_at`으로 세는 것이 정확하다(`/sb` 카드).

### 알림·설정

| 이벤트 | 파라미터 | 발생 위치 | 시점 |
| --- | --- | --- | --- |
| `push_opened` | `type`: 푸시 데이터의 `type`(없으면 `unknown`) | `app/_components/FcmBootstrap.tsx` | 앱에서 알림을 탭했을 때 |
| `push_toggle` | `enabled`: boolean | `app/my/_components/NotificationToggle.tsx` | 내 정보에서 알림 켜고 끄기 성공 |
| `live_progress_toggle` | `scope`: `publicEnabled` \| `crewEnabled`, `enabled`: boolean | `app/my/_components/LiveProgressToggle.tsx` | 실시간 진행률 공개 설정 변경 성공 |

### 레이스·라이벌

| 이벤트 | 파라미터 | 발생 위치 | 시점 |
| --- | --- | --- | --- |
| `race_created` | `crew`: boolean, `pacer`: boolean(페이서 봇을 붙였는지) | `app/challenges/create/page.tsx` | 레이스 생성 성공 |
| `race_joined` | `challengeId`, `crew`: boolean, `goal_km`, `invited`: boolean(초대 링크로 들어와 초대자가 참가자일 때) | `app/challenges/_components/ChallengeDetailContent.tsx` | 레이스 참가 성공 |
| `race_invite_shared` | `challengeId`, `placement`: `header` \| `duel_card` | 같은 파일 | 로그인한 사람이 초대 표시를 붙인 레이스 링크를 공유(공유 시트를 연 시점) |
| `race_invite_opened` | `challengeId` | `lib/raceInvite.ts` | 초대 링크로 들어와 새 초대를 보관(보관 중인 같은 초대를 다시 열면 세지 않음, 로그인한 기존 회원 포함) |
| `race_invite_signup` | `challengeId` | `lib/raceInvite.ts` | 서버가 초대를 기록함(초대로 가입 성사) |
| `rival_added` | — | `app/rivals/_components/RivalAddSection.tsx` | 라이벌 추가 성공 |

### 크루

| 이벤트 | 파라미터 | 발생 위치 | 시점 |
| --- | --- | --- | --- |
| `crew_created` | — | `app/crew/_components/CrewOnboarding.tsx` | 크루 만들기 성공 |
| `crew_joined` | `method`: `code` | `app/crew/_components/CrewOnboarding.tsx` | 초대 코드로 가입 성공 |
| `crew_join_requested` | — | `app/crew/_components/CrewDetailContent.tsx` | 공개 크루 가입 신청 |
| `crew_join_approved` | — | `app/crew/_components/JoinRequestInbox.tsx` | 리더가 가입 신청 승인 |
| `crew_invite_copied` | — | `app/crew/_components/CrewHeaderSection.tsx` | 초대 코드·안내 문구 복사 |
| `crew_nudge_sent` | `variant`: 문구 프리셋 번호 | `app/crew/_components/CrewBoardSection.tsx` | 크루원 찌르기 성공 |
| `crew_match_sent` | `roster_size` | `app/crew/challenge/page.tsx` | 크루 대항전 신청 |
| `crew_match_accepted` | — | `app/crew/match/page.tsx` | 대항전 수락 |
| `crew_match_declined` | — | `app/crew/match/page.tsx` | 대항전 거절 |

### 러닝·기록

| 이벤트 | 파라미터 | 발생 위치 | 시점 |
| --- | --- | --- | --- |
| `running_start` | — | `lib/useWorkoutSessionControls.ts` | GPS 러닝 시작 |
| `running_pause` | — | `lib/useWorkoutSessionControls.ts` | 일시정지 |
| `running_auto_pause` | — | `lib/useWorkoutSession.ts` | 오래 움직임이 없어 자동 일시정지 |
| `running_gps_watch_restart` | `reason`: `foreground` \| `stale` | `lib/useWorkoutSession.ts` | GPS 감시 재시작(앱 복귀, 위치 끊김) |
| `running_end` | `distance_km`, `duration_sec`, `pace`(초/km, 없으면 0), `calories` | `app/workout/_components/useWorkoutSave.ts` | GPS 러닝 저장 성공 |
| `record_saved` | `distance_bucket`: `under_1km` \| `1_3km` \| `3_5km` \| `over_5km`, `type`: `indoor`(실내런만) | `app/workout/_components/useWorkoutSave.ts`(GPS), `app/workout/indoor/page.tsx`(실내) | 기록 저장 성공 |
| `ghost_race_started` | — | `app/workout/_components/useWorkoutGhostRace.ts` | 고스트 레이스 시작 |
| `ghost_race_completed` | `ghost_workout_id`, `result`: `win` \| `loss` \| `tie`, `delta_sec`, `overlap_m` | `app/workout/_components/useWorkoutSave.ts` | 고스트 레이스가 걸린 러닝 저장 |
| `weekly_report_view` | — | `app/records/page.tsx` | 기록 화면에서 주간 통계 열기 |
| `recap_card_saved` | — | `app/records/_components/MonthlyRecapCard.tsx` | 월간 리캡 카드 저장 |

**Health Connect 가져오기는 GA4 이벤트를 보내지 않는다(2026-12-04).** 후보 수, 가져옴·충돌·건너뜀·교체 건수, 연결·권한 상태처럼 Health Connect에서 나온 값은 GA4에 로그인 UID와 함께 쌓이면 "건강 데이터를 분석에 쓰지 않는다"는 개인정보처리방침·Play 건강 데이터 선언과 어긋난다. 그래서 예전의 `health_connect_banner_open`·`health_connect_import`·`health_connect_connect`·`health_connect_disconnect`는 지웠다. 다시 넣지 말 것. 가져온 기록 수는 서버 `workout_session.external_source = 'HEALTH_CONNECT'`로 센다.

공통 경로도 같은 원칙이다(2026-12-04 재리뷰).
- `share_view`·`share_cta_click`·`photo_card_saved`는 `workoutType === "IMPORTED"`면 보내지 않는다. 가져온 기록은 상세 화면에서 공유·사진 버튼이 숨겨지고 공유 API도 소유자 외에는 404다.
- `push_opened`의 `type`은 `lib/pushAnalytics.ts`로 거른다. 가져온 운동의 승인 요청(`workout.import_approval_request`)은 `workout.approval_request`로 합쳐 보낸다. 푸시 라우팅(`data.link`)은 그대로다.
- `page_location`·`page_referrer`는 `sanitizeAnalyticsUrl`로 정제한다. 경로는 URL 인코딩을 최대 2겹 풀어 정규화하고(`/workouts%2F123`, `%77orkouts` 같은 표기 포함) 브라우저처럼 탭·줄바꿈을 지우고 역슬래시를 `/`로 본 뒤(`/workouts%5C123`) 판정한다. 운동 상세·공유 경로는 `/workouts/_`·`/workouts/_/share` 템플릿으로 바꾼다(`.html` 폴백·로케일 접두 포함). 그 밖의 경로는 식별자 세그먼트를 `_`로 바꾼다: 숫자가 하나라도 든 세그먼트(앱 라우트 이름엔 숫자가 없다 — `/challenges/5`·`/challenges/5/edit`·`/crew/9.html`·`/training/report/123`, 날짜·코드 포함), UUID, 20자 이상 대소문자 혼합 토큰(Firebase UID 등). 3겹 이상이거나 잘못된 인코딩이면 경로 전체를 버리고, 정제한 경로를 대입한 뒤 다시 정제해 달라지면(경로를 바꿀 수 없는 주소 등) 주소 전체를 빈 값으로 보낸다. 쿼리는 `utm_source`·`utm_medium`·`utm_campaign`의 고정 캠페인 코드만 남긴다(`analytics.ts`의 `ALLOWED_UTM_VALUES`). source: blind·dc·dcinside·disquiet·geeknews·invite·runrace_web / medium: community·home_intro·app_banner / campaign: launch·show_gn. 목록에 없는 값과 초대 링크의 `race:<id>` 캠페인은 GA4로 보내지 않는다(가입 경로 보관 `acquisition`은 별개). 새 캠페인 코드를 쓰려면 목록에 먼저 추가한다. 로그인 복귀 경로(`?return=/workouts/123`)·`id`·`inv`와 프래그먼트는 지운다. 자동 page_view는 끄고 정제한 page_view를 직접 보낸다(1절).
- **주인 GA4 설정 필요**: 1절의 "브라우저 기록 이벤트 기반 페이지 변경" 끄기. 끈 뒤 DebugView에서 콜드 스타트·화면 이동·뒤로 가기·로그인 복귀·공유 링크·푸시 탭의 page_location/page_referrer를 확인한다.
- 공유 기록과 레이스 운동 목록은 항상 토큰 없이 익명으로 받는다(`anonymousFetch`). 레이스 운동 목록에는 서버가 가져온 기록을 아예 넣지 않는다(구성원 포함). 가져온 기록은 레이스 누적 거리·순위 합계와 구성원 전용 승인 카드에서만 반영·표시된다. 두 응답 모두 SWR 지속 캐시(localStorage)에 남기지 않고(예전 항목은 불러올 때 버리고 바로 다시 씀), 로그아웃하면 SWR 캐시를 모두 비운다.
- 로그아웃은 시작하는 순간 동기로 '로그아웃 중'이 된다(`beginLogout`). signOut이 끝날 때까지 새 토큰 교환·저장 JWT 사용·토큰 저장을 막고 사용자 상태를 즉시 null로 내린다. 이미 진행 중이던 인증 요청도 토큰을 받기 전후·전송 직전·401 재시도 직전에 인증 세대를 확인해 멈춘다. signOut이 실패하면 상태를 풀고 토큰을 지운 뒤 사용자 상태를 되돌리고 "로그아웃하지 못했어요"를 보여 준다(다시 시도 가능). 홈 이동은 성공을 확인한 뒤에만 하고, 진행 중 중복 로그아웃은 막는다.
- 승인 대기·반려 카드(가져온 기록의 거리·시간·출처 앱)는 지속 캐시에 남기지 않고, 이번 마운트에서 현재 uid·레이스 키로 서버 조회에 성공한 뒤에만 그린다. 401·403이면 그 캐시를 지우고, 계정이 바뀌면 다른 계정의 카드 캐시도 지운다. 레이스 상세도 키가 바뀔 때 이전 값을 들고 있지 않는다.

### 공유

| 이벤트 | 파라미터 | 발생 위치 | 시점 |
| --- | --- | --- | --- |
| `share_view` | `workoutType` | `app/workouts/[id]/share/_components/WorkoutShareContent.tsx` | 공유 링크 페이지 열람 |
| `share_cta_click` | `workoutType` | 같은 파일 | 공유 페이지의 "나도 시작하기" 버튼(→ 로그인) |
| `photo_card_saved` | `workoutType`, `layout`, `action`: `upload` \| `download` | `app/workouts/_components/PhotoStatsCard.tsx` | 사진 기록 카드 저장 |

### 훈련(NSM)

| 이벤트 | 파라미터 | 발생 위치 | 시점 |
| --- | --- | --- | --- |
| `nsm_plan_saved` | `weekly_band`(없으면 `unknown`) | `app/training/_hooks/useTrainingPlanBuilder.ts` | 훈련 계획 저장 |
| `nsm_cta_shown` | — | `app/workout/_components/WorkoutCelebration.tsx` | 러닝 축하 화면에 훈련 유도 카드가 실제로 보였을 때(고스트 결과가 있을 때, 7일 1회) |
| `nsm_cta_click` | — | 같은 파일 | 훈련 유도 카드 클릭(→ 훈련 화면) |
| `nsm_block_view` | — | `app/training/report/[id]/_components/NsmBlockReportContent.tsx` | 블록 리포트 열람 |
| `nsm_block_image_saved` | — | 같은 파일 | 블록 리포트 이미지 저장 |
| `nsm_block_cta_click` | — | 같은 파일 | 공유된 블록 리포트의 시작하기 버튼(→ 로그인) |

합계 36종(2026-11-25 기준).
