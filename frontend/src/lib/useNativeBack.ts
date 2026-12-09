import { useEffect, useRef } from "react";
import { pushBackInterceptor } from "@/lib/nativeNav";

/**
 * 네이티브 하드웨어 백버튼을 가로채는 훅.
 * active가 true인 동안 백버튼은 SPA 네비게이션 대신 onBack을 호출한다.
 * 인터셉터는 언마운트·active=false일 때만 빠진다 — onBack이 오버레이를 닫으면 그때 해제된다.
 * onBack이 닫지 않으면 백은 계속 onBack으로 온다 — 진행 중 잠금은 onBack 안에서 무시한다
 * (예: busy면 return). 리렌더 전에 백이 연달아 와 onBack이 두 번 불릴 수 있으니 부수효과가 있으면 막아 둔다.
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
