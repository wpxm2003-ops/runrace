import type { Locale } from "@/lib/i18n/translations";
import { formatPaceSec } from "@/lib/nsm";
import { EXAMPLE_RACE, formatRaceTime, subTPaces } from "./paces";

export type FaqItem = { q: string; a: string };

/**
 * NSM 코치 화면 아래 FAQ. 화면 문구와 FAQPage 구조화 데이터가 같은 원문을 쓴다.
 * Sub-T 요일 수는 nsm.ts의 NSM_BAND_CONFIG(밴드별 minSubTDays~maxSubTDays)와 같은 내용이다.
 */
type FaqCopy = {
  title: string;
  moreTitle: string;
  items: (race: string, threshold: string) => FaqItem[];
};

const FAQ: Record<Locale, FaqCopy> = {
  ko: {
    title: "자주 묻는 질문",
    moreTitle: "더 알아보기",
    items: (race, threshold) => [
      {
        q: "노르웨이 싱글 메소드(NSM)는 어떤 훈련인가요?",
        a: "일주일에 2~3번 역치보다 살짝 느린 강도(Sub-T)로 인터벌을 하고, 나머지 날은 편하게 달리는 훈련이에요. 회복 부담이 적은 강도를 자주 반복해 역치 능력을 꾸준히 올리는 게 핵심이에요.",
      },
      {
        q: "역치 페이스는 어떻게 계산하나요?",
        a: `최근 5K·10K·하프 기록을 넣으면 잭 다니엘스의 VDOT 공식으로 역치 페이스를 추정해요. 예를 들어 10K를 ${race}에 달렸다면 역치 페이스는 약 ${threshold}/km예요.`,
      },
      {
        q: "Sub-T 인터벌은 일주일에 몇 번 하나요?",
        a: "주간 러닝 시간에 맞춰 1~3번이에요. 주 3시간 미만이면 1번, 3~4시간이면 1~2번, 4~5시간이면 2번, 5시간 넘게 달리면 2~3번이 적당해요. 힘든 날 사이에는 하루씩 이지런을 넣어요.",
      },
      {
        q: "이지런은 얼마나 느리게 달려야 하나요?",
        a: "대화를 이어 갈 수 있을 만큼 편한 속도면 돼요. 페이스는 신경 쓰지 않아도 괜찮아요. 이지런이 빠르면 Sub-T 날을 지친 상태로 시작하게 돼요.",
      },
      {
        q: "심박계나 젖산 측정기가 없어도 되나요?",
        a: "네. NSM 코치는 페이스만으로 강도를 맞춰요. 플랜을 저장하고 달리면 렙마다 목표 페이스보다 빠른지 느린지 알려 줘요.",
      },
      {
        q: "로그인해야 쓸 수 있나요?",
        a: "계산과 주간 스케줄 확인은 로그인 없이 무료로 할 수 있어요. 플랜을 저장하면 매일 오늘의 세션을 추천받고, 달리는 동안 렙별 페이스 가이드를 받아요.",
      },
    ],
  },
  en: {
    title: "Frequently asked questions",
    moreTitle: "Learn more",
    items: (race, threshold) => [
      {
        q: "What is the Norwegian Singles Method (NSM)?",
        a: "A way of training where you run intervals 2–3 times a week just slower than threshold (sub-T) and keep the other days easy. Repeating an effort that's easy to recover from, often, is what steadily raises your threshold.",
      },
      {
        q: "How is threshold pace calculated?",
        a: `Enter a recent 5K, 10K or half-marathon time and NSM Coach estimates your threshold pace with Jack Daniels' VDOT formula. For example, a ${race} 10K gives a threshold pace of about ${threshold}/km.`,
      },
      {
        q: "How many sub-T sessions should I do a week?",
        a: "Between one and three, depending on how much you run. Under 3 hours a week: one; 3–4 hours: one or two; 4–5 hours: two; more than 5 hours: two or three. Put an easy day between hard days.",
      },
      {
        q: "How slow should easy runs be?",
        a: "Comfortable enough to hold a conversation. You don't need to watch your pace. If easy runs are too fast, you'll start sub-T days already tired.",
      },
      {
        q: "Do I need a heart-rate monitor or a lactate meter?",
        a: "No. NSM Coach sets the effort by pace alone. Save your plan and, as you run, it tells you whether each rep is faster or slower than target.",
      },
      {
        q: "Do I need to sign in?",
        a: "No — calculating and viewing a weekly schedule are free without signing in. Save a plan to get today's session every day and rep-by-rep pace guidance while you run.",
      },
    ],
  },
  es: {
    title: "Preguntas frecuentes",
    moreTitle: "Más información",
    items: (race, threshold) => [
      {
        q: "¿Qué es el método noruego de sesiones simples (NSM)?",
        a: "Una forma de entrenar en la que haces series 2–3 veces por semana algo más lento que el umbral (sub-T) y corres suave el resto de días. La clave es repetir a menudo un esfuerzo del que te recuperas fácilmente para subir el umbral de forma constante.",
      },
      {
        q: "¿Cómo se calcula el ritmo umbral?",
        a: `Introduce una marca reciente de 5K, 10K o media maratón y el Coach NSM estima tu ritmo umbral con la fórmula VDOT de Jack Daniels. Por ejemplo, un 10K en ${race} da un ritmo umbral de unos ${threshold}/km.`,
      },
      {
        q: "¿Cuántas sesiones sub-T hago por semana?",
        a: "Entre una y tres, según lo que corras. Menos de 3 horas semanales: una; 3–4 horas: una o dos; 4–5 horas: dos; más de 5 horas: dos o tres. Deja un día suave entre los días duros.",
      },
      {
        q: "¿A qué ritmo hago los rodajes suaves?",
        a: "Lo bastante cómodo para mantener una conversación. No hace falta mirar el ritmo. Si los rodajes suaves son rápidos, empezarás los días sub-T ya cansado.",
      },
      {
        q: "¿Necesito pulsómetro o medidor de lactato?",
        a: "No. El Coach NSM ajusta el esfuerzo solo con el ritmo. Guarda tu plan y, mientras corres, te indica si cada serie va más rápida o más lenta que el objetivo.",
      },
      {
        q: "¿Tengo que registrarme?",
        a: "No: calcular y ver el plan semanal es gratis y sin registro. Si guardas el plan, recibirás la sesión del día y una guía de ritmo serie a serie mientras corres.",
      },
    ],
  },
  ja: {
    title: "よくある質問",
    moreTitle: "もっと詳しく",
    items: (race, threshold) => [
      {
        q: "ノルウェー式シングル法（NSM）とはどんな練習ですか？",
        a: "週2〜3回、閾値より少し遅い強度（Sub-T）でインターバルを行い、ほかの日は楽に走る練習方法です。回復の負担が小さい強度を何度も繰り返し、閾値の力を着実に伸ばすのがポイントです。",
      },
      {
        q: "閾値ペースはどう計算しますか？",
        a: `最近の5K・10K・ハーフの記録を入れると、ジャック・ダニエルズのVDOT式で閾値ペースを推定します。たとえば10Kを${race}で走った場合、閾値ペースはおよそ${threshold}/kmです。`,
      },
      {
        q: "Sub-Tインターバルは週に何回行いますか？",
        a: "週の走行時間に合わせて1〜3回です。週3時間未満なら1回、3〜4時間なら1〜2回、4〜5時間なら2回、5時間を超えるなら2〜3回が目安です。きつい日の間には1日ずつイージーランを入れます。",
      },
      {
        q: "イージーランはどれくらいゆっくり走ればいいですか？",
        a: "会話を続けられるくらい楽な速さで大丈夫です。ペースは気にしなくてかまいません。イージーランが速いと、Sub-Tの日を疲れた状態で迎えることになります。",
      },
      {
        q: "心拍計や乳酸測定器がなくてもできますか？",
        a: "はい。NSMコーチはペースだけで強度を合わせます。プランを保存して走ると、レップごとに目標ペースより速いか遅いかを知らせます。",
      },
      {
        q: "ログインが必要ですか？",
        a: "計算と週間スケジュールの確認は、ログインなしで無料でできます。プランを保存すると毎日その日の練習が表示され、走っている間はレップごとのペースガイドを受けられます。",
      },
    ],
  },
  zh: {
    title: "常见问题",
    moreTitle: "了解更多",
    items: (race, threshold) => [
      {
        q: "挪威单次训练法（NSM）是什么样的训练？",
        a: "每周 2–3 次以略慢于阈值的强度（Sub-T）做间歇，其余日子轻松跑。关键是经常重复容易恢复的强度，让阈值能力稳步提升。",
      },
      {
        q: "阈值配速怎么计算？",
        a: `输入最近的 5K、10K 或半马成绩，NSM 教练会用杰克·丹尼尔斯的 VDOT 公式推算阈值配速。例如 10K 成绩为 ${race}，阈值配速约为 ${threshold}/km。`,
      },
      {
        q: "Sub-T 间歇每周做几次？",
        a: "根据每周跑量做 1–3 次。每周不到 3 小时做 1 次，3–4 小时做 1–2 次，4–5 小时做 2 次，超过 5 小时做 2–3 次。高强度训练日之间安排一天轻松跑。",
      },
      {
        q: "轻松跑要多慢？",
        a: "舒服到能持续聊天的速度就行，不用在意配速。轻松跑太快的话，Sub-T 那天就会带着疲劳开始。",
      },
      {
        q: "没有心率表或乳酸仪也可以吗？",
        a: "可以。NSM 教练只用配速来控制强度。保存计划后跑步时，会提示每组是快于还是慢于目标配速。",
      },
      {
        q: "需要登录吗？",
        a: "计算和查看每周计划无需登录，完全免费。保存计划后，每天会推荐当天的训练，跑步时还能获得每组的配速指导。",
      },
    ],
  },
};

export type NsmFaq = { title: string; moreTitle: string; items: FaqItem[] };

/** 그 언어의 FAQ — 예시 숫자(10K 50:00의 역치 페이스)는 NSM 코치와 같은 함수로 계산한다. */
export function nsmFaq(locale: Locale): NsmFaq {
  const { title, moreTitle, items } = FAQ[locale];
  const { threshold } = subTPaces(EXAMPLE_RACE.distanceM, EXAMPLE_RACE.timeSec);
  return { title, moreTitle, items: items(formatRaceTime(EXAMPLE_RACE.timeSec), formatPaceSec(threshold)) };
}
