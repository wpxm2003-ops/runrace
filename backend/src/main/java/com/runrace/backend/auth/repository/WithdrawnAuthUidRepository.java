package com.runrace.backend.auth.repository;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * 탈퇴한 로그인 uid 차단 기록(withdrawn_auth_uid). uid와 탈퇴 시각만 담는 사실 테이블이라
 * JPA 엔티티 없이 한 문장짜리 SQL로 다룬다.
 */
@Repository
@RequiredArgsConstructor
public class WithdrawnAuthUidRepository {
  private final NamedParameterJdbcTemplate jdbc;

  /** 탈퇴 기록을 남긴다. 같은 uid가 다시 탈퇴하면(재가입 뒤 재탈퇴) 시각만 갱신한다. */
  public void record(String firebaseUid, OffsetDateTime withdrawnAt) {
    jdbc.update("""
        insert into withdrawn_auth_uid (firebase_uid, withdrawn_at)
        values (:uid, :at)
        on conflict (firebase_uid) do update set withdrawn_at = excluded.withdrawn_at
        """,
        Map.of("uid", firebaseUid, "at", withdrawnAt));
  }

  /** 이 uid가 탈퇴한 시각. 기록이 없으면(또는 보존 기간이 지나 정리됐으면) empty. */
  public Optional<OffsetDateTime> findWithdrawnAt(String firebaseUid) {
    List<OffsetDateTime> rows = jdbc.queryForList(
        "select withdrawn_at from withdrawn_auth_uid where firebase_uid = :uid",
        Map.of("uid", firebaseUid),
        OffsetDateTime.class);
    return rows.stream().findFirst();
  }

  /**
   * 보존 기간이 지난 기록을 배치 단위로 지운다.
   *
   * @return 실제로 삭제된 행 수 — batchSize 미만이면 더 지울 것이 없다는 뜻이다.
   */
  public int deleteOlderThan(OffsetDateTime cutoff, int batchSize) {
    return jdbc.update("""
        delete from withdrawn_auth_uid where firebase_uid in (
          select firebase_uid from withdrawn_auth_uid
          where withdrawn_at < :cutoff
          order by withdrawn_at
          limit :batchSize)
        """,
        Map.of("cutoff", cutoff, "batchSize", batchSize));
  }
}
