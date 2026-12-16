package com.runrace.backend.workout.repository;

import com.runrace.backend.common.ApiException;
import com.runrace.backend.workout.domain.WorkoutSession;
import com.runrace.backend.workout.domain.DirectRunning;
import com.runrace.backend.workout.domain.WorkoutType;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface WorkoutSessionRepository extends JpaRepository<WorkoutSession, Long>, WorkoutSessionRepositoryCustom {

  /**
   * 최근 운동 기록(운영자 제외). display_name이 null인 행도 포함해야 한다 —
   * 탈퇴 익명화가 null로 만드는데 {@code NULL NOT IN (...)}은 true가 아니라 NULL이라
   * 탈퇴 사용자의 기록이 대시보드에서 소급 소멸했다.
   */
  @Query("select w.id as id, w.user.displayName as displayName, w.distanceM as distanceM, "
      + "w.durationSec as durationSec, w.startedAt as startedAt, w.endedAt as endedAt, "
      + "w.createdAt as createdAt, w.imageUrl as imageUrl, w.memo as memo "
      + "from WorkoutSession w "
      + "where (w.user.displayName is null or w.user.displayName not in :excludedNames) "
      + "and w.workoutType <> :excludedType "
      + "order by w.createdAt desc")
  List<AdminWorkoutView> findRecentForAdmin(
      @Param("excludedNames") List<String> excludedNames,
      /** 운영 화면에서 뺄 운동 유형 — Health Connect에서 가져온 운동(IMPORTED). */
      @Param("excludedType") com.runrace.backend.workout.domain.WorkoutType excludedType,
      org.springframework.data.domain.Pageable pageable);

  interface AdminWorkoutView {
    Long getId();
    String getDisplayName();
    int getDistanceM();
    int getDurationSec();
    OffsetDateTime getStartedAt();
    OffsetDateTime getEndedAt();
    OffsetDateTime getCreatedAt();
    String getImageUrl();
    String getMemo();
  }
  Optional<WorkoutSession> findByIdAndUserId(Long id, UUID userId);

  /** {@link #findByIdAndUserId} + 없으면 404 — AppUserRepository.getRequired 관용구를 따른다. */
  default WorkoutSession getRequiredForUser(Long id, UUID userId) {
    return findByIdAndUserId(id, userId)
        .orElseThrow(() -> ApiException.notFound("workout_not_found"));
  }

  interface NsmWorkoutSource {
    Instant getEndedAt();
    int getDurationSec();
  }

  @Query(value = """
      select ended_at as "endedAt", duration_sec as "durationSec"
      from workout_session
      where id = :id and user_id = :userId and workout_type = 'GPS'
      union all
      select ended_at, duration_sec
      from workout_nsm_replacement
      where original_workout_id = :id and user_id = :userId
      """, nativeQuery = true)
  Optional<NsmWorkoutSource> findNsmWorkoutSource(@Param("id") long id, @Param("userId") UUID userId);

  @Modifying(flushAutomatically = true)
  @Query(value = """
      insert into workout_nsm_replacement
        (original_workout_id, replacement_workout_id, user_id, ended_at, duration_sec)
      select id, :replacementId, user_id, ended_at, duration_sec
      from workout_session workout
      where id = :id and user_id = :userId and workout_type = 'GPS'
        and not exists (select 1 from nsm_session_log log where log.workout_id = workout.id)
      """, nativeQuery = true)
  void preserveNsmWorkoutSource(
      @Param("userId") UUID userId, @Param("id") long id, @Param("replacementId") long replacementId);

  @Modifying(flushAutomatically = true)
  @Query(value = """
      update workout_nsm_replacement
      set replacement_workout_id = :replacementId
      where replacement_workout_id = :id and user_id = :userId
      """, nativeQuery = true)
  void moveNsmWorkoutSources(
      @Param("userId") UUID userId, @Param("id") long id, @Param("replacementId") long replacementId);

  Optional<WorkoutSession> findByUserIdAndClientWorkoutId(UUID userId, UUID clientWorkoutId);

  /**
   * 외부 허브에서 이미 가져온 기록 중 외부 ID가 {@code externalIds}에 드는 것 — 가져오기 요청 한 번의
   * 중복 확인을 항목마다가 아니라 한 번에 한다. (사용자, 외부 앱, 외부 ID)는 부분 유니크 인덱스로
   * 하나뿐이고, 외부 앱까지 맞는지는 호출자가 본다.
   */
  @Query(value = """
      select w.id, w.external_app as "externalApp", w.external_id as "externalId",
        coalesce(w.external_source = 'HEALTH_CONNECT' and w.workout_type = 'IMPORTED'
         and w.imported_route_json is null and w.path_json = '[]'::jsonb, false) as "needsRoute"
      from workout_session w where w.user_id = :userId and w.external_id in (:externalIds)
      """, nativeQuery = true)
  List<ExternalKeyView> findExternalKeys(
      @Param("userId") UUID userId,
      @Param("externalIds") Collection<String> externalIds);

  @Modifying(flushAutomatically = true)
  @Query(value = """
      update workout_session set imported_route_json = cast(:route as jsonb)
      where user_id = :user and id = :id and external_source = 'HEALTH_CONNECT'
        and workout_type = 'IMPORTED' and imported_route_json is null and path_json = '[]'::jsonb
      """, nativeQuery = true)
  int addImportedRoute(@Param("user") UUID user, @Param("id") long id, @Param("route") String route);

  /** {@link #findExternalKeys} 결과 투영. */
  interface ExternalKeyView {
    Long getId();
    String getExternalApp();
    String getExternalId();
    boolean getNeedsRoute();
  }

  /**
   * 가져오기 충돌 판정 후보 — [from, to)와 시간이 닿는 사용자의 운동(경로 JSON 제외).
   * 호출자가 허용 오차만큼 넓힌 구간을 넘기고, 실제 판정은 {@code ImportDuplicateRules}가 한다.
   * {@code startedFrom}은 인덱스 범위를 좁히는 하한이다 — 운동 길이에 상한이 있으므로
   * {@code from - 최대 운동 시간}보다 먼저 시작한 운동은 [from, to)에 닿을 수 없다.
   */
  @Query("select w.id as id, w.startedAt as startedAt, w.endedAt as endedAt, "
      + "w.distanceM as distanceM, w.workoutType as workoutType "
      + "from WorkoutSession w where w.user.id = :userId "
      + "and w.startedAt >= :startedFrom and w.startedAt < :to and w.endedAt > :from "
      + "order by w.startedAt asc")
  List<OverlapCandidateView> findOverlapCandidates(
      @Param("userId") UUID userId,
      @Param("startedFrom") OffsetDateTime startedFrom,
      @Param("from") OffsetDateTime from,
      @Param("to") OffsetDateTime to);

  /** {@link #findOverlapCandidates} 결과 투영. */
  interface OverlapCandidateView {
    Long getId();
    OffsetDateTime getStartedAt();
    OffsetDateTime getEndedAt();
    int getDistanceM();
    WorkoutType getWorkoutType();
  }

  /** 확정 저장된 클라이언트 런인지 — 지각 라이브 핑 차단용. */
  boolean existsByUserIdAndClientWorkoutId(UUID userId, UUID clientWorkoutId);

  /** 이 URL을 아직 참조 중인 운동 기록이 있는지 — 이미지 삭제 전 소유권 없는 URL 재사용 방어용. */
  boolean existsByImageUrl(String imageUrl);

  /** 상세 응답용 — 신발(LAZY)을 함께 로드해 트랜잭션 밖에서도 귀속 신발을 노출한다. */
  @Query("select w from WorkoutSession w left join fetch w.shoe where w.id = :id and w.user.id = :userId")
  Optional<WorkoutSession> findDetailByIdAndUserId(@Param("id") Long id, @Param("userId") UUID userId);

  /** 탈퇴 익명화용 — 사용자 전체 운동 세션(엔티티) 조회. GPS·이미지 제거 + S3 정리에 사용. */
  List<WorkoutSession> findAllByUserId(UUID userId);

  /**
   * 기록 목록용 닫힌 프로젝션 — 대용량 {@code path_json}(GPS 트랙)을 제외한 스칼라 컬럼만 SELECT한다.
   * Spring Data가 프로젝션 게터에 대응하는 컬럼만 조회하므로 DB I/O·네트워크 전송·힙 사용을 줄인다.
   */
  List<WorkoutListView>
      findListByUserIdAndStartedAtLocalGreaterThanEqualAndStartedAtLocalLessThanOrderByStartedAtLocalDesc(
          UUID userId, LocalDateTime from, LocalDateTime to);


  /** 기록 목록 응답에 필요한 필드만 노출하는 닫힌 프로젝션(path_json 미포함). */
  interface WorkoutListView {
    Long getId();
    OffsetDateTime getStartedAt();
    LocalDateTime getStartedAtLocal();
    OffsetDateTime getEndedAt();
    int getDurationSec();
    int getDistanceM();
    int getCalories();
    Integer getAvgPaceSecPerKm();
    WorkoutType getWorkoutType();
  }

  /**
   * 사용자 운동 요약 집계 — 전체 기록을 메모리로 로드하지 않고 DB에서 한 번에 계산한다.
   * 운동일 수는 기기 현지 날짜(started_at_local) 기준으로 distinct 카운트한다.
   */
  @Query(value = """
      select
        coalesce(sum(distance_m), 0)   as "totalDistanceM",
        coalesce(sum(duration_sec), 0) as "totalDurationSec",
        coalesce(sum(calories), 0)     as "totalCalories",
        count(*)                       as "workoutCount",
        count(distinct started_at_local::date) as "workoutDayCount"
      from workout_session
      where user_id = :userId
      """, nativeQuery = true)
  WorkoutSummaryAggregate aggregateForUser(@Param("userId") UUID userId);

  @Query(value = """
      select w.id from workout_session w where w.user_id = :userId and
      """ + DirectRunning.QUALIFYING_SQL + """
      order by w.created_at, w.id limit 1
      """, nativeQuery = true)
  Optional<Long> findFirstQualifyingGpsId(@Param("userId") UUID userId);

  /** {@link #aggregateForUser} 결과 투영. */
  interface WorkoutSummaryAggregate {
    long getTotalDistanceM();
    long getTotalDurationSec();
    long getTotalCalories();
    long getWorkoutCount();
    long getWorkoutDayCount();
  }

  /**
   * 재참여 푸시 후보 — 마지막 운동일(기기 현지 날짜)이 {@code minDate} 이후인 사용자별
   * (마지막 운동일, 그 날에서 거슬러 올라간 현재 연속 운동일 수)를 반환한다.
   * 별도 상태 저장 없이 "마지막 운동일로부터 N일째"로 발송 주기를 자연 제한하기 위한 입력.
   */
  @Query(value = """
      with dated as (
        select user_id, started_at_local::date as d
        from workout_session
        group by user_id, started_at_local::date
      ),
      grp as (
        select user_id, d,
               d - (row_number() over (partition by user_id order by d))::int as g
        from dated
      ),
      last_per_user as (
        select user_id, max(d) as last_d from dated group by user_id
      )
      select l.user_id as "userId",
             l.last_d   as "lastDate",
             u.time_zone as "timeZone",
             (select count(*) from grp g
                where g.user_id = l.user_id
                  and g.g = (select g2.g from grp g2
                              where g2.user_id = l.user_id and g2.d = l.last_d)
             )::int as "currentStreak"
      from last_per_user l
      join users u on u.id = l.user_id
      where l.last_d >= :minDate
      """, nativeQuery = true)
  List<ReengageCandidate> findReengageCandidates(@Param("minDate") LocalDate minDate);

  /** {@link #findReengageCandidates} 결과 투영. */
  interface ReengageCandidate {
    UUID getUserId();
    LocalDate getLastDate();
    int getCurrentStreak();
    String getTimeZone();
  }

  /**
   * 휴식 복귀 푸시 후보 — 마지막 운동일(기기 현지 날짜)이 {@code minDate} 이후인 사용자별 (마지막 운동일)만 반환한다.
   * 연속일 계산이 불필요한 경로용 경량 쿼리(상관 서브쿼리 없음).
   */
  @Query(value = """
      select w.user_id as "userId",
             max(w.started_at_local::date) as "lastDate",
             u.time_zone as "timeZone"
      from workout_session w
      join users u on u.id = w.user_id
      group by w.user_id, u.time_zone
      having max(w.started_at_local::date) >= :minDate
      """, nativeQuery = true)
  List<UserLastWorkoutDate> findActiveUserLastDates(@Param("minDate") LocalDate minDate);

  /** {@link #findActiveUserLastDates} 결과 투영. */
  interface UserLastWorkoutDate {
    UUID getUserId();
    LocalDate getLastDate();
    String getTimeZone();
  }

  /**
   * 사용자 전체 기간 최장 연속 운동일 수 — 기기 현지 날짜(started_at_local) 기준.
   * 날짜 차이가 1일씩 이어지는 최대 구간 길이를 반환한다.
   */
  @Query(value = """
      with dated as (
        select distinct started_at_local::date as d
        from workout_session where user_id = :userId
      ),
      grouped as (
        select d - (row_number() over (order by d))::integer as grp from dated
      )
      select coalesce(max(cnt), 0)
      from (select count(*) cnt from grouped group by grp) s
      """, nativeQuery = true)
  int maxStreakDaysForUser(@Param("userId") UUID userId);

  /**
   * 성과 판정용 — [from, ∞) 구간에서 이 운동(excludeId 제외)보다 거리가 크거나 같은 다른 운동 수.
   * 0이면 그 구간의 최장 거리다(역대/올해/30일/이번 주는 from만 바꿔 재사용). from에 아주 과거를
   * 넘기면 역대 기준이 된다.
   */
  @Query("select count(w) from WorkoutSession w where w.user.id = :userId "
      + "and w.id <> :excludeId and w.distanceM >= :distanceM and w.startedAtLocal >= :from")
  long countRunsAtLeastDistanceSince(
      @Param("userId") UUID userId,
      @Param("excludeId") Long excludeId,
      @Param("distanceM") int distanceM,
      @Param("from") LocalDateTime from);

  /** 특정 현지 시점 이후 운동 수(오늘 몇 회째·이번 주 몇 회째 판정용). */
  long countByUserIdAndStartedAtLocalGreaterThanEqual(UUID userId, LocalDateTime from);

  /** 크루 대항전 채점 — GPS 러닝만 [from, to) 합산(실내런 소급 입력 조작 방지). */
  @Query("select w.user.id as userId, sum(w.distanceM) as distanceM, count(w) as runs "
      + "from WorkoutSession w where w.user.id in :userIds "
      + "and w.startedAt >= :from and w.startedAt < :to and w.workoutType = :workoutType "
      + "group by w.user.id")
  List<UserDistanceAgg> aggregateDistanceBetweenByType(
      @Param("userIds") List<UUID> userIds,
      @Param("from") OffsetDateTime from,
      @Param("to") OffsetDateTime to,
      @Param("workoutType") WorkoutType workoutType);

  /** {@link #aggregateDistanceBetweenByType} 결과 투영. */
  interface UserDistanceAgg {
    UUID getUserId();
    long getDistanceM();
    long getRuns();
  }

  /** 특정 신발의 누적 거리(m) — 교체 알림 임계 판정 + 신발장 표시용. */
  @Query("select coalesce(sum(w.distanceM), 0) from WorkoutSession w where w.shoe.id = :shoeId")
  long sumDistanceByShoeId(@Param("shoeId") Long shoeId);

  /** 사용자의 신발별 누적 거리 — 신발장 목록 1회 조회용. */
  @Query("select w.shoe.id as shoeId, coalesce(sum(w.distanceM), 0) as totalDistanceM "
      + "from WorkoutSession w where w.user.id = :userId and w.shoe.id is not null "
      + "group by w.shoe.id")
  List<ShoeMileageView> sumDistanceByShoeForUser(@Param("userId") UUID userId);

  /** {@link #sumDistanceByShoeForUser} 결과 투영. */
  interface ShoeMileageView {
    Long getShoeId();
    long getTotalDistanceM();
  }
}
