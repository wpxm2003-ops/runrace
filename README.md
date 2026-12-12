# RunRace

## UI Guide

- App WebView dropdown rule: [docs/frontend-ui-guidelines.md](docs/frontend-ui-guidelines.md)

친구와 함께하는 러닝 대결 앱

---

## 로컬 실행

### 1. DB 실행

```bash
cd infra
docker compose up -d
```

### 2. 백엔드 실행

`backend/src/main/resources/application-local.yml` 파일 생성 (gitignore 등록됨):

```yaml
app:
  aws:
    access-key: 발급된_액세스키
    secret-key: 발급된_시크릿키
```

```powershell
cd backend
$env:FIREBASE_SERVICE_ACCOUNT_PATH="C:\path\to\firebase-service-account.json"
$env:MAVEN_OPTS="-Xmx512m"; ./mvnw spring-boot:run
```

기본 포트: `8081`

### 3. 프론트엔드 실행

```bash
cd frontend
npm run dev
```

### PostgreSQL 통합 테스트

저장소 루트에서 `node scripts/test-backend-postgres.mjs`를 실행하면 별도 PostgreSQL 16
컨테이너를 로컬 임시 포트에 띄워 통합 테스트를 실행합니다. Flyway 전체 마이그레이션과
Hibernate 스키마 검증을 거친 새 테스트 DB만 사용하고, 실행 후 컨테이너를 정리합니다.

- 전체 백엔드 테스트 포함은 `node scripts/test-backend-postgres.mjs --all`.
- 로컬 PostgreSQL 16 바이너리 사용은 `node scripts/test-backend-postgres.mjs --pg-bin "<PostgreSQL bin 경로>"`.

---

## Android APK 빌드

### 준비

[Android Studio](https://developer.android.com/studio) 설치 후 `frontend/android/local.properties` 생성:

```
sdk.dir=C\:\\Users\\<사용자명>\\AppData\\Local\\Android\\Sdk
```

### 디버그 빌드

```bash
cd frontend
npm run build
npm run cap:sync:android
```

> `cap:sync:android`는 `npx cap sync android` 앞에 `scripts/ensure-cap-webdir.mjs`를 붙인 래퍼다. 원격 서버 모드(`CAPACITOR_SERVER_URL`)처럼 `out/`이 없는 상태에서도 sync가 통과하도록 최소 webDir을 만들어 준다.

```powershell
cd frontend\android
.\gradlew assembleDebug
```

APK 위치: `frontend/android/app/build/outputs/apk/debug/app-debug.apk`

### 릴리스 빌드 (서명)

`frontend/android/keystore.properties` 생성 (gitignore 등록됨):

```
storeFile=릴리스_키스토어_경로
storePassword=...
keyAlias=...
keyPassword=...
```

`storeFile`은 `frontend/android` 기준 상대경로다. 이 파일이 없으면 `signingConfigs.release`가 빈 채로 빌드돼 서명 없는 산출물이 나온다(`frontend/android/app/build.gradle`).

버전은 같은 `build.gradle`의 `versionCode` / `versionName`을 올린다.

```powershell
cd frontend\android
.\gradlew assembleRelease   # APK → app/build/outputs/apk/release/
.\gradlew bundleRelease     # AAB(Play 업로드용) → app/build/outputs/bundle/release/
```

### Google 로그인 (네이티브)

APK WebView에서는 `signInWithPopup`이 Chrome으로만 열리고 앱으로 돌아오지 않는다. 그래서 웹 팝업 대신 `@capacitor-firebase/authentication` 네이티브 로그인을 쓴다.

**`No credentials available` 오류** — 새 개발 PC나 새 `debug.keystore`를 쓸 때마다 재발한다. 그 키의 SHA-1이 Firebase에 없어서 `google-services.json`에 Android OAuth 클라이언트가 들어가지 않은 것이 원인이다.

1. SHA-1 추출: **저장소 루트에서** `.\scripts\android-debug-sha1.ps1` (스크립트는 `frontend/`가 아니라 루트에 있다)
2. Firebase Console → 프로젝트 설정 → Android 앱(`com.runrace.app`) → **지문 추가**에 등록
3. `google-services.json`을 **다시 다운로드**해서 `frontend/android/app/google-services.json` 교체
4. 파일 안 `oauth_client`에 `"client_type": 1`(Android)이 있는지 확인

```json
"client_type": 1,
"android_info": { "package_name": "com.runrace.app", "certificate_hash": "..." }
```

`"client_type": 3`(웹)만 있으면 2번이 아직 반영되지 않은 것이고, APK에서 오류가 그대로 난다.

Play 배포본에서만 로그인이 실패하는 경우도 같은 원인이다. Play 앱 서명을 쓰면 Google이 업로드 키가 아닌 **앱 서명 키**로 재서명하므로, Play Console → 설정 → 앱 서명의 SHA-1도 위 절차대로 Firebase에 등록하고 `google-services.json`을 다시 받아야 한다.

---

## EC2 배포

테스트를 통과한 커밋을 `origin/main`에 올린 뒤, 같은 커밋을 체크아웃한 로컬 저장소 루트에서 필요한 배포 스크립트를 실행합니다.

```bash
node scripts/deploy-backend.mjs
node scripts/deploy.mjs
```

백엔드는 별도 디렉터리에서 빌드한 JAR로 교체하고 헬스체크에 실패하면 이전 JAR을 복구합니다. 웹은 새 릴리스를 준비한 뒤 `/var/www/runrace`의 심볼릭 링크를 전환하고, HTTPS 검증에 실패하면 이전 릴리스로 되돌립니다. 서비스 중인 디렉터리를 직접 수정하면 이 복구 절차가 적용되지 않습니다.

자동·수동 복구와 DB 마이그레이션 호환 조건은 [배포 및 복구 절차](scripts/DEPLOYMENT.md)를 따릅니다.

---

## 운영 헬스체크

앱 + DB 상태를 한 번에 확인:

**Windows (PowerShell)** — `curl`은 `Invoke-WebRequest` 별칭이라 반드시 `curl.exe`를 쓴다:

```powershell
curl.exe -i https://runrace.co.kr/actuator/health
```

**macOS / Linux (EC2 포함)**:

```bash
curl -i https://runrace.co.kr/actuator/health
```

- `{"status":"UP"}` → 정상 (DB 연결 포함)
- `{"status":"DOWN"}` (HTTP 503) → 장애 (DB 끊김 등)

> nginx가 `/actuator/health`만 백엔드(8081)로 프록시한다(`infra/nginx/runrace.conf`). 다른 actuator 엔드포인트·상세 정보는 노출하지 않는다(UP/DOWN만).
> EC2 안에서 백엔드 직접 확인: `curl -i http://localhost:8081/actuator/health`

---

## EC2 환경변수 관리

백엔드 서비스 파일 위치: `/etc/systemd/system/runrace.service`

### 환경변수 추가 방법

```bash
sudo nano /etc/systemd/system/runrace.service
```

`[Service]` 섹션에 아래 형식으로 추가:

```ini
Environment=변수명=값
```

nano 저장 후 닫기: `Ctrl+X` → `Y` → `Enter`
nano 그냥 닫기: `Ctrl+X` → `N`

변경사항 반영:

```bash
sudo systemctl daemon-reload
sudo systemctl restart runrace
```

---

## 트러블슈팅

| 증상 | 원인 | 해결 |
|------|------|------|
| 빌드 중 멈춤 / 서버 다운 | RAM 부족(OOM) | 스왑 확인(`free -h`) 후 빌드. 스왑이 없으면 `dd`+`mkswap`+`swapon`으로 2GB 스왑 생성 |
| APK에서만 API 호출이 `Failed to fetch` (웹은 정상) | WebView의 오리진이 `localhost`라 CORS에 막힘 | `frontend/capacitor.config.ts`의 `CapacitorHttp.enabled`가 켜져 있는지 확인 + EC2 `RUNRACE_CORS_ALLOWED_ORIGINS`(스프링 키 `runrace.cors.allowed-origins`)에 `http://localhost,https://localhost` 포함 후 `sudo systemctl restart runrace` |
| `zip file is empty` 빌드 에러 | 중단된 빌드가 깨진 JAR을 남김 | 로컬 개발에서는 `./mvnw clean package`로 다시 빌드. EC2에서는 [배포 및 복구 절차](scripts/DEPLOYMENT.md) 사용 |
| `Access key ID cannot be blank` 기동 실패 | 손으로 `java -jar` 실행해 환경변수 누락 | `sudo systemctl restart runrace` 로 실행 |
| 웹만 옛 서버로 접속(타임아웃), 앱은 정상 | 브라우저/Service Worker 캐시 | F12 → Application → Clear site data |
| 재부팅 후 백엔드 안 뜸 | — | `runrace.service`는 enabled라 자동 기동. 안 뜨면 `systemctl status runrace` 확인 |

---

## 기술 스택

- **백엔드**: Java 21, Spring Boot 3.4.5 (Spring Web · Data JPA), QueryDSL 5.1.0, Flyway
- **프론트엔드**: Next.js 16.2.7, React 19.2, TypeScript 5, Tailwind CSS 4, SWR
- **모바일**: Capacitor 8 (Android)
- **DB / 인프라**: PostgreSQL 16, Docker Compose, EC2 + Nginx
- **외부 연동**: Firebase (인증 · FCM), AWS S3
