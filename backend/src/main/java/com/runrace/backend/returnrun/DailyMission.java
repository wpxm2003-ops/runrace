package com.runrace.backend.returnrun;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

public record DailyMission(Day today, int tomorrowGoalM, List<Day> week, Instant nextDayAt) {
  public record Day(LocalDate date, long distanceM, int goalM, boolean complete) {}
  record Distance(LocalDate date, long meters) {}
  record Progress(LocalDate first, LocalDate second, boolean established) {
    int goal(LocalDate date) {
      if (established || (second != null && date.isAfter(second))) return 1500;
      return first != null && date.isAfter(first) ? 1000 : 500;
    }
  }

  static DailyMission of(LocalDate today, Instant nextDayAt, Progress progress, List<Distance> distances) {
    List<Day> week = distances.stream().map(row -> {
      int goal = progress.goal(row.date());
      return new Day(row.date(), row.meters(), goal, row.meters() >= goal);
    }).toList();
    return new DailyMission(week.getLast(), progress.goal(today.plusDays(1)), week, nextDayAt);
  }
}
