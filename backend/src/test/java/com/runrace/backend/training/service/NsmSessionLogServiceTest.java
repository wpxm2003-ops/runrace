package com.runrace.backend.training.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyShort;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.runrace.backend.common.ApiException;
import com.runrace.backend.training.domain.NsmSessionLog;
import com.runrace.backend.training.dto.NsmSessionLogRequest;
import com.runrace.backend.training.repository.NsmSessionLogRepository;
import com.runrace.backend.training.repository.TrainingPlanRepository;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

/** sub-T 세션 로깅 — 입력 검증, 운동 소유 확인, 중복(멱등) 처리. */
@ExtendWith(MockitoExtension.class)
class NsmSessionLogServiceTest {

  @Mock NsmSessionLogRepository logRepository;
  @Mock TrainingPlanRepository trainingPlanRepository;
  @Mock WorkoutSessionRepository workoutSessionRepository;
  @Mock AppUserRepository appUserRepository;
  @InjectMocks NsmSessionLogService service;

  private final UUID userId = UUID.randomUUID();

  private static NsmSessionLogRequest req(Long workoutId, int day, String kind) {
    return new NsmSessionLogRequest(workoutId, day, kind, 280, 10, 10, true);
  }

  private static NsmSessionLogRequest reqWith(Integer pace, Integer planned, Integer done) {
    return new NsmSessionLogRequest(1L, 1, "SHORT", pace, planned, done, true);
  }

  private void verifyNothingWritten() {
    verify(logRepository, never()).save(any(NsmSessionLog.class));
    verify(logRepository, never()).insertForWorkoutIgnoringDuplicate(
        any(), anyLong(), anyShort(), anyString(), any(), any(), any(), anyBoolean());
  }

  @Nested class Validation {
    @Test void 범위밖_요일이면_invalid_session_day() {
      ApiException ex = assertThrows(ApiException.class,
          () -> service.log(userId, req(1L, 7, "SHORT")));
      assertEquals("invalid_session_day", ex.code());
    }

    @Test void 음수_요일이면_invalid_session_day() {
      ApiException ex = assertThrows(ApiException.class,
          () -> service.log(userId, req(1L, -1, "SHORT")));
      assertEquals("invalid_session_day", ex.code());
    }

    @Test void 알수없는_종류면_invalid_session_kind() {
      ApiException ex = assertThrows(ApiException.class,
          () -> service.log(userId, req(1L, 1, "EASY")));
      assertEquals("invalid_session_kind", ex.code());
    }

    @Test void 종류가_null이면_invalid_session_kind() {
      ApiException ex = assertThrows(ApiException.class,
          () -> service.log(userId, req(1L, 1, null)));
      assertEquals("invalid_session_kind", ex.code());
    }

    @Test void 음수_렙수면_invalid_session_reps() {
      ApiException ex = assertThrows(ApiException.class,
          () -> service.log(userId, reqWith(280, 10, -1)));
      assertEquals("invalid_session_reps", ex.code());
      ex = assertThrows(ApiException.class,
          () -> service.log(userId, reqWith(280, -1, 0)));
      assertEquals("invalid_session_reps", ex.code());
      verifyNothingWritten();
    }

    @Test void 상한을_넘는_렙수면_invalid_session_reps() {
      ApiException ex = assertThrows(ApiException.class,
          () -> service.log(userId, reqWith(280, NsmSessionLogService.MAX_REPS + 1, 0)));
      assertEquals("invalid_session_reps", ex.code());
      verifyNothingWritten();
    }

    @Test void 범위밖_목표페이스면_invalid_session_pace() {
      ApiException ex = assertThrows(ApiException.class,
          () -> service.log(userId, reqWith(-1, 10, 10)));
      assertEquals("invalid_session_pace", ex.code());
      ex = assertThrows(ApiException.class,
          () -> service.log(userId, reqWith(NsmSessionLogService.MAX_TARGET_PACE_SEC + 1, 10, 10)));
      assertEquals("invalid_session_pace", ex.code());
      verifyNothingWritten();
    }

    @Test void 남의_운동기록이면_404이고_기록하지_않는다() {
      when(workoutSessionRepository.existsByIdAndUserId(1L, userId)).thenReturn(false);

      ApiException ex = assertThrows(ApiException.class,
          () -> service.log(userId, req(1L, 3, "MEDIUM")));

      assertEquals("workout_not_found", ex.code());
      verifyNothingWritten();
    }
  }

  @Nested class Saving {
    @Test void 본인_운동이면_on_conflict_insert로_기록한다() {
      when(workoutSessionRepository.existsByIdAndUserId(1L, userId)).thenReturn(true);

      service.log(userId, req(1L, 3, "MEDIUM"));

      verify(logRepository).insertForWorkoutIgnoringDuplicate(
          userId, 1L, (short) 3, "MEDIUM", 280, 10, 10, true);
      verify(logRepository, never()).save(any(NsmSessionLog.class));
    }

    @Test void 같은_운동으로_재전송돼도_예외없이_끝난다() {
      // 중복이면 on conflict do nothing이 0행을 반환 — 예외로 트랜잭션을 오염시키지 않는다.
      when(workoutSessionRepository.existsByIdAndUserId(1L, userId)).thenReturn(true);
      when(logRepository.insertForWorkoutIgnoringDuplicate(
          eq(userId), eq(1L), anyShort(), anyString(), any(), any(), any(), anyBoolean()))
          .thenReturn(0);

      service.log(userId, req(1L, 3, "MEDIUM"));

      verify(logRepository, never()).save(any(NsmSessionLog.class));
    }

    @Test void workoutId가_없으면_소유확인_없이_저장된다() {
      service.log(userId, req(null, 5, "LONG"));

      verify(logRepository).save(any(NsmSessionLog.class));
      verify(workoutSessionRepository, never()).existsByIdAndUserId(any(), any());
    }

    @Test void null_렙수와_페이스는_허용된다() {
      service.log(userId, new NsmSessionLogRequest(null, 5, "LONG", null, null, null, false));

      verify(logRepository).save(any(NsmSessionLog.class));
    }
  }

  @Nested class WeeklyProgress {
    /** 해외 사용자의 주 경계 — KST 월요일 0시가 아니라 사용자 현지 월요일 0시(주간 목표와 같다). */
    @Test void 이번_주는_사용자_시간대의_월요일_0시부터다() {
      ZoneId la = ZoneId.of("America/Los_Angeles");
      when(appUserRepository.findTimeZoneById(userId)).thenReturn(Optional.of(la.getId()));
      when(trainingPlanRepository.findByUserId(userId)).thenReturn(Optional.empty());

      service.weeklyProgress(userId);

      OffsetDateTime expected = LocalDate.now(la).with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
          .atStartOfDay(la).toOffsetDateTime();
      ArgumentCaptor<OffsetDateTime> weekStart = ArgumentCaptor.forClass(OffsetDateTime.class);
      verify(logRepository).countByUserIdAndCompletedIsTrueAndCompletedAtGreaterThanEqual(
          eq(userId), weekStart.capture());
      assertEquals(expected.toInstant(), weekStart.getValue().toInstant());
    }
  }
}
