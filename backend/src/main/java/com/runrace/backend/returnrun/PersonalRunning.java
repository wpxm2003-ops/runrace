package com.runrace.backend.returnrun;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

final class PersonalRunning {
  enum Badge { FIRST_RUN, TWO_IN_SEVEN, THREE_RUNS, TEN_KILOMETERS, TWO_GOAL_WEEKS }
  enum Phase { FIRST_RUN, IN_PROGRESS, EXPIRED, COMPLETE }

  record Challenge(Phase phase, LocalDate deadline, long progress, Long firstId, Long secondId) {}

  record Run(long id, LocalDate date, int distanceM, int durationSec) {}

  static Challenge challenge(List<Run> runs, LocalDate restart, LocalDate today) {
    Run first = null;
    for (Run run : runs) {
      if (restart != null && run.date().isBefore(restart)) continue;
      if (first == null) first = run;
      else if (run.date().isAfter(first.date()) && !run.date().isAfter(first.date().plusDays(7))) {
        return new Challenge(Phase.COMPLETE, first.date().plusDays(7), 2, first.id(), run.id());
      }
    }
    if (first == null) return new Challenge(Phase.FIRST_RUN, null, 0, null, null);
    LocalDate deadline = first.date().plusDays(7);
    return new Challenge(today.isAfter(deadline) ? Phase.EXPIRED : Phase.IN_PROGRESS,
        deadline, 1, first.id(), null);
  }

  static List<Badge> badges(List<Run> runs, Challenge challenge, int bestGoalWeeks) {
    return badges(runs.size(), runs.stream().mapToLong(Run::distanceM).sum(), challenge, bestGoalWeeks);
  }

  static List<Badge> badges(long runs, long distance, Challenge challenge, int bestGoalWeeks) {
    List<Badge> badges = new ArrayList<>();
    if (runs > 0) badges.add(Badge.FIRST_RUN);
    if (challenge.phase() == Phase.COMPLETE) badges.add(Badge.TWO_IN_SEVEN);
    if (runs >= 3) badges.add(Badge.THREE_RUNS);
    if (distance >= 10_000) badges.add(Badge.TEN_KILOMETERS);
    if (bestGoalWeeks >= 2) badges.add(Badge.TWO_GOAL_WEEKS);
    return badges;
  }

  record Period(LocalDate from, LocalDate to, long days, long distanceM, Integer paceSecPerKm) {}
  record Growth(Period current, Period previous, boolean compare, long nextDistanceM, int nextDays) {}

  static Growth growth(List<Run> runs, LocalDate today) {
    Period current = period(runs, today.minusDays(6), today);
    Period previous = period(runs, today.minusDays(13), today.minusDays(7));
    boolean compare = current.days() >= 2 && previous.days() >= 2;
    int nextDays = current.days() == 0 ? 1 : current.days() <= 2 ? 2 : (int) current.days();
    // Repeat a distance already covered. The next action targets consistency.
    long nextDistance = current.days() == 0 ? 0 : current.distanceM() / current.days();
    return new Growth(current, previous, compare, nextDistance, nextDays);
  }

  private static Period period(List<Run> runs, LocalDate from, LocalDate to) {
    List<Run> window = runs.stream()
        .filter(run -> !run.date().isBefore(from) && !run.date().isAfter(to)).toList();
    long distance = window.stream().mapToLong(Run::distanceM).sum();
    long duration = window.stream().mapToLong(Run::durationSec).sum();
    long days = window.stream().map(Run::date).distinct().count();
    Integer pace = days < 2 ? null : (int) Math.round(1000.0 * duration / distance);
    return new Period(from, to, days, distance, pace);
  }
}
