import type { Translations } from "@/lib/i18n/translations";

/** 이용 가이드 항목. 추후 가이드가 늘면 이 배열에 추가하고 /guides/<slug> 정적 페이지를 만든다. */
export type GuideEntry = {
  slug: string;
  href: string;
  title: (t: Translations) => string;
  desc: (t: Translations) => string;
  /** 목록에서 항목 아래에 보여 줄 2~3문장 소개. */
  summary: (t: Translations) => string;
};

export const GUIDES: GuideEntry[] = [
  {
    slug: "app",
    href: "/guides/app",
    title: (t) => t.guide_app_title,
    desc: (t) => t.guide_app_card_desc,
    summary: (t) => t.guide_app_list_desc,
  },
  {
    slug: "ios",
    href: "/guides/ios",
    title: (t) => t.guide_ios_title,
    desc: (t) => t.guide_ios_card_desc,
    summary: (t) => t.guide_ios_list_desc,
  },
  {
    slug: "norwegian-method",
    href: "/guides/norwegian-method",
    title: (t) => t.guide_nsm_title,
    desc: (t) => t.guide_nsm_card_desc,
    summary: (t) => t.guide_nsm_list_desc,
  },
  {
    slug: "threshold-pace",
    href: "/guides/threshold-pace",
    title: (t) => t.guide_threshold_title,
    desc: (t) => t.guide_threshold_card_desc,
    summary: (t) => t.guide_threshold_list_desc,
  },
];
