import type { Locale } from "./translations";

export const explorationCopy = {
  ko: {
    title: "내가 달린 동네", today: "오늘의 발견", workout: "이번 운동의 발견", all: "지금까지 달린 길",
    previous: "전에 달린 길", fresh: "처음 달린 길", approximate: "GPS 경로로 추정한 거리예요. 위치 오차로 가까운 길의 판정이 달라질 수 있어요.",
    once: "같은 길은 한 번만 세었어요", none: "이번 운동에서 새로 달린 길은 없어요",
    loading: "달린 길을 불러오는 중이에요…", error: "달린 길을 불러오지 못했어요.", retry: "다시 시도",
    empty: "유효한 GPS 경로가 있는 운동을 기록하면 여기에 달린 길이 보여요.",
    open: "탐험 지도 보기", route: "운동 경로 보기", latest: "최근 GPS 운동 지도 열기",
  },
  en: {
    title: "Where I’ve run", today: "Today’s discoveries", workout: "This run’s discoveries", all: "All the streets I’ve run",
    previous: "Previously run", fresh: "First-time streets", approximate: "Estimated from GPS. Location errors can affect how nearby streets are matched.",
    once: "Each street counts once", none: "No new streets on this run",
    loading: "Finding your streets…", error: "Couldn’t load your streets.", retry: "Try again",
    empty: "Record a workout with a usable GPS route to see the streets you’ve run.",
    open: "Explore my streets", route: "View workout route", latest: "Open my latest GPS run on the map",
  },
  ja: {
    title: "走った街", today: "今日の発見", workout: "今回の発見", all: "これまでに走った道",
    previous: "走ったことのある道", fresh: "初めて走った道", approximate: "GPSからの推定距離です。位置の誤差で近くの道の判定が変わることがあります。",
    once: "同じ道は一度だけ数えています", none: "今回は初めて走った道がありません",
    loading: "走った道を読み込み中…", error: "走った道を読み込めませんでした。", retry: "再試行",
    empty: "有効なGPSルート付きの運動を記録すると、走った道が表示されます。",
    open: "探検マップを開く", route: "運動ルートを見る", latest: "直近のGPS運動を地図で見る",
  },
  es: {
    title: "Por dónde he corrido", today: "Descubrimientos de hoy", workout: "Descubrimientos de esta carrera", all: "Todas mis calles",
    previous: "Calles ya recorridas", fresh: "Calles nuevas", approximate: "Distancia estimada por GPS. Los errores de ubicación pueden afectar la coincidencia entre calles cercanas.",
    once: "Cada calle cuenta una sola vez", none: "No recorriste calles nuevas en esta carrera",
    loading: "Buscando tus calles…", error: "No se pudieron cargar tus calles.", retry: "Reintentar",
    empty: "Registra un entrenamiento con una ruta GPS válida para ver las calles que has recorrido.",
    open: "Explorar mis calles", route: "Ver ruta del entrenamiento", latest: "Abrir en el mapa mi último entrenamiento con GPS",
  },
  zh: {
    title: "我跑过的街区", today: "今天的发现", workout: "本次跑步的发现", all: "至今跑过的路线",
    previous: "以前跑过的路", fresh: "首次跑过的路", approximate: "距离由 GPS 估算。定位误差可能影响相邻道路的匹配。",
    once: "同一条路只计算一次", none: "这次跑步没有发现新路线",
    loading: "正在加载跑过的路线…", error: "无法加载跑过的路线。", retry: "重试",
    empty: "记录含有效 GPS 轨迹的运动后，就能在这里查看跑过的路。",
    open: "查看探索地图", route: "查看运动路线", latest: "在地图打开最近的 GPS 运动",
  },
} satisfies Record<Locale, Record<string, string>>;
