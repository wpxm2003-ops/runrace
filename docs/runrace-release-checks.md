# 런레이스 로컬 통합·릴리스 검사

Node, Java 21, Chrome 또는 Playwright Chromium, PostgreSQL 16이 필요하다. 프런트 의존성을 `npm ci`로 설치한 뒤 루트에서 실행한다. `--pg-bin`을 생략하면 임시 PostgreSQL 컨테이너를 사용한다.

```sh
node scripts/test-backend-postgres.mjs --all --browser --pg-bin /path/to/postgres/bin
node scripts/test-backend-postgres.mjs --browser --tests 'PersonalRunBrowserPostgresTest#runsExplorationAndGrowthInMobileBrowser' --pg-bin /path/to/postgres/bin
node --test scripts/tests/release-contract.test.mjs scripts/tests/dependency-compat.test.mjs
bash scripts/tests/deploy-remote.test.sh
```

`--browser`는 가짜 인증·지도 설정으로 정적 웹을 빌드하고, loopback DB와 Spring에서 재러닝, 구간 기록·고스트, 가져오기·탐험·성장 카드 브라우저 시나리오를 실행한다. 시나리오는 공통 Playwright 인증·위치·외부 요청 차단 코드를 사용한다. 모바일 화면과 로그는 `backend/target` 아래에 저장한다. 실행 전에 `RUNRACE_GROWTH_BASELINE`에 점검 기준 웹의 export 경로, `RUNRACE_INSIGHTS_BASELINE`에 원래 구간 기록이 있는 웹의 export 경로를 지정하면 비교를 추가한다. 필요하면 `RUNRACE_LAYOUT_BROWSER_CHANNEL`로 로컬 브라우저 채널을 지정한다.

웹과 API는 독립적으로 배포할 수 있다. 각 릴리스 명령이 격리 브라우저 검사부터 실행한다. 로컬 PostgreSQL 설치를 쓰는 환경에서는 `RUNRACE_VALIDATION_PG_BIN`을 지정한다. 웹은 기록·상세 HTML과 릴리스 계약을 검증한 후 전환하고, API는 지정 커밋 SHA와 현재 웹이 요구하는 호환 버전을 확인한다. 기존 계약 파일이 없는 웹은 버전 1로 처리한다. 웹 버전 3은 API의 버전 3 지원이 먼저 필요하다. 버전 3 API는 기존 버전 1·2 웹과 구역 탐험 API도 지원한다. 웹·API SHA가 달라도 기능 계약이 같으면 별개로 올릴 수 있다.

Android 원격 웹과 내장 웹은 `npm run cap:sync:android` 때 셸 커밋 및 웹 산출물 정보를 기록한다. 원격 모드는 설정된 웹 주소에서 웹·API 계약을 읽는다. 내장 모드에는 동일 커밋에서 빌드한 `frontend/out`과 Gradle 검사에 전달할 대상 API 계약 파일이 필요하다. 웹의 `/runrace-release.txt`와 Spring의 `/api/public/release-contract` 응답을 로컬에서 모의할 때는 각각 `RUNRACE_REMOTE_WEB_CONTRACT`, `RUNRACE_REMOTE_API_CONTRACT`에 합성 파일을 지정한다. 실기기 권한 동의는 별도로 확인한다.

Health Connect 경로는 가져오기 시트의 야외 운동 행에서 개별적으로 요청한다. 개별 권한 취소, 제공자 미지원, 위치 없음, 5,000점 초과는 거리만 가져올 수 있다. 최근 30일 조회 창에서 원본과 유효한 경로가 다시 조회되는 기존 거리 전용 운동은 설정에서 같은 기록을 열어 보완한다. 경로를 보완해도 운동 ID와 거리, 직접 GPS 자격, 기존 레이스 승인을 유지한다. 경로 원본은 계정 내 탐험 집계에만 쓰며 기록 삭제 및 탈퇴 시 지워진다. Play Console의 Health Connect 경로 권한 선언과 새 Android 앱 설치가 필요하다.
