package com.runrace.backend.returnrun;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.runrace.backend.common.ApiException;
import com.runrace.backend.returnrun.PersonalRunService.PlanRequest;
import com.runrace.backend.returnrun.PersonalRunning.Phase;
import com.runrace.backend.returnrun.PersonalRunning.Run;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class PersonalRunningTest {
  @Test
  void acceptsDifferentLocalDayThroughTheSeventhDayAcrossNewYear() {
    LocalDate first = LocalDate.parse("2026-12-28");
    var sameDay = List.of(run(1, first), run(2, first));
    var active = PersonalRunning.challenge(sameDay, null, first.plusDays(7));
    assertEquals(Phase.IN_PROGRESS, active.phase());
    assertEquals(LocalDate.parse("2027-01-04"), active.deadline());
    assertEquals(Phase.EXPIRED, PersonalRunning.challenge(sameDay, null, first.plusDays(8)).phase());

    var seventhDay = List.of(run(1, first), run(2, first), run(3, first.plusDays(7)));
    assertEquals(Phase.COMPLETE, PersonalRunning.challenge(seventhDay, null, first.plusDays(7)).phase());
    var restart = PersonalRunning.challenge(seventhDay, first.plusDays(7), first.plusDays(7));
    assertEquals(1, restart.progress());
    assertEquals(3L, restart.firstId());
  }

  @Test
  void showsRawProgressWithOneRunButWithholdsPeriodComparison() {
    LocalDate date = LocalDate.parse("2026-12-14");
    var report = PersonalRunning.growth(List.of(run(1, date), run(2, date), run(3, date.minusDays(7))), date);
    assertFalse(report.compare());
    assertEquals(1, report.current().days());
    assertEquals(2, report.nextDays());
    assertEquals(2_000, report.current().distanceM());
  }

  @Test
  void lateEarlierRunDoesNotMoveTheOriginalDeadline() {
    LocalDate day = LocalDate.parse("2026-12-14");
    var runsInSaveOrder = List.of(run(1, day), run(2, day.minusDays(12)), run(3, day.plusDays(7)));
    var challenge = PersonalRunning.challenge(runsInSaveOrder, null, day.plusDays(7));
    assertEquals(Phase.COMPLETE, challenge.phase());
    assertEquals(day.plusDays(7), challenge.deadline());
    assertEquals(1L, challenge.firstId());
    assertEquals(3L, challenge.secondId());
  }

  @Test
  void respectsDstGapFoldAndTheSelectedIndiaOffset() {
    var now = OffsetDateTime.parse("2026-10-30T00:00:00Z");
    LocalDate fold = LocalDate.parse("2026-11-01");
    var early = PersonalRunService.toPlan(plan(fold, "01:30", "America/New_York", "-04:00"), now, true);
    var late = PersonalRunService.toPlan(plan(fold, "01:30", "America/New_York", "-05:00"), now, true);
    assertEquals(early.scheduledAt().toInstant().plusSeconds(3600), late.scheduledAt().toInstant());
    var india = PersonalRunService.toPlan(plan(fold, "00:05", "Asia/Kolkata", "+05:30"), now, false);
    assertEquals(OffsetDateTime.parse("2026-10-31T18:35:00Z").toInstant(), india.scheduledAt().toInstant());
    assertFalse(india.reminderRequested());
    assertThrows(ApiException.class, () -> PersonalRunService.toPlan(
        plan(LocalDate.parse("2026-03-08"), "02:30", "America/New_York", "-05:00"),
        OffsetDateTime.parse("2026-03-06T00:00:00Z"), true));
  }

  private static PlanRequest plan(LocalDate day, String time, String zone, String offset) {
    return new PlanRequest(UUID.randomUUID(), null, day, LocalTime.parse(time), zone, offset, true);
  }

  private static Run run(long id, LocalDate day) {
    return new Run(id, day, 1_000, 300);
  }
}
