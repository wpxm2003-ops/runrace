package com.runrace.backend.returnrun;

import static com.runrace.backend.workout.domain.DirectRunning.QUALIFYING_SQL;

import java.time.LocalDate;
import java.time.Instant;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
@RequiredArgsConstructor
public class PersonalRunRepository {
  private final JdbcClient jdbc;
  // Regular direct runners before the mission launch begin with the ongoing goal.
  private static final OffsetDateTime MISSION_LEGACY_CUTOFF = OffsetDateTime.parse("2026-12-16T00:00:00Z");

  private record MissionDay(LocalDate date, long meters, LocalDate first, LocalDate second, boolean established) {}

  DailyMission dailyMission(UUID userId, LocalDate today, OffsetDateTime now, Instant nextDayAt) {
    var days = jdbc.sql("""
        with totals as materialized (
          select coalesce(w.mission_local_date, w.started_at_local::date) as day, sum(w.distance_m) as meters,
                 sum(w.distance_m) filter (where w.created_at < :legacy) as legacy_meters
          from workout_session w
          where w.user_id = :user and coalesce(w.mission_local_date, w.started_at_local::date) <= :today
            and w.created_at <= :now
            and w.duration_sec > 0 and w.distance_m > 0 and (
              (w.workout_type = 'GPS' and w.ended_at <= :now)
              or (w.workout_type = 'INDOOR' and nullif(btrim(w.image_url), '') is not null)
            )
          group by 1
        ), first_success as (
          select min(day) as day from totals where meters >= 500
        ), milestones as (
          select f.day as first,
            (select min(t.day) from totals t where t.day > f.day and t.meters >= 1000) as second,
            exists(select 1 from totals where legacy_meters >= 1500) as established
          from first_success f
        )
        select days.day::date as date, coalesce(t.meters, 0) as meters, m.first, m.second, m.established
        from generate_series(cast(:from as timestamp), cast(:today as timestamp), interval '1 day') days(day)
        cross join milestones m left join totals t on t.day = days.day::date
        order by days.day
        """)
        .param("user", userId).param("from", today.minusDays(6)).param("today", today)
        .param("now", now).param("legacy", MISSION_LEGACY_CUTOFF)
        .query(MissionDay.class).list();
    var milestones = days.getFirst();
    return DailyMission.of(today, nextDayAt, new DailyMission.Progress(
        milestones.first(), milestones.second(), milestones.established()),
        days.stream().map(day -> new DailyMission.Distance(day.date(), day.meters())).toList());
  }

  boolean lockActiveUser(UUID userId) {
    // Serializes consent and plan changes while allowing the FK lock taken when saving a workout.
    return jdbc.sql("select id from users where id = :user and withdrawn_at is null for no key update")
        .param("user", userId).query(UUID.class).optional().isPresent();
  }

  List<PersonalRunning.Run> runs(UUID userId, LocalDate today, OffsetDateTime now) {
    return runs(userId, today, now, LocalDate.of(1, 1, 1));
  }

  List<PersonalRunning.Run> runs(UUID userId, LocalDate today, OffsetDateTime now, LocalDate since) {
    return jdbc.sql("""
        select w.id, w.started_at_local::date as date, w.distance_m, w.duration_sec
        from workout_session w
        where w.user_id = :user and w.started_at_local >= :since and w.started_at_local < :until
          and w.ended_at <= :now and w.created_at <= :now
          and
        """ + QUALIFYING_SQL + " order by w.created_at, w.id")
        .param("user", userId).param("since", since.atStartOfDay())
        .param("until", today.plusDays(1).atStartOfDay()).param("now", now)
        .query(PersonalRunning.Run.class).list();
  }

  record History(long runs, long distance, Long firstId, LocalDate firstDay, Long secondId) {
    PersonalRunning.Challenge challenge(LocalDate today) {
      if (firstId == null) return new PersonalRunning.Challenge(PersonalRunning.Phase.FIRST_RUN, null, 0, null, null);
      LocalDate deadline = firstDay.plusDays(7);
      if (secondId != null) return new PersonalRunning.Challenge(PersonalRunning.Phase.COMPLETE, deadline, 2, firstId, secondId);
      return new PersonalRunning.Challenge(today.isAfter(deadline)
          ? PersonalRunning.Phase.EXPIRED : PersonalRunning.Phase.IN_PROGRESS, deadline, 1, firstId, null);
    }
  }

  History history(UUID userId, LocalDate today, OffsetDateTime now) {
    return jdbc.sql("""
        with qualifying as materialized (
          select w.id, w.created_at, w.started_at_local::date as day, w.distance_m
          from workout_session w
          where w.user_id = :user and w.started_at_local < :until
            and w.ended_at <= :now and w.created_at <= :now and
        """ + QUALIFYING_SQL + """
        ), first_run as (
          select q.* from qualifying q
          where q.day >= coalesce((select restarted_on from personal_run_challenge where user_id = :user), '-infinity'::date)
          order by q.created_at, q.id limit 1
        ), second_run as (
          select q.id from qualifying q cross join first_run f
          where (q.created_at, q.id) > (f.created_at, f.id) and q.day between f.day + 1 and f.day + 7
          order by q.created_at, q.id limit 1
        )
        select count(*) as runs, coalesce(sum(distance_m), 0) as distance,
          (select id from first_run) as first_id, (select day from first_run) as first_day,
          (select id from second_run) as second_id
        from qualifying
        """).param("user", userId).param("until", today.plusDays(1).atStartOfDay()).param("now", now)
        .query(History.class).single();
  }

  Long ghost(UUID userId, OffsetDateTime now) {
    OffsetDateTime before = now;
    long beforeId = Long.MAX_VALUE;
    int pageSize = 1;
    while (true) {
      var candidates = jdbc.sql("""
          select w.id, w.started_at, w.duration_sec, w.path_json
          from workout_session w
          where w.user_id = :user and w.ended_at <= :now and w.distance_m >= 500
            and (w.started_at, w.id) < (:before, :beforeId)
            and case when jsonb_typeof(w.path_json) = 'array' then jsonb_array_length(w.path_json) >= 2 else false end
            and
          """ + QUALIFYING_SQL + " order by w.started_at desc, w.id desc limit :pageSize")
          .param("user", userId).param("now", now).param("before", before).param("beforeId", beforeId)
          .param("pageSize", pageSize)
          .query((rs, row) -> new GhostCandidate(rs.getLong("id"), rs.getObject("started_at", OffsetDateTime.class),
              rs.getInt("duration_sec"), rs.getString("path_json"))).list();
      for (var candidate : candidates) {
        if (GhostRoute.playable(candidate.path(), candidate.durationSec())) return candidate.id();
        before = candidate.startedAt();
        beforeId = candidate.id();
      }
      if (candidates.size() < pageSize) return null;
      // Typical accounts use their newest route. Only batch older raw paths after a rejection.
      pageSize = 8;
    }
  }

  private record GhostCandidate(long id, OffsetDateTime startedAt, int durationSec, String path) {}

  LocalDate restartedOn(UUID userId) {
    return jdbc.sql("select restarted_on from personal_run_challenge where user_id = :user")
        .param("user", userId).query(LocalDate.class).optional().orElse(null);
  }

  void restart(UUID userId, LocalDate today) {
    jdbc.sql("""
        insert into personal_run_challenge (user_id, restarted_on) values (:user, :today)
        on conflict (user_id) do update set restarted_on = excluded.restarted_on
        """).param("user", userId).param("today", today).update();
  }

  boolean claimBadge(UUID userId, PersonalRunning.Badge badge) {
    return claimBadge(userId, badge, null);
  }

  boolean claimBadge(UUID userId, PersonalRunning.Badge badge, Long workoutId) {
    return jdbc.sql("""
        insert into personal_run_badge_view (user_id, badge, delivery_workout_id) values (:user, :badge, :workout)
        on conflict do nothing
        """).param("user", userId).param("badge", badge.name())
        .param("workout", workoutId, java.sql.Types.BIGINT).update() == 1;
  }

  List<PersonalRunning.Badge> badgeDelivery(UUID userId, long workoutId) {
    return jdbc.sql("select badge from personal_run_badge_view where user_id = :user and delivery_workout_id = :id")
        .param("user", userId).param("id", workoutId).query(String.class).list().stream()
        .map(PersonalRunning.Badge::valueOf).sorted().toList();
  }

  void acknowledgeBadges(UUID userId, long workoutId) {
    jdbc.sql("""
        update personal_run_badge_view set delivery_workout_id = null
        where user_id = :user and delivery_workout_id = :id
        """).param("user", userId).param("id", workoutId).update();
  }

  record Plan(UUID revision, OffsetDateTime scheduledAt, LocalDate localDate, LocalTime localTime,
              String timeZone, boolean reminderRequested, OffsetDateTime claimedAt, boolean cancelled) {}
  record Due(UUID userId, UUID revision) {}

  Plan plan(UUID userId) {
    return jdbc.sql("""
        select revision, scheduled_at, local_date, local_time, time_zone, reminder_requested, claimed_at, cancelled
        from personal_run_plan where user_id = :user
        """).param("user", userId).query(Plan.class).optional().orElse(null);
  }

  void savePlan(UUID userId, Plan plan) {
    jdbc.sql("""
        insert into personal_run_plan (user_id, revision, scheduled_at, local_date, local_time, time_zone, reminder_requested)
        values (:user, :revision, :at, :date, :time, :zone, :requested)
        on conflict (user_id) do update set
          revision = excluded.revision, scheduled_at = excluded.scheduled_at, local_date = excluded.local_date,
          local_time = excluded.local_time, time_zone = excluded.time_zone,
          reminder_requested = excluded.reminder_requested, claimed_at = null, cancelled = false
        """).param("user", userId).param("revision", plan.revision()).param("at", plan.scheduledAt())
        .param("date", plan.localDate()).param("time", plan.localTime()).param("zone", plan.timeZone())
        .param("requested", plan.reminderRequested()).update();
  }

  void cancelPlan(UUID userId) {
    jdbc.sql("""
        update personal_run_plan set cancelled = true, reminder_requested = false, revision = :revision,
          scheduled_at = null, local_date = null, local_time = null, time_zone = null, claimed_at = null
        where user_id = :user
        """).param("user", userId).param("revision", UUID.randomUUID()).update();
  }

  List<Due> due(OffsetDateTime now, OffsetDateTime cutoff) {
    return jdbc.sql("""
        select p.user_id, p.revision from personal_run_plan p
        where p.reminder_requested and p.claimed_at is null and p.scheduled_at between :cutoff and :now
        order by p.scheduled_at, p.user_id limit 100
        """).param("now", now).param("cutoff", cutoff).query(Due.class).list();
  }

  boolean claimReminder(Due due, OffsetDateTime now) {
    return jdbc.sql("""
        update personal_run_plan set claimed_at = :now
        where user_id = :user and revision = :revision and reminder_requested and claimed_at is null
        """).param("now", now).param("user", due.userId()).param("revision", due.revision()).update() == 1;
  }

  boolean completed(UUID userId, OffsetDateTime from, OffsetDateTime until, OffsetDateTime now) {
    return Boolean.TRUE.equals(jdbc.sql("""
        select exists (select 1 from workout_session w
        where w.user_id = :user and w.started_at >= :from and w.started_at < :until and w.ended_at <= :now and
        """ + QUALIFYING_SQL + ")")
        .param("user", userId).param("from", from).param("until", until).param("now", now)
        .query(Boolean.class).single());
  }

}
