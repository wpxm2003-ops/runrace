import type { Locale } from "@/lib/i18n/translations";
import type { PaceChartGroup } from "./paces";
import type { GuideCta, GuideSection } from "./types";

/** 가이드 글 "역치 페이스 계산법" 문구. 표의 숫자는 paces.ts가 NSM 코치와 같은 함수로 만든다. */
export type ThresholdPaceCopy = {
  intro: string;
  method: GuideSection;
  offsets: {
    heading: string;
    lead: string;
    atThreshold: (minutes: number, rest: string) => string;
    slower: (minutes: number, offsetSec: number, rest: string) => string;
    rest: (minSec: number, maxSec: number) => string;
  };
  table: {
    heading: string;
    lead: string;
    caption: (distance: string) => string;
    record: string;
    threshold: string;
    rep: (minutes: number) => string;
    distance: Record<PaceChartGroup["key"], string>;
  };
  tips: GuideSection;
  cta: GuideCta;
  related: string;
};

export const THRESHOLD_PACE: Record<Locale, ThresholdPaceCopy> = {
  ko: {
    intro:
      "역치 페이스는 몸이 젖산을 만들어 내는 속도와 처리하는 속도가 겨우 균형을 이루는 가장 빠른 페이스예요. 잘 훈련된 러너라면 1시간 안팎 버틸 수 있는 레이스 페이스에 가까워요. 노르웨이 싱글 메소드는 이 역치보다 살짝 느리게 인터벌을 하기 때문에, 먼저 내 역치 페이스를 알아야 해요.",
    method: {
      heading: "레이스 기록으로 구하는 방법",
      paragraphs: [
        "젖산 측정 없이 가장 쉽게 구하는 방법은 최근 레이스 기록을 쓰는 거예요. NSM 코치는 미국의 운동생리학자 잭 다니엘스(Jack Daniels)의 VDOT 공식으로 기록에서 유산소 능력(VDOT)을 추정하고, 그 88% 강도에 해당하는 속도를 역치 페이스로 계산해요.",
        "기록은 최근 한두 달 안에 전력으로 달린 5K·10K·하프 기록이 좋아요. 훈련 중에 낸 기록이나 오래된 기록을 넣으면 실제보다 빠르거나 느린 페이스가 나올 수 있어요.",
      ],
    },
    offsets: {
      heading: "역치에서 Sub-T 페이스로",
      lead: "Sub-T 인터벌은 렙 길이에 따라 목표 페이스가 달라요. 렙이 길수록 조금씩 느리게 달려 강도를 역치 아래로 유지해요.",
      atThreshold: (minutes, rest) => `${minutes}분 렙: 역치 페이스 그대로 · ${rest}`,
      slower: (minutes, offsetSec, rest) => `${minutes}분 렙: 역치보다 ${offsetSec}초/km 느리게 · ${rest}`,
      rest: (minSec, maxSec) => (minSec === maxSec ? `휴식 ${minSec}초` : `휴식 ${minSec}~${maxSec}초`),
    },
    table: {
      heading: "기록별 역치·Sub-T 페이스 표",
      lead: "NSM 코치와 같은 계산식으로 만든 표예요. 페이스는 1km 기준이고, 표에 없는 기록은 NSM 코치에 직접 넣어 계산할 수 있어요.",
      caption: (distance) => `${distance} 기록별`,
      record: "기록",
      threshold: "역치",
      rep: (minutes) => `${minutes}분 렙`,
      distance: { "5k": "5K", "10k": "10K", half: "하프" },
    },
    tips: {
      heading: "표를 쓸 때 알아 둘 점",
      bullets: [
        "표의 페이스는 평지, 선선한 날 기준이에요. 덥거나 오르막이 많으면 5~15초/km 느리게 잡아도 충분해요.",
        "VDOT 공식은 추정치라 사람마다 오차가 있어요. 렙 후반에도 자세가 무너지지 않고, 끝났을 때 한두 개 더 할 수 있을 것 같으면 알맞은 강도예요.",
        "4주쯤 훈련한 뒤 다시 기록을 재서 페이스를 갱신하세요. 꾸준히 했다면 역치 페이스가 빨라지는 경우가 많아요.",
      ],
    },
    cta: {
      title: "내 기록으로 바로 계산하기",
      body: "NSM 코치에 기록을 넣으면 같은 방식으로 역치·Sub-T 페이스를 계산하고, 요일별 일주일 스케줄까지 만들어 드려요. 로그인 없이 쓸 수 있어요.",
      label: "NSM 코치 열기",
    },
    related: "노르웨이 싱글 메소드 알아보기",
  },
  en: {
    intro:
      "Threshold pace is the fastest pace at which your body can still clear lactate about as fast as it produces it. For a well-trained runner it is close to the pace you could hold in a race lasting about an hour. The Norwegian Singles Method runs its intervals just slower than this, so the first step is knowing your threshold pace.",
    method: {
      heading: "Calculating it from a race result",
      paragraphs: [
        "The easiest way to estimate it without lactate testing is to use a recent race. NSM Coach uses American exercise physiologist Jack Daniels' VDOT formula to estimate your aerobic capacity (VDOT) from the result, then takes the speed at 88% of that as your threshold pace.",
        "Use an all-out 5K, 10K or half-marathon result from the last month or two. A time from a training run or an old race can give a pace that is too fast or too slow.",
      ],
    },
    offsets: {
      heading: "From threshold to sub-T paces",
      lead: "Sub-T intervals have different target paces depending on rep length. The longer the rep, the slightly slower you run, so the effort stays below threshold.",
      atThreshold: (minutes, rest) => `${minutes}-minute reps: at threshold pace · ${rest}`,
      slower: (minutes, offsetSec, rest) => `${minutes}-minute reps: ${offsetSec} s/km slower than threshold · ${rest}`,
      rest: (minSec, maxSec) => (minSec === maxSec ? `${minSec}s rest` : `${minSec}–${maxSec}s rest`),
    },
    table: {
      heading: "Threshold and sub-T paces by race time",
      lead: "Built with the same formula as NSM Coach. Paces are per kilometre; for a time that isn't listed, enter it in NSM Coach.",
      caption: (distance) => `By ${distance} time`,
      record: "Time",
      threshold: "Threshold",
      rep: (minutes) => `${minutes}-min reps`,
      distance: { "5k": "5K", "10k": "10K", half: "half marathon" },
    },
    tips: {
      heading: "Things to keep in mind",
      bullets: [
        "The paces assume flat ground and cool weather. On hot days or hilly routes, 5–15 s/km slower is plenty.",
        "The VDOT formula is an estimate and people differ. If your form holds up late in each rep and you feel you could do one or two more at the end, the effort is right.",
        "After about four weeks of training, run a new test and update your paces. With consistent training, threshold pace often gets faster.",
      ],
    },
    cta: {
      title: "Calculate from your own time",
      body: "Enter your time in NSM Coach to get threshold and sub-T paces calculated the same way, plus a day-by-day weekly schedule. No sign-in needed.",
      label: "Open NSM Coach",
    },
    related: "Learn about the Norwegian Singles Method",
  },
  es: {
    intro:
      "El ritmo umbral es el ritmo más rápido al que tu cuerpo todavía elimina el lactato casi tan rápido como lo produce. En un corredor bien entrenado se parece al ritmo que podría mantener en una carrera de alrededor de una hora. El método noruego de sesiones simples hace sus series algo más lento que este ritmo, así que el primer paso es conocer tu ritmo umbral.",
    method: {
      heading: "Cómo calcularlo con una marca de carrera",
      paragraphs: [
        "La forma más sencilla de estimarlo sin pruebas de lactato es usar una carrera reciente. El Coach NSM usa la fórmula VDOT del fisiólogo estadounidense Jack Daniels para estimar tu capacidad aeróbica (VDOT) a partir de la marca y toma como ritmo umbral la velocidad correspondiente al 88 % de esa capacidad.",
        "Usa una marca de 5K, 10K o media maratón corrida a tope en los últimos uno o dos meses. Un tiempo de entrenamiento o una carrera antigua pueden dar un ritmo demasiado rápido o demasiado lento.",
      ],
    },
    offsets: {
      heading: "Del umbral a los ritmos sub-T",
      lead: "En las series sub-T el ritmo objetivo depende de la duración de cada repetición. Cuanto más larga, algo más lento corres, para mantener el esfuerzo por debajo del umbral.",
      atThreshold: (minutes, rest) => `Series de ${minutes} minutos: a ritmo umbral · ${rest}`,
      slower: (minutes, offsetSec, rest) => `Series de ${minutes} minutos: ${offsetSec} s/km más lento que el umbral · ${rest}`,
      rest: (minSec, maxSec) => (minSec === maxSec ? `descanso ${minSec} s` : `descanso ${minSec}–${maxSec} s`),
    },
    table: {
      heading: "Ritmos umbral y sub-T por marca",
      lead: "Calculada con la misma fórmula que el Coach NSM. Los ritmos son por kilómetro; si tu marca no aparece, introdúcela en el Coach NSM.",
      caption: (distance) => `Según marca de ${distance}`,
      record: "Marca",
      threshold: "Umbral",
      rep: (minutes) => `Series ${minutes} min`,
      distance: { "5k": "5K", "10k": "10K", half: "media maratón" },
    },
    tips: {
      heading: "Ten en cuenta",
      bullets: [
        "Los ritmos suponen terreno llano y tiempo fresco. Con calor o en rutas con cuestas, 5–15 s/km más lento es suficiente.",
        "La fórmula VDOT es una estimación y cada persona es distinta. Si mantienes la técnica al final de cada serie y al terminar sientes que podrías hacer una o dos más, el esfuerzo es el adecuado.",
        "Tras unas cuatro semanas de entrenamiento, vuelve a medirte y actualiza tus ritmos. Con constancia, el ritmo umbral suele mejorar.",
      ],
    },
    cta: {
      title: "Calcula con tu propia marca",
      body: "Introduce tu marca en el Coach NSM para calcular los ritmos umbral y sub-T del mismo modo, junto con un plan semanal día a día. Sin registrarte.",
      label: "Abrir Coach NSM",
    },
    related: "Conoce el método noruego de sesiones simples",
  },
  ja: {
    intro:
      "閾値ペースとは、体が乳酸を作る速さと処理する速さがかろうじて釣り合う、いちばん速いペースです。よく鍛えたランナーなら、1時間前後のレースで維持できるペースに近くなります。ノルウェー式シングル法はこの閾値より少し遅くインターバルを行うので、まず自分の閾値ペースを知る必要があります。",
    method: {
      heading: "レース記録から求める方法",
      paragraphs: [
        "乳酸を測らずにいちばん簡単に求める方法は、最近のレース記録を使うことです。NSMコーチは、アメリカの運動生理学者ジャック・ダニエルズ（Jack Daniels）のVDOT式で記録から有酸素能力（VDOT）を推定し、その88%の強度に当たる速さを閾値ペースとして計算します。",
        "記録は、ここ1〜2か月以内に全力で走った5K・10K・ハーフのものが適しています。練習中のタイムや古い記録を入れると、実際より速すぎたり遅すぎたりするペースが出ることがあります。",
      ],
    },
    offsets: {
      heading: "閾値からSub-Tペースへ",
      lead: "Sub-Tインターバルは、レップの長さによって目標ペースが変わります。レップが長いほど少しずつ遅く走り、強度を閾値の下に保ちます。",
      atThreshold: (minutes, rest) => `${minutes}分レップ：閾値ペースそのまま・${rest}`,
      slower: (minutes, offsetSec, rest) => `${minutes}分レップ：閾値より${offsetSec}秒/km遅く・${rest}`,
      rest: (minSec, maxSec) => (minSec === maxSec ? `休息${minSec}秒` : `休息${minSec}〜${maxSec}秒`),
    },
    table: {
      heading: "記録別の閾値・Sub-Tペース表",
      lead: "NSMコーチと同じ計算式で作った表です。ペースは1kmあたりで、表にない記録はNSMコーチに直接入れて計算できます。",
      caption: (distance) => `${distance}の記録別`,
      record: "記録",
      threshold: "閾値",
      rep: (minutes) => `${minutes}分レップ`,
      distance: { "5k": "5K", "10k": "10K", half: "ハーフ" },
    },
    tips: {
      heading: "表を使うときの注意",
      bullets: [
        "表のペースは平坦で涼しい日が前提です。暑い日や坂の多いコースでは、5〜15秒/km遅くしても十分です。",
        "VDOT式は推定値で、個人差があります。レップの後半でもフォームが崩れず、終わったときにあと1〜2本できそうなら適切な強度です。",
        "4週間ほど練習したら、もう一度記録を測ってペースを更新しましょう。継続できていれば、閾値ペースが速くなっていることが多いです。",
      ],
    },
    cta: {
      title: "自分の記録ですぐ計算する",
      body: "NSMコーチに記録を入れると、同じ方法で閾値・Sub-Tペースを計算し、曜日別の1週間スケジュールも作成します。ログインなしで使えます。",
      label: "NSMコーチを開く",
    },
    related: "ノルウェー式シングル法について知る",
  },
  zh: {
    intro:
      "阈值配速是身体清除乳酸的速度与产生乳酸的速度勉强保持平衡时的最快配速。对训练有素的跑者来说，它接近于能坚持一小时左右的比赛配速。挪威单次训练法的间歇略慢于这个配速，所以第一步是知道自己的阈值配速。",
    method: {
      heading: "用比赛成绩推算",
      paragraphs: [
        "不做乳酸测试时，最简单的方法是用最近的比赛成绩。NSM 教练采用美国运动生理学家杰克·丹尼尔斯（Jack Daniels）的 VDOT 公式，从成绩推算有氧能力（VDOT），再以其 88% 强度对应的速度作为阈值配速。",
        "最好使用最近一两个月内全力跑出的 5K、10K 或半马成绩。训练中的成绩或很久以前的成绩，可能会得出偏快或偏慢的配速。",
      ],
    },
    offsets: {
      heading: "从阈值到 Sub-T 配速",
      lead: "Sub-T 间歇的目标配速取决于每组的时长。组越长，跑得稍微越慢，让强度保持在阈值以下。",
      atThreshold: (minutes, rest) => `${minutes} 分钟一组：与阈值配速相同 · ${rest}`,
      slower: (minutes, offsetSec, rest) => `${minutes} 分钟一组：比阈值慢 ${offsetSec} 秒/km · ${rest}`,
      rest: (minSec, maxSec) => (minSec === maxSec ? `休息 ${minSec} 秒` : `休息 ${minSec}–${maxSec} 秒`),
    },
    table: {
      heading: "按成绩的阈值与 Sub-T 配速表",
      lead: "与 NSM 教练使用相同公式计算。配速以每公里计；表中没有的成绩，可以直接在 NSM 教练中输入计算。",
      caption: (distance) => `按 ${distance} 成绩`,
      record: "成绩",
      threshold: "阈值",
      rep: (minutes) => `${minutes} 分钟组`,
      distance: { "5k": "5K", "10k": "10K", half: "半马" },
    },
    tips: {
      heading: "使用此表时请注意",
      bullets: [
        "表中配速以平路、凉爽天气为前提。天热或坡多时，慢 5–15 秒/km 就足够了。",
        "VDOT 公式只是估算，存在个体差异。如果每组后段动作仍不变形，练完感觉还能再做一两组，强度就合适。",
        "训练四周左右后，重新测一次成绩并更新配速。坚持训练的话，阈值配速往往会变快。",
      ],
    },
    cta: {
      title: "用我的成绩直接计算",
      body: "在 NSM 教练中输入成绩，即可用相同方法算出阈值和 Sub-T 配速，并生成按星期安排的一周计划。无需登录。",
      label: "打开 NSM 教练",
    },
    related: "了解挪威单次训练法",
  },
};
