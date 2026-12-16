package com.runrace.backend.workout.domain;

import com.runrace.backend.shoe.domain.Shoe;
import com.runrace.backend.user.domain.AppUser;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "workout_session")
@Getter
@Builder
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor(access = AccessLevel.PRIVATE)
public class WorkoutSession {
  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "user_id", nullable = false)
  private AppUser user;

  @Column(name = "client_workout_id")
  private UUID clientWorkoutId;

  @Column(name = "started_at", nullable = false)
  private OffsetDateTime startedAt;

  /**
   * 시작 시각의 기기 현지 벽시계(타임존 없음). 잔디·스트릭·달력 등 개인 날짜 집계의 기준 —
   * 뛴 그 순간·그 장소의 날짜를 박제해, 언어 설정·거주지·조회 시점 타임존과 무관하게 유지한다.
   */
  @Column(name = "started_at_local", nullable = false)
  private LocalDateTime startedAtLocal;

  /** Optional mission date for a legacy save without a usable device wall clock. */
  @Column(name = "mission_local_date", updatable = false)
  private LocalDate missionLocalDate;

  @Column(name = "ended_at", nullable = false)
  private OffsetDateTime endedAt;

  @Column(name = "duration_sec", nullable = false)
  private int durationSec;

  @Column(name = "distance_m", nullable = false)
  private int distanceM;

  @Column(name = "calories", nullable = false)
  private int calories;

  @Column(name = "avg_pace_sec_per_km")
  private Integer avgPaceSecPerKm;

  @JdbcTypeCode(SqlTypes.JSON)
  @Column(name = "path_json", nullable = false)
  private String pathJson;

  /** Null for pre-validation records and workouts from other save paths. */
  @Enumerated(EnumType.STRING)
  @Column(name = "gps_distance_check", length = 32)
  private GpsDistanceCheck gpsDistanceCheck;

  @Column(name = "created_at", nullable = false)
  private OffsetDateTime createdAt;

  @Builder.Default
  @Enumerated(EnumType.STRING)
  @Column(name = "workout_type", nullable = false)
  private WorkoutType workoutType = WorkoutType.GPS;

  @Column(name = "image_url")
  private String imageUrl;

  @Column(name = "memo", length = 500)
  private String memo;

  /**
   * 고스트 레이스 상대로 삼은 내 지난 운동 ID(원본이 지워져도 남도록 FK 없는 약한 참조).
   * 나중에 분석하려고 저장만 한다 — 어떤 API도 읽거나 내보내지 않는다(결과 화면은 클라이언트가 계산한 값을 보여 준다).
   * {@link #ghostResultJson}과 함께 채워지거나 함께 비어 있다(V56 체크 제약).
   */
  @Column(name = "ghost_workout_id")
  private Long ghostWorkoutId;

  /**
   * 고스트 레이스 결과 JSON(겹친 거리·내 기록·고스트 기록·차이). 저장 시점에 클라이언트가 계산해 보낸 값이다.
   * 나중에 분석하려고 저장만 한다 — 어떤 API도 읽거나 내보내지 않는다.
   */
  @JdbcTypeCode(SqlTypes.JSON)
  @Column(name = "ghost_result")
  private String ghostResultJson;

  /** 이 러닝을 신은 신발(귀속). 신발 삭제 시 FK가 null로 풀린다. */
  @ManyToOne(fetch = FetchType.LAZY)
  @JoinColumn(name = "shoe_id")
  private Shoe shoe;

  /** 외부 건강 허브에서 가져온 기록의 출처. 앱에서 직접 기록했으면 null. */
  @Enumerated(EnumType.STRING)
  @Column(name = "external_source", length = 20)
  private ExternalSource externalSource;

  /** 외부 기록을 만든 앱 패키지(예: 삼성 헬스). 탈퇴 익명화 시 null. */
  @Column(name = "external_app", length = 255)
  private String externalApp;

  /** 외부 허브의 기록 ID — 같은 기록을 두 번 가져오지 못하게 하는 키. 탈퇴 익명화 시 null. */
  @Column(name = "external_id", length = 255)
  private String externalId;

  /** 가져온 서버 시각. 앱에서 직접 기록했으면 null. */
  @Column(name = "imported_at")
  private OffsetDateTime importedAt;

  public void updateMemo(String memo) {
    this.memo = memo;
  }

  /** 운동 사진을 설정·교체·삭제(null이면 삭제)한다. */
  public void updateImage(String imageUrl) {
    this.imageUrl = imageUrl;
  }

  /** 러닝의 신발 귀속을 설정·해제한다(null이면 해제). */
  public void assignShoe(Shoe shoe) {
    this.shoe = shoe;
  }

  /**
   * 탈퇴 익명화 — GPS 경로·이미지(개인 위치정보)와 외부 기록 식별자 제거. 거리·시간 등 집계는 자산으로 보존한다.
   * path_json은 NOT NULL이라 null 대신 빈 배열로 비운다.
   */
  public void scrubPersonalData() {
    this.pathJson = "[]";
    this.imageUrl = null;
    // 외부 기록 식별자는 다른 서비스의 계정·기기와 이어질 수 있는 값이라 함께 지운다.
    // 출처 구분(external_source)과 가져온 시각은 집계 자산으로 남긴다.
    this.externalApp = null;
    this.externalId = null;
  }
}
