package com.runrace.backend.user.repository;

import com.runrace.backend.common.ApiException;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.workout.domain.DirectRunning;
import jakarta.persistence.LockModeType;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

public interface AppUserRepository
    extends JpaRepository<AppUser, UUID>, AppUserRepositoryCustom {

  @Query("select u from AppUser u where u.withdrawnAt is null order by u.createdAt desc")
  List<AppUser> findRecentActiveUsers(Pageable pageable);

  /** 사용자 IANA 시간대(기기에서 동기화한 값) — 사용자 현지 날짜·주 경계를 정할 때 쓴다. */
  @Query("select u.timeZone from AppUser u where u.id = :id")
  Optional<String> findTimeZoneById(@Param("id") UUID id);

  /** 같은 사용자의 쓰기를 직렬화하고, 인증 후 탈퇴가 먼저 커밋된 요청을 차단한다. */
  @Lock(LockModeType.PESSIMISTIC_WRITE)
  @Query("select u from AppUser u where u.id = :id and u.withdrawnAt is null")
  Optional<AppUser> findActiveByIdForUpdate(@Param("id") UUID id);

  /** 로그인 프로필 갱신과 탈퇴 익명화가 같은 행을 동시에 저장하지 않도록 직렬화한다. */
  @Lock(LockModeType.PESSIMISTIC_WRITE)
  @Query("select u from AppUser u where u.firebaseUid = :firebaseUid")
  Optional<AppUser> findByFirebaseUidForUpdate(@Param("firebaseUid") String firebaseUid);

  /**
   * 같은 이메일의 활성 계정, 가입 순(동시각이면 id 순). 로그인 시 "같은 이메일의 다른 방식 계정"
   * 안내에 쓴다(UserProvisioningService) — 계정을 합치는 데 쓰지 않는다.
   *
   * <p>users.email은 유니크가 아니다. 미인증 이메일 가입이나 "새 계정으로 시작"으로 같은 이메일
   * 행이 여럿일 수 있다(V81 idx_users_email은 비고유 인덱스).
   */
  @Query("""
      select u from AppUser u
      where u.email = :email and u.withdrawnAt is null
      order by u.createdAt asc, u.id asc
      """)
  List<AppUser> findActiveByEmailOldestFirst(@Param("email") String email, Pageable pageable);

  /** 자체 JWT의 주체가 현재도 같은 활성 계정인지 중앙 인증 필터에서 확인한다. */
  boolean existsByIdAndFirebaseUidAndWithdrawnAtIsNull(UUID id, String firebaseUid);

  /** 닉네임 중복 체크 — 탈퇴(익명화) 계정은 제외해 원래 닉네임 재사용을 허용한다. */
  boolean existsByNicknameAndWithdrawnAtIsNull(String nickname);

  /** 닉네임으로 활성 회원 조회(라이벌 검색 등) — 탈퇴 계정은 검색에 잡히지 않는다. */
  Optional<AppUser> findByNicknameAndWithdrawnAtIsNull(String nickname);

  /**
   * 최근 가입했으며 유효 GPS 러닝을 아직 저장하지 않은 사용자와 IANA 시간대 목록.
   * 정확한 현지 가입 경과일 판정은 스케줄러에서 수행한다.
   */
  @Query(value = """
      select u.id as "userId", u.created_at as "createdAt", u.time_zone as "timeZone"
      from users u
      where u.created_at >= :createdAfter
        and u.withdrawn_at is null
        and not exists (select 1 from workout_session w where w.user_id = u.id and
      """ + DirectRunning.QUALIFYING_SQL + """
      )
      """, nativeQuery = true)
  List<InactiveSignupCandidate> findInactiveSignups(
      @Param("createdAfter") OffsetDateTime createdAfter);

  interface InactiveSignupCandidate {
    UUID getUserId();
    OffsetDateTime getCreatedAt();
    String getTimeZone();
  }

  /** 여러 사용자의 저장 시간대(users.time_zone) — 알림 일일 한도의 "오늘" 경계 계산용. */
  @Query("select u.id as userId, u.timeZone as timeZone from AppUser u where u.id in :ids")
  List<UserTimeZoneRow> findTimeZonesByIds(@Param("ids") java.util.Collection<UUID> ids);

  interface UserTimeZoneRow {
    UUID getUserId();
    String getTimeZone();
  }

  /** id로 사용자를 조회하되 없으면 404로 변환한다. {@code findById(...).orElseThrow()} 중복 제거용. */
  default AppUser getRequired(UUID id) {
    return findById(id).orElseThrow(() -> ApiException.notFound("user_not_found"));
  }

  /** 인증 뒤 탈퇴가 먼저 커밋됐다면 변경을 진행하지 않도록 활성 행만 잠근다. */
  default AppUser getRequiredActiveForUpdate(UUID id) {
    return findActiveByIdForUpdate(id)
        .orElseThrow(() -> ApiException.notFound("user_not_found"));
  }

  /**
   * 한 번도 초기화되지 않은 계정에서만 첫 토큰 등록으로 푸시 수신을 켠다.
   * 조건과 갱신은 한 SQL에서 실행해 명시적인 설정 변경을 덮어쓰지 않는다.
   */
  @Modifying
  @Transactional
  @Query("""
      update AppUser u
      set u.pushEnabled = true, u.pushPreferenceInitialized = true, u.version = u.version + 1
      where u.id = :id and u.withdrawnAt is null and u.pushPreferenceInitialized = false
      """)
  void initializePushPreference(@Param("id") UUID id);
}
