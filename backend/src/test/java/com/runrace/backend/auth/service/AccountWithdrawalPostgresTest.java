package com.runrace.backend.auth.service;

import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;

import com.runrace.backend.activity.repository.UserDailyActiveRepository;
import com.runrace.backend.auth.repository.WithdrawnAuthUidRepository;
import com.runrace.backend.challenge.repository.ChallengeMemberRepository;
import com.runrace.backend.challenge.repository.IndoorRunApprovalRepository;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.crew.repository.CrewJoinRequestRepository;
import com.runrace.backend.crew.repository.CrewMemberRepository;
import com.runrace.backend.crew.repository.CrewRepository;
import com.runrace.backend.crew.service.CrewService;
import com.runrace.backend.feedback.repository.FeedbackRepository;
import com.runrace.backend.fitness.repository.DailyDistanceRepository;
import com.runrace.backend.history.repository.UserActivityHistoryRepository;
import com.runrace.backend.history.service.ActivityHistoryService;
import com.runrace.backend.invite.repository.RaceInviteRepository;
import com.runrace.backend.nudge.repository.NudgeRepository;
import com.runrace.backend.push.repository.DeviceTokenRepository;
import com.runrace.backend.rival.repository.RivalRepository;
import com.runrace.backend.support.PostgresJpaTestContext;
import com.runrace.backend.training.dto.NsmSharedReportResponse;
import com.runrace.backend.training.repository.NsmReportShareRepository;
import com.runrace.backend.training.repository.NsmRetestLogRepository;
import com.runrace.backend.training.repository.NsmSessionLogRepository;
import com.runrace.backend.training.service.NsmReportService;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

/**
 * 탈퇴 익명화 트랜잭션({@link AccountWithdrawalTx#anonymize})을 실제 PostgreSQL에서 통째로 실행한다 —
 * 안에서 나가는 벌크 JPQL·네이티브 정리 쿼리가 전부 한 번씩 돈다. 특히 피드백 작성자 이름 지우기와
 * 대기중 크루 가입 신청 취소(잠금 조회 후 상태 변경)가 남의 행을 건드리지 않는지 본다.
 */
@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class AccountWithdrawalPostgresTest {
  private static final OffsetDateTime T0 = OffsetDateTime.parse("2026-11-01T00:00:00Z");

  private static PostgresJpaTestContext db;
  private static AccountWithdrawalTx withdrawal;
  private static NsmReportService nsmReports;
  private JdbcTemplate jdbc;

  @BeforeAll
  static void start() {
    db = PostgresJpaTestContext.shared();
    ActivityHistoryService history =
        new ActivityHistoryService(db.bean(UserActivityHistoryRepository.class));
    // CrewProfileImages(패키지 전용)는 크루를 지울 때만 쓴다 — 이 테스트의 크루는 승계로 남는다.
    CrewService crewService = new CrewService(
        db.bean(CrewRepository.class),
        db.bean(CrewMemberRepository.class),
        db.bean(CrewJoinRequestRepository.class),
        db.bean(AppUserRepository.class),
        mock(ApplicationEventPublisher.class),
        null,
        history);
    NamedParameterJdbcTemplate named = new NamedParameterJdbcTemplate(db.jdbc());
    NsmReportShareRepository shares = new NsmReportShareRepository(named);
    nsmReports = new NsmReportService(db.bean(NsmRetestLogRepository.class),
        db.bean(NsmSessionLogRepository.class), shares, db.bean(AppUserRepository.class));
    withdrawal = new AccountWithdrawalTx(
        db.bean(AppUserRepository.class),
        db.bean(WorkoutSessionRepository.class),
        db.bean(RivalRepository.class),
        db.bean(NudgeRepository.class),
        db.bean(DeviceTokenRepository.class),
        db.bean(IndoorRunApprovalRepository.class),
        db.bean(ChallengeMemberRepository.class),
        db.bean(DailyDistanceRepository.class),
        new UserDailyActiveRepository(named),
        new RaceInviteRepository(named),
        crewService,
        db.bean(FeedbackRepository.class),
        history,
        new WithdrawnAuthUidRepository(named),
        shares);
  }

  @BeforeEach
  void clean() {
    db.truncate("user_activity_history", "feedback", "crew_join_request", "crew_member", "crew",
        "device_token", "workout_session", "users", "withdrawn_auth_uid");
    jdbc = db.jdbc();
  }

  @Test
  void privateReportsOnlyShareConfirmedSummaryAndRevokeOnRotationOrWithdrawal() {
    UUID owner = insertUser("nsm-owner@example.test");
    UUID other = insertUser("nsm-other@example.test");
    insertTrainingPlan(owner);
    insertTrainingPlan(other);
    insertRetest(owner, 300, 42, T0);
    long firstBlock = insertRetest(owner, 280, 45, T0.plusDays(7));
    long secondBlock = insertRetest(owner, 275, 46, T0.plusDays(14));
    insertRetest(other, 300, 42, T0);
    long otherBlock = insertRetest(other, 280, 45, T0.plusDays(7));
    insertCompleted(owner, T0.plusDays(7));

    assertEquals(0, nsmReports.blockReport(owner, firstBlock).subTCompleted());
    assertEquals(1, nsmReports.blockReport(owner, secondBlock).subTCompleted());
    assertFalse(nsmReports.blockReport(owner, firstBlock).shared());
    assertEquals("retest_not_found", assertThrows(ApiException.class,
        () -> nsmReports.blockReport(other, firstBlock)).code());
    assertThrows(ApiException.class, () -> db.inTx(s -> nsmReports.issueShare(other, firstBlock,
        new NsmSharedReportResponse(-20, 30))));
    assertThrows(ApiException.class, () -> db.inTx(s -> nsmReports.issueShare(owner, firstBlock,
        new NsmSharedReportResponse(-22, 30))));
    assertThrows(ApiException.class, () -> nsmReports.sharedReport(Long.toString(firstBlock)));

    var summary = new NsmSharedReportResponse(-20, 30);
    String original = db.inTx(s -> nsmReports.issueShare(owner, firstBlock, summary));
    String replacement = db.inTx(s -> nsmReports.issueShare(owner, firstBlock, summary));
    assertEquals(43, original.length());
    assertNotEquals(original, replacement);
    assertThrows(ApiException.class, () -> nsmReports.sharedReport(original));
    assertEquals(summary, nsmReports.sharedReport(replacement));
    assertEquals(32, count("select octet_length(token_digest) from nsm_report_share where retest_id = ?", firstBlock));
    assertThrows(ApiException.class, () -> db.inTxVoid(s -> nsmReports.revokeShare(other, firstBlock)));
    db.inTxVoid(s -> nsmReports.revokeShare(owner, firstBlock));
    assertThrows(ApiException.class, () -> nsmReports.sharedReport(replacement));

    String last = db.inTx(s -> nsmReports.issueShare(owner, firstBlock, summary));
    String retained = db.inTx(s -> nsmReports.issueShare(other, otherBlock, summary));
    db.inTx(s -> withdrawal.anonymize(owner));
    assertThrows(ApiException.class, () -> nsmReports.sharedReport(last));
    assertEquals(summary, nsmReports.sharedReport(retained));
    assertThrows(ApiException.class, () -> db.inTx(s -> nsmReports.issueShare(owner, firstBlock, summary)));
    for (String table : List.of("nsm_retest_log", "nsm_session_log", "training_plan")) {
      assertEquals(0, count("select count(*) from " + table + " where user_id = ?", owner));
    }
    assertEquals(1, count("select count(*) from training_plan where user_id = ?", other));
  }

  @Test
  void v88ErasesLegacyWithdrawnTrainingAndPreservesActiveRows() {
    UUID inactive = insertUser(null);
    UUID active = insertUser("nsm-active@example.test");
    jdbc.update("update users set withdrawn_at = ? where id = ?", T0, inactive);
    for (UUID user : List.of(inactive, active)) {
      insertTrainingPlan(user);
      insertRetest(user, 300, 42, T0);
      insertCompleted(user, T0);
    }

    db.inTxVoid(s -> {
      jdbc.execute("drop table nsm_report_share");
      new ResourceDatabasePopulator(new ClassPathResource(
          "db/migration/V88__private_nsm_reports.sql")).execute(db.bean(DataSource.class));
    });

    for (String table : List.of("nsm_retest_log", "nsm_session_log", "training_plan")) {
      assertEquals(0, count("select count(*) from " + table + " where user_id = ?", inactive));
      assertEquals(1, count("select count(*) from " + table + " where user_id = ?", active));
    }
  }

  @Test
  void anonymizeClearsFeedbackNameAndCancelsOnlyMyPendingApplications() {
    UUID me = insertUser("me@x.com");
    UUID other = insertUser("other@x.com");
    UUID leaderA = insertUser(null);
    UUID leaderB = insertUser(null);
    long crewA = insertCrew("A", "AAAAAA", leaderA);
    long crewB = insertCrew("B", "BBBBBB", leaderB);
    long myPendingA = insertJoinRequest(crewA, me, "PENDING");
    long myPendingB = insertJoinRequest(crewB, me, "PENDING");
    long myRejected = insertJoinRequest(crewA, me, "REJECTED");
    long othersPending = insertJoinRequest(crewA, other, "PENDING");
    long myFeedback = insertFeedback(me, "나의 이름");
    long othersFeedback = insertFeedback(other, "남의 이름");
    jdbc.update("insert into device_token (user_id, platform, fcm_token, updated_at) values (?, 'android', 'fcm-me', ?)",
        me, T0);

    AccountWithdrawalTx.WithdrawalCleanup cleanup = db.inTx(s -> withdrawal.anonymize(me));

    assertEquals("uid-" + me, cleanup.firebaseUid());
    // 피드백 — 내 글은 본문을 남기고 이름만 비운다. 남의 글은 그대로.
    assertNull(jdbc.queryForObject("select user_display_name from feedback where id = ?", String.class, myFeedback));
    assertEquals("본문", jdbc.queryForObject("select content from feedback where id = ?", String.class, myFeedback));
    assertEquals("남의 이름", jdbc.queryForObject(
        "select user_display_name from feedback where id = ?", String.class, othersFeedback));
    // 가입 신청 — 내 대기중 신청만 취소(결정 시각 기록). 이미 결정된 것·남의 신청은 그대로.
    assertEquals("CANCELED", status(myPendingA));
    assertEquals("CANCELED", status(myPendingB));
    assertNotNull(jdbc.queryForObject(
        "select decided_at from crew_join_request where id = ?", OffsetDateTime.class, myPendingA));
    assertEquals("REJECTED", status(myRejected));
    assertEquals("PENDING", status(othersPending));
    // 계정 익명화·기기 토큰 삭제·이력 기록.
    Map<String, Object> user = jdbc.queryForMap(
        "select email, firebase_uid, withdrawn_at from users where id = ?", me);
    assertNull(user.get("email"));
    assertEquals("withdrawn:" + me, user.get("firebase_uid"));
    assertNotNull(user.get("withdrawn_at"));
    assertEquals(0, count("select count(*) from device_token where user_id = ?", me));
    assertEquals(1, count(
        "select count(*) from user_activity_history where actor_user_id = ? and action_type = 'ACCOUNT_WITHDRAWN'", me));
    // 원래 로그인 uid 차단 기록 — uid와 탈퇴 시각만, 익명화와 같은 시각.
    OffsetDateTime withdrawnAt = jdbc.queryForObject(
        "select withdrawn_at from users where id = ?", OffsetDateTime.class, me);
    OffsetDateTime blockedAt = jdbc.queryForObject(
        "select withdrawn_at from withdrawn_auth_uid where firebase_uid = ?", OffsetDateTime.class, "uid-" + me);
    assertEquals(withdrawnAt.toInstant(), blockedAt.toInstant());
  }

  /** 차단 기록은 롤백되면 함께 사라진다(같은 트랜잭션) — 탈퇴가 실패했는데 로그인이 막히지 않게. */
  @Test
  void withdrawnUidBlockRollsBackWithTheWithdrawal() {
    UUID me = insertUser("me@x.com");

    db.inTxVoid(s -> {
      withdrawal.anonymize(me);
      s.setRollbackOnly();
    });

    assertEquals(0, count("select count(*) from withdrawn_auth_uid"));
    assertEquals("uid-" + me, jdbc.queryForObject("select firebase_uid from users where id = ?", String.class, me));
  }

  @Test
  void activeUserWriteWaitingForWithdrawalIsRejectedAfterCommit() throws Exception {
    UUID me = insertUser("me@x.com");
    insertRetest(me, 300, 42, T0);
    long retest = insertRetest(me, 280, 45, T0.plusDays(7));
    CompletableFuture<Integer> waitingPid = new CompletableFuture<>();

    try (var executor = Executors.newSingleThreadExecutor()) {
      Future<ApiException> waiting = db.inTx(status -> {
        withdrawal.anonymize(me);
        Future<ApiException> request = executor.submit(() -> assertThrows(ApiException.class,
            () -> db.inTx(s -> {
              waitingPid.complete(jdbc.queryForObject("select pg_backend_pid()", Integer.class));
              return nsmReports.issueShare(me, retest, new NsmSharedReportResponse(-20, 30));
            })));
        int pid = waitingPid.orTimeout(5, TimeUnit.SECONDS).join();
        await().atMost(Duration.ofSeconds(5)).until(() -> Boolean.TRUE.equals(jdbc.queryForObject(
            "select cardinality(pg_blocking_pids(?)) > 0", Boolean.class, pid)));
        return request;
      });

      assertEquals("user_not_found", waiting.get(5, TimeUnit.SECONDS).code());
    }
  }

  @Test
  void anonymizeRemovesOnlyMyLegacyImportAppMetadata() {
    UUID me = insertUser("me@x.com");
    UUID other = insertUser("other@x.com");
    insertLegacyImportHistory(me);
    insertLegacyImportHistory(other);

    db.inTx(s -> withdrawal.anonymize(me));

    assertEquals(0, count("""
        select count(*) from user_activity_history
        where actor_user_id = ? and jsonb_exists(metadata, 'externalApp')
        """, me));
    assertEquals(1, count("""
        select count(*) from user_activity_history
        where actor_user_id = ? and metadata->>'distanceM' = '2000'
        """, me));
    assertEquals(1, count("""
        select count(*) from user_activity_history
        where actor_user_id = ? and metadata->>'externalApp' = 'com.example.fitness'
        """, other));
  }

  @Test
  void migrationScrubsImportAppFromActiveAndPreviouslyWithdrawnAccounts() {
    UUID active = insertUser("active@x.com");
    UUID withdrawn = insertUser(null);
    jdbc.update("update users set withdrawn_at = ? where id = ?", T0, withdrawn);
    insertLegacyImportHistory(active);
    insertLegacyImportHistory(withdrawn);

    new ResourceDatabasePopulator(new ClassPathResource(
        "db/migration/V85__scrub_workout_import_activity_app.sql")).execute(db.bean(DataSource.class));

    assertEquals(0, count("select count(*) from user_activity_history where jsonb_exists(metadata, 'externalApp')"));
    assertEquals(2, count("select count(*) from user_activity_history where metadata->>'distanceM' = '2000'"));
  }

  /** 크루 리더가 탈퇴하면 가장 먼저 들어온 멤버가 리더가 되고 내 멤버십만 지워진다. */
  @Test
  void leaderWithdrawalHandsTheCrewToTheEarliestMember() {
    UUID me = insertUser("me@x.com");
    UUID first = insertUser(null);
    UUID second = insertUser(null);
    long crew = insertCrew("C", "CCCCCC", me);
    insertMember(crew, me, T0);
    insertMember(crew, second, T0.plusDays(2));
    insertMember(crew, first, T0.plusDays(1));

    db.inTx(s -> withdrawal.anonymize(me));

    assertEquals(first, jdbc.queryForObject("select leader_user_id from crew where id = ?", UUID.class, crew));
    List<UUID> members = jdbc.queryForList(
        "select user_id from crew_member where crew_id = ? order by joined_at", UUID.class, crew);
    assertEquals(List.of(first, second), members);
  }

  private UUID insertUser(String email) {
    UUID id = UUID.randomUUID();
    jdbc.update("""
        insert into users (id, firebase_uid, email, display_name, created_at, row_version)
        values (?, ?, ?, ?, ?, 0)
        """, id, "uid-" + id, email, email == null ? null : "이름", T0);
    return id;
  }

  private void insertTrainingPlan(UUID user) {
    jdbc.update("""
        insert into training_plan (user_id, vdot, threshold_pace_sec, sessions_per_week,
          source_distance_m, source_time_sec, sub_t_days, last_assessment_at)
        values (?, 42, 300, 2, 5000, 1450, '1,3', ?)
        """, user, T0);
  }

  private long insertRetest(UUID user, int pace, int vdot, OffsetDateTime created) {
    return jdbc.queryForObject("""
        insert into nsm_retest_log (user_id, vdot, threshold_pace_sec, source_distance_m,
          source_time_sec, created_at)
        values (?, ?, ?, 5000, 1450, ?) returning id
        """, Long.class, user, vdot, pace, created);
  }

  private void insertCompleted(UUID user, OffsetDateTime at) {
    jdbc.update("""
        insert into nsm_session_log (user_id, session_day, session_kind, reps_planned,
          reps_done, completed, completed_at)
        values (?, 0, 'SHORT', 6, 6, true, ?)
        """, user, at);
  }

  private long insertCrew(String name, String code, UUID leader) {
    return jdbc.queryForObject(
        "insert into crew (name, join_code, leader_user_id) values (?, ?, ?) returning id",
        Long.class, name, code, leader);
  }

  private void insertMember(long crew, UUID user, OffsetDateTime joinedAt) {
    jdbc.update("insert into crew_member (crew_id, user_id, joined_at) values (?, ?, ?)", crew, user, joinedAt);
  }

  private long insertJoinRequest(long crew, UUID user, String status) {
    return jdbc.queryForObject(
        "insert into crew_join_request (crew_id, user_id, status) values (?, ?, ?) returning id",
        Long.class, crew, user, status);
  }

  private long insertFeedback(UUID user, String displayName) {
    return jdbc.queryForObject("""
        insert into feedback (user_id, user_display_name, type, title, content)
        values (?, ?, 'IDEA', '제목', '본문') returning id
        """, Long.class, user, displayName);
  }

  private void insertLegacyImportHistory(UUID owner) {
    jdbc.update("""
        insert into user_activity_history
          (actor_user_id, subject_user_id, action_type, target_type, target_id, metadata, occurred_at)
        values (?, ?, 'WORKOUT_IMPORTED', 'WORKOUT', '1',
          '{"externalApp":"com.example.fitness","distanceM":2000}'::jsonb, ?)
        """, owner, owner, T0);
  }

  private String status(long requestId) {
    return jdbc.queryForObject("select status from crew_join_request where id = ?", String.class, requestId);
  }

  private int count(String sql, Object... args) {
    return jdbc.queryForObject(sql, Integer.class, args);
  }
}
