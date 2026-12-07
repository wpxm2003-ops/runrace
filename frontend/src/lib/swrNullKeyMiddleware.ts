import type { Middleware } from "swr";

function resolvesToNoKey(key: unknown): boolean {
  if (typeof key === "function") {
    try {
      // useSWR의 함수 키는 인자 없이, useSWRInfinite의 getKey는 (0, null)로 첫 페이지 키를 낸다.
      return resolvesToNoKey(key(0, null));
    } catch {
      return true;
    }
  }
  return key == null || key === false || key === "";
}

/**
 * 키가 없으면(로그아웃 등으로 조회를 멈추면) 데이터를 돌려주지 않는다.
 *
 * keepPreviousData는 키가 null로 바뀌어도 컴포넌트 안의 직전 값(laggy data)을 계속 돌려준다.
 * 로그아웃 때 SWR 캐시를 비워도 이 값은 컴포넌트에 남아, 홈 인사말에 이전 계정 닉네임이,
 * 진행 중인 레이스 영역에 이전 계정의 레이스가 그대로 보였다. 키가 있는 동안의 동작(다른 키로
 * 넘어갈 때 직전 값 유지)은 그대로 둔다.
 */
export const dropDataWithoutKey: Middleware = (useSWRNext) => (key, fetcher, config) => {
  const swr = useSWRNext(key, fetcher, config);
  if (!resolvesToNoKey(key)) return swr;
  // SWR 응답은 읽은 필드만 구독하는 getter 객체라, 펼치지 않고 data만 가로챈다.
  return new Proxy(swr, {
    get(target, prop, receiver) {
      if (prop === "data") return undefined;
      return Reflect.get(target, prop, receiver);
    },
  });
};
