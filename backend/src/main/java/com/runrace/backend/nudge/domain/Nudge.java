package com.runrace.backend.nudge.domain;

import com.runrace.backend.user.domain.AppUser;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import lombok.AccessLevel;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** 콕 찌르기(독려) 기록 — 같은 레이스 참가자끼리 보낸다. 일일 중복 방지에 사용한다. */
@Entity
@Table(name = "friend_nudge")
@Getter
@Builder
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor(access = AccessLevel.PRIVATE)
public class Nudge {
  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @ManyToOne(fetch = FetchType.LAZY)
  @JoinColumn(name = "sender_id", nullable = false)
  private AppUser sender;

  @ManyToOne(fetch = FetchType.LAZY)
  @JoinColumn(name = "receiver_id", nullable = false)
  private AppUser receiver;

  @Column(name = "message", nullable = false, length = 50)
  private String message;

  @Column(name = "sent_at", nullable = false)
  private OffsetDateTime sentAt;

  /**
   * 보낸 사람 현지 날짜(2026-12-09 이전 행은 KST 날짜) — (sender, receiver, sent_on) 유니크로 하루 1회를 보장한다.
   * 두 기준이 섞여 배포 직후 하루는 같은 상대에게 막힐 수 있고, 기기 시간대를 바꾸면 한 번 더 보낼 수 있다 —
   * 둘 다 영향이 작아 받아들였다(고정 시간대로 되돌리면 해외 사용자가 KST 자정에 다시 묶인다).
   */
  @Column(name = "sent_on", nullable = false)
  private LocalDate sentOn;
}
