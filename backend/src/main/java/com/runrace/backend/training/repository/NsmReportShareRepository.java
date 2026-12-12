package com.runrace.backend.training.repository;

import com.runrace.backend.training.dto.NsmSharedReportResponse;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
@RequiredArgsConstructor
public class NsmReportShareRepository {

  private final NamedParameterJdbcTemplate jdbc;

  public void issue(long retestId, byte[] digest, NsmSharedReportResponse summary) {
    jdbc.update("""
        insert into nsm_report_share (retest_id, token_digest, pace_change_sec, vdot_change_tenths)
        values (:id, :digest, :paceChange, :vdotChange)
        on conflict (retest_id) do update
          set token_digest = excluded.token_digest, pace_change_sec = excluded.pace_change_sec,
              vdot_change_tenths = excluded.vdot_change_tenths
        """, Map.of("id", retestId, "digest", digest, "paceChange", summary.paceChangeSec(),
        "vdotChange", summary.vdotChangeTenths()));
  }

  public boolean exists(long retestId) {
    return Boolean.TRUE.equals(jdbc.queryForObject(
        "select exists (select 1 from nsm_report_share where retest_id = :id)",
        Map.of("id", retestId), Boolean.class));
  }

  public void revoke(long retestId) {
    jdbc.update("delete from nsm_report_share where retest_id = :id", Map.of("id", retestId));
  }

  public Optional<NsmSharedReportResponse> findActiveByDigest(byte[] digest) {
    return jdbc.query("""
        select s.pace_change_sec, s.vdot_change_tenths
        from nsm_report_share s
        join nsm_retest_log r on r.id = s.retest_id
        join users u on u.id = r.user_id
        where s.token_digest = :digest and u.withdrawn_at is null
        """, Map.of("digest", digest), (rs, row) -> new NsmSharedReportResponse(
        rs.getInt("pace_change_sec"), rs.getInt("vdot_change_tenths")))
        .stream().findFirst();
  }

  /** Called under the same active-user lock as plan, session and share writes. */
  public void eraseTrainingData(UUID userId) {
    Map<String, UUID> params = Map.of("uid", userId);
    jdbc.update("delete from workout_nsm_replacement where user_id = :uid", params);
    jdbc.update("delete from nsm_session_log where user_id = :uid", params);
    // The retest foreign key also removes every issued link.
    jdbc.update("delete from nsm_retest_log where user_id = :uid", params);
    jdbc.update("delete from training_plan where user_id = :uid", params);
  }
}
