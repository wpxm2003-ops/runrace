import type { Metadata } from "next";
import { LOCALES, type Locale } from "@/lib/i18n/translations";
import { getAppUrl } from "@/lib/appUrl";

/**
 * 공개 진입 페이지의 로케일별 메타데이터.
 *
 * 왜 이 방식인가: 프로덕션이 정적 내보내기(`output: "export"`)라 런타임 서버가 없다 —
 * 요청 헤더로 언어를 분기할 수 없고, 구글도 Accept-Language 협상을 권장하지 않는다
 * (한 버전만 색인될 수 있다). 정석대로 **언어별 URL을 빌드 타임에 굽고 hreflang으로 묶는다.**
 *
 * 대상은 로그인 없이 들어오는 페이지뿐이다. 앱 내부 화면은 SEO가 필요 없어 라우트를 늘리지 않는다.
 * 한국어는 접두사 없는 기존 경로(`/guides`)를 그대로 쓴다 — 현재 색인을 깨지 않기 위해서다.
 *
 * 라우트는 `app/en`·`app/ja`처럼 **명시적 디렉터리**로 둔다(각 page.tsx는 이 표에서 메타데이터를
 * 받고 한국어 페이지 컴포넌트를 그대로 재export한다). 루트에 `[locale]` 동적 세그먼트를 쓰면
 * `/records` 같은 기존 경로와 매칭이 모호해지고, 린트의 내부 링크 검사도 모든 경로를 그 세그먼트로
 * 오인한다(실측). 언어가 4개뿐이라 명시적 디렉터리가 더 싸고 안전하다.
 */
export type SeoPage =
  | "home"
  | "guides"
  | "privacy"
  | "paceCalculator"
  | "tools"
  | "treadmillPace"
  | "training"
  | "guideApp"
  | "guideIos"
  | "guideNsm"
  | "guideThreshold";

/** 접두사 없는 정식 경로. 한국어는 이 경로, 나머지는 `/{locale}` + 이 경로. */
const PATHS: Record<SeoPage, string> = {
  home: "",
  guides: "/guides",
  privacy: "/privacy",
  paceCalculator: "/tools/pace-calculator",
  tools: "/tools",
  treadmillPace: "/tools/treadmill-pace",
  training: "/training",
  guideApp: "/guides/app",
  guideIos: "/guides/ios",
  guideNsm: "/guides/norwegian-method",
  guideThreshold: "/guides/threshold-pace",
};

type Copy = { title: string; description: string };

const COPY: Record<Locale, Record<SeoPage, Copy>> = {
  ko: {
    home: {
      title: "RunRace — 친구와 함께하는 러닝 기록·대결 앱",
      description:
        "GPS로 러닝을 기록하고 페이스를 분석하고, 친구·크루와 거리 대결까지. 러닝이 게임이 되는 무료 러닝 앱 RunRace.",
    },
    guides: {
      title: "이용 가이드",
      description: "RunRace 앱 설치와 사용 방법 안내 — Android 앱, iOS 홈 화면 추가.",
    },
    privacy: {
      title: "개인정보처리방침",
      description: "RunRace 개인정보처리방침 — 수집 항목, 이용 목적, 보관 기간 안내.",
    },
    paceCalculator: {
      title: "러닝 페이스 계산기 — 5K·10K·하프·풀코스 목표 페이스",
      description:
        "목표 완주 시간을 페이스로, 페이스를 완주 시간으로 바로 변환하세요. 구간 통과 시간과 페이스별 완주 시간표까지 제공하는 무료 러닝 페이스 계산기.",
    },
    tools: {
      title: "러닝 계산기 — 페이스 계산·트레드밀 속도 변환",
      description:
        "로그인 없이 쓰는 무료 러닝 계산기 모음. 페이스 계산기, 트레드밀 속도-페이스(min/km) 환산표를 제공해요.",
    },
    treadmillPace: {
      title: "트레드밀 속도 변환 — km/h를 페이스(min/km)로",
      description:
        "트레드밀 속도 km/h를 러닝 페이스 min/km와 mph로 즉시 변환하세요. 5.0~16.0 km/h 환산표와 5km 예상 시간까지 제공하는 무료 계산기.",
    },
    training: {
      title: "NSM 코치 — 노르웨이식 훈련 페이스·주간 스케줄 계산기",
      description:
        "최근 5K·10K·하프 기록으로 역치 페이스를 계산하고, 노르웨이식(NSM) Sub-T 인터벌 주간 훈련 스케줄을 자동으로 만들어 드려요. 로그인 없이 무료로 사용하세요.",
    },
    guideApp: {
      title: "RunRace 사용법 — 기록·레이스·라이벌·크루·NSM 코치",
      description:
        "GPS 러닝 기록, 친구와의 거리 레이스, 라이벌 전적, 크루 대항전, NSM 코치 훈련까지 RunRace 기능별 사용법을 한 페이지에 정리했어요.",
    },
    guideIos: {
      title: "iPhone에서 RunRace 쓰기 — 홈 화면 추가 방법",
      description:
        "App Store 앱 없이 iPhone Safari에서 RunRace를 홈 화면에 추가해 전체화면으로 쓰는 방법과 달릴 때 주의할 점을 안내해요.",
    },
    guideNsm: {
      title: "노르웨이 싱글 메소드(NSM)란? — Sub-T 인터벌 원리와 주간 예시",
      description:
        "노르웨이식 싱글 훈련(NSM)의 원리, 역치보다 살짝 느린 Sub-T 인터벌을 주 2~3회 하는 이유, 일주일 스케줄 예시와 흔한 실수를 정리했어요.",
    },
    guideThreshold: {
      title: "역치 페이스 계산법 — 5K·10K·하프 기록별 Sub-T 페이스 표",
      description:
        "레이스 기록으로 역치 페이스를 구하는 방법과 5K·10K·하프 기록별 역치·Sub-T 인터벌(3분·6분·10분 렙) 페이스 표. NSM 코치와 같은 잭 다니엘스 VDOT 공식으로 계산했어요.",
    },
  },
  en: {
    home: {
      title: "RunRace — Track your runs and race your friends",
      description:
        "Track runs with GPS, analyse your pace, and race your friends on distance. RunRace is a free running app that turns training into a game.",
    },
    guides: {
      title: "User guide",
      description: "How to install and use RunRace — Android app and adding it to your iOS home screen.",
    },
    privacy: {
      title: "Privacy policy",
      description: "RunRace privacy policy — what we collect, why we use it, and how long we keep it.",
    },
    paceCalculator: {
      title: "Running pace calculator — 5K, 10K, half and full marathon",
      description:
        "Convert a target finish time into a pace, or a pace into a finish time. Free running pace calculator with split times and a pace chart.",
    },
    tools: {
      title: "Running calculators — pace and treadmill speed converter",
      description:
        "Free running calculators, no sign-in needed: a pace calculator and a treadmill speed-to-pace (min/km) conversion table.",
    },
    treadmillPace: {
      title: "Treadmill speed converter — km/h to pace (min/km)",
      description:
        "Convert treadmill speed in km/h to running pace in min/km and mph instantly. Free converter with a 5.0–16.0 km/h table and estimated 5K times.",
    },
    training: {
      title: "NSM Coach — Norwegian-method training paces and weekly plan",
      description:
        "Calculate your threshold pace from a recent 5K, 10K or half marathon and get a weekly Norwegian-method (NSM) sub-threshold interval plan automatically. Free, no sign-in needed.",
    },
    guideApp: {
      title: "How to use RunRace — tracking, races, rivals and NSM Coach",
      description:
        "A one-page guide to RunRace: GPS run tracking, distance races with friends, rival records and NSM Coach training.",
    },
    guideIos: {
      title: "Using RunRace on iPhone — add it to your home screen",
      description:
        "How to add RunRace to your iPhone home screen from Safari and use it full screen without an App Store app, plus what to know before you run.",
    },
    guideNsm: {
      title: "What is the Norwegian Singles Method (NSM)? Sub-threshold training explained",
      description:
        "How Norwegian singles training works, why you run sub-threshold intervals 2–3 times a week, a sample weekly schedule, and the most common mistakes.",
    },
    guideThreshold: {
      title: "How to calculate threshold pace — sub-threshold pace chart by 5K, 10K and half time",
      description:
        "Work out your threshold pace from a race result, with a chart of threshold and sub-threshold interval paces (3, 6 and 10-minute reps) for 5K, 10K and half-marathon times. Calculated with Jack Daniels' VDOT formula, the same as NSM Coach.",
    },
  },
  es: {
    home: {
      title: "RunRace — Registra tus carreras y compite con amigos",
      description:
        "Registra carreras con GPS, analiza tu ritmo y compite en distancia con tus amigos. RunRace es una app de running gratuita que convierte el entrenamiento en un juego.",
    },
    guides: {
      title: "Guía de uso",
      description: "Cómo instalar y usar RunRace — app de Android y cómo añadirla a la pantalla de inicio en iOS.",
    },
    privacy: {
      title: "Política de privacidad",
      description: "Política de privacidad de RunRace — qué datos recogemos, para qué los usamos y cuánto tiempo los conservamos.",
    },
    paceCalculator: {
      title: "Calculadora de ritmo de carrera — 5K, 10K, media y maratón",
      description:
        "Convierte un tiempo objetivo en ritmo, o un ritmo en tiempo de meta. Calculadora de ritmo gratuita con tiempos parciales y tabla de ritmos.",
    },
    tools: {
      title: "Calculadoras de running — ritmo y velocidad de cinta",
      description:
        "Calculadoras de running gratuitas y sin iniciar sesión: calculadora de ritmo y tabla de conversión de velocidad de cinta a ritmo (min/km).",
    },
    treadmillPace: {
      title: "Conversor de velocidad de cinta — de km/h a ritmo (min/km)",
      description:
        "Convierte al instante la velocidad de la cinta en km/h a ritmo en min/km y mph. Conversor gratuito con tabla de 5,0 a 16,0 km/h y tiempo estimado en 5 km.",
    },
    training: {
      title: "NSM Coach — ritmos de entrenamiento y plan semanal al estilo noruego",
      description:
        "Calcula tu ritmo umbral a partir de un 5K, 10K o media maratón recientes y obtén automáticamente un plan semanal de intervalos sub-umbral al estilo noruego (NSM). Gratis y sin iniciar sesión.",
    },
    guideApp: {
      title: "Cómo usar RunRace — registro, carreras, rivales y NSM Coach",
      description:
        "Guía de RunRace en una página: registro de carreras con GPS, competiciones de distancia con amigos, historial con rivales y entrenamiento con NSM Coach.",
    },
    guideIos: {
      title: "RunRace en iPhone — cómo añadirlo a la pantalla de inicio",
      description:
        "Cómo añadir RunRace a la pantalla de inicio del iPhone desde Safari y usarlo a pantalla completa sin una app de la App Store, y qué tener en cuenta al correr.",
    },
    guideNsm: {
      title: "¿Qué es el método noruego de sesiones simples (NSM)? Entrenamiento subumbral",
      description:
        "Cómo funciona el método noruego de sesiones simples, por qué se hacen series subumbral 2–3 veces por semana, un ejemplo de semana y los errores más comunes.",
    },
    guideThreshold: {
      title: "Cómo calcular tu ritmo umbral — tabla de ritmos subumbral por marca de 5K, 10K y media",
      description:
        "Calcula tu ritmo umbral a partir de una marca de carrera, con una tabla de ritmos umbral y subumbral (series de 3, 6 y 10 minutos) para 5K, 10K y media maratón. Calculado con la fórmula VDOT de Jack Daniels, igual que el Coach NSM.",
    },
  },
  ja: {
    home: {
      title: "RunRace — ランを記録して友達と競うアプリ",
      description:
        "GPSでランを記録し、ペースを分析し、友達と距離で競争。トレーニングがゲームになる無料ランニングアプリ、RunRace。",
    },
    guides: {
      title: "利用ガイド",
      description: "RunRaceのインストールと使い方 — Androidアプリ、iOSのホーム画面への追加方法。",
    },
    privacy: {
      title: "プライバシーポリシー",
      description: "RunRaceのプライバシーポリシー — 収集する情報、利用目的、保管期間のご案内。",
    },
    paceCalculator: {
      title: "ランニングペース計算機 — 5K・10K・ハーフ・フルマラソン",
      description:
        "目標タイムからペースへ、ペースから完走タイムへ即座に変換。スプリットタイムとペース早見表つきの無料ペース計算機。",
    },
    tools: {
      title: "ランニング計算機 — ペース計算・トレッドミル速度変換",
      description:
        "ログイン不要の無料ランニング計算機。ペース計算機と、トレッドミル速度からペース(min/km)への換算表を用意しています。",
    },
    treadmillPace: {
      title: "トレッドミル速度変換 — km/hをペース(min/km)に",
      description:
        "トレッドミルの速度km/hをランニングペースmin/kmとmphに即座に変換。5.0〜16.0 km/hの換算表と5kmの予想タイムつきの無料計算機。",
    },
    training: {
      title: "NSMコーチ — ノルウェー式トレーニングペースと週間スケジュール",
      description:
        "最近の5K・10K・ハーフの記録から閾値ペースを計算し、ノルウェー式(NSM)サブスレッショルド・インターバルの週間スケジュールを自動で作成。ログイン不要・無料。",
    },
    guideApp: {
      title: "RunRaceの使い方 — 記録・レース・ライバル・NSMコーチ",
      description:
        "GPSでのラン記録、友達との距離レース、ライバルとの戦績、NSMコーチでのトレーニングまで、RunRaceの機能別の使い方を1ページにまとめました。",
    },
    guideIos: {
      title: "iPhoneでRunRaceを使う — ホーム画面への追加方法",
      description:
        "App StoreのアプリなしでiPhoneのSafariからRunRaceをホーム画面に追加し、全画面で使う方法と、走るときの注意点をご案内します。",
    },
    guideNsm: {
      title: "ノルウェー式シングル法（NSM）とは？ サブ閾値インターバルの仕組みと週間例",
      description:
        "ノルウェー式シングル法（NSM）の仕組み、閾値より少し遅いサブ閾値（Sub-T）インターバルを週2〜3回行う理由、1週間のスケジュール例とよくある失敗をまとめました。",
    },
    guideThreshold: {
      title: "閾値ペースの計算方法 — 5K・10K・ハーフ記録別サブ閾値ペース表",
      description:
        "レース記録から閾値ペースを求める方法と、5K・10K・ハーフの記録別に閾値とサブ閾値インターバル（3分・6分・10分レップ）のペースをまとめた表。NSMコーチと同じジャック・ダニエルズのVDOT式で計算しています。",
    },
  },
  zh: {
    home: {
      title: "RunRace — 记录跑步，与好友比拼",
      description:
        "用 GPS 记录跑步、分析配速，还能和好友比拼距离。RunRace 是一款让训练变成游戏的免费跑步应用。",
    },
    guides: {
      title: "使用指南",
      description: "RunRace 的安装与使用方法 — Android 应用，以及添加到 iOS 主屏幕。",
    },
    privacy: {
      title: "隐私政策",
      description: "RunRace 隐私政策 — 收集哪些信息、用途以及保存期限。",
    },
    paceCalculator: {
      title: "跑步配速计算器 — 5公里、10公里、半马与全马",
      description:
        "把目标完赛时间换算成配速，或把配速换算成完赛时间。免费配速计算器，附分段时间与配速对照表。",
    },
    tools: {
      title: "跑步计算器 — 配速计算与跑步机速度换算",
      description: "无需登录的免费跑步计算器：配速计算器，以及跑步机速度到配速(min/km)的换算表。",
    },
    treadmillPace: {
      title: "跑步机速度换算 — 把 km/h 换算成配速(min/km)",
      description:
        "把跑步机速度 km/h 即时换算成跑步配速 min/km 和 mph。免费换算工具，附 5.0–16.0 km/h 对照表和 5 公里预计用时。",
    },
    training: {
      title: "NSM 教练 — 挪威式训练配速与每周计划",
      description:
        "根据最近的 5 公里、10 公里或半马成绩计算阈值配速，自动生成挪威式(NSM)阈下间歇的每周训练计划。免费，无需登录。",
    },
    guideApp: {
      title: "RunRace 使用方法 — 记录、比赛、对手与 NSM 教练",
      description: "一页看懂 RunRace：GPS 跑步记录、与好友的距离比赛、对手战绩，以及 NSM 教练训练。",
    },
    guideIos: {
      title: "在 iPhone 上使用 RunRace — 添加到主屏幕",
      description:
        "无需 App Store 应用，通过 iPhone 的 Safari 把 RunRace 添加到主屏幕并全屏使用的方法，以及跑步时的注意事项。",
    },
    guideNsm: {
      title: "什么是挪威单次训练法（NSM）？亚阈值间歇原理与一周示例",
      description:
        "挪威单次训练法（NSM）的原理、为什么每周做 2–3 次略低于阈值的亚阈值（Sub-T）间歇、一周训练示例以及常见错误。",
    },
    guideThreshold: {
      title: "阈值配速怎么算 — 按 5K、10K、半马成绩的亚阈值配速表",
      description:
        "用比赛成绩推算阈值配速的方法，以及按 5K、10K、半马成绩列出的阈值与亚阈值间歇（3、6、10 分钟组）配速表。与 NSM 教练相同，采用杰克·丹尼尔斯 VDOT 公式计算。",
    },
  },
};

/** 로케일별 제목·설명 원문(JSON-LD 등 메타데이터 밖에서도 같은 문구를 쓰기 위해). */
export function pageCopy(page: SeoPage, locale: Locale): Copy {
  return COPY[locale][page];
}

/** 접두사 없는 경로가 한국어. 나머지는 `/{locale}` 접두사. */
export function localizedPath(page: SeoPage, locale: Locale): string {
  const path = PATHS[page];
  if (locale === "ko") return path === "" ? "/" : path;
  return `/${locale}${path}`;
}

/**
 * hreflang 맵 — 같은 페이지의 모든 언어 버전을 서로 묶어 준다.
 * `x-default`는 언어가 맞지 않는 방문자에게 보여 줄 기본 버전 — 지원하지 않는 언어의 사용자도 읽을 수 있게
 * 영어 경로를 가리킨다(앱의 미지원 언어 기본값도 영어다).
 */
function languageAlternates(page: SeoPage): Record<string, string> {
  return {
    ...Object.fromEntries(LOCALES.map(({ code }) => [code, localizedPath(page, code)])),
    "x-default": localizedPath(page, "en"),
  };
}

const OG_IMAGE = { url: "/og-image.png", width: 1200, height: 630 };

/** og:*와 twitter:*를 같은 문구로 맞춘다 — 루트 layout의 기본값(한국어 고정)을 페이지마다 덮어쓴다. */
function socialMetadata(title: string, description: string, url: string): Pick<Metadata, "openGraph" | "twitter"> {
  return {
    openGraph: {
      title,
      description,
      url,
      siteName: "RunRace",
      type: "website",
      images: [OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [OG_IMAGE.url],
    },
  };
}

/** 제목 문자열만 필요할 때(루트 layout의 title.template 기본값 등). */
export function pageTitle(page: SeoPage, locale: Locale): string {
  return COPY[locale][page].title;
}

/** 공개 페이지의 로케일별 Metadata. 한국어 페이지·언어별 페이지가 함께 쓴다. */
export function pageMetadata(page: SeoPage, locale: Locale): Metadata {
  const { title, description } = COPY[locale][page];
  const url = localizedPath(page, locale);
  return {
    // 홈 타이틀엔 이미 "RunRace"가 들어 있어, 루트의 "%s | RunRace" 템플릿이 붙으면 중복된다.
    title: page === "home" ? { absolute: title } : title,
    description,
    alternates: { canonical: url, languages: languageAlternates(page) },
    ...socialMetadata(title, description, url),
  };
}

/**
 * 언어별 사본이 있는 공개 페이지의 정식 경로 — 화면 안 링크를 지금 언어의 사본으로 보낼 때 쓴다.
 * (크롤러가 /en/guides에서 한국어 /guides/app으로 빠지지 않게.)
 */
const LOCALIZED_PATHS = new Set(Object.values(PATHS).filter((path) => path !== ""));

/** `path`가 언어별 사본이 있는 공개 페이지면 그 언어의 경로로, 아니면 그대로. */
export function seoHref(path: string, locale: Locale): string {
  if (locale === "ko") return path;
  if (path === "/") return `/${locale}`;
  return LOCALIZED_PATHS.has(path) ? `/${locale}${path}` : path;
}

/** 접두사 URL을 갖는 언어들(`app/en`, `app/ja` …). 한국어는 접두사 없는 기존 경로가 담당한다. */
export const PREFIXED_LOCALES: Locale[] = LOCALES.map((l) => l.code).filter(
  (code) => code !== "ko",
);

/**
 * 공유 링크 미리보기 기본 문구 — 동적 라우트 공유 페이지 공용.
 * 정적 내보내기라 받는 사람의 언어를 알 수 없어 한국어와 영어를 함께 적는다(크루는 한국어 전용이라 넣지 않는다).
 */
export const DEFAULT_SHARE_DESCRIPTION = "🏃 RunRace — 기록과 경쟁, 친구와 함께 · Run, race & share with friends";

/**
 * 동적 라우트(레이스·크루·운동 상세 등)를 단일 정적 템플릿으로 내보내 per-id OG를 굽지 못하는
 * 공유 페이지의 기본 OG. 각 [id]/page.tsx의 generateMetadata가 그대로 돌려준다.
 */
export function defaultShareMetadata(): Metadata {
  const appUrl = getAppUrl();
  return {
    openGraph: {
      title: "RunRace",
      description: DEFAULT_SHARE_DESCRIPTION,
      siteName: "RunRace",
      type: "website",
      images: [{ url: `${appUrl}/og-image.png`, width: 1200, height: 630 }],
    },
  };
}
