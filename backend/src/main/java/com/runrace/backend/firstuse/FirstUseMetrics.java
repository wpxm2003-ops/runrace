package com.runrace.backend.firstuse;

import com.runrace.backend.activity.domain.UserTimeZones;
import com.runrace.backend.firstuse.FirstUseEvent.Kind;
import com.runrace.backend.firstuse.FirstUseStore.Observation;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class FirstUseMetrics {
  private static final ZoneId KST = ZoneId.of("Asia/Seoul");
  private static final Duration DAY = Duration.ofDays(1);
  private static final Duration WEEK = Duration.ofDays(7);
  private static final List<Integer> PERIODS = List.of(1, 7, 30);
  private final FirstUseStore store;
  private final FirstUseSettings settings;
  private final FirstUseTime time;

  FirstUseMetrics(FirstUseStore store, FirstUseSettings settings, FirstUseTime time) {
    this.store = store;
    this.settings = settings;
    this.time = time;
  }

  public record Report(Instant asOf, Instant clientCollectionFrom, Instant visitFirstObservedAt, List<Period> periods) {}

  public record Period(
      int days, LocalDate from, int signups, int clientWindowSignups, int clientObservedSignups,
      Map<String, Integer> stages, Map<String, Integer> lastObserved, Map<String, Button> buttons,
      Timing screenToButton, Timing signupToButton, Timing signupToAction,
      Rate nextDayVisit, Rate secondGpsInWeek, Rate zeroRetry24h, Rate zeroToValid24h) {}

  public record Rate(int observed, int eligible, int waiting, int uncovered) {}

  public record Button(int selections, int members) {}

  public record Timing(int within20Seconds, int within2Minutes, int within10Minutes, int over10Minutes) {}

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public Report report() {
    return reportAt(time.now());
  }

  Report reportAt(Instant now) {
    LocalDate today = now.atZone(KST).toLocalDate();
    Instant earliest = today.minusDays(29).atStartOfDay(KST).toInstant();
    Instant visitFrom = store.firstVisitAt(now);
    var byUser = new LinkedHashMap<UUID, List<Observation>>();
    for (Observation row : store.observations(earliest, now)) {
      byUser.computeIfAbsent(row.user(), ignored -> new ArrayList<>()).add(row);
    }
    List<Member> members = byUser.values().stream().map(Member::of).toList();
    return new Report(now, settings.collectionFrom(), visitFrom, PERIODS.stream()
        .map(days -> summarize(days, today, members, now, visitFrom)).toList());
  }

  private Period summarize(int days, LocalDate today, List<Member> members, Instant now, Instant visitFrom) {
    LocalDate firstDate = today.minusDays(days - 1L);
    Instant from = firstDate.atStartOfDay(KST).toInstant();
    var stages = new HashMap<String, Integer>();
    var last = new HashMap<String, Integer>();
    var buttons = new HashMap<String, Button>();
    var screenTime = new TimingCounter();
    var signupTapTime = new TimingCounter();
    var signupActionTime = new TimingCounter();
    var d1 = new RateCounter();
    var second = new RateCounter();
    var retry = new RateCounter();
    var converted = new RateCounter();
    int signups = 0;
    int clientWindow = 0;
    int clientObserved = 0;

    for (Member member : members) {
      if (member.joined.isBefore(from)) continue;
      signups++;
      if (settings.collectingAt(member.joined)) clientWindow++;
      Map<String, Integer> memberButtons = new HashMap<>();
      var memberStages = new HashSet<String>();
      String lastStage = "SIGNED_UP";
      Instant lastAt = member.joined;
      Instant homeAt = member.first("HOME_VIEW");
      Instant firstGps = member.first("GPS_VALID");
      Instant firstZero = member.first("GPS_ZERO_SAVED");
      Instant missionTap = member.first("MISSION_START_TAP");
      LocalDate missionDay = missionTap == null ? null : missionTap.atZone(member.zone).toLocalDate();
      Instant firstStartAfterZero = null;
      Instant weekEnd = member.joined.plus(WEEK);
      LocalDate signupDay = member.joined.atZone(member.zone).toLocalDate();
      LocalDate nextDay = signupDay.plusDays(1);
      Instant nextDayStart = nextDay.atStartOfDay(member.zone).toInstant();
      Instant nextDayEnd = nextDay.plusDays(1).atStartOfDay(member.zone).toInstant();
      boolean hasD1 = false;
      boolean measured = false;
      boolean nextGps = false;
      boolean gpsInWeek = false;
      LocalDate firstGpsDay = null;

      for (Observation row : member.events) {
        String kind = row.kind();
        Instant at = row.at();
        if ("VISIT".equals(kind)) {
          if (!nextDay.equals(row.localDay())) continue;
          hasD1 = true;
          kind = "NEXT_DAY_VISIT";
        }
        Kind client = CLIENT_KINDS.get(kind);
        if (client != null) measured = true;
        if (client != null && client.isButton()) {
          memberButtons.merge(kind, 1, Integer::sum);
          screenTime.first(homeAt, at);
          signupTapTime.first(member.joined, at);
        }
        if (isConfirmedAction(kind)) signupActionTime.first(member.joined, at);
        if (isWorkoutSave(kind)) memberStages.add("WORKOUT_SAVED");
        if (missionDay != null && !at.isBefore(missionTap)) {
          if ("GPS_STARTED".equals(kind) && missionDay.equals(at.atZone(member.zone).toLocalDate())) {
            memberStages.add("MISSION_GPS_STARTED");
          }
          if (missionDay.equals(row.missionDay())) memberStages.add("MISSION_WORKOUT_SAVED");
          if (missionDay.plusDays(1).equals(row.missionDay()) && memberStages.contains("MISSION_WORKOUT_SAVED")) {
            memberStages.add("MISSION_NEXT_DAY_WORKOUT");
          }
        }
        if (firstZero != null && firstStartAfterZero == null && isRestart(kind, at, firstZero)) {
          firstStartAfterZero = at;
        }
        if ("GPS_VALID".equals(kind) && at.isBefore(weekEnd)) {
          if (!gpsInWeek) firstGpsDay = row.localDay();
          else if (firstGpsDay != null && row.localDay() != null && row.localDay().isAfter(firstGpsDay)) {
            nextGps = true;
            kind = "SECOND_GPS_VALID";
          }
          gpsInWeek = true;
        }
        memberStages.add(kind);
        String step = client != null && client.isButton() ? "BUTTON_TAP" : kind;
        if (at.isAfter(lastAt) || (at.equals(lastAt) && lastPriority(step) > lastPriority(lastStage))) {
          lastAt = at;
          lastStage = step;
        }
      }
      if (measured) clientObserved++;
      memberStages.forEach(kind -> stages.merge(kind, 1, Integer::sum));
      last.merge(lastStage, 1, Integer::sum);
      memberButtons.forEach((kind, count) -> buttons.merge(kind, new Button(count, 1),
          (a, b) -> new Button(a.selections + b.selections, a.members + b.members)));
      screenTime.finishMember();
      signupTapTime.finishMember();
      signupActionTime.finishMember();
      d1.add(!now.isBefore(nextDayEnd), visitFrom != null && !nextDayStart.isBefore(visitFrom), hasD1);
      second.add(!now.isBefore(weekEnd), true, nextGps);
      if (firstZero != null && (firstGps == null || firstGps.isAfter(firstZero))) {
        Instant deadline = firstZero.plus(DAY);
        boolean mature = !now.isBefore(deadline);
        retry.add(mature, true, firstStartAfterZero != null && !firstStartAfterZero.isAfter(deadline));
        converted.add(mature, true, firstGps != null && !firstGps.isAfter(deadline));
      }
    }
    return new Period(days, firstDate, signups, clientWindow, clientObserved, Map.copyOf(stages),
        Map.copyOf(last), Map.copyOf(buttons), screenTime.result(), signupTapTime.result(),
        signupActionTime.result(), d1.result(), second.result(), retry.result(), converted.result());
  }

  private record Member(Instant joined, ZoneId zone, List<Observation> events) {
    static Member of(List<Observation> events) {
      Observation signup = events.stream().filter(event -> "SIGNED_UP".equals(event.kind())).findFirst().orElseThrow();
      return new Member(signup.at(), UserTimeZones.resolve(signup.zone()), events);
    }

    Instant first(String kind) {
      return events.stream().filter(event -> kind.equals(event.kind())).map(Observation::at).findFirst().orElse(null);
    }
  }

  private static final Map<String, Kind> CLIENT_KINDS = Arrays.stream(Kind.values())
      .collect(Collectors.toUnmodifiableMap(Enum::name, kind -> kind));

  private static boolean isConfirmedAction(String kind) {
    return isWorkoutSave(kind) || switch (kind) {
      case "GPS_STARTED", "RACE_JOINED", "RESERVATION_SAVED", "ZERO_RETRY_STARTED" -> true;
      default -> false;
    };
  }

  private static boolean isRestart(String kind, Instant at, Instant zeroSave) {
    // The regular start history coalesces starts within one minute. A measured start
    // from the 0m completion flow can also prove the retry inside that window.
    return switch (kind) {
      case "GPS_STARTED" -> at.isAfter(zeroSave);
      case "ZERO_RETRY_STARTED" -> at.plusSeconds(FirstUseIngestion.BUCKET_SECONDS).isAfter(zeroSave);
      default -> false;
    };
  }

  private static boolean isWorkoutSave(String kind) {
    return switch (kind) {
      case "GPS_VALID", "GPS_SHORT_SAVED", "GPS_ZERO_SAVED", "INDOOR_VALID", "INDOOR_SAVED" -> true;
      default -> false;
    };
  }

  private static int lastPriority(String step) {
    if (isConfirmedAction(step) || "SECOND_GPS_VALID".equals(step)) return 3;
    if ("BUTTON_TAP".equals(step)) return 2;
    return "SIGNED_UP".equals(step) ? 0 : 1;
  }

  private static final class RateCounter {
    private int observed;
    private int eligible;
    private int waiting;
    private int uncovered;

    void add(boolean mature, boolean covered, boolean met) {
      if (!mature) waiting++;
      else if (!covered) uncovered++;
      else {
        eligible++;
        if (met) observed++;
      }
    }

    Rate result() {
      return new Rate(observed, eligible, waiting, uncovered);
    }
  }

  private static final class TimingCounter {
    private final int[] bands = new int[4];
    private boolean memberCounted;

    void first(Instant start, Instant action) {
      if (memberCounted || start == null || action.isBefore(start)) return;
      Duration elapsed = Duration.between(start, action);
      bands[elapsed.compareTo(Duration.ofSeconds(20)) <= 0 ? 0
          : elapsed.compareTo(Duration.ofMinutes(2)) <= 0 ? 1
          : elapsed.compareTo(Duration.ofMinutes(10)) <= 0 ? 2 : 3]++;
      memberCounted = true;
    }

    void finishMember() {
      memberCounted = false;
    }

    Timing result() {
      return new Timing(bands[0], bands[1], bands[2], bands[3]);
    }
  }
}
