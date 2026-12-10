package com.runrace.backend.workout.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.challenge.service.ChallengeProgressService;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.event.WorkoutEvents;
import com.runrace.backend.history.service.ActivityHistoryService;
import com.runrace.backend.upload.ImageUploadService;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.domain.WorkoutSession;
import com.runrace.backend.workout.domain.WorkoutType;
import com.runrace.backend.workout.repository.PersonalBestRepository;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;

/** 운동 사진 수정 규칙 회귀 잠금. */
@ExtendWith(MockitoExtension.class)
class WorkoutMutationServiceTest {
  private static final String STORED = "https://cdn.example.com/uploads/a.jpg";

  @Mock WorkoutSessionRepository workoutRepository;
  @Mock ImageUploadService imageUploadService;
  @Mock PersonalBestRepository personalBestRepository;
  @Mock ChallengeProgressService challengeProgressService;
  @Mock ApplicationEventPublisher eventPublisher;
  @Mock ActivityHistoryService activityHistoryService;
  @Mock AppUserRepository appUserRepository;
  @InjectMocks WorkoutMutationService service;

  private final AuthPrincipal principal = new AuthPrincipal(UUID.randomUUID(), "uid");

  private WorkoutSession imported(String imageUrl) {
    WorkoutSession session = WorkoutSession.builder()
        .id(7L).workoutType(WorkoutType.IMPORTED).imageUrl(imageUrl).pathJson("[]").build();
    when(workoutRepository.getRequiredForUser(7L, principal.userId())).thenReturn(session);
    return session;
  }

  // 사진이 붙으면 승인 카드로 구성원에게 노출된다 — API 직접 호출도 막아야 한다.
  @Test
  void 가져온_기록에_사진을_붙이면_거부한다() {
    WorkoutSession session = imported(null);
    when(imageUploadService.isStoredUrl(STORED)).thenReturn(true);

    ApiException ex = assertThrows(ApiException.class,
        () -> service.updateImage(principal, 7L, STORED));

    assertEquals("imported_workout_image_not_allowed", ex.code());
    assertNull(session.getImageUrl());
    verify(workoutRepository, never()).save(any());
  }

  // 이미 붙어 있던 사진(이 검증 이전 데이터)은 본인이 지울 수 있어야 한다.
  @Test
  void 가져온_기록의_사진_지우기는_허용한다() {
    WorkoutSession session = imported(STORED);

    service.updateImage(principal, 7L, null);

    assertNull(session.getImageUrl());
    var order = inOrder(appUserRepository, workoutRepository);
    order.verify(appUserRepository).getRequiredActiveForUpdate(principal.userId());
    order.verify(workoutRepository).getRequiredForUser(7L, principal.userId());
    verify(workoutRepository).save(session);
    verify(eventPublisher).publishEvent(new WorkoutEvents.WorkoutImageDeletedEvent(STORED));
  }

  @Test
  void 메모는_사용자를_잠근_뒤_운동을_읽는다() {
    WorkoutSession session = imported(null);

    service.updateMemo(principal, 7L, "  기록  ");

    var order = inOrder(appUserRepository, workoutRepository);
    order.verify(appUserRepository).getRequiredActiveForUpdate(principal.userId());
    order.verify(workoutRepository).getRequiredForUser(7L, principal.userId());
    assertEquals("기록", session.getMemo());
  }
}
