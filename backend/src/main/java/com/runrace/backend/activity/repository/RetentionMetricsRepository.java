package com.runrace.backend.activity.repository;

import com.runrace.backend.common.OperatorExclusion;
import com.runrace.backend.activity.dto.RetentionMetricsResponse.GpsReturnCohort;
import com.runrace.backend.workout.domain.DirectRunning;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * 관리자 재방문 지표의 원천 조회. 숫자 계산(평균·코호트 판정)은 서비스가 하고, 여기서는
 * "어느 사용자가 어느 현지 날짜에 활동했는가"와 기간별 사용자 수만 돌려준다.
 *
 * <p>모든 조회는 운영자 계정을 뺀다(관리자 대시보드의 다른 목록과 같은 기준,
 * {@link OperatorExclusion} — 탈퇴 익명화 회원은 포함).
 */
@Repository
@RequiredArgsConstructor
public class RetentionMetricsRepository {
  private final NamedParameterJdbcTemplate jdbc;

  /**
   * 활동의 두 기준. 테이블·날짜 표현은 이 상수에서만 오고 사용자 입력은 섞이지 않는다.
   *
   * <ul>
   *   <li>VISITS — user_daily_active.local_date. 핑에 실린 기기 시간대가 유효하면 그 기준, 아니면
   *       users.time_zone 기준 날짜다({@code DailyActiveService.zoneFor}). 배포 이후부터 쌓인다.
   *   <li>RUNS — workout_session.started_at_local의 날짜(기기 현지 벽시계). 과거 데이터로 바로 계산된다.
   *       Health Connect에서 가져온 운동(IMPORTED)은 세지 않는다 — 건강 데이터를 분석에 쓰지 않는다는
   *       방침과 같고, 30일치를 한 번에 가져와도 지난 날짜의 활동·코호트가 소급해 바뀌지 않게 한다.
   * </ul>
   */
  public enum Basis {
    VISITS(
        "user_daily_active",
        "a.local_date",
        "a.local_date >= :fromDate and a.local_date < :toDateExclusive"),
    RUNS(
        "workout_session",
        "(a.started_at_local::date)",
        "a.started_at_local >= :fromTs and a.started_at_local < :toTsExclusive"
            + " and a.workout_type <> 'IMPORTED'");

    private final String table;
    private final String dayExpr;
    private final String rangePredicate;

    Basis(String table, String dayExpr, String rangePredicate) {
      this.table = table;
      this.dayExpr = dayExpr;
      this.rangePredicate = rangePredicate;
    }
  }

  /** [from, to] 각 날짜의 활동 사용자 수. 활동이 없던 날은 맵에 없다. */
  public Map<LocalDate, Long> dailyActiveUsers(
      Basis basis, LocalDate from, LocalDate to, List<String> excludedNames) {
    String sql = "select " + basis.dayExpr + " as day, count(distinct a.user_id) as users "
        + from(basis) + " where " + basis.rangePredicate + OperatorExclusion.predicate(excludedNames)
        + " group by 1";
    Map<LocalDate, Long> result = new HashMap<>();
    for (DayCount row : jdbc.query(sql, rangeParams(from, to, excludedNames), (rs, rowNum) ->
        new DayCount(rs.getObject("day", LocalDate.class), rs.getLong("users")))) {
      result.put(row.day(), row.users());
    }
    return result;
  }

  private record DayCount(LocalDate day, long users) {}

  /** [from, to] 기간에 한 번이라도 활동한 서로 다른 사용자 수(WAU·MAU·당일 DAU). */
  public long distinctActiveUsers(
      Basis basis, LocalDate from, LocalDate to, List<String> excludedNames) {
    String sql = "select count(distinct a.user_id) " + from(basis)
        + " where " + basis.rangePredicate + OperatorExclusion.predicate(excludedNames);
    Long count = jdbc.queryForObject(sql, rangeParams(from, to, excludedNames), Long.class);
    return count == null ? 0 : count;
  }

  /**
   * 가입 시각이 {@code createdFrom} 이후인 사용자들의 [from, to] 활동 날짜(사용자·날짜 중복 제거).
   * 코호트 재방문 판정의 입력이다.
   */
  public List<UserDay> activeDaysOfSignups(
      Basis basis,
      OffsetDateTime createdFrom,
      LocalDate from,
      LocalDate to,
      List<String> excludedNames) {
    String sql = "select distinct a.user_id as user_id, " + basis.dayExpr + " as day "
        + from(basis) + " where u.created_at >= :createdFrom and " + basis.rangePredicate
        + OperatorExclusion.predicate(excludedNames);
    MapSqlParameterSource params = rangeParams(from, to, excludedNames)
        .addValue("createdFrom", createdFrom);
    return jdbc.query(sql, params, (rs, rowNum) -> new UserDay(
        rs.getObject("user_id", UUID.class), rs.getObject("day", LocalDate.class)));
  }

  /**
   * 가장 이른 방문 핑을 받은 서버 시각 — 수집 시작(배포) 시점 판정용. 기록이 없으면 empty.
   * local_date의 최솟값을 쓰지 않는 이유: 서쪽 시간대 사용자의 현지 날짜는 KST보다 하루 이를 수
   * 있어, 그 값을 기준으로 삼으면 KST 사용자에게는 아직 부분 수집인 배포 당일이 완결로 잡힌다.
   * 운영자 핑(배포 직전 확인 등)이 수집 시작을 앞당기지 않도록 운영자는 뺀다.
   */
  public Optional<OffsetDateTime> firstVisitAt(List<String> excludedNames) {
    String sql = "select min(a.created_at) " + from(Basis.VISITS)
        + " where true" + OperatorExclusion.predicate(excludedNames);
    MapSqlParameterSource params = new MapSqlParameterSource();
    OperatorExclusion.bind(params, excludedNames);
    return Optional.ofNullable(jdbc.queryForObject(sql, params, OffsetDateTime.class));
  }

  /** 가입 시각이 {@code createdFrom} 이후인 사용자(탈퇴 회원 포함, 운영자 제외). */
  public List<SignupRow> signupsSince(OffsetDateTime createdFrom, List<String> excludedNames) {
    String sql = "select u.id, u.created_at, u.time_zone from users u "
        + "where u.created_at >= :createdFrom" + OperatorExclusion.predicate(excludedNames);
    MapSqlParameterSource params = new MapSqlParameterSource("createdFrom", createdFrom);
    OperatorExclusion.bind(params, excludedNames);
    return jdbc.query(sql, params, (rs, rowNum) -> new SignupRow(
        rs.getObject("id", UUID.class),
        rs.getObject("created_at", OffsetDateTime.class),
        rs.getString("time_zone")));
  }

  public record UserDay(UUID userId, LocalDate day) {}

  public record SignupRow(UUID userId, OffsetDateTime createdAt, String timeZone) {}

  public List<GpsReturnCohort> gpsReturnCohorts(
      OffsetDateTime earliest, LocalDate from, LocalDate to, OffsetDateTime now,
      LocalDate visitCompleteFrom, List<String> excludedNames) {
    String sql = """
        with recent_first as (
          select distinct on (w.user_id) w.user_id, w.created_at, w.started_at, w.started_at_local, w.id
          from workout_session w
          join users u on u.id = w.user_id
          left join pg_timezone_names current_zone on current_zone.name = u.time_zone
          where w.created_at >= :earliest and w.created_at <= :now and w.ended_at <= :now
            and w.started_at_local::date <= (:now at time zone coalesce(current_zone.name, 'Asia/Seoul'))::date
            and u.withdrawn_at is null and
        """ + DirectRunning.QUALIFYING_SQL + OperatorExclusion.predicate(excludedNames) + """
          order by w.user_id, w.created_at, w.id
        ), zoned as (
          select f.*, z.name as zone,
            (:now at time zone coalesce(current_zone.name, 'Asia/Seoul'))::date as today,
            date_trunc('minute', f.started_at_local) -
              date_trunc('minute', f.started_at at time zone 'UTC') as utc_offset
          from recent_first f join users u on u.id = f.user_id
          left join pg_timezone_names current_zone on current_zone.name = u.time_zone
          left join pg_timezone_names z on z.name = u.time_zone
            and date_trunc('minute', f.started_at at time zone z.name) = date_trunc('minute', f.started_at_local)
          where not exists (
            select 1 from workout_session w where w.user_id = f.user_id
              and w.created_at < :earliest and w.ended_at <= :now and
              w.started_at_local::date <= (:now at time zone coalesce(current_zone.name, 'Asia/Seoul'))::date and
        """ + DirectRunning.QUALIFYING_SQL + """
          )
        ), dated as (
          select f.*,
            f.started_at_local::date as day,
            coalesce(f.created_at at time zone f.zone, (f.created_at at time zone 'UTC') + f.utc_offset)::date as save_day,
            coalesce(:now at time zone f.zone, (:now at time zone 'UTC') + f.utc_offset)::date as visit_today
          from zoned f
        ), mature as (
          select f.*,
            exists (select 1 from workout_session w where w.user_id = f.user_id
              and (w.created_at, w.id) > (f.created_at, f.id)
              and w.created_at <= :now and w.ended_at <= :now
              and w.started_at_local >= (f.day + 1)::timestamp
              and w.started_at_local < (f.day + 8)::timestamp
              and
        """ + DirectRunning.QUALIFYING_SQL + """
            ) as ran_again
          from dated f where f.day between :fromDate and :toDate and f.today > f.day + 7
        )
        select date_trunc('week', f.day)::date as week_start,
          count(*) as eligible, count(*) filter (where ran_again) as ran_again,
          count(*) filter (where f.save_day + 1 >= :visitFrom and f.visit_today > f.save_day + 7) as eligible_with_visit_coverage,
          count(*) filter (where f.save_day + 1 >= :visitFrom and f.visit_today > f.save_day + 7 and not ran_again and exists (
            select 1 from user_daily_active v where v.user_id = f.user_id
              and v.local_date between f.save_day + 1 and f.save_day + 7
          )) as visit_only
        from mature f group by 1 order by 1 desc
        """;
    MapSqlParameterSource params = OperatorExclusion.bind(new MapSqlParameterSource()
        .addValue("earliest", earliest).addValue("now", now)
        .addValue("fromDate", from).addValue("toDate", to)
        .addValue("visitFrom", visitCompleteFrom, java.sql.Types.DATE), excludedNames);
    return jdbc.query(sql, params, (rs, row) -> new GpsReturnCohort(
        rs.getObject("week_start", LocalDate.class), rs.getLong("eligible"), rs.getLong("ran_again"),
        rs.getLong("eligible_with_visit_coverage"), rs.getLong("visit_only")));
  }

  private static String from(Basis basis) {
    return "from " + basis.table + " a join users u on u.id = a.user_id";
  }

  private static MapSqlParameterSource rangeParams(
      LocalDate from, LocalDate to, List<String> excludedNames) {
    MapSqlParameterSource params = new MapSqlParameterSource()
        .addValue("fromDate", from)
        .addValue("toDateExclusive", to.plusDays(1))
        .addValue("fromTs", from.atStartOfDay())
        .addValue("toTsExclusive", to.plusDays(1).atStartOfDay());
    return OperatorExclusion.bind(params, excludedNames);
  }
}
