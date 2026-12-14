package com.runrace.backend.returnrun;

import static com.runrace.backend.workout.domain.DirectRunning.QUALIFYING_SQL;

import java.time.LocalDate;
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

  boolean lockActiveUser(UUID userId) {
    // Serializes consent and plan changes while allowing the FK lock taken when saving a workout.
    return jdbc.sql("select id from users where id = :user and withdrawn_at is null for no key update")
        .param("user", userId).query(UUID.class).optional().isPresent();
  }

  List<PersonalRunning.Run> runs(UUID userId, LocalDate today, OffsetDateTime now) {
    return jdbc.sql("""
        select w.id, w.started_at_local::date as date, w.distance_m, w.duration_sec
        from workout_session w
        where w.user_id = :user and w.started_at_local < :until and w.ended_at <= :now
          and
        """ + QUALIFYING_SQL + " order by w.created_at, w.id")
        .param("user", userId).param("until", today.plusDays(1).atStartOfDay()).param("now", now)
        .query(PersonalRunning.Run.class).list();
  }

  Long ghost(UUID userId, OffsetDateTime now) {
    return jdbc.sql("""
        select w.id from workout_session w
        where w.user_id = :user and w.ended_at <= :now and w.distance_m >= 500
          and case when jsonb_typeof(w.path_json) = 'array' then jsonb_array_length(w.path_json) >= 2 else false end
          and
        """ + QUALIFYING_SQL + " order by w.started_at desc, w.id desc limit 1")
        .param("user", userId).param("now", now).query(Long.class).optional().orElse(null);
  }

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
    return jdbc.sql("""
        insert into personal_run_badge_view (user_id, badge) values (:user, :badge)
        on conflict do nothing
        """).param("user", userId).param("badge", badge.name()).update() == 1;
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
