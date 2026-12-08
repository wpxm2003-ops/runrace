package com.runrace.backend.observability.repository;

import com.runrace.backend.observability.domain.AppErrorLog;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

public interface AppErrorLogRepository extends JpaRepository<AppErrorLog, UUID> {

  /**
   * 보존 기간이 지난 에러 로그를 배치 단위로 지운다. 장애 폭주로 쌓인 많은 행을 한 문장으로
   * 지우면 락이 길어지므로 id 서브쿼리로 상한을 둔다({@code idx_app_error_log_created}가 받쳐준다).
   *
   * @return 실제로 삭제된 행 수 — batchSize 미만이면 더 지울 것이 없다는 뜻이다.
   */
  @Modifying
  @Transactional
  @Query(
      value = "delete from app_error_log where id in ("
          + "select id from app_error_log where created_at < :cutoff "
          + "order by created_at limit :batchSize)",
      nativeQuery = true)
  int deleteOlderThan(@Param("cutoff") OffsetDateTime cutoff, @Param("batchSize") int batchSize);
}
