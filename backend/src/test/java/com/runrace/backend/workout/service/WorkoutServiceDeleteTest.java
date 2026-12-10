package com.runrace.backend.workout.service;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.challenge.service.ChallengeProgressService;
import com.runrace.backend.history.service.ActivityHistoryService;
import com.runrace.backend.history.domain.ActivityAction;
import com.runrace.backend.history.domain.ActivityTargetType;
import com.runrace.backend.upload.ImageUploadService;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.domain.PersonalBest;
import com.runrace.backend.workout.domain.WorkoutSession;
import com.runrace.backend.workout.repository.PersonalBestRepository;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InOrder;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;

/** 운동 삭제 시 FK 참조 정리 회귀 잠금. */
@ExtendWith(MockitoExtension.class)
class WorkoutServiceDeleteTest {

  @Mock WorkoutSessionRepository workoutRepository;
  @Mock ChallengeProgressService challengeProgressService;
  @Mock ImageUploadService imageUploadService;
  @Mock PersonalBestRepository personalBestRepository;
  @Mock ApplicationEventPublisher eventPublisher;
  @Mock ActivityHistoryService activityHistoryService;
  @Mock AppUserRepository appUserRepository;
  @Mock AppUser user;

  private WorkoutMutationService service;
  private UUID userId;
  private AuthPrincipal principal;

  @BeforeEach
  void setUp() {
    service = new WorkoutMutationService(
        workoutRepository,
        imageUploadService,
        personalBestRepository,
        challengeProgressService,
        eventPublisher,
        activityHistoryService,
        appUserRepository);
    userId = UUID.randomUUID();
    principal = new AuthPrincipal(userId, "uid");
  }

  /**
   * personal_best.workout_id는 ON DELETE 없는 FK라(V33), 이 정리를 빼면 개인 기록을 세운
   * 운동은 삭제가 FK 위반으로 통째 롤백된다. 순서도 중요 — 참조를 먼저 지워야 한다.
   */
  @Test
  void 개인기록을_세운_운동은_그_기록을_먼저_지우고_삭제한다() {
    WorkoutSession session = WorkoutSession.builder().id(42L).user(user).pathJson("[]").build();
    PersonalBest pb = PersonalBest.of(userId, "5k", 300, 5_000, 42L);
    when(workoutRepository.getRequiredForUser(42L, userId)).thenReturn(session);
    when(personalBestRepository.findAllByWorkoutId(42L)).thenReturn(List.of(pb));

    service.deleteForUser(principal, 42L);

    InOrder order = inOrder(appUserRepository, personalBestRepository, workoutRepository);
    order.verify(appUserRepository).getRequiredActiveForUpdate(userId);
    order.verify(workoutRepository).getRequiredForUser(42L, userId);
    order.verify(personalBestRepository).deleteAll(List.of(pb));
    order.verify(workoutRepository).delete(session);
    verify(activityHistoryService).recordSelf(
        org.mockito.ArgumentMatchers.eq(userId),
        org.mockito.ArgumentMatchers.eq(ActivityAction.WORKOUT_DELETED),
        org.mockito.ArgumentMatchers.eq(ActivityTargetType.WORKOUT),
        org.mockito.ArgumentMatchers.eq(42L),
        any());
  }

  @Test
  void 개인기록이_없으면_빈_목록으로_호출하고_정상_삭제한다() {
    WorkoutSession session = WorkoutSession.builder().id(43L).user(user).pathJson("[]").build();
    when(workoutRepository.getRequiredForUser(43L, userId)).thenReturn(session);
    when(personalBestRepository.findAllByWorkoutId(43L)).thenReturn(List.of());

    service.deleteForUser(principal, 43L);

    verify(personalBestRepository).deleteAll(List.of());
    verify(workoutRepository).delete(session);
    verify(eventPublisher, org.mockito.Mockito.never()).publishEvent(any());
  }

  /**
   * "가져온 기록으로 바꾸기"는 같은 운동을 다른 출처로 바꿔 담는 것이다. 일반 삭제처럼 PB를 지우면
   * 가져온 기록에는 경로가 없어 다시 세울 수 없으므로, PB는 대체 기록으로 옮기고 남긴다.
   */
  @Test
  void 가져온_기록으로_바꾸면_개인기록을_지우지_않고_대체_기록으로_옮긴다() {
    WorkoutSession session = WorkoutSession.builder().id(42L).user(user).pathJson("[]").build();
    PersonalBest pb = PersonalBest.of(userId, "5k", 300, 5_000, 42L);
    when(workoutRepository.getRequiredForUser(42L, userId)).thenReturn(session);
    when(personalBestRepository.findAllByWorkoutId(42L)).thenReturn(List.of(pb));

    service.replaceWith(principal, 42L, 100L);

    InOrder order = inOrder(personalBestRepository, workoutRepository);
    order.verify(personalBestRepository).saveAllAndFlush(List.of(pb));
    order.verify(workoutRepository).delete(session);
    verify(personalBestRepository, org.mockito.Mockito.never()).deleteAll(any());
    org.junit.jupiter.api.Assertions.assertEquals(100L, pb.getWorkoutId());
    org.junit.jupiter.api.Assertions.assertEquals(300, pb.getBestPaceSec());
    verify(challengeProgressService).reverseWorkoutDistance(42L);
  }
}
