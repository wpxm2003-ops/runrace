package com.runrace.backend.workout.service;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.challenge.service.ChallengeProgressService;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.event.WorkoutEvents;
import com.runrace.backend.history.domain.ActivityAction;
import com.runrace.backend.history.domain.ActivityTargetType;
import com.runrace.backend.history.service.ActivityHistoryService;
import com.runrace.backend.upload.ImageUploadService;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.domain.PersonalBest;
import com.runrace.backend.workout.domain.WorkoutSession;
import com.runrace.backend.workout.domain.WorkoutType;
import com.runrace.backend.workout.repository.PersonalBestRepository;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 저장된 운동의 메모·이미지 수정과 삭제를 전담한다. */
@Service
@RequiredArgsConstructor
public class WorkoutMutationService {
  private static final int MAX_MEMO_LENGTH = 500;

  private final WorkoutSessionRepository workoutSessionRepository;
  private final ImageUploadService imageUploadService;
  private final PersonalBestRepository personalBestRepository;
  private final ChallengeProgressService challengeProgressService;
  private final ApplicationEventPublisher eventPublisher;
  private final ActivityHistoryService activityHistoryService;
  private final AppUserRepository appUserRepository;

  @Transactional
  public void updateMemo(AuthPrincipal principal, Long id, String memo) {
    if (memo != null && memo.length() > MAX_MEMO_LENGTH) {
      throw ApiException.badRequest("memo_too_long");
    }
    appUserRepository.getRequiredActiveForUpdate(principal.userId());
    WorkoutSession session = workoutSessionRepository.getRequiredForUser(id, principal.userId());
    session.updateMemo(memo == null || memo.isBlank() ? null : memo.strip());
    workoutSessionRepository.save(session);
  }

  @Transactional
  public void updateImage(AuthPrincipal principal, Long id, String imageUrl) {
    String normalized = imageUrl == null || imageUrl.isBlank() ? null : imageUrl.strip();
    if (normalized != null && !imageUploadService.isStoredUrl(normalized)) {
      throw ApiException.badRequest("invalid_image_url");
    }
    // 탈퇴·신발 변경·다른 운동 수정과 직렬화한 후 현재 사진을 읽어야 삭제 이벤트가 정확하다.
    appUserRepository.getRequiredActiveForUpdate(principal.userId());
    WorkoutSession session = workoutSessionRepository.getRequiredForUser(id, principal.userId());
    // 가져온 기록의 승인 카드는 구성원에게 보이는데 개인정보처리방침의 카드 항목에 사진이 없다.
    // 화면에서 버튼을 숨기는 것만으로는 API 직접 호출을 못 막으니 서버에서 거부한다(지우기는 허용).
    if (normalized != null && session.getWorkoutType() == WorkoutType.IMPORTED) {
      throw ApiException.badRequest("imported_workout_image_not_allowed");
    }
    String previous = session.getImageUrl();
    session.updateImage(normalized);
    workoutSessionRepository.save(session);
    if (previous != null && !previous.isBlank() && !previous.equals(normalized)) {
      eventPublisher.publishEvent(new WorkoutEvents.WorkoutImageDeletedEvent(previous));
    }
  }

  @Transactional
  public void deleteForUser(AuthPrincipal principal, Long id) {
    appUserRepository.getRequiredActiveForUpdate(principal.userId());
    delete(principal, id, null);
  }

  /**
   * "가져온 기록으로 바꾸기" — 기존 기록을 일반 삭제와 똑같이 지우되, 이 기록이 세운 개인 기록은
   * 지우지 않고 이미 저장된 대체 기록으로 옮긴다. 같은 운동을 다른 출처로 바꿔 담는 것이라 기록 자체는
   * 유효하고, 가져온 기록에는 경로가 없어 PB를 다시 계산할 수도 없다(지우면 영구 손실).
   * 호출하는 가져오기 트랜잭션은 이미 같은 사용자의 활성 행을 잠근 상태다.
   *
   * @param replacementWorkoutId 같은 사용자의, 이미 저장된 대체 운동 기록 ID
   */
  @Transactional
  public void replaceWith(AuthPrincipal principal, Long id, Long replacementWorkoutId) {
    delete(principal, id, replacementWorkoutId);
  }

  private void delete(AuthPrincipal principal, Long id, Long replacementWorkoutId) {
    WorkoutSession session = workoutSessionRepository.getRequiredForUser(id, principal.userId());
    challengeProgressService.reverseWorkoutDistance(session.getId());
    List<PersonalBest> bests = personalBestRepository.findAllByWorkoutId(session.getId());
    if (replacementWorkoutId == null) {
      personalBestRepository.deleteAll(bests);
    } else {
      if (session.getWorkoutType() == WorkoutType.GPS) {
        workoutSessionRepository.preserveNsmWorkoutSource(
            principal.userId(), session.getId(), replacementWorkoutId);
      } else if (session.getWorkoutType() == WorkoutType.IMPORTED) {
        workoutSessionRepository.moveNsmWorkoutSources(
            principal.userId(), session.getId(), replacementWorkoutId);
      }
      // workout_id는 ON DELETE 없는 FK(V33) — 운동 삭제보다 먼저 참조를 옮긴다.
      bests.forEach(pb -> pb.reassignWorkout(replacementWorkoutId));
      personalBestRepository.saveAllAndFlush(bests);
    }
    String imageUrl = session.getImageUrl();
    workoutSessionRepository.delete(session);
    activityHistoryService.recordSelf(
        principal.userId(),
        ActivityAction.WORKOUT_DELETED,
        ActivityTargetType.WORKOUT,
        session.getId(),
        Map.of(
            "distanceM", session.getDistanceM(),
            "workoutType", session.getWorkoutType().name()));
    if (imageUrl != null && !imageUrl.isBlank()) {
      eventPublisher.publishEvent(new WorkoutEvents.WorkoutImageDeletedEvent(imageUrl));
    }
  }
}
