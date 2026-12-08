package com.runrace.backend.challenge.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.challenge.domain.Challenge;
import com.runrace.backend.challenge.domain.ChallengeWorkout;
import com.runrace.backend.support.PostgresJpaTestContext;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.hibernate.Hibernate;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * 레이스 쪽 조회·잠금 쿼리를 실제 PostgreSQL에서 읽기 전용으로 실행한다 — 경품 이미지 키 수집,
 * 운동 링크 잠금 조회(투표·삭제 경로)와 그 뒤의 레이스 행 잠금 재조회.
 */
@EnabledIfEnvironmentVariable(named = "RUNRACE_IT_DB_URL", matches = ".+")
class ChallengeRepositoryPostgresTest {
  private static final OffsetDateTime START = OffsetDateTime.parse("2026-12-01T00:00:00Z");

  private static PostgresJpaTestContext db;
  private static ChallengeRepository challenges;
  private static ChallengeWorkoutRepository links;
  private static ChallengePrizeRepository prizes;
  private JdbcTemplate jdbc;

  @BeforeAll
  static void start() {
    db = PostgresJpaTestContext.shared();
    challenges = db.bean(ChallengeRepository.class);
    links = db.bean(ChallengeWorkoutRepository.class);
    prizes = db.bean(ChallengePrizeRepository.class);
  }

  @BeforeEach
  void clean() {
    db.truncate("challenge_prize", "challenge_workout", "challenge", "workout_session", "users");
    jdbc = db.jdbc();
  }

  /** 순위 순서로, 이미지 없는 경품은 빼고, 그 레이스 것만. */
  @Test
  void prizeImageKeysComeInRankOrderWithoutEmptyOnes() {
    UUID creator = insertUser();
    long race = insertChallenge(creator);
    long otherRace = insertChallenge(creator);
    insertPrize(race, 3, "prizes/3.png");
    insertPrize(race, 1, "prizes/1.png");
    insertPrize(race, 2, null);
    insertPrize(otherRace, 1, "prizes/other.png");

    assertEquals(List.of("prizes/1.png", "prizes/3.png"), prizes.findImageKeysByChallengeId(race));
    assertEquals(List.of(), prizes.findImageKeysByChallengeId(otherRace + 999));
  }

  /** 그 운동의 링크 행만 잠그고, 레이스 행은 잠그지도 읽어 오지도 않는다(LAZY 프록시로 남음). */
  @Test
  void workoutLinkLockTouchesOnlyThatWorkoutsLinks() {
    UUID runner = insertUser();
    long raceA = insertChallenge(runner);
    long raceB = insertChallenge(runner);
    long workout = insertWorkout(runner);
    long otherWorkout = insertWorkout(runner);
    long linkA = insertLink(raceA, workout, runner);
    long linkB = insertLink(raceB, workout, runner);
    long otherLink = insertLink(raceA, otherWorkout, runner);

    db.inTxVoid(s -> {
      List<ChallengeWorkout> locked = links.findAllByWorkoutSessionIdForUpdate(workout);

      assertEquals(List.of(linkA, linkB), locked.stream().map(ChallengeWorkout::getId).sorted().toList());
      assertTrue(db.isRowLockedElsewhere("challenge_workout", linkA));
      assertTrue(db.isRowLockedElsewhere("challenge_workout", linkB));
      assertFalse(db.isRowLockedElsewhere("challenge_workout", otherLink));
      assertFalse(db.isRowLockedElsewhere("challenge", raceA));
      assertTrue(locked.stream().noneMatch(l -> Hibernate.isInitialized(l.getChallenge())));
    });
    assertFalse(db.isRowLockedElsewhere("challenge_workout", linkA));
  }

  /**
   * 링크 잠금 뒤 레이스 행 잠금 재조회는 그 사이 다른 트랜잭션이 커밋한 종료를 본다 — 링크 조회가
   * 레이스를 영속성 컨텍스트에 올려 두지 않으므로 오래된 엔티티(isEnded=false)를 돌려받지 않는다.
   */
  @Test
  void raceLockAfterLinkLockSeesAnEndCommittedInBetween() {
    UUID runner = insertUser();
    long race = insertChallenge(runner);
    long workout = insertWorkout(runner);
    insertLink(race, workout, runner);

    db.inTxVoid(s -> {
      List<ChallengeWorkout> locked = links.findAllByWorkoutSessionIdForUpdate(workout);
      assertEquals(race, locked.get(0).getChallenge().getId()); // id는 프록시에서 바로 — 초기화 없음

      assertEquals(1, db.updateElsewhere("update challenge set is_ended = true where id = ?", race));

      Challenge fresh = challenges.findByIdForUpdate(race).orElseThrow();
      assertTrue(fresh.isEnded());
      assertTrue(db.isRowLockedElsewhere("challenge", race));
    });
    assertFalse(db.isRowLockedElsewhere("challenge", race));
  }

  private UUID insertUser() {
    UUID id = UUID.randomUUID();
    jdbc.update("insert into users (id, firebase_uid, created_at, row_version) values (?, ?, ?, 0)",
        id, "uid-" + id, START.minusDays(30));
    return id;
  }

  private long insertChallenge(UUID creator) {
    return jdbc.queryForObject("""
        insert into challenge (creator_user_id, start_at, end_at, title, goal_km, max_members)
        values (?, ?, ?, '레이스', 10, 10) returning id
        """, Long.class, creator, START, START.plusDays(7));
  }

  private long insertWorkout(UUID user) {
    return jdbc.queryForObject("""
        insert into workout_session (user_id, started_at, started_at_local, ended_at, duration_sec,
          distance_m, calories, avg_pace_sec_per_km, path_json, workout_type)
        values (?, ?, ?, ?, 3000, 10000, 650, 300, '[]'::jsonb, 'GPS')
        returning id
        """, Long.class, user, START.plusDays(1), START.plusDays(1).plusHours(9).toLocalDateTime(),
        START.plusDays(1).plusMinutes(50));
  }

  private long insertLink(long challengeId, long workoutId, UUID user) {
    return jdbc.queryForObject("""
        insert into challenge_workout (challenge_id, workout_session_id, user_id, applied_distance_m)
        values (?, ?, ?, 10000) returning id
        """, Long.class, challengeId, workoutId, user);
  }

  private void insertPrize(long challengeId, int rank, String imageKey) {
    jdbc.update("insert into challenge_prize (challenge_id, rank, name, image_key) values (?, ?, ?, ?)",
        challengeId, rank, "경품" + rank, imageKey);
  }
}
