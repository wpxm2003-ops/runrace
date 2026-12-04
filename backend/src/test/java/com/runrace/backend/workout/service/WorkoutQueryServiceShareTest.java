package com.runrace.backend.workout.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.when;

import com.runrace.backend.common.ApiException;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.workout.domain.WorkoutSession;
import com.runrace.backend.workout.domain.WorkoutType;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;

/** 공개 공유 조회 — 가져온(IMPORTED) 기록은 소유자 본인만, 나머지는 기존처럼 누구나. */
@ExtendWith(MockitoExtension.class)
class WorkoutQueryServiceShareTest {
  @Mock WorkoutSessionRepository workoutSessionRepository;
  @InjectMocks WorkoutQueryService service;

  private final UUID ownerId = UUID.randomUUID();
  private final UUID otherId = UUID.randomUUID();

  private WorkoutSession stored(long id, WorkoutType type) {
    WorkoutSession s = WorkoutSession.builder()
        .id(id)
        .user(AppUser.builder().id(ownerId).nickname("러너").build())
        .workoutType(type)
        .build();
    when(workoutSessionRepository.findById(id)).thenReturn(Optional.of(s));
    return s;
  }

  private void assertNotFound(Optional<UUID> viewer, long id) {
    ApiException e = assertThrows(ApiException.class, () -> service.getForShare(viewer, id));
    assertEquals(HttpStatus.NOT_FOUND, e.status());
    assertEquals("workout_not_found", e.code());
  }

  @Test
  void GPS_기록은_비회원도_볼_수_있다() {
    WorkoutSession s = stored(1L, WorkoutType.GPS);
    assertSame(s, service.getForShare(Optional.empty(), 1L));
  }

  @Test
  void 가져온_기록은_비회원에게_404() {
    stored(2L, WorkoutType.IMPORTED);
    assertNotFound(Optional.empty(), 2L);
  }

  @Test
  void 가져온_기록은_다른_사용자에게_404() {
    stored(3L, WorkoutType.IMPORTED);
    assertNotFound(Optional.of(otherId), 3L);
  }

  @Test
  void 가져온_기록도_소유자_본인은_볼_수_있다() {
    WorkoutSession s = stored(4L, WorkoutType.IMPORTED);
    assertSame(s, service.getForShare(Optional.of(ownerId), 4L));
  }

  @Test
  void 없는_기록은_404() {
    when(workoutSessionRepository.findById(5L)).thenReturn(Optional.empty());
    assertNotFound(Optional.empty(), 5L);
  }
}
