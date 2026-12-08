package com.runrace.backend.crew.domain;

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
import java.time.OffsetDateTime;
import lombok.AccessLevel;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

/**
 * 크루 대항전 — challenger가 도전장 작성 시 시작/종료일시를 직접 설정한다(레이스 등록과 동일).
 * 목표 없이 항상 기간 내 무제한 — 로스터 합산 거리가 더 큰 쪽이 승리한다.
 * opponent는 시작 전까지만 수락할 수 있고, 수락은 상태 전이만 한다(기간은 이미 확정돼 있음).
 * 종료 확정(승자 기록)은 조회 시점에 lazy로 수행한다.
 */
@Entity
@Table(name = "crew_match")
@Getter
@Builder
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor(access = AccessLevel.PRIVATE)
public class CrewMatch {

  public enum Status { PENDING, ACCEPTED, DECLINED }

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "challenger_crew_id", nullable = false)
  private Crew challengerCrew;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "opponent_crew_id", nullable = false)
  private Crew opponentCrew;

  @Builder.Default
  @Enumerated(EnumType.STRING)
  @Column(name = "status", nullable = false, length = 10)
  private Status status = Status.PENDING;

  /** 양 크루 출전 인원(동수 강제) — 도전자가 정하고 상대가 따른다. */
  @Column(name = "roster_size", nullable = false)
  private int rosterSize;

  /** 도전장 작성 시 확정(레이스 등록과 동일 — 상대 수락 여부와 무관하게 고정). */
  @Column(name = "start_at")
  private OffsetDateTime startAt;

  @Column(name = "end_at")
  private OffsetDateTime endAt;

  @Builder.Default
  @Column(name = "is_ended", nullable = false)
  private boolean isEnded = false;

  /** 종료 확정 시 승자 크루 id. 무승부·미확정이면 null. */
  @Column(name = "winner_crew_id")
  private Long winnerCrewId;

  /** 종료 확정 시점의 도전 크루 합산 거리(m). 미확정·구 데이터면 null(실시간 집계 폴백). */
  @Column(name = "challenger_distance_m")
  private Long challengerDistanceM;

  /** 종료 확정 시점의 상대 크루 합산 거리(m). 미확정·구 데이터면 null(실시간 집계 폴백). */
  @Column(name = "opponent_distance_m")
  private Long opponentDistanceM;

  @Column(name = "created_at", nullable = false)
  private OffsetDateTime createdAt;

  // ── 도메인 메서드 ──────────────────────────────────────────────

  /** 수락 — 기간은 도전장 작성 시 이미 확정돼 있으므로 상태만 전이한다. */
  public void accept() {
    this.status = Status.ACCEPTED;
  }

  public void decline() {
    this.status = Status.DECLINED;
  }

  /**
   * 종료 확정 — 승자와 함께 <b>양측 최종 거리도 스냅샷으로 고정</b>한다(무승부면 승자 null).
   * 점수를 박아두지 않으면 종료 후 운동 삭제·늦은 저장으로 표시 점수만 움직여
   * 고정된 승자와 모순되는 화면이 나온다. 이미 확정됐으면 무시(멱등).
   */
  public void finish(Long winnerCrewId, long challengerDistanceM, long opponentDistanceM) {
    if (!this.isEnded) {
      this.isEnded = true;
      this.winnerCrewId = winnerCrewId;
      this.challengerDistanceM = challengerDistanceM;
      this.opponentDistanceM = opponentDistanceM;
    }
  }

  /**
   * PENDING 도전장이 아직 살아있는가 — 시작일시 전까지만 수락할 수 있다
   * (레이스의 "시작 전까지만 참가 가능" 원칙과 동일). start_at이 없는 행(레거시)은 만료로 본다.
   */
  public boolean isAlivePending(OffsetDateTime now) {
    return status == Status.PENDING && startAt != null && now.isBefore(startAt);
  }

  public boolean involves(Long crewId) {
    return challengerCrew.getId().equals(crewId) || opponentCrew.getId().equals(crewId);
  }
}
