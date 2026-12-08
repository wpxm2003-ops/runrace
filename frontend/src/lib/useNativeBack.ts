import { useEffect, useRef } from "react";
import { pushBackInterceptor } from "@/lib/nativeNav";

/**
 * 네이티브 하드웨어 백버튼을 가로채는 훅.
 * active가 true인 동안 백버튼은 SPA 네비게이션 대신 onBack을 호출한다.
 * 인터셉터는 한 번 호출되면 빠진다 — onBack이 오버레이를 닫는다는 전제다.
 * 닫기를 잠시 막아야 하면 onBack에서 무시하지 말고 useNativeBackLock을 함께 쓴다
 * (무시하면 첫 백에 인터셉터만 빠지고 두 번째 백에 화면이 떠난다).
 *
 * 사용 예시 — 바텀시트/모달:
 *   useNativeBack(onClose)            // 항상 활성
 *   useNativeBack(onClose, isOpen)    // isOpen일 때만 활성
 */
export function useNativeBack(onBack: () => void, active = true): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active) return;
    return pushBackInterceptor(() => onBackRef.current());
  }, [active]);
}

/**
 * locked인 동안 하드웨어 백버튼을 매번 삼킨다(아무것도 하지 않음).
 * 업로드·가져오기처럼 화면을 떠나면 사용자가 취소됐다고 착각할 작업이 도는 동안 쓴다.
 * 잠금이 풀리면 그 아래 인터셉터(시트 닫기 등)가 다시 백을 받는다.
 */
export function useNativeBackLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;
    return pushBackInterceptor(() => {}, { persistent: true });
  }, [locked]);
}
