import type { Locale } from "./translations";

const en = {
  replay: "Ghost replay",
  replayTime: "Active time from the first GPS point · 30×",
  current: "This run",
  prior: "Previous run",
  play: "Play",
  pause: "Pause",
  restart: "Replay from start",
  timeline: "Replay time",
  gap: "Distance difference at the same active time",
  noGps: "This workout has no recorded GPS route.",
  noTime: "There are too few GPS points with usable times to replay this route.",
  noPrevious: "No earlier GPS run is available here. Open an earlier run on this device to include it.",
  different: "The route differs from earlier runs available on this device.",
  reverse: "An earlier run followed this route in the opposite direction.",
  insufficient: "These GPS records do not support a reliable comparison. Matched routes need at least 500 m.",
};

export const workoutInsightsCopy = {
  en,
  ko: {
    replay: "고스트 리플레이", replayTime: "첫 GPS 지점부터 활동 시간 · 30배속", current: "이번 운동",
    prior: "이전 운동", play: "재생", pause: "일시정지", restart: "처음부터 다시보기", timeline: "재생 시점",
    gap: "같은 활동 시간에 달린 거리 차이", noGps: "GPS 경로가 없는 기록이에요.",
    noTime: "재생에 필요한 시각이 담긴 GPS 지점이 부족해요.",
    noPrevious: "이 기기에 비교할 이전 GPS 운동이 없어요. 이전 운동 상세를 열면 비교에 포함돼요.",
    different: "이 기기에 있는 이전 운동과 경로가 달라요.", reverse: "같은 경로를 반대 방향으로 달린 이전 기록이 있어요.",
    insufficient: "안정적으로 비교할 GPS 정보가 부족해요. 경로를 비교하려면 500m 이상 달려야 해요.",
  },
  ja: {
    replay: "ゴーストリプレイ", replayTime: "最初のGPS地点からの活動時間・30倍速", current: "今回のラン",
    prior: "以前のラン", play: "再生", pause: "一時停止", restart: "最初から再生", timeline: "再生位置",
    gap: "同じ活動時間での走行距離の差", noGps: "この記録にはGPSルートがありません。",
    noTime: "再生に必要な時刻付きGPS地点が不足しています。",
    noPrevious: "この端末に比較できる過去のGPSランがありません。過去のランの詳細を開くと比較に含まれます。",
    different: "この端末にある過去のランとはルートが異なります。", reverse: "同じルートを逆方向に走った記録があります。",
    insufficient: "正確な比較に必要なGPSデータが不足しています。比較には500 m以上のルートが必要です。",
  },
  es: {
    replay: "Repetición fantasma", replayTime: "Tiempo activo desde el primer punto GPS · 30×", current: "Esta carrera",
    prior: "Carrera anterior", play: "Reproducir", pause: "Pausar", restart: "Repetir desde el inicio", timeline: "Tiempo de reproducción",
    gap: "Diferencia de distancia al mismo tiempo activo", noGps: "Este entrenamiento no tiene ruta GPS.",
    noTime: "Faltan puntos GPS con horarios válidos para reproducir la ruta.",
    noPrevious: "Aquí no hay una carrera GPS anterior para comparar. Abre una carrera anterior en este dispositivo para incluirla.",
    different: "La ruta difiere de las carreras anteriores disponibles en este dispositivo.", reverse: "Una carrera anterior recorrió esta ruta en sentido contrario.",
    insufficient: "Los datos GPS no permiten una comparación fiable. Se necesitan rutas de al menos 500 m.",
  },
  zh: {
    replay: "幽灵回放", replayTime: "从首个 GPS 点算起的活动时间 · 30 倍速", current: "本次跑步",
    prior: "之前的跑步", play: "播放", pause: "暂停", restart: "从头播放", timeline: "回放进度",
    gap: "相同活动时间下的跑步距离差", noGps: "这条记录没有 GPS 路线。",
    noTime: "带有效时间的 GPS 点不足，无法回放这条路线。",
    noPrevious: "这台设备上没有可比较的更早 GPS 跑步记录。打开之前的跑步详情即可纳入比较。",
    different: "路线与这台设备上的早期跑步记录不同。", reverse: "之前有一次跑步沿这条路线反向进行。",
    insufficient: "GPS 数据不足，无法可靠比较。比较路线至少需要 500 米。",
  },
} satisfies Record<Locale, typeof en>;

export type WorkoutInsightsCopy = typeof en;
