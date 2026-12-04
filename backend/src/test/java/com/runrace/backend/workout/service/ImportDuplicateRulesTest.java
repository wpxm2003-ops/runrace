package com.runrace.backend.workout.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.workout.service.ImportDuplicateRules.Verdict;
import java.time.OffsetDateTime;
import org.junit.jupiter.api.Test;

/** 가져오기 중복 판정(설계 4.2) 경계값. 경계는 모두 포함, 끝점만 맞닿으면 겹침이 아니다. */
class ImportDuplicateRulesTest {
  private static final OffsetDateTime START = OffsetDateTime.parse("2026-12-03T21:00:00Z");
  private static final OffsetDateTime END = START.plusMinutes(50);
  private static final int DIST = 10_000;

  private static Verdict judge(
      OffsetDateTime importStart, OffsetDateTime importEnd, int importDistance) {
    return ImportDuplicateRules.judge(importStart, importEnd, importDistance, START, END, DIST);
  }

  @Test
  void 시작과_종료가_정확히_5분_차이면_같은_운동이다() {
    assertEquals(Verdict.SAME_WORKOUT, judge(START.plusMinutes(5), END.plusMinutes(5), DIST));
    assertEquals(Verdict.SAME_WORKOUT, judge(START.minusMinutes(5), END.minusMinutes(5), DIST));
  }

  @Test
  void 시작이_5분_1초_차이면_같은_운동이_아니라_시간_겹침이다() {
    assertEquals(Verdict.TIME_OVERLAP, judge(START.plusMinutes(5).plusSeconds(1), END, DIST));
    assertEquals(Verdict.TIME_OVERLAP, judge(START.minusMinutes(5).minusSeconds(1), END, DIST));
  }

  @Test
  void 종료가_5분_1초_차이면_같은_운동이_아니라_시간_겹침이다() {
    assertEquals(Verdict.TIME_OVERLAP, judge(START, END.plusMinutes(5).plusSeconds(1), DIST));
    assertEquals(Verdict.TIME_OVERLAP, judge(START, END.minusMinutes(5).minusSeconds(1), DIST));
  }

  @Test
  void 거리가_정확히_10퍼센트_차이면_같은_운동이다() {
    assertEquals(Verdict.SAME_WORKOUT, judge(START, END, 11_000));
    assertEquals(Verdict.SAME_WORKOUT, judge(START, END, 9_000));
  }

  @Test
  void 거리가_10퍼센트를_1m_넘으면_같은_운동이_아니라_시간_겹침이다() {
    assertEquals(Verdict.TIME_OVERLAP, judge(START, END, 11_001));
    assertEquals(Verdict.TIME_OVERLAP, judge(START, END, 8_999));
  }

  @Test
  void 거리_오차는_기존_기록_거리_기준이다() {
    // 기존 0m(GPS가 거리를 못 잡은 기록) — 가져올 거리도 0이어야만 "가깝다".
    assertTrue(ImportDuplicateRules.distanceClose(0, 0));
    assertFalse(ImportDuplicateRules.distanceClose(1, 0));
    // 정수 경계: 기존 1,005m의 10%는 100.5m → 100m 차이는 포함, 101m는 제외.
    assertTrue(ImportDuplicateRules.distanceClose(1_105, 1_005));
    assertFalse(ImportDuplicateRules.distanceClose(1_106, 1_005));
  }

  @Test
  void 끝점만_맞닿은_연속_운동은_겹침이_아니다() {
    // 기존이 끝난 순간 시작한 다음 운동(인터벌 뒤 쿨다운 등)
    assertEquals(Verdict.NONE, judge(END.plusMinutes(10), END.plusMinutes(40), 5_000));
    assertEquals(Verdict.NONE, judge(END, END.plusMinutes(30), 5_000));
    assertEquals(Verdict.NONE, judge(START.minusMinutes(30), START, 5_000));
  }

  @Test
  void 단_1초라도_겹치면_시간_겹침이다() {
    assertEquals(Verdict.TIME_OVERLAP, judge(END.minusSeconds(1), END.plusMinutes(30), 5_000));
    assertEquals(Verdict.TIME_OVERLAP, judge(START.minusMinutes(30), START.plusSeconds(1), 5_000));
  }

  @Test
  void 짧은_GPS_기록을_감싸는_워치_기록은_시간_겹침이다() {
    // GPS가 중간에 끊겨 2km만 남고, 워치는 10km 전체를 기록한 경우
    OffsetDateTime gpsStart = START.plusMinutes(10);
    assertEquals(Verdict.TIME_OVERLAP, ImportDuplicateRules.judge(
        START, END, 10_000, gpsStart, gpsStart.plusMinutes(10), 2_000));
  }

  @Test
  void 경계_안쪽_5분이라도_시간이_전혀_안_겹치면_같은_운동이다() {
    // 아주 짧은 기록: 기존 1분, 가져올 기록은 4분 뒤 1분 — 시작·종료가 각각 5분 안, 거리 같음
    OffsetDateTime shortEnd = START.plusMinutes(1);
    assertEquals(Verdict.SAME_WORKOUT, ImportDuplicateRules.judge(
        START.plusMinutes(4), shortEnd.plusMinutes(4), 200, START, shortEnd, 200));
  }
}
