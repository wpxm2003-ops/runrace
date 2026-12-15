package com.runrace.backend.workout.service;

import com.runrace.backend.workout.domain.GpsDistanceCheck;
import com.runrace.backend.workout.domain.RoutePoint;

import com.runrace.backend.common.ApiException;
import com.runrace.backend.common.Distance;
import com.runrace.backend.common.KstTime;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
import java.util.List;

/** 운동 저장 입력의 범위·시간·경로 일관성 검증. */
final class WorkoutInputValidation {
  private static final int MAX_DISTANCE_M = Distance.MAX_DISTANCE_M;
  private static final int MAX_DURATION_SEC = Distance.MAX_DURATION_SEC;
  static final int MAX_CALORIES = 100_000;
  private static final int MAX_PATH_POINTS = 100_000;
  // Half of a 1e-6 degree grid cell on both axes, bounded at the equator.
  private static final double ROUNDED_POINT_ERROR_M = 0.079;
  private static final double DISTANCE_FLOAT_ERROR_M = 1e-5;
  /** 시계 오차 허용 — 기기 시계가 조금 빨라도 방금 시작·종료한 운동을 받는다. */
  static final Duration FUTURE_SKEW = Duration.ofMinutes(10);
  private static final int MAX_PATH_POINT_SPACING_M = 50;
  /** 운동 시간과 시작~종료 구간의 허용 차이(초). */
  static final int TIME_CONSISTENCY_TOLERANCE_SEC = 5;
  /** 칼로리를 받지 못했을 때의 추정치(km당 kcal). */
  private static final int KCAL_PER_KM = 65;
  private static final int MIN_DISTANCE_FOR_PACE_M = 10;
  private static final long MIN_UTC_OFFSET_MIN = -12 * 60;
  private static final long MAX_UTC_OFFSET_MIN = 14 * 60;

  private WorkoutInputValidation() {}

  static void validateGps(
      OffsetDateTime startedAt,
      OffsetDateTime endedAt,
      int durationSec,
      int distanceM,
      int calories,
      Integer avgPaceSecPerKm,
      List<WorkoutService.PathPoint> path) {
    if (durationSec < 1 || durationSec > MAX_DURATION_SEC) {
      throw ApiException.badRequest("duration_invalid");
    }
    if (distanceM < 0 || distanceM > MAX_DISTANCE_M) {
      throw ApiException.badRequest("distance_invalid");
    }
    if (calories < 0 || calories > MAX_CALORIES) {
      throw ApiException.badRequest("calories_invalid");
    }
    if (avgPaceSecPerKm != null && avgPaceSecPerKm < 0) {
      throw ApiException.badRequest("pace_invalid");
    }
    if (path == null || path.isEmpty()) {
      throw ApiException.badRequest("path_empty");
    }
    if (path.size() > MAX_PATH_POINTS) {
      throw ApiException.badRequest("path_too_large");
    }
    if (startedAt == null || endedAt == null || !endedAt.isAfter(startedAt)) {
      throw ApiException.badRequest("time_range_invalid");
    }
    if (startedAt.isAfter(OffsetDateTime.now().plus(FUTURE_SKEW))) {
      throw ApiException.badRequest("started_at_future");
    }
    long wallClockSec = Duration.between(startedAt, endedAt).getSeconds();
    if (durationSec > wallClockSec + TIME_CONSISTENCY_TOLERANCE_SEC) {
      throw ApiException.badRequest("duration_exceeds_time_range");
    }
    int minPathPoints = (int) Math.ceil(distanceM / (double) MAX_PATH_POINT_SPACING_M);
    if (path.size() < minPathPoints) {
      throw ApiException.badRequest("path_too_sparse");
    }
    validatePathPoints(path);
  }

  static GpsDistanceCheck checkGpsDistance(int distanceM, List<WorkoutService.PathPoint> path) {
    // The tracker decides which fixes to append first, then credits each unbroken edge up
    // to 120 m. Exploration applies its own elapsed-time and speed filters after this check.
    double credited = 0;
    double precisionError = 0;
    boolean ambiguousGap = false;
    double edgeError = path.stream().allMatch(WorkoutInputValidation::hasStoragePrecision)
        ? 2 * ROUNDED_POINT_ERROR_M : 0;
    WorkoutService.PathPoint previous = path.getFirst();
    for (int i = 1; i < path.size(); i++) {
      WorkoutService.PathPoint point = path.get(i);
      if (!Boolean.TRUE.equals(point.breakBefore())) {
        double meters = RoutePoint.distance(previous.lat(), previous.lng(), point.lat(), point.lng());
        if (meters <= RoutePoint.GAP_METERS) {
          credited += meters;
          precisionError += edgeError;
        }
        // Distance exclusions from vehicle detection, resume and GPS re-anchoring are encoded
        // in breakBefore. A gap near 120 m can also change sides when the database rounds the
        // coordinates. Don't pass a possibly excluded connection to either exploration reader.
        if (meters + edgeError + DISTANCE_FLOAT_ERROR_M > RoutePoint.GAP_METERS
            && storedEdgeMeters(previous, point) <= RoutePoint.GAP_METERS) {
          ambiguousGap = true;
        }
      }
      previous = point;
    }
    if (ambiguousGap) return GpsDistanceCheck.V1_AMBIGUOUS_GAP;
    // The tracker rounds its final sum to whole meters. Already rounded coordinates allow
    // additional uncertainty, but the worst-case per-edge bound can grow by kilometers on
    // long inputs. Allow up to one more half-meter for a route used as matching evidence.
    double difference = Math.abs(credited - distanceM);
    double rounding = 0.5 + DISTANCE_FLOAT_ERROR_M;
    if (difference <= rounding + Math.min(0.5, precisionError)) return GpsDistanceCheck.V1_MATCHED;
    return difference <= rounding + precisionError
        ? GpsDistanceCheck.V1_AMBIGUOUS_PRECISION : GpsDistanceCheck.V1_MISMATCH;
  }

  private static boolean hasStoragePrecision(WorkoutService.PathPoint point) {
    return point.lat() == WorkoutPathSupport.roundCoord(point.lat())
        && point.lng() == WorkoutPathSupport.roundCoord(point.lng());
  }

  private static double storedEdgeMeters(WorkoutService.PathPoint a, WorkoutService.PathPoint b) {
    return RoutePoint.distance(WorkoutPathSupport.roundCoord(a.lat()), WorkoutPathSupport.roundCoord(a.lng()),
        WorkoutPathSupport.roundCoord(b.lat()), WorkoutPathSupport.roundCoord(b.lng()));
  }

  private static void validatePathPoints(List<WorkoutService.PathPoint> path) {
    Long previousTime = null;
    boolean allSameCoordinate = path.size() > 1;
    double firstLat = path.get(0).lat();
    double firstLng = path.get(0).lng();
    for (WorkoutService.PathPoint point : path) {
      if (!RoutePoint.validCoordinates(point.lat(), point.lng())) {
        throw ApiException.badRequest("path_point_invalid");
      }
      if (point.lat() != firstLat || point.lng() != firstLng) {
        allSameCoordinate = false;
      }
      Long time = point.t();
      if (time != null) {
        if (!RoutePoint.validTime(time) || (previousTime != null && time < previousTime)) {
          throw ApiException.badRequest("path_point_invalid");
        }
        previousTime = time;
      }
    }
    if (allSameCoordinate) {
      throw ApiException.badRequest("path_all_same_point");
    }
  }

  static void validateIndoor(int distanceM, int durationSec) {
    if (durationSec < 1 || durationSec > MAX_DURATION_SEC) {
      throw ApiException.badRequest("duration_invalid");
    }
    if (distanceM <= 0 || distanceM > MAX_DISTANCE_M) {
      throw ApiException.badRequest("distance_invalid");
    }
  }

  static OffsetDateTime parseStartedAt(String startedAt) {
    if (startedAt == null || startedAt.isBlank()) {
      throw ApiException.badRequest("started_at_invalid");
    }
    OffsetDateTime start;
    try {
      start = OffsetDateTime.parse(startedAt);
    } catch (DateTimeParseException exception) {
      throw ApiException.badRequest("started_at_invalid");
    }
    if (start.isAfter(OffsetDateTime.now().plus(FUTURE_SKEW))) {
      throw ApiException.badRequest("started_at_future");
    }
    return start;
  }

  /**
   * 기기 벽시계(패턴 A: 활동의 로컬 날짜를 활동에 박제) 파싱.
   *
   * <p>벽시계와 UTC 순간의 차는 그 기기의 UTC 오프셋이어야 하므로, 실존 오프셋 범위를 벗어난
   * 값은 버린다 — 날짜 조작으로 스트릭·잔디를 꾸미는 것을 막는다. 값이 없거나(구클라이언트)
   * 무효면 KST 변환 폴백: 기존 저장 동작과 동일해 하위호환이 유지된다.
   */
  static LocalDateTime resolveStartedAtLocal(String startedAtLocal, OffsetDateTime startedAt) {
    if (startedAtLocal != null && !startedAtLocal.isBlank()) {
      try {
        LocalDateTime local = LocalDateTime.parse(startedAtLocal);
        long offsetMin = Duration.between(
            startedAt.toInstant(), local.atOffset(ZoneOffset.UTC).toInstant()).toMinutes();
        if (offsetMin >= MIN_UTC_OFFSET_MIN && offsetMin <= MAX_UTC_OFFSET_MIN) return local;
      } catch (DateTimeParseException ignored) {
        // Preserve the historical KST fallback for invalid or manipulated wall-clock values.
      }
    }
    return startedAt.atZoneSameInstant(KstTime.ZONE).toLocalDateTime();
  }

  /** 평균 페이스(초/km). {@link #MIN_DISTANCE_FOR_PACE_M} 미만이면 null. */
  static Integer avgPaceSecPerKm(long distanceM, long durationSec) {
    if (distanceM < MIN_DISTANCE_FOR_PACE_M) return null;
    return (int) Math.round(durationSec / (distanceM / 1000.0));
  }

  /** 거리로 추정한 칼로리(최소 1kcal) — 실내런·칼로리 없는 가져온 기록용. */
  static int estimateCalories(int distanceM) {
    return Math.max(1, Math.round(distanceM / 1000f * KCAL_PER_KM));
  }
}
