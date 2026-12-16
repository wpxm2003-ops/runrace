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
import com.runrace.backend.firstuse.FirstUseMetrics;
import com.runrace.backend.history.repository.UserActivityHistoryRepository;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class AdminDashboardControllerTest {

  private final AppUserRepository appUserRepository = mock(AppUserRepository.class);
  private final WorkoutSessionRepository workoutSessionRepository = mock(WorkoutSessionRepository.class);
  private final UserActivityHistoryRepository activityRepository = mock(UserActivityHistoryRepository.class);
  private final FeedbackRepository feedbackRepository = mock(FeedbackRepository.class);
  private final RetentionMetricsService retentionMetricsService = mock(RetentionMetricsService.class);
  private final SignupSourceService signupSourceService = mock(SignupSourceService.class);
  private final RaceInviteService raceInviteService = mock(RaceInviteService.class);
  private final FirstUseMetrics firstUseMetrics = mock(FirstUseMetrics.class);

  private AdminDashboardController controller(String adminUids) {
    AdminDashboardController controller = new AdminDashboardController(
        appUserRepository,
        workoutSessionRepository,
        feedbackRepository,
        activityRepository,
        retentionMetricsService,
        signupSourceService,
        raceInviteService,
        firstUseMetrics,
        mock(ObjectMapper.class));
    controller.setAllowedFirebaseUids(adminUids);
    return controller;
  }

  private AuthPrincipal activeAdmin() {
    var principal = new AuthPrincipal(UUID.randomUUID(), "admin-uid");
    when(appUserRepository.existsByIdAndFirebaseUidAndWithdrawnAtIsNull(
        principal.userId(), principal.firebaseUid())).thenReturn(true);
    return principal;
  }

  @Test
  void accessAllowsAdminByUid() {
    var response = controller(" , admin-uid, ").access(activeAdmin());

    assertEquals(204, response.getStatusCode().value());
    assertEquals("no-store", response.getHeaders().getCacheControl());
  }

  @Test
  void emptyAllowListDeniesAccess() {
    var error = assertThrows(ApiException.class,
        () -> controller(" , ").access(new AuthPrincipal(UUID.randomUUID(), "admin-uid")));
    assertEquals("admin_access_required", error.code());
    verifyNoInteractions(appUserRepository);
  }

  @Test
  void accessRejectsInactiveOrMismatchedAccountEvenWithAllowedUid() {
    var error = assertThrows(ApiException.class,
        () -> controller("admin-uid").access(new AuthPrincipal(UUID.randomUUID(), "admin-uid")));
    assertEquals("admin_access_required", error.code());
  }

  @Test
  void accessRejectsNonAdmin() {
    UUID userId = UUID.randomUUID();

    ApiException e = assertThrows(ApiException.class,
        () -> controller("admin-uid").access(new AuthPrincipal(userId, "someone")));

    assertEquals("admin_access_required", e.code());
    verifyNoInteractions(appUserRepository);
  }

  @Test
  void firstUseRequiresActiveAdminUidAndDisablesCaching() {
    var controller = controller("admin-uid");
    assertThrows(ApiException.class,
        () -> controller.firstUse(new AuthPrincipal(UUID.randomUUID(), "regular-user")));
    assertThrows(ApiException.class,
        () -> controller.firstUse(new AuthPrincipal(UUID.randomUUID(), "admin-uid")));
    verifyNoInteractions(firstUseMetrics);
    var report = new FirstUseMetrics.Report(java.time.Instant.EPOCH, null, null, List.of());
    when(firstUseMetrics.report()).thenReturn(report);
    var response = controller.firstUse(activeAdmin());
    assertSame(report, response.getBody());
    assertEquals("no-store", response.getHeaders().getCacheControl());
  }

  @Test
  void dashboardRejectsNonAdminBeforeReadingData() {
    var error = assertThrows(ApiException.class,
        () -> controller("admin-uid").dashboard(new AuthPrincipal(UUID.randomUUID(), "someone")));
    assertEquals("admin_access_required", error.code());
    verifyNoInteractions(appUserRepository, workoutSessionRepository, feedbackRepository, activityRepository);
  }

  @Test
  void retentionRejectsNonAdmin() {
    UUID userId = UUID.randomUUID();

    ApiException e = assertThrows(ApiException.class,
        () -> controller("admin-uid").retention(new AuthPrincipal(userId, "someone")));

    assertEquals("admin_access_required", e.code());
    verifyNoInteractions(retentionMetricsService);
  }

  /** 운영자 계정은 다른 대시보드 목록과 같은 이름 목록으로 집계에서 뺀다. */
  @Test
  void retentionExcludesOperatorAccounts() {
    RetentionMetricsResponse metrics =
        new RetentionMetricsResponse("2026-11-25", "Asia/Seoul", null, null, 0, null, null, List.of(), List.of());
    when(retentionMetricsService.compute(List.of("노광고", "방지훈", "배하영"))).thenReturn(metrics);

    var result = controller("admin-uid").retention(activeAdmin());

    assertSame(metrics, result);
  }

  @Test
  void acquisitionRejectsNonAdmin() {
    UUID userId = UUID.randomUUID();

    ApiException e = assertThrows(ApiException.class,
        () -> controller("admin-uid").acquisition(new AuthPrincipal(userId, "someone")));

    assertEquals("admin_access_required", e.code());
    verifyNoInteractions(signupSourceService);
  }

  /** 가입 경로 표도 운영자 계정을 같은 이름 목록으로 뺀다. */
  @Test
  void acquisitionExcludesOperatorAccounts() {
    SignupSourceMetricsResponse metrics =
        new SignupSourceMetricsResponse("2026-12-04T03:00Z", 0, List.of());
    when(signupSourceService.metrics(List.of("노광고", "방지훈", "배하영"))).thenReturn(metrics);

    var result = controller("admin-uid").acquisition(activeAdmin());

    assertSame(metrics, result);
  }

  @Test
  void invitesRejectsNonAdmin() {
    UUID userId = UUID.randomUUID();

    ApiException e = assertThrows(ApiException.class,
        () -> controller("admin-uid").invites(new AuthPrincipal(userId, "someone")));

    assertEquals("admin_access_required", e.code());
    verifyNoInteractions(raceInviteService);
  }

  @Test
  void invitesUseOperatorExclusionList() {
    Totals totals = new Totals(2, 1, 1);
    when(raceInviteService.totals(List.of("노광고", "방지훈", "배하영"))).thenReturn(totals);

    var result = controller("admin-uid").invites(activeAdmin());

    assertSame(totals, result);
  }

  /** 운영 화면의 최근 운동·활동에서 가져온 운동(IMPORTED)과 개인별 가져오기 활동을 뺀다. */
  @Test
  void dashboardExcludesImportedWorkoutsAndImportActivity() {
    controller("admin-uid").dashboard(activeAdmin());

    org.mockito.Mockito.verify(workoutSessionRepository).findRecentForAdmin(
        org.mockito.ArgumentMatchers.anyList(),
        org.mockito.ArgumentMatchers.eq(com.runrace.backend.workout.domain.WorkoutType.IMPORTED),
        org.mockito.ArgumentMatchers.any());
    org.mockito.Mockito.verify(activityRepository).findRecentForAdmin(
        org.mockito.ArgumentMatchers.anyList(),
        org.mockito.ArgumentMatchers.eq(com.runrace.backend.history.domain.ActivityAction.WORKOUT_IMPORTED),
        org.mockito.ArgumentMatchers.any());
  }

  /**
   * 위 테스트는 리포지토리에 넘기는 인자만 본다. 쿼리가 그 인자를 실제로 조건에 쓰는지는 mock으로
   * 확인할 수 없어, 두 JPQL에 제외 조건이 남아 있는지 직접 본다(조건을 지우는 회귀 방지).
   */
  @Test
  void recentAdminQueriesActuallyFilterOnTheExcludedValues() throws Exception {
    String workouts = com.runrace.backend.workout.repository.WorkoutSessionRepository.class
        .getMethod("findRecentForAdmin", List.class,
            com.runrace.backend.workout.domain.WorkoutType.class,
            org.springframework.data.domain.Pageable.class)
        .getAnnotation(org.springframework.data.jpa.repository.Query.class).value();
    String activity = com.runrace.backend.history.repository.UserActivityHistoryRepository.class
        .getMethod("findRecentForAdmin", List.class,
            com.runrace.backend.history.domain.ActivityAction.class,
            org.springframework.data.domain.Pageable.class)
        .getAnnotation(org.springframework.data.jpa.repository.Query.class).value();

    org.junit.jupiter.api.Assertions.assertTrue(
        workouts.replaceAll("\\s+", " ").contains("and w.workoutType <> :excludedType"), workouts);
    org.junit.jupiter.api.Assertions.assertTrue(
        activity.replaceAll("\\s+", " ").contains("and h.actionType <> :excludedAction"), activity);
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
