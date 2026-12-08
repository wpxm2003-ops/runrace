package com.runrace.backend.challenge.service;

import com.runrace.backend.challenge.domain.Challenge;
import com.runrace.backend.challenge.repository.ChallengeMemberRepository;
import com.runrace.backend.challenge.repository.ChallengePrizeRepository;
import com.runrace.backend.challenge.repository.ChallengeRepository;
import com.runrace.backend.event.ChallengeEvents;
import com.runrace.backend.event.ChallengeEvents.ChallengeEndedNoParticipantsEvent;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 혼자 남은 레이스 정리와 기간 만료 확정을 전담한다. */
@Service
@RequiredArgsConstructor
public class ChallengeLifecycleService {
  private final ChallengeRepository challengeRepository;
  private final ChallengeMemberRepository challengeMemberRepository;
  private final ChallengePrizeRepository challengePrizeRepository;
  private final ApplicationEventPublisher eventPublisher;
  private final RaceFinalizationService raceFinalization;

  /**
   * 시작했는데 겨룰 상대가 없는 레이스(참가자 1명 이하)를 지운다. 지웠으면 true.
   *
   * <p>페이서가 붙은 레이스는 지우지 않는다 — 페이서는 "친구가 없어도 혼자 대결할 수 있는 가상
   * 러너"라, 사람 1명과 페이서의 레이스가 이 기능의 본래 쓰임이다. 참가자 행이 없는 페이서는
   * 아래 인원수에 잡히지 않으므로 인원수보다 먼저 본다. 그런 레이스는 다른 레이스처럼 기간 만료나
   * 완주로 끝나고, 사람 참가자는 최종 순위를 받는다(우승자는 {@link RaceFinalizationService#resolveWinner}).
   */
  public boolean deleteIfSolo(Challenge challenge, OffsetDateTime now) {
    if (challenge.isEnded() || !ChallengeService.hasStarted(challenge, now)) return false;
    if (challenge.hasPacer()) return false;
    if (challengeMemberRepository.countByChallengeId(challenge.getId()) > 1) return false;
    Long challengeId = challenge.getId();
    UUID creatorId = challenge.getCreator().getId();
    List<String> prizeKeys = challengePrizeRepository.findImageKeysByChallengeId(challengeId);
    challengeRepository.delete(challenge);
    ChallengeEvents.publishPrizeCleanup(eventPublisher, prizeKeys);
    eventPublisher.publishEvent(new ChallengeEndedNoParticipantsEvent(challengeId, creatorId));
    return true;
  }

  /**
   * 레이스 하나의 생애주기 처리(스케줄러) — 혼자 남았으면 삭제, 기간이 지났으면 종료 확정.
   * 레이스 행을 잠근 채로 읽는다 — 동시에 들어온 완주(전원 완주 종료)·거리 되돌림과 같은 잠금으로
   * 직렬화해 이중 확정이나 stale 상태 판정을 막는다. 그 사이 삭제됐으면 조용히 건너뛴다.
   */
  @Transactional
  public void processRaceLifecycle(Long challengeId, OffsetDateTime now) {
    Challenge challenge = challengeRepository.findByIdForUpdate(challengeId).orElse(null);
    if (challenge == null || deleteIfSolo(challenge, now)) return;
    raceFinalization.finalizeIfTimeEnded(challenge, now);
  }
}
