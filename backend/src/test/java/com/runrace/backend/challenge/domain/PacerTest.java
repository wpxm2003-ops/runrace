package com.runrace.backend.challenge.domain;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.common.ApiException;
import com.runrace.backend.user.domain.AppUser;
import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

class PacerTest {
  /** 토요일 00:00 KST. */
  private static final OffsetDateTime SAT = OffsetDateTime.parse("2026-12-05T00:00:00+09:00");
  /** 일요일 23:59:59 KST — 공개 주말 레이스와 같은 모양(48시간에서 1초 모자람). */
  private static final OffsetDateTime SUN_END = OffsetDateTime.parse("2026-12-06T23:59:59+09:00");

  private static BigDecimal km(double v) {
    return BigDecimal.valueOf(v);
  }

  private static void assertKm(double expected, BigDecimal actual) {
    assertEquals(expected, actual.doubleValue(), 0.001);
  }

  @Nested class 페이스_검증 {
    @Test void null과_0은_페이서_없음() {
      assertNull(Pacer.requireValidOrNone(null));
      assertNull(Pacer.requireValidOrNone(0));
    }

    @Test void 고를_수_있는_페이스는_그대로() {
      assertEquals(330, Pacer.requireValidOrNone(330));
      assertEquals(390, Pacer.requireValidOrNone(390));
      assertEquals(450, Pacer.requireValidOrNone(450));
    }

    @Test void 목록에_없는_페이스는_400() {
      ApiException ex = assertThrows(ApiException.class, () -> Pacer.requireValidOrNone(100));
      assertEquals("invalid_pacer_pace", ex.code());
      assertThrows(ApiException.class, () -> Pacer.requireValidOrNone(-450));
    }
  }

  @Nested class 진행_거리 {
    @Test void 시작_전에는_0() {
      Pacer.Snapshot s = Pacer.snapshot(SAT, SUN_END, km(10), 450, SAT.minusHours(3));
      assertKm(0, s.km());
      assertFalse(s.finished());
    }

    @Test void 하루치는_30분을_페이스로_나눈_거리_7분30초면_4km() {
      Pacer.Snapshot s = Pacer.snapshot(SAT, SUN_END, km(10), 450, SAT.plusDays(1));
      assertKm(4.0, s.km());
    }

    @Test void 하루_안에서는_고르게_쌓인다() {
      Pacer.Snapshot s = Pacer.snapshot(SAT, SUN_END, km(10), 450, SAT.plusHours(6));
      assertKm(1.0, s.km());
    }

    @Test void 마지막_짧은_칸에도_하루치를_다_채운다() {
      // 시작 14:00, 종료 같은 날 23:00 — 9시간짜리 칸 하나. 끝나는 순간 하루치 4km.
      OffsetDateTime start = OffsetDateTime.parse("2026-12-04T14:00:00+09:00");
      OffsetDateTime end = start.plusHours(9);
      assertKm(2.0, Pacer.snapshot(start, end, km(5), 450, start.plusMinutes(270)).km());
      assertKm(4.0, Pacer.snapshot(start, end, km(5), 450, end).km());
    }

    @Test void 종료_뒤에는_더_가지_않는다() {
      Pacer.Snapshot atEnd = Pacer.snapshot(SAT, SUN_END, km(10), 450, SUN_END);
      Pacer.Snapshot later = Pacer.snapshot(SAT, SUN_END, km(10), 450, SUN_END.plusDays(3));
      assertKm(8.0, atEnd.km());
      assertEquals(atEnd.km(), later.km());
    }

    @Test void 주말_10km는_7분30초_페이서가_8km로_못_채운다() {
      Pacer.Snapshot s = Pacer.snapshot(SAT, SUN_END, km(10), 450, SUN_END);
      assertFalse(s.finished());
      assertNull(s.finishedAt());
    }

    @Test void 빠른_페이서일수록_더_멀리_간다() {
      double slow = Pacer.snapshot(SAT, SUN_END, km(30), 450, SAT.plusDays(1)).km().doubleValue();
      double fast = Pacer.snapshot(SAT, SUN_END, km(30), 330, SAT.plusDays(1)).km().doubleValue();
      assertTrue(fast > slow);
    }
  }

  @Nested class 완주 {
    @Test void 목표에_닿는_시각에_완주하고_거리는_목표에서_멈춘다() {
      // 5:30/km → 하루 5.4545km. 10km는 둘째 날 약 20시간에 닿는다.
      OffsetDateTime finish = Pacer.finishAt(SAT, SUN_END, 10, 330);
      assertTrue(finish.isAfter(SAT.plusDays(1)));
      assertTrue(finish.isBefore(SUN_END));

      Pacer.Snapshot before = Pacer.snapshot(SAT, SUN_END, km(10), 330, finish.minusMinutes(1));
      assertFalse(before.finished());
      assertTrue(before.km().compareTo(km(10)) < 0);

      Pacer.Snapshot after = Pacer.snapshot(SAT, SUN_END, km(10), 330, SUN_END);
      assertTrue(after.finished());
      assertEquals(finish, after.finishedAt());
      assertEquals(0, after.km().compareTo(km(10)));
    }

    @Test void 목표가_칸_경계에_맞으면_그_칸_끝에서_완주() {
      // 7:30/km 하루 4km, 목표 8km → 둘째 칸 끝(=종료 시각).
      OffsetDateTime finish = Pacer.finishAt(SAT, SUN_END, 8, 450);
      assertEquals(SUN_END, finish);
    }

    @Test void 칠일_30km는_7분30초면_28km로_못_채우고_6분30초면_마지막_날_완주() {
      OffsetDateTime end = SAT.plusDays(7);
      assertNull(Pacer.finishAt(SAT, end, 30, 450));
      assertKm(28.0, Pacer.snapshot(SAT, end, km(30), 450, end).km());

      OffsetDateTime finish = Pacer.finishAt(SAT, end, 30, 390);
      assertTrue(finish.isAfter(SAT.plusDays(7).minusDays(1)));
      assertTrue(!finish.isAfter(end));
    }

    @Test void 종료_시각이_없으면_칸을_계속_이어_붙인다() {
      OffsetDateTime finish = Pacer.finishAt(SAT, null, 12, 450);
      assertEquals(SAT.plusDays(3), finish);
    }
  }

  @Nested class 기준_시각 {
    private Challenge race(OffsetDateTime start, OffsetDateTime end) {
      return Challenge.builder()
          .id(1L)
          .creator(AppUser.builder().id(UUID.randomUUID()).build())
          .startAt(start)
          .endAt(end)
          .goalKm(km(10))
          .maxMembers(10)
          .build();
    }

    @Test void 진행_중이면_지금() {
      Challenge c = race(SAT, SUN_END);
      OffsetDateTime now = SAT.plusHours(5);
      assertEquals(now, Pacer.evaluationTime(c, null, now));
    }

    @Test void 기간이_지났으면_종료_시각() {
      Challenge c = race(SAT, SUN_END);
      assertEquals(SUN_END, Pacer.evaluationTime(c, null, SUN_END.plusDays(2)));
    }

    @Test void 전원_완주로_조기_종료면_마지막_완주_시각() {
      Challenge c = race(SAT, SUN_END);
      c.end();
      OffsetDateTime last = SAT.plusHours(10);
      assertEquals(last, Pacer.evaluationTime(c, last, SAT.plusHours(20)));
    }
  }
}
