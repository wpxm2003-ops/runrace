package com.runrace.backend.challenge.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.runrace.backend.challenge.domain.Challenge;
import com.runrace.backend.challenge.domain.ChallengeWorkout;
import com.runrace.backend.challenge.dto.ChallengeWorkoutListItem;
import com.runrace.backend.challenge.service.ChallengeQueryService;
import com.runrace.backend.common.ApiException;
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
 * 운동 링크 잠금 조회(투표·삭제 경로)와 그 뒤의 레이스 행 잠금 재조회, 공개 반영 운동 목록.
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
    db.truncate("challenge_prize", "challenge_workout", "challenge_member", "challenge", "workout_session", "users");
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

  /**
   * 공개 반영 운동 목록은 SQL에서 가져온 기록(IMPORTED)을 뺀다 — 승인된 GPS·실내런만, 시작 시각 내림차순.
   * 승인 대기 링크와 다른 레이스의 링크도 나오지 않는다.
   */
  @Test
  void approvedWorkoutListExcludesImportedRecordsInSql() {
    UUID runner = insertUser();
    long race = insertChallenge(runner);
    long otherRace = insertChallenge(runner);
    long gps = insertWorkout(runner, "GPS", START.plusDays(1));
    long indoor = insertWorkout(runner, "INDOOR", START.plusDays(2));
    long imported = insertWorkout(runner, "IMPORTED", START.plusDays(3));
    long pending = insertWorkout(runner, "GPS", START.plusDays(4));
    insertLink(race, gps, runner);
    insertLink(race, indoor, runner);
    insertLink(race, imported, runner);
    long pendingLink = insertLink(race, pending, runner);
    jdbc.update("update challenge_workout set approval_status = 'PENDING' where id = ?", pendingLink);
    insertLink(otherRace, insertWorkout(runner, "GPS", START.plusDays(5)), runner);

    List<ChallengeWorkoutListItem> items =
        db.inTx(s -> links.findApprovedNonImportedWorkoutListItems(race));

    assertEquals(List.of("INDOOR", "GPS"),
        items.stream().map(ChallengeWorkoutListItem::workoutType).toList());
    assertEquals(List.of(runner, runner), items.stream().map(ChallengeWorkoutListItem::userId).toList());
  }

  @Test
  void publicWorkoutCursorBreaksTiesAndSurvivesInsertionAndDeletion() {
    UUID runner = insertUser();
    long race = insertChallenge(runner);
    long otherRace = insertChallenge(runner);
    var query = new ChallengeQueryService(challenges, null, null, links, null, null, null);
    OffsetDateTime tied = START.plusDays(2).plusNanos(123_456_000);
    for (int distance = 1; distance <= 7; distance++) {
      long workout = insertWorkout(runner, "GPS", tied);
      jdbc.update("update workout_session set distance_m = ? where id = ?", distance, workout);
      insertLink(race, workout, runner);
    }
    long imported = insertWorkout(runner, "IMPORTED", tied.plusSeconds(5));
    insertLink(race, imported, runner);
    long pending = insertLink(race, insertWorkout(runner, "GPS", tied.plusSeconds(6)), runner);
    jdbc.update("update challenge_workout set approval_status = 'PENDING' where id = ?", pending);
    insertLink(otherRace, insertWorkout(runner, "GPS", tied.plusSeconds(7)), runner);

    var first = db.inTx(s -> query.listWorkoutPage(race, 5, null));
    assertEquals(List.of(7, 6, 5, 4, 3), distances(first.items()));
    assertNotNull(first.nextCursor());

    jdbc.update("delete from challenge_workout where workout_session_id in "
        + "(select id from workout_session where distance_m = 3)");
    insertLink(race, insertWorkout(runner, "GPS", tied.plusNanos(1_000)), runner);

    var next = db.inTx(s -> query.listWorkoutPage(race, 5, first.nextCursor()));
    assertEquals(List.of(2, 1), distances(next.items()));
    assertNull(next.nextCursor());
    assertEquals(List.of(10_000, 7, 6, 5, 4, 2, 1),
        distances(db.inTx(s -> query.listWorkouts(race))));
    assertEquals("invalid_workout_cursor", assertThrows(ApiException.class,
        () -> db.inTx(s -> query.listWorkoutPage(otherRace, 5, first.nextCursor()))).code());
  }

  private static List<Integer> distances(List<ChallengeWorkoutListItem> items) {
    return items.stream().map(ChallengeWorkoutListItem::distanceM).toList();
  }

  /** 온램프 보충 판정 — 같은 언어·시작 전·정원 여유가 있는 공개 레이스만 "모집 중"이다. */
  @Test
  void openPublicRaceCountsOnlyJoinableRacesOfThatLanguage() {
    OffsetDateTime now = START.minusDays(1);
    UUID creator = insertUser();
    long full = insertRace(creator, "en", 1);
    jdbc.update("insert into challenge_member (challenge_id, user_id) values (?, ?)", full, creator);

    assertFalse(challenges.existsOpenPublicRace(now, "en"), "정원이 찬 레이스는 모집 중이 아니다");

    insertRace(creator, "ko", 10);
    assertFalse(challenges.existsOpenPublicRace(now, "en"), "다른 언어 레이스는 세지 않는다");
    assertTrue(challenges.existsOpenPublicRace(now, "ko"));

    long open = insertRace(creator, "en", 2);
    jdbc.update("insert into challenge_member (challenge_id, user_id) values (?, ?)", open, creator);
    assertTrue(challenges.existsOpenPublicRace(now, "en"));
  }

  /** 스페인어·일본어·중국어 목록에는 영어 레이스도 함께, 한국어·영어 목록은 그 언어만. */
  @Test
  void publicListAddsEnglishRacesOnlyForSmallerLanguages() {
    OffsetDateTime now = START.minusDays(1);
    UUID creator = insertUser();
    long ko = insertRace(creator, "ko", 10);
    long en = insertRace(creator, "en", 10);
    long ja = insertRace(creator, "ja", 10);
    var page = org.springframework.data.domain.PageRequest.of(0, 20);

    assertEquals(List.of(ja, en).stream().sorted().toList(),
        ids(challenges.findPublicPage("ja", "active", now, page).getContent()));
    assertEquals(List.of(ko), ids(challenges.findPublicPage("ko", "active", now, page).getContent()));
    assertEquals(List.of(en), ids(challenges.findPublicPage("en", "active", now, page).getContent()));
  }

  private static List<Long> ids(List<Challenge> rows) {
    return rows.stream().map(Challenge::getId).sorted().toList();
  }

  private long insertRace(UUID creator, String lang, int maxMembers) {
    return jdbc.queryForObject("""
        insert into challenge (creator_user_id, start_at, end_at, title, goal_km, max_members, lang_cd)
        values (?, ?, ?, '레이스', 10, ?, ?) returning id
        """, Long.class, creator, START, START.plusDays(7), maxMembers, lang);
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
    return insertWorkout(user, "GPS", START.plusDays(1));
  }

  /** IMPORTED는 출처 구분·가져온 시각이 함께 있어야 한다(V80 체크 제약). */
  private long insertWorkout(UUID user, String type, OffsetDateTime startedAt) {
    boolean imported = "IMPORTED".equals(type);
    return jdbc.queryForObject("""
        insert into workout_session (user_id, started_at, started_at_local, ended_at, duration_sec,
          distance_m, calories, avg_pace_sec_per_km, path_json, workout_type,
          external_source, imported_at)
        values (?, ?, ?, ?, 3000, 10000, 650, 300, '[]'::jsonb, ?, ?, ?)
        returning id
        """, Long.class, user, startedAt, startedAt.plusHours(9).toLocalDateTime(),
        startedAt.plusMinutes(50), type,
        imported ? "HEALTH_CONNECT" : null, imported ? startedAt.plusDays(1) : null);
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
