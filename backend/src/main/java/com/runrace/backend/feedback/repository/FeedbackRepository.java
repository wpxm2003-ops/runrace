package com.runrace.backend.feedback.repository;

import com.runrace.backend.feedback.domain.Feedback;
import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface FeedbackRepository extends JpaRepository<Feedback, Long> {
  List<Feedback> findAllByOrderByCreatedAtDesc(Pageable pageable);

  /**
   * 탈퇴(익명화) 시 이 사용자가 남긴 피드백의 작성자 표시 이름을 지운다. 본문은 운영 개선용으로
   * 남기되, 표시 이름(개인정보)은 탈퇴 즉시 파기한다.
   */
  @Modifying
  @Query("update Feedback f set f.userDisplayName = null where f.userId = :userId")
  int clearDisplayNameByUser(@Param("userId") UUID userId);
}
