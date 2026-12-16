package com.runrace.backend.firstuse;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.common.OperatorExclusion;
import com.runrace.backend.workout.domain.DirectRunning;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
@RequiredArgsConstructor
class FirstUseStore {
  private final NamedParameterJdbcTemplate jdbc;
  private final FirstUseSettings settings;

  record Account(Instant joinedAt, Boolean granted, Instant changedAt, boolean allowPreSignup) {}

  Optional<Account> account(AuthPrincipal principal, boolean lock) {
    if (settings.excludedUids().contains(principal.firebaseUid())) return Optional.empty();
    // Take the user lock before reading consent. A concurrent refusal or withdrawal
    // must become visible in the separate SELECT after the lock is granted.
    var params = userParams(principal.userId()).addValue("uid", principal.firebaseUid());
    OperatorExclusion.bind(params, OperatorExclusion.DASHBOARD_DISPLAY_NAMES);
    String accountSql = """
        select u.created_at from users u
        where u.id = :user and u.firebase_uid = :uid and u.withdrawn_at is null
        """ + OperatorExclusion.predicate(OperatorExclusion.DASHBOARD_DISPLAY_NAMES)
        + (lock ? " for no key update of u" : "");
    var joined = jdbc.query(accountSql, params, (rs, n) -> instant(rs.getObject(1, OffsetDateTime.class)));
    if (joined.isEmpty()) return Optional.empty();
    var consent = jdbc.query("""
        select granted, changed_at, allow_pre_signup from first_use_consent where user_id = :user
        """, params, (rs, n) -> new Account(joined.getFirst(), rs.getBoolean(1),
        instant(rs.getObject(2, OffsetDateTime.class)), rs.getBoolean(3)));
    return Optional.of(consent.isEmpty() ? new Account(joined.getFirst(), null, null, false) : consent.getFirst());
  }

  void saveConsent(UUID user, boolean granted, boolean onboarding, Instant now) {
    jdbc.update("""
        insert into first_use_consent (user_id, granted, changed_at, allow_pre_signup)
          values (:user, :granted, :now, :onboarding)
        on conflict (user_id) do update set granted = excluded.granted,
          changed_at = excluded.changed_at, allow_pre_signup = false
        where first_use_consent.granted <> excluded.granted
        """, userParams(user).addValue("granted", granted).addValue("onboarding", onboarding).addValue("now", utc(now)));
    if (!granted) jdbc.update("delete from first_use_event where user_id = :user", userParams(user));
  }

  int eventCount(UUID user) {
    return jdbc.queryForObject(
        "select count(*) from first_use_event where user_id = :user", userParams(user), Integer.class);
  }

  int insert(UUID user, FirstUseEvent event) {
    return jdbc.update("""
        insert into first_use_event (user_id, event_id, kind, occurred_at)
        values (:user, :event, :kind, :at) on conflict do nothing
        """, userParams(user).addValue("event", event.id()).addValue("kind", event.kind().name())
        .addValue("at", utc(event.at())));
  }

  int expire(Instant cutoff) {
    return jdbc.update("delete from first_use_event where occurred_at < :cutoff",
        new MapSqlParameterSource("cutoff", utc(cutoff)));
  }

  private MapSqlParameterSource analyticsParams() {
    return OperatorExclusion.bind(
        new MapSqlParameterSource("excludedUids", settings.excludedUids()),
        OperatorExclusion.DASHBOARD_DISPLAY_NAMES);
  }

  private String includedAccount() {
    return " and u.withdrawn_at is null and coalesce(p.granted, true)"
        + OperatorExclusion.predicate(OperatorExclusion.DASHBOARD_DISPLAY_NAMES)
        + (settings.excludedUids().isEmpty() ? "" : " and u.firebase_uid not in (:excludedUids)");
  }

  Instant firstVisitAt(Instant now) {
    return instant(jdbc.queryForObject("""
        select min(a.created_at) from user_daily_active a
        join users u on u.id = a.user_id
        left join first_use_consent p on p.user_id = u.id
        where a.created_at <= :now
        """ + includedAccount(), analyticsParams().addValue("now", utc(now)), OffsetDateTime.class));
  }

  record Observation(UUID user, String kind, Instant at, LocalDate localDay, String zone, LocalDate missionDay) {}

  List<Observation> observations(Instant from, Instant now) {
    String sql = """
        with cohort as (
          select u.id, u.created_at, u.time_zone, p.granted
          from users u left join first_use_consent p on p.user_id = u.id
          where u.created_at >= :from and u.created_at <= :now
        """ + includedAccount() + """
        ), latest_events as (
          select c.id, 'SIGNED_UP' as kind, c.created_at as at, null::date as local_day, c.time_zone as zone,
            null::date as mission_day
          from cohort c
          union all
          select c.id, 'VISIT', a.created_at, a.local_date, null, null
          from cohort c join user_daily_active a on a.user_id = c.id
          where a.created_at between c.created_at and :now
          union all
          select c.id, case when h.action_type = 'WORKOUT_STARTED' then 'GPS_STARTED' else 'RACE_JOINED' end,
                 h.occurred_at, null, null, null
          from cohort c join user_activity_history h on h.actor_user_id = c.id
          where h.occurred_at between c.created_at and :now
            and h.action_type in ('WORKOUT_STARTED', 'RACE_JOINED')
          union all
          select c.id, 'RACE_JOINED', m.joined_at, null, null, null
          from cohort c join challenge_member m on m.user_id = c.id
          join challenge r on r.id = m.challenge_id and r.creator_user_id <> c.id
          where m.joined_at between c.created_at and :now
            and not exists (
              select 1 from user_activity_history h
              where h.actor_user_id = c.id and h.action_type = 'RACE_JOINED'
                and h.target_id = cast(r.id as text) and h.occurred_at between c.created_at and :now
            )
          union all
          select c.id,
            case when w.workout_type = 'INDOOR' then
              case when w.distance_m > 0 and w.duration_sec > 0 then 'INDOOR_VALID' else 'INDOOR_SAVED' end
            when w.distance_m = 0 then 'GPS_ZERO_SAVED'
            when %s then 'GPS_VALID'
            else 'GPS_SHORT_SAVED' end,
            w.created_at, w.started_at_local::date, null,
            case when w.duration_sec > 0 and w.distance_m > 0 and
              ((w.workout_type = 'GPS' and w.ended_at <= :now)
              or (w.workout_type = 'INDOOR' and nullif(btrim(w.image_url), '') is not null))
              then coalesce(w.mission_local_date, w.started_at_local::date) end
          from cohort c join workout_session w on w.user_id = c.id
          where w.created_at between c.created_at and :now and w.workout_type in ('GPS', 'INDOOR')
          union all
          select c.id, e.kind, e.occurred_at, null, null, null
          from cohort c join first_use_event e on e.user_id = c.id
          where :clientEnabled and c.granted and e.occurred_at between :clientFrom and :now
        )
        select * from latest_events order by id, at, kind
        """.formatted(DirectRunning.QUALIFYING_SQL);
    return jdbc.query(sql, analyticsParams().addValue("from", utc(from)).addValue("now", utc(now))
        .addValue("clientEnabled", settings.collectingAt(now))
        .addValue("clientFrom", utc(settings.collectingAt(now) ? settings.collectionFrom() : now)),
        (rs, n) -> new Observation(rs.getObject("id", UUID.class), rs.getString("kind"),
            instant(rs.getObject("at", OffsetDateTime.class)), rs.getObject("local_day", LocalDate.class),
            rs.getString("zone"), rs.getObject("mission_day", LocalDate.class)));
  }

  private static MapSqlParameterSource userParams(UUID user) {
    return new MapSqlParameterSource("user", user);
  }

  private static OffsetDateTime utc(Instant value) {
    return value.atOffset(ZoneOffset.UTC);
  }

  private static Instant instant(OffsetDateTime value) {
    return value == null ? null : value.toInstant();
  }
}
