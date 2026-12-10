import type { Locale } from "@/lib/i18n/translations";
import type { GuideCta, GuideSection } from "./types";

/** 가이드 글 "노르웨이 싱글 메소드(NSM)란?" 문구. 숫자는 paces.ts가 NSM 코치와 같은 함수로 넣는다. */
export type NorwegianMethodCopy = {
  intro: string;
  sections: GuideSection[];
  example: {
    heading: string;
    lead: (race: string, threshold: string) => string;
    dayColumn: string;
    sessionColumn: string;
    subT: (minutes: number, reps: number, restSec: number, pace: string) => string;
    note: string;
  };
  more: GuideSection[];
  cta: GuideCta;
  related: string;
};

export const NORWEGIAN_METHOD: Record<Locale, NorwegianMethodCopy> = {
  ko: {
    intro:
      "노르웨이 싱글 메소드(Norwegian Singles Method, NSM)는 일주일에 2~3번, 역치보다 살짝 느린 강도(Sub-Threshold, 줄여서 Sub-T)로 인터벌을 하고 나머지 날은 편하게 달리는 훈련 방식이에요. 힘든 훈련을 가끔 몰아서 하는 대신, 다음 날 회복에 지장이 없는 강도를 자주 반복해 역치 능력을 꾸준히 끌어올리는 게 핵심이에요.",
    sections: [
      {
        heading: "어디서 나온 방법인가요?",
        paragraphs: [
          "노르웨이 중장거리 엘리트 선수들은 하루에 역치 훈련을 두 번 하는 '더블 역치' 훈련으로 잘 알려져 있어요. 젖산 수치를 재 가며 강도가 역치를 넘지 않도록 관리하는 게 특징이에요.",
          "일과 생활을 병행하는 러너가 하루 두 번 훈련하기는 어렵죠. 그래서 같은 원리를 하루 한 번(싱글)으로 줄이고, 젖산 측정 대신 페이스로 강도를 맞추도록 바꾼 것이 노르웨이 싱글 메소드예요. 해외 러닝 커뮤니티에서 시작돼 국내 러너들도 많이 시도하고 있어요.",
        ],
      },
      {
        heading: "핵심 원칙",
        bullets: [
          "Sub-T 세션은 주 2~3회, 하루씩 띄워서 해요(예: 화·목·토).",
          "강도는 역치보다 살짝 느리게. 세션을 마쳤을 때 한두 개 더 할 수 있겠다 싶은 정도가 맞아요.",
          "렙은 3분·6분·10분으로 짧게 나누고 짧게 쉬어요. 덕분에 지치지 않고 역치 근처에서 오래 머물 수 있어요.",
          "나머지 날은 이지런이에요. 대화할 수 있을 만큼 느리게 달리고 페이스는 신경 쓰지 않아요.",
          "VO2max 인터벌이나 전력 질주는 넣지 않아요. 한 주를 Sub-T와 이지런, 주말 롱런으로 채워요.",
        ],
      },
      {
        heading: "왜 효과가 있나요?",
        paragraphs: [
          "역치보다 살짝 느린 강도는 피로가 적게 쌓여 회복이 빨라요. 그래서 일주일에 여러 번 반복할 수 있고, 한 주 동안 역치 근처에서 달리는 시간이 자연스럽게 늘어나요.",
          "역치 능력은 5K부터 마라톤까지 대부분의 기록을 좌우해요. 한 번에 몰아붙이는 고강도 훈련보다 부상과 번아웃 부담이 적어서, 몇 달씩 꾸준히 이어 가기 쉬운 것도 장점이에요.",
        ],
      },
    ],
    example: {
      heading: "일주일 스케줄 예시",
      lead: (race, threshold) =>
        `10K를 ${race}에 달리고 일주일에 4~5시간 정도 달리는 러너라면 역치 페이스는 약 ${threshold}/km예요. NSM 코치에서 화·목을 Sub-T 요일로 고르면 이런 한 주가 만들어져요.`,
      dayColumn: "요일",
      sessionColumn: "훈련",
      subT: (minutes, reps, restSec, pace) => `Sub-T ${minutes}분 × ${reps}회 · 휴식 ${restSec}초 · 목표 ${pace}/km`,
      note: "주간 러닝 시간이 늘면 렙 수가 늘고, Sub-T를 주 3회 넣으면 10분 렙 세션이 더해져요. 롱런과 이지런은 페이스를 정하지 않고 편하게 달려요.",
    },
    more: [
      {
        heading: "처음 할 때 흔한 실수",
        bullets: [
          "Sub-T를 너무 빠르게 달리기. 가장 흔한 실수예요. 역치를 넘기면 회복이 늦어져 다음 세션까지 망쳐요. 목표보다 빠르면 오히려 속도를 늦추세요.",
          "이지런을 '적당히' 빠르게 달리기. 이지런이 빠르면 Sub-T 날을 지친 상태로 시작하게 돼요.",
          "더운 날에도 같은 페이스 고집하기. 덥거나 컨디션이 나쁜 날엔 목표보다 5~15초/km 느려도 충분해요.",
          "오래된 기록으로 계속 훈련하기. 4주쯤 지나면 최근 기록으로 페이스를 다시 맞춰요.",
        ],
      },
      {
        heading: "누구에게 맞나요?",
        paragraphs: [
          "주 3회 이상 꾸준히 달리고 5K~하프를 완주해 본 러너에게 잘 맞아요. 이제 막 달리기를 시작했다면 몇 주는 이지런으로 기초를 다진 뒤 시작하는 걸 추천해요. 부상이 있거나 건강이 걱정된다면 먼저 전문가와 상의하세요.",
        ],
      },
    ],
    cta: {
      title: "내 Sub-T 페이스 계산하기",
      body: "NSM 코치에 최근 5K·10K·하프 기록을 넣으면 역치 페이스와 일주일 스케줄을 바로 만들어 드려요. 로그인 없이 쓸 수 있어요.",
      label: "NSM 코치 열기",
    },
    related: "기록별 역치·Sub-T 페이스 표 보기",
  },
  en: {
    intro:
      "The Norwegian Singles Method (NSM) is a way of training where you run intervals 2–3 times a week at a pace just slower than your threshold — sub-threshold, or sub-T for short — and keep every other run easy. Instead of occasional all-out sessions, you repeat an effort you can recover from by the next day, so your threshold keeps improving week after week.",
    sections: [
      {
        heading: "Where does it come from?",
        paragraphs: [
          "Elite Norwegian middle- and long-distance runners are known for \"double threshold\" days: two threshold sessions in one day, with blood lactate measured to keep the effort from creeping above threshold.",
          "Most runners with jobs and families can't train twice a day. The Norwegian Singles Method keeps the same idea but uses one session a day (a single), and sets the effort by pace instead of lactate readings. It started in online running communities and has since spread widely among amateur runners.",
        ],
      },
      {
        heading: "The core principles",
        bullets: [
          "Do 2–3 sub-T sessions a week, with a day in between (for example Tuesday, Thursday and Saturday).",
          "Run just slower than threshold. When you finish, you should feel you could do one or two more reps.",
          "Break the work into short reps of 3, 6 or 10 minutes with short rests, so you spend a long time near threshold without getting exhausted.",
          "Every other day is an easy run: slow enough to hold a conversation, with no pace target.",
          "No VO2max intervals or sprints. The week is sub-T sessions, easy runs and a weekend long run.",
        ],
      },
      {
        heading: "Why does it work?",
        paragraphs: [
          "Running just below threshold builds up little fatigue, so you recover quickly. That lets you repeat it several times a week, and the time you spend near threshold adds up.",
          "Threshold ability drives most race results from 5K to the marathon. Compared with occasional very hard workouts, it also carries less risk of injury and burnout, which makes it easier to keep going for months.",
        ],
      },
    ],
    example: {
      heading: "A sample week",
      lead: (race, threshold) =>
        `A runner who ran 10K in ${race} and runs about 4–5 hours a week has a threshold pace of roughly ${threshold}/km. Pick Tuesday and Thursday as sub-T days in NSM Coach and it builds this week.`,
      dayColumn: "Day",
      sessionColumn: "Session",
      subT: (minutes, reps, restSec, pace) => `Sub-T ${minutes} min × ${reps} · ${restSec}s rest · target ${pace}/km`,
      note: "With more weekly running time the rep counts go up, and a third sub-T day adds a 10-minute rep session. Long runs and easy runs have no pace target — just keep them comfortable.",
    },
    more: [
      {
        heading: "Common mistakes when starting",
        bullets: [
          "Running sub-T too fast. This is the most common mistake. Going over threshold slows your recovery and spoils the next session. If you're faster than target, slow down.",
          "Running easy days \"moderately\". If your easy runs are too fast, you start sub-T days already tired.",
          "Holding the same pace on hot days. When it's hot or you feel off, 5–15 s/km slower than target is plenty.",
          "Training from an old result. After about four weeks, update your paces with a recent result.",
        ],
      },
      {
        heading: "Who is it for?",
        paragraphs: [
          "It suits runners who run at least three times a week and have finished anything from a 5K to a half marathon. If you've just started running, build a base with a few weeks of easy running first. If you have an injury or a health concern, talk to a professional before starting.",
        ],
      },
    ],
    cta: {
      title: "Calculate your sub-T paces",
      body: "Enter a recent 5K, 10K or half-marathon time in NSM Coach to get your threshold pace and a weekly schedule straight away. No sign-in needed.",
      label: "Open NSM Coach",
    },
    related: "See the threshold and sub-T pace chart",
  },
  es: {
    intro:
      "El método noruego de sesiones simples (Norwegian Singles Method, NSM) consiste en hacer series 2–3 veces por semana a un ritmo algo más lento que tu umbral —subumbral, o sub-T— y correr suave el resto de días. En lugar de entrenamientos durísimos de vez en cuando, repites un esfuerzo del que te recuperas al día siguiente, y así tu umbral mejora semana tras semana.",
    sections: [
      {
        heading: "¿De dónde viene?",
        paragraphs: [
          "Los corredores noruegos de élite de medio fondo y fondo son conocidos por sus días de «doble umbral»: dos sesiones de umbral en un mismo día, midiendo el lactato en sangre para que el esfuerzo no supere el umbral.",
          "La mayoría de corredores que trabajan no pueden entrenar dos veces al día. El método de sesiones simples mantiene la misma idea con una sola sesión al día y regula el esfuerzo por ritmo en lugar de medir el lactato. Nació en comunidades de corredores en internet y se ha extendido mucho entre corredores populares.",
        ],
      },
      {
        heading: "Principios básicos",
        bullets: [
          "Haz 2–3 sesiones sub-T por semana, con un día entre ellas (por ejemplo martes, jueves y sábado).",
          "Corre algo más lento que el umbral. Al terminar deberías sentir que podrías hacer una o dos series más.",
          "Divide el trabajo en series cortas de 3, 6 o 10 minutos con descansos breves, para pasar mucho tiempo cerca del umbral sin agotarte.",
          "El resto de días son rodajes suaves: lo bastante lentos para poder conversar y sin ritmo objetivo.",
          "Nada de series de VO2máx ni sprints. La semana se compone de sesiones sub-T, rodajes suaves y una tirada larga el fin de semana.",
        ],
      },
      {
        heading: "¿Por qué funciona?",
        paragraphs: [
          "Correr justo por debajo del umbral genera poca fatiga, así que te recuperas rápido. Eso permite repetirlo varias veces por semana y acumular más tiempo cerca del umbral.",
          "La capacidad de umbral determina la mayoría de marcas, del 5K al maratón. Además, frente a entrenamientos muy duros y esporádicos, conlleva menos riesgo de lesión y agotamiento, por lo que es más fácil mantenerlo durante meses.",
        ],
      },
    ],
    example: {
      heading: "Una semana de ejemplo",
      lead: (race, threshold) =>
        `Quien corre un 10K en ${race} y entrena unas 4–5 horas a la semana tiene un ritmo umbral de unos ${threshold}/km. Si en el Coach NSM eliges martes y jueves como días sub-T, esta es la semana que genera.`,
      dayColumn: "Día",
      sessionColumn: "Sesión",
      subT: (minutes, reps, restSec, pace) => `Sub-T ${minutes} min × ${reps} · descanso ${restSec} s · objetivo ${pace}/km`,
      note: "Con más horas semanales aumentan las repeticiones, y un tercer día sub-T añade una sesión de series de 10 minutos. Las tiradas largas y los rodajes suaves no tienen ritmo objetivo: solo deben ser cómodos.",
    },
    more: [
      {
        heading: "Errores comunes al empezar",
        bullets: [
          "Correr el sub-T demasiado rápido. Es el error más común. Pasarte del umbral retrasa la recuperación y estropea la siguiente sesión. Si vas más rápido que el objetivo, frena.",
          "Hacer los rodajes suaves «a ritmo medio». Si los rodajes suaves son rápidos, empiezas los días sub-T ya cansado.",
          "Mantener el mismo ritmo en días de calor. Con calor o si no te encuentras bien, ir 5–15 s/km más lento que el objetivo es suficiente.",
          "Entrenar con una marca antigua. Pasadas unas cuatro semanas, actualiza tus ritmos con una marca reciente.",
        ],
      },
      {
        heading: "¿Para quién es?",
        paragraphs: [
          "Encaja con corredores que salen al menos tres veces por semana y han terminado desde un 5K hasta una media maratón. Si acabas de empezar a correr, construye una base con unas semanas de rodajes suaves. Si tienes una lesión o algún problema de salud, consulta a un profesional antes de empezar.",
        ],
      },
    ],
    cta: {
      title: "Calcula tus ritmos sub-T",
      body: "Introduce una marca reciente de 5K, 10K o media maratón en el Coach NSM y obtén al momento tu ritmo umbral y un plan semanal. Sin registrarte.",
      label: "Abrir Coach NSM",
    },
    related: "Ver la tabla de ritmos umbral y sub-T",
  },
  ja: {
    intro:
      "ノルウェー式シングル法（Norwegian Singles Method、NSM）は、週に2〜3回、閾値より少し遅い強度（サブ閾値、略してSub-T）でインターバルを行い、ほかの日は楽に走るトレーニング方法です。きつい練習をたまにまとめて行う代わりに、翌日の回復に響かない強度を何度も繰り返し、閾値の力を着実に伸ばすことがポイントです。",
    sections: [
      {
        heading: "どこから生まれた方法？",
        paragraphs: [
          "ノルウェーの中長距離のエリート選手は、1日に閾値練習を2回行う「ダブル閾値」で知られています。血中乳酸値を測りながら、強度が閾値を超えないように管理するのが特徴です。",
          "仕事や生活と両立する市民ランナーが1日2回練習するのは難しいものです。そこで同じ考え方を1日1回（シングル）に絞り、乳酸測定の代わりにペースで強度を合わせるようにしたのがノルウェー式シングル法です。海外のランニングコミュニティから広まり、多くの市民ランナーが取り入れています。",
        ],
      },
      {
        heading: "基本の原則",
        bullets: [
          "Sub-T練習は週2〜3回、1日ずつ間を空けて行います（例：火・木・土）。",
          "強度は閾値より少し遅め。終わったときに、あと1〜2本できそうだと感じるくらいが目安です。",
          "レップは3分・6分・10分と短く区切り、休息も短くします。疲れ切らずに閾値付近で長い時間を過ごせます。",
          "ほかの日はイージーラン。会話できるくらいゆっくり走り、ペースは気にしません。",
          "VO2maxインターバルや全力疾走は入れません。1週間をSub-T、イージーラン、週末のロング走で組み立てます。",
        ],
      },
      {
        heading: "なぜ効果があるの？",
        paragraphs: [
          "閾値より少し遅い強度は疲労がたまりにくく、回復が早いのが特長です。そのため週に何度も繰り返せて、閾値付近で走る時間が自然に増えていきます。",
          "閾値の力は5Kからマラソンまで、ほとんどのレース記録を左右します。たまに追い込む高強度練習に比べてケガや燃え尽きのリスクが小さく、何か月も続けやすいのも利点です。",
        ],
      },
    ],
    example: {
      heading: "1週間のスケジュール例",
      lead: (race, threshold) =>
        `10Kを${race}で走り、週に4〜5時間ほど走るランナーなら、閾値ペースはおよそ${threshold}/kmです。NSMコーチでSub-Tの曜日に火・木を選ぶと、次のような1週間になります。`,
      dayColumn: "曜日",
      sessionColumn: "練習",
      subT: (minutes, reps, restSec, pace) => `Sub-T ${minutes}分 × ${reps}本・休息${restSec}秒・目標 ${pace}/km`,
      note: "週の走行時間が増えるとレップ数が増え、Sub-Tを週3回にすると10分レップの練習が加わります。ロング走とイージーランはペースを決めず、楽に走ります。",
    },
    more: [
      {
        heading: "始めたばかりの人がよくする失敗",
        bullets: [
          "Sub-Tを速く走りすぎる。いちばん多い失敗です。閾値を超えると回復が遅れ、次の練習にも響きます。目標より速いなら、むしろペースを落としましょう。",
          "イージーランを「そこそこ」速く走る。イージーランが速いと、Sub-Tの日を疲れた状態で迎えることになります。",
          "暑い日も同じペースにこだわる。暑い日や体調がすぐれない日は、目標より5〜15秒/km遅くても十分です。",
          "古い記録のまま続ける。4週間ほどたったら、最近の記録でペースを合わせ直しましょう。",
        ],
      },
      {
        heading: "どんな人に向いている？",
        paragraphs: [
          "週3回以上コンスタントに走り、5K〜ハーフを完走したことがあるランナーに向いています。走り始めたばかりなら、数週間はイージーランで基礎を作ってから始めるのがおすすめです。ケガや健康面の不安がある場合は、先に専門家に相談してください。",
        ],
      },
    ],
    cta: {
      title: "自分のSub-Tペースを計算する",
      body: "NSMコーチに最近の5K・10K・ハーフの記録を入れると、閾値ペースと1週間のスケジュールをすぐに作成します。ログインなしで使えます。",
      label: "NSMコーチを開く",
    },
    related: "記録別の閾値・Sub-Tペース表を見る",
  },
  zh: {
    intro:
      "挪威单次训练法（Norwegian Singles Method，NSM）是指每周 2–3 次以略慢于阈值的强度（亚阈值，简称 Sub-T）做间歇，其余日子轻松跑的训练方式。它不是偶尔集中做高强度训练，而是反复进行第二天就能恢复的强度，让阈值能力一周一周稳步提升。",
    sections: [
      {
        heading: "这种方法从哪里来？",
        paragraphs: [
          "挪威的中长跑精英运动员以“双阈值”训练闻名：一天内做两次阈值训练，并通过测量血乳酸来确保强度不超过阈值。",
          "要上班、要生活的跑者很难一天练两次。于是有人保留同样的思路，把训练减为每天一次（单次），并用配速代替乳酸测量来控制强度，这就是挪威单次训练法。它起源于海外跑步社区，如今被许多业余跑者采用。",
        ],
      },
      {
        heading: "核心原则",
        bullets: [
          "Sub-T 训练每周 2–3 次，中间隔一天（例如周二、周四、周六）。",
          "强度略慢于阈值。练完时感觉还能再做一两组，就是合适的强度。",
          "把训练拆成 3 分钟、6 分钟、10 分钟的短组，组间短暂休息，这样不会累垮，又能在阈值附近停留更久。",
          "其余日子是轻松跑：慢到能边跑边聊天，不用在意配速。",
          "不安排最大摄氧量间歇或冲刺。一周由 Sub-T、轻松跑和周末长距离跑组成。",
        ],
      },
      {
        heading: "为什么有效？",
        paragraphs: [
          "略低于阈值的强度积累的疲劳少，恢复快。因此一周可以重复多次，在阈值附近跑的时间自然越来越多。",
          "阈值能力决定了从 5K 到马拉松的大部分成绩。与偶尔的高强度训练相比，受伤和倦怠的风险更小，也更容易坚持几个月。",
        ],
      },
    ],
    example: {
      heading: "一周训练示例",
      lead: (race, threshold) =>
        `如果一位跑者 10K 成绩为 ${race}，每周跑 4–5 小时左右，其阈值配速约为 ${threshold}/km。在 NSM 教练中选择周二、周四为 Sub-T 日，会生成下面这一周。`,
      dayColumn: "星期",
      sessionColumn: "训练",
      subT: (minutes, reps, restSec, pace) => `Sub-T ${minutes} 分钟 × ${reps} 组 · 休息 ${restSec} 秒 · 目标 ${pace}/km`,
      note: "每周跑量增加时组数也会增加；每周安排 3 次 Sub-T 时，会加入 10 分钟一组的训练。长距离跑和轻松跑不设配速目标，舒服地跑就好。",
    },
    more: [
      {
        heading: "刚开始时的常见错误",
        bullets: [
          "Sub-T 跑得太快。这是最常见的错误。超过阈值会拖慢恢复，连下一次训练也受影响。比目标快时，反而要放慢。",
          "把轻松跑跑成“中等强度”。轻松跑太快，Sub-T 那天就会带着疲劳开始。",
          "天热也坚持同样的配速。天热或状态不好时，比目标慢 5–15 秒/km 就足够了。",
          "一直用旧成绩训练。大约四周后，用最近的成绩重新调整配速。",
        ],
      },
      {
        heading: "适合哪些人？",
        paragraphs: [
          "适合每周至少跑三次、完成过 5K 到半马的跑者。如果刚开始跑步，建议先用几周轻松跑打基础再开始。如有伤病或健康方面的顾虑，请先咨询专业人士。",
        ],
      },
    ],
    cta: {
      title: "计算我的 Sub-T 配速",
      body: "在 NSM 教练中输入最近的 5K、10K 或半马成绩，即可立即得到阈值配速和一周训练计划。无需登录。",
      label: "打开 NSM 教练",
    },
    related: "查看按成绩的阈值与 Sub-T 配速表",
  },
};
