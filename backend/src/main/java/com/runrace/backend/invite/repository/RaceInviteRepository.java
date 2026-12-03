package com.runrace.backend.invite.repository;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/** 대결 초대 기록(race_invite, V79) 읽기·쓰기. */
@Repository
@RequiredArgsConstructor
public class RaceInviteRepository {
  private final NamedParameterJdbcTemplate jdbc;

  /**
   * 초대받은 사람이 가입 {@code createdAfter} 이후의 탈퇴 전 계정이고, 초대자가 다른 탈퇴 전
   * 계정이며, 아직 초대 기록이 없을 때만 저장한다. 한 문장이라 중복·동시 요청에도 처음 한 번만
   * 남는다. 레이스가 없거나 지워졌으면 레이스 칸만 비우고 저장한다.
   *
   * @return 저장했으면 true
   */
  public boolean recordIfFirst(
      UUID inviteeId,
      UUID inviterId,
      Long challengeId,
      OffsetDateTime now,
      OffsetDateTime createdAfter) {
    int inserted = jdbc.update("""
        insert into race_invite (invitee_id, inviter_id, challenge_id, created_at)
        select invitee.id, inviter.id, c.id, :now
        from users invitee
        join users inviter
          on inviter.id = :inviterId
         and inviter.withdrawn_at is null
        left join challenge c on c.id = cast(:challengeId as bigint)
        where invitee.id = :inviteeId
          and invitee.id <> inviter.id
          and invitee.withdrawn_at is null
          and invitee.created_at >= :createdAfter
        on conflict (invitee_id) do nothing
        """,
        new MapSqlParameterSource()
            .addValue("inviteeId", inviteeId)
            .addValue("inviterId", inviterId)
            .addValue("challengeId", challengeId)
            .addValue("now", now)
            .addValue("createdAfter", createdAfter));
    return inserted > 0;
  }

  /** 이 사람이 데려와 지금도 탈퇴하지 않은 사람 수. */
  public long countByInviter(UUID inviterId) {
    Long count = jdbc.queryForObject("""
        select count(*)
        from race_invite ri
        join users u on u.id = ri.invitee_id
        where ri.inviter_id = :inviterId
          and u.withdrawn_at is null
        """,
        Map.of("inviterId", inviterId),
        Long.class);
    return count == null ? 0 : count;
  }

  /** 탈퇴 시 그 사람이 초대자이거나 초대받은 사람인 기록을 지운다. */
  public int deleteAllByUser(UUID userId) {
    return jdbc.update(
        "delete from race_invite where invitee_id = :userId or inviter_id = :userId",
        Map.of("userId", userId));
  }

  /**
   * 관리자 집계. 운영자가 초대받은 행은 빼지만, 운영자가 보낸 초대는 센다(첫 링크는 주인과
   * 크루장이 보낸다).
   *
   * <p>"그 레이스 참가"는 초대받은 사람이 초대 링크의 레이스 참가자 명단에 있는지다.
   */
  public Totals totals(List<String> excludedNames) {
    String sql = """
        select
          count(*) as invited,
          count(distinct ri.inviter_id) as inviters,
          count(*) filter (where exists (
            select 1 from challenge_member cm
            where cm.challenge_id = ri.challenge_id and cm.user_id = ri.invitee_id
          )) as joined
        from race_invite ri
        join users u on u.id = ri.invitee_id
        where true
        """ + operatorFilter(excludedNames);
    MapSqlParameterSource params = new MapSqlParameterSource();
    if (excludedNames != null && !excludedNames.isEmpty()) {
      params.addValue("excludedNames", excludedNames);
    }
    return jdbc.queryForObject(sql, params, (rs, rowNum) -> new Totals(
        rs.getLong("invited"), rs.getLong("inviters"), rs.getLong("joined")));
  }

  /** 가입 경로 표와 같은 기준 — display_name이 null(탈퇴 익명화)인 행도 남긴다. */
  private static String operatorFilter(List<String> excludedNames) {
    if (excludedNames == null || excludedNames.isEmpty()) return "";
    return " and (u.display_name is null or u.display_name not in (:excludedNames))";
  }

  /**
   * @param invited 초대로 가입한 사람 수
   * @param inviters 한 명이라도 데려온 초대자 수
   * @param joinedInvitedRace 초대받은 레이스에 참가한 사람 수
   */
  public record Totals(long invited, long inviters, long joinedInvitedRace) {}
}
