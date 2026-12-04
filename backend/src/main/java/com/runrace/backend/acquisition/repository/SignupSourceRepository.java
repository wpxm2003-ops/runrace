package com.runrace.backend.acquisition.repository;

import com.runrace.backend.acquisition.domain.SignupSource;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * users의 가입 경로 칸 읽기·쓰기.
 *
 * <p>이 칸들은 {@code AppUser} 엔티티에 매핑하지 않는다. 엔티티 저장은 모든 매핑 칸을 다시
 * 쓰므로, 가입 직후 설정 저장(언어·시간대 등)이 먼저 읽은 엔티티로 경로 기록을 null로 덮을 수
 * 있다. SQL 한 문장으로 "아직 기록 전인 행"에만 쓰면 중복 요청·동시 요청에도 처음 한 번만 남고
 * row_version을 건드리지 않아 다른 저장과 충돌하지도 않는다.
 */
@Repository
@RequiredArgsConstructor
public class SignupSourceRepository {
  private final NamedParameterJdbcTemplate jdbc;

  /**
   * 아직 경로를 기록하지 않은, 기능 배포 뒤 가입한 탈퇴 전 계정이고 가입 시각이
   * {@code createdAfter} 이후일 때만 저장한다.
   *
   * @return 저장했으면 true. 이미 기록됐거나 조건 밖이면 false
   */
  public boolean recordIfFirst(
      UUID userId, SignupSource value, OffsetDateTime now, OffsetDateTime createdAfter) {
    int updated = jdbc.update("""
        update users set
          signup_source = :source,
          signup_medium = :medium,
          signup_campaign = :campaign,
          signup_referrer_domain = :referrerDomain,
          signup_source_recorded_at = :now
        where id = :userId
          and signup_source_recorded_at is null
          and signup_source_tracked
          and withdrawn_at is null
          and created_at >= :createdAfter
        """,
        new MapSqlParameterSource()
            .addValue("userId", userId)
            .addValue("source", value.source())
            .addValue("medium", value.medium())
            .addValue("campaign", value.campaign())
            .addValue("referrerDomain", value.referrerDomain())
            .addValue("now", now)
            .addValue("createdAfter", createdAfter));
    return updated > 0;
  }

  /**
   * 기능 배포 뒤 가입자를 경로 칸 조합별로 센다(탈퇴 회원 포함, 운영자 제외).
   *
   * <p>"7일 안 첫 운동"은 가입 시각부터 7×24시간 안에 시작한 운동 기록이 하나라도 있는지다
   * (시각 비교라 시간대와 무관). 하한은 가입 시각이다 — 가입 전 운동(가져오기로 들어온 과거 기록
   * 포함)을 가입 후 첫 운동으로 세지 않는다. Health Connect에서 가져온 운동(IMPORTED)은 건강
   * 데이터를 분석에 쓰지 않는다는 고지에 맞춰 이 지표에서 뺀다. {@code eligibleBefore} 이전 가입자는 7일이 다 지나 판정이 끝난
   * 사람이고, 비율의 분모가 된다.
   */
  public List<GroupRow> countByGroup(OffsetDateTime eligibleBefore, List<String> excludedNames) {
    String sql = """
        select
          u.signup_source as source,
          u.signup_medium as medium,
          u.signup_referrer_domain as referrer_domain,
          (u.signup_source_recorded_at is not null) as reported,
          count(*) as signups,
          count(*) filter (where u.created_at <= :eligibleBefore) as eligible,
          count(*) filter (where fw.ran) as first_workout,
          count(*) filter (where fw.ran and u.created_at <= :eligibleBefore) as first_workout_eligible
        from users u
        cross join lateral (
          select exists (
            select 1 from workout_session w
            where w.user_id = u.id
              and w.workout_type <> 'IMPORTED'
              and w.started_at >= u.created_at
              and w.started_at < u.created_at + interval '7 days'
          ) as ran
        ) fw
        where u.signup_source_tracked
        """
        + operatorFilter(excludedNames)
        + " group by 1, 2, 3, 4";
    MapSqlParameterSource params = new MapSqlParameterSource("eligibleBefore", eligibleBefore);
    if (excludedNames != null && !excludedNames.isEmpty()) {
      params.addValue("excludedNames", excludedNames);
    }
    return jdbc.query(sql, params, (rs, rowNum) -> new GroupRow(
        rs.getString("source"),
        rs.getString("medium"),
        rs.getString("referrer_domain"),
        rs.getBoolean("reported"),
        rs.getLong("signups"),
        rs.getLong("eligible"),
        rs.getLong("first_workout"),
        rs.getLong("first_workout_eligible")));
  }

  /**
   * 탈퇴 익명화로 display_name이 null인 사용자도 포함해야 한다 — {@code NULL NOT IN (...)}은
   * NULL이라 조건만 걸면 탈퇴 회원이 통째로 빠진다(재방문 지표와 같은 기준).
   */
  private static String operatorFilter(List<String> excludedNames) {
    if (excludedNames == null || excludedNames.isEmpty()) return "";
    return " and (u.display_name is null or u.display_name not in (:excludedNames))";
  }

  /**
   * @param reported 클라이언트가 경로를 보고했는지. false면 보고 전 앱 버전·전송 실패 등으로
   *     직접 유입인지조차 모른다
   * @param eligible 가입 후 7일이 지나 판정이 끝난 가입자 수
   * @param firstWorkout 가입 7일 안에 첫 운동을 한 가입자 수(판정 중인 사람 포함)
   * @param firstWorkoutEligible firstWorkout 중 판정이 끝난 가입자 수(비율의 분자)
   */
  public record GroupRow(
      String source,
      String medium,
      String referrerDomain,
      boolean reported,
      long signups,
      long eligible,
      long firstWorkout,
      long firstWorkoutEligible) {}
}
