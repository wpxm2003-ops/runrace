/**
 * NSM 가이드 글의 문구 형식. 글 본문은 번역 사전(locales/*.ts)에 넣지 않는다 — 사전은 모든 화면의
 * 클라이언트 번들에 실리는데, 긴 글 다섯 언어를 거기에 넣으면 글과 상관없는 화면까지 무거워진다.
 * 이 모듈은 가이드 글 두 화면과 NSM 코치 화면만 가져다 써서 그 화면들의 번들에만 실린다.
 * (서버 컴포넌트로 한 언어만 굽지 않는 이유: 앱은 접두사 없는 경로에서도 저장된 화면 언어로 그리므로,
 * 영어를 쓰는 앱 사용자에게 한국어 글이 보이지 않게 하려면 화면 언어로 다시 그릴 수 있어야 한다.)
 */
export type GuideSection = {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
};

export type GuideCta = {
  title: string;
  body: string;
  label: string;
};

/** 가이드 글을 내고 마지막으로 고친 날 — 사이트맵 lastmod와 Article 구조화 데이터가 같이 쓴다. */
export const NSM_GUIDES_UPDATED_AT = "2026-12-10";
