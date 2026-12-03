/**
 * 구조화 데이터(JSON-LD) 스크립트. 서버 컴포넌트에서 렌더해 정적 HTML에 그대로 굽는다 —
 * 크롤러·AI 에이전트는 JS를 실행하지 않아도 읽는다.
 * `<`를 이스케이프해 문구 안의 `</script>`가 태그를 닫지 못하게 한다.
 */
export function JsonLd({ data }: { data: object }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}
