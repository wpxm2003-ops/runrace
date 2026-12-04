import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import type { CapacitorConfig } from '@capacitor/cli';

function loadCapacitorEnv() {
  const envPath = resolve(__dirname, 'capacitor.env');
  if (!existsSync(envPath)) return;

  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (key && !(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadCapacitorEnv();

const serverUrl = process.env.CAPACITOR_SERVER_URL?.trim();

const server: CapacitorConfig['server'] = serverUrl
  ? {
      url: serverUrl,
      cleartext: serverUrl.startsWith('http://'),
      androidScheme: serverUrl.startsWith('https://') ? 'https' : 'http',
    }
  : {
      cleartext: true,
      // https://localhost → http API 호출이 막힘(mixed content). http 스킴 사용
      androidScheme: 'http',
    };

if (serverUrl) {
  console.log('[capacitor] Remote web URL:', serverUrl);
}

const config: CapacitorConfig = {
  appId: 'com.runrace.app',
  appName: 'RunRace',
  webDir: 'out',
  // 원격 페이지 로딩 갭에서 WebView 기본 배경(검정)이 깜빡이는 문제 방지 — 흰색으로 고정.
  // window 배경(styles.xml)만으론 WebView 컨트롤 배경이 안 잡혀 검정이 새어나옴.
  backgroundColor: '#ffffff',
  android: {
    // Required by the background geolocation plugin on Android to keep
    // location callbacks alive reliably after several minutes in background.
    useLegacyBridge: true,
  },
  server,
  plugins: {
    CapacitorHttp: {
      enabled: true,
    },
    FirebaseAuthentication: {
      skipNativeAuth: true,
      providers: ['google.com'],
    },
    // 앱 배경이 항상 흰색이라 다크 모드에서도 시스템 바 아이콘을 어둡게 고정한다.
    // 기본값(DEFAULT)이면 SystemBars가 다크 모드에서 내비게이션 바 아이콘을 밝게 바꿔
    // MainActivity가 깔아 둔 흰 스크림 위에서 안 보인다. LIGHT는 상태바·내비게이션 바 모두
    // 어두운 아이콘이고, 설정 변경(uiMode) 때도 같은 값을 다시 적용한다.
    SystemBars: {
      style: 'LIGHT',
    },
  },
};

export default config;
