package com.runrace.backend.admin.controller;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.runrace.backend.acquisition.dto.SignupSourceMetricsResponse;
import com.runrace.backend.acquisition.service.SignupSourceService;
import com.runrace.backend.activity.dto.RetentionMetricsResponse;
import com.runrace.backend.activity.service.RetentionMetricsService;
import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.invite.repository.RaceInviteRepository.Totals;
import com.runrace.backend.invite.service.RaceInviteService;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.feedback.repository.FeedbackRepository;
import com.runrace.backend.history.repository.UserActivityHistoryRepository;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import tools.jackson.databind.ObjectMapper;

class AdminDashboardControllerTest {

  private final AppUserRepository appUserRepository = mock(AppUserRepository.class);
  private final WorkoutSessionRepository workoutSessionRepository = mock(WorkoutSessionRepository.class);
  private final UserActivityHistoryRepository activityRepository = mock(UserActivityHistoryRepository.class);
  private final FeedbackRepository feedbackRepository = mock(FeedbackRepository.class);
  private final RetentionMetricsService retentionMetricsService = mock(RetentionMetricsService.class);
  private final SignupSourceService signupSourceService = mock(SignupSourceService.class);
  private final RaceInviteService raceInviteService = mock(RaceInviteService.class);

  private AdminDashboardController controller(String adminUids) {
    AdminDashboardController controller = new AdminDashboardController(
        appUserRepository,
        workoutSessionRepository,
        feedbackRepository,
        activityRepository,
        retentionMetricsService,
        signupSourceService,
        raceInviteService,
        mock(ObjectMapper.class));
    ReflectionTestUtils.setField(controller, "adminFirebaseUids", adminUids);
    return controller;
  }

  @Test
  void retentionRejectsNonAdmin() {
    UUID userId = UUID.randomUUID();
    when(appUserRepository.findById(userId))
        .thenReturn(Optional.of(AppUser.builder().id(userId).displayName("일반회원").build()));

    ApiException e = assertThrows(ApiException.class,
        () -> controller("admin-uid").retention(new AuthPrincipal(userId, "someone")));

    assertEquals("admin_access_required", e.code());
    verifyNoInteractions(retentionMetricsService);
  }

  /** 운영자 계정은 다른 대시보드 목록과 같은 이름 목록으로 집계에서 뺀다. */
  @Test
  void retentionExcludesOperatorAccounts() {
    UUID userId = UUID.randomUUID();
    when(appUserRepository.findById(userId)).thenReturn(Optional.empty());
    RetentionMetricsResponse metrics =
        new RetentionMetricsResponse("2026-11-25", "Asia/Seoul", null, null, 0, null, null, List.of());
    when(retentionMetricsService.compute(List.of("노광고", "방지훈", "배하영"))).thenReturn(metrics);

    var result = controller("admin-uid").retention(new AuthPrincipal(userId, "admin-uid"));

    assertSame(metrics, result);
  }

  @Test
  void acquisitionRejectsNonAdmin() {
    UUID userId = UUID.randomUUID();
    when(appUserRepository.findById(userId))
        .thenReturn(Optional.of(AppUser.builder().id(userId).displayName("일반회원").build()));

    ApiException e = assertThrows(ApiException.class,
        () -> controller("admin-uid").acquisition(new AuthPrincipal(userId, "someone")));

    assertEquals("admin_access_required", e.code());
    verifyNoInteractions(signupSourceService);
  }

  /** 가입 경로 표도 운영자 계정을 같은 이름 목록으로 뺀다. */
  @Test
  void acquisitionExcludesOperatorAccounts() {
    UUID userId = UUID.randomUUID();
    when(appUserRepository.findById(userId)).thenReturn(Optional.empty());
    SignupSourceMetricsResponse metrics =
        new SignupSourceMetricsResponse("2026-12-04T03:00Z", 0, List.of());
    when(signupSourceService.metrics(List.of("노광고", "방지훈", "배하영"))).thenReturn(metrics);

    var result = controller("admin-uid").acquisition(new AuthPrincipal(userId, "admin-uid"));

    assertSame(metrics, result);
  }

  @Test
  void invitesRejectsNonAdmin() {
    UUID userId = UUID.randomUUID();
    when(appUserRepository.findById(userId))
        .thenReturn(Optional.of(AppUser.builder().id(userId).displayName("일반회원").build()));

    ApiException e = assertThrows(ApiException.class,
        () -> controller("admin-uid").invites(new AuthPrincipal(userId, "someone")));

    assertEquals("admin_access_required", e.code());
    verifyNoInteractions(raceInviteService);
  }

  @Test
  void invitesUseOperatorExclusionList() {
    UUID userId = UUID.randomUUID();
    when(appUserRepository.findById(userId)).thenReturn(Optional.empty());
    Totals totals = new Totals(2, 1, 1);
    when(raceInviteService.totals(List.of("노광고", "방지훈", "배하영"))).thenReturn(totals);

    var result = controller("admin-uid").invites(new AuthPrincipal(userId, "admin-uid"));

    assertSame(totals, result);
  }

  // ── 관리자 판단: 서버 설정 UID만 ─────────────────────────────────────────────

  /** 표시 이름이 예전 운영자 이름과 같아도 UID가 목록에 없으면 거부한다(이름은 사용자가 바꿀 수 있다). */
  @Test
  void displayNameNoLongerGrantsAdmin() {
    UUID userId = UUID.randomUUID();
    when(appUserRepository.findById(userId))
        .thenReturn(Optional.of(AppUser.builder().id(userId).displayName("노광고").build()));

    ApiException e = assertThrows(ApiException.class,
        () -> controller("admin-uid").dashboard(new AuthPrincipal(userId, "someone-else")));

    assertEquals("admin_access_required", e.code());
    verifyNoInteractions(workoutSessionRepository, activityRepository, feedbackRepository);
  }

  @Test
  void emptyAdminUidListDeniesEveryone() {
    ApiException e = assertThrows(ApiException.class,
        () -> controller("").dashboard(new AuthPrincipal(UUID.randomUUID(), "admin-uid")));

    assertEquals("admin_access_required", e.code());
  }

  @Test
  void adminUidFromServerConfigIsAllowed() {
    var result = controller(" other , admin-uid ").dashboard(new AuthPrincipal(UUID.randomUUID(), "admin-uid"));

    assertTrue(result.workouts().isEmpty());
  }

  /** 운영 화면의 최근 운동·활동에서 가져온 운동(IMPORTED)과 개인별 가져오기 활동을 뺀다. */
  @Test
  void dashboardExcludesImportedWorkoutsAndImportActivity() {
    controller("admin-uid").dashboard(new AuthPrincipal(UUID.randomUUID(), "admin-uid"));

    org.mockito.Mockito.verify(workoutSessionRepository).findRecentForAdmin(
        org.mockito.ArgumentMatchers.anyList(),
        org.mockito.ArgumentMatchers.eq(com.runrace.backend.workout.domain.WorkoutType.IMPORTED),
        org.mockito.ArgumentMatchers.any());
    org.mockito.Mockito.verify(activityRepository).findRecentForAdmin(
        org.mockito.ArgumentMatchers.anyList(),
        org.mockito.ArgumentMatchers.eq(com.runrace.backend.history.domain.ActivityAction.WORKOUT_IMPORTED),
        org.mockito.ArgumentMatchers.any());
  }

  @Test
  void recentMemberRowIncludesNickname() {
    OffsetDateTime createdAt = OffsetDateTime.parse("2026-08-09T12:34:56+09:00");
    AppUser user = AppUser.builder()
        .displayName("또또또")
        .nickname("용감한호랑이57389")
        .provider("kakao")
        .pushEnabled(true)
        .createdAt(createdAt)
        .build();

    var row = AdminDashboardController.MemberRow.from(user);

    assertEquals("또또또", row.displayName());
    assertEquals("용감한호랑이57389", row.nickname());
    assertEquals("kakao", row.provider());
    assertTrue(row.pushEnabled());
    assertEquals("2026-08-09T12:34:56+09:00", row.createdAt());
  }
}
