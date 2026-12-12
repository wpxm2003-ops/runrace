import { Capacitor, registerPlugin } from "@capacitor/core";
import type { BackgroundGeolocationPlugin } from "@capacitor-community/background-geolocation";
import { geolocationErrorCode, type GeoErrorCode } from "./workoutGpsWatchdog";

const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>(
  "BackgroundGeolocation",
);

export type GeoCoords = {
  latitude: number;
  longitude: number;
  accuracy: number;
  speed: number | null;
  fixAtMs?: number | null;
};

type PositionCallback = (coords: GeoCoords) => void;
/** 오류는 코드로만 넘긴다 — 화면은 코드별 번역 문구를 보여 준다(원문 메시지는 언어가 섞인다). */
type ErrorCallback = (code: GeoErrorCode) => void;

/**
 * 백그라운드 GPS 감시 시작.
 * - 네이티브 앱(Android/iOS): Capacitor 백그라운드 위치 플러그인 사용
 * - 웹: navigator.geolocation 폴백
 * 반환값은 감시를 중단하는 cleanup 함수.
 */
export async function startBackgroundWatch(
  onPosition: PositionCallback,
  onError: ErrorCallback,
  notificationTitle: string,
  notificationMessage: string,
): Promise<() => void> {
  if (Capacitor.isNativePlatform()) {
    const id = await BackgroundGeolocation.addWatcher(
      {
        backgroundTitle: notificationTitle,
        backgroundMessage: notificationMessage,
        requestPermissions: true,
        stale: false,
        // 앱의 4m 경로 저장 문턱과 맞춰, 느린 출발도 수초 안에 화면과 거리에 반영한다.
        distanceFilter: 5,
      },
      (position, error) => {
        if (error) {
          // 플러그인은 권한 거부만 코드(NOT_AUTHORIZED)로 구분한다. 나머지는 일반 오류로 본다.
          onError(error.code === "NOT_AUTHORIZED" ? "permission" : "unknown");
          return;
        }
        if (position) {
          onPosition({
            latitude: position.latitude,
            longitude: position.longitude,
            accuracy: position.accuracy,
            speed: position.speed ?? null,
            fixAtMs: position.time,
          });
        }
      },
    );

    return () => {
      void BackgroundGeolocation.removeWatcher({ id }).catch(() => {
        // The native service may already have been reclaimed. A replacement
        // watcher can still be registered when the app becomes active again.
      });
    };
  }

  // 웹 폴백
  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      onPosition({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        speed: pos.coords.speed,
        fixAtMs: pos.timestamp,
      });
    },
    (err) => onError(geolocationErrorCode(err)),
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 },
  );

  return () => {
    navigator.geolocation.clearWatch(watchId);
  };
}
