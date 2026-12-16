package com.runrace.backend.admin.controller;

import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;
import com.runrace.backend.acquisition.dto.SignupSourceMetricsResponse;
import com.runrace.backend.acquisition.service.SignupSourceService;
import com.runrace.backend.activity.dto.RetentionMetricsResponse;
import com.runrace.backend.activity.service.RetentionMetricsService;
import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.common.IsoTime;
import com.runrace.backend.common.OperatorExclusion;
import com.runrace.backend.feedback.domain.Feedback;
import com.runrace.backend.feedback.repository.FeedbackRepository;
import com.runrace.backend.firstuse.FirstUseMetrics;
import com.runrace.backend.history.domain.ActivityAction;
import com.runrace.backend.history.repository.UserActivityHistoryRepository;
import com.runrace.backend.invite.repository.RaceInviteRepository.Totals;
import com.runrace.backend.invite.service.RaceInviteService;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import com.runrace.backend.workout.domain.WorkoutType;
import com.runrace.backend.workout.repository.WorkoutSessionRepository;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/admin")
@RequiredArgsConstructor
public class AdminDashboardController {
  /**
   * 대시보드 목록과 집계에서 운영 활동을 제외하는 기준.
   */
  private static final List<String> STATISTICS_EXCLUDED_DISPLAY_NAMES = OperatorExclusion.DASHBOARD_DISPLAY_NAMES;

  private final AppUserRepository appUserRepository;
  private final WorkoutSessionRepository workoutSessionRepository;
  private final FeedbackRepository feedbackRepository;
  private final UserActivityHistoryRepository userActivityHistoryRepository;
  private final RetentionMetricsService retentionMetricsService;
  private final SignupSourceService signupSourceService;
  private final RaceInviteService raceInviteService;
  private final FirstUseMetrics firstUseMetrics;
  private final ObjectMapper objectMapper;

  private Set<String> allowedFirebaseUids = Set.of();

  @Value("${runrace.admin.firebase-uids:}")
  void setAllowedFirebaseUids(String configuredUids) {
    allowedFirebaseUids = Arrays.stream(configuredUids.split(","))
        .map(String::trim)
        .filter(value -> !value.isEmpty())
        .collect(Collectors.toUnmodifiableSet());
  }

  /**
   * 운영자인지만 확인한다(본문 없음). 운영자면 204, 아니면 403.
   * 내정보 버튼과 분석의 기기 표시에서 같은 서버 판정을 사용한다.
   */
  @GetMapping("/access")
  public ResponseEntity<Void> access(AuthPrincipal principal) {
    ensureAdmin(principal);
    return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
  }

  @GetMapping("/dashboard")
  public DashboardResponse dashboard(AuthPrincipal principal) {
    ensureAdmin(principal);

    var pageable = PageRequest.of(0, 10);
    List<MemberRow> members = appUserRepository.findRecentActiveUsers(pageable).stream()
        .map(MemberRow::from)
        .toList();
    // Health Connect에서 가져온 운동(IMPORTED)과 개인별 가져오기 활동은 운영 화면에 싣지 않는다
    // (건강 데이터의 사람 열람을 막는 Limited Use 요건). 개별 열람 경로도 두지 않는다.
    List<WorkoutRow> workouts = workoutSessionRepository
        .findRecentForAdmin(STATISTICS_EXCLUDED_DISPLAY_NAMES, WorkoutType.IMPORTED, pageable).stream()
        .map(WorkoutRow::from)
        .toList();
    List<FeedbackRow> feedback = feedbackRepository
        .findAllByOrderByCreatedAtDesc(PageRequest.of(0, 30)).stream()
        .map(this::toFeedbackRow)
        .toList();
    List<ActivityRow> activities = userActivityHistoryRepository
        .findRecentForAdmin(STATISTICS_EXCLUDED_DISPLAY_NAMES, ActivityAction.WORKOUT_IMPORTED, pageable).stream()
        .map(ActivityRow::from)
        .toList();
    return new DashboardResponse(members, workouts, activities, feedback);
  }

  /**
   * 활성 사용자·가입 코호트 재방문 지표. 목록 응답과 분리해 집계가 실패하거나 느려도 목록은
   * 그대로 뜨게 한다. 운영자 계정은 다른 목록과 같은 기준으로 뺀다.
   */
  @GetMapping("/retention")
  public RetentionMetricsResponse retention(AuthPrincipal principal) {
    ensureAdmin(principal);
    return retentionMetricsService.compute(STATISTICS_EXCLUDED_DISPLAY_NAMES);
  }

  /**
   * 가입 경로별 가입자 수와 가입 7일 안 첫 운동 수. 재방문 지표처럼 목록과 따로 부르고,
   * 운영자 계정은 같은 기준으로 뺀다.
   */
  @GetMapping("/acquisition")
  public SignupSourceMetricsResponse acquisition(AuthPrincipal principal) {
    ensureAdmin(principal);
    return signupSourceService.metrics(STATISTICS_EXCLUDED_DISPLAY_NAMES);
  }

  /**
   * 대결 초대 성사 합계 — 초대로 가입한 사람, 데려온 초대자 수, 초대받은 레이스 참가자 수.
   * 운영자가 초대받은 행은 빼고, 운영자가 보낸 초대는 센다.
   */
  @GetMapping("/invites")
  public Totals invites(AuthPrincipal principal) {
    ensureAdmin(principal);
    return raceInviteService.totals(STATISTICS_EXCLUDED_DISPLAY_NAMES);
  }

  @GetMapping("/first-use")
  public ResponseEntity<FirstUseMetrics.Report> firstUse(AuthPrincipal principal) {
    ensureAdmin(principal);
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(firstUseMetrics.report());
  }

  private void ensureAdmin(AuthPrincipal principal) {
    if (!allowedFirebaseUids.contains(principal.firebaseUid())
        || !appUserRepository.existsByIdAndFirebaseUidAndWithdrawnAtIsNull(
            principal.userId(), principal.firebaseUid())) {
      throw ApiException.forbidden("admin_access_required");
    }
  }

  public record DashboardResponse(
      List<MemberRow> members,
      List<WorkoutRow> workouts,
      List<ActivityRow> activities,
      List<FeedbackRow> feedback) {}

  public record ActivityRow(
      Long id,
      String displayName,
      String actionType,
      String targetType,
      String occurredAt) {
    static ActivityRow from(UserActivityHistoryRepository.AdminActivityView activity) {
      return new ActivityRow(
          activity.getId(),
          activity.getDisplayName(),
          activity.getActionType().name(),
          activity.getTargetType().name(),
          IsoTime.format(activity.getOccurredAt()));
    }
  }

  public record MemberRow(
      String displayName,
      String nickname,
      String provider,
      boolean pushEnabled,
      /** 푸시 알림 문구 언어이자 UI 언어(users.lang_cd). */
      String langCd,
      /** 기기에서 수집한 IANA 타임존 — 해외 사용자 분포 파악용. */
      String timeZone,
      String createdAt) {
    static MemberRow from(AppUser user) {
      return new MemberRow(
          user.getDisplayName(),
          user.getNickname(),
          user.getProvider(),
          user.isPushEnabled(),
          user.getLangCd(),
          user.getTimeZone(),
          IsoTime.format(user.getCreatedAt()));
    }
  }

  public record WorkoutRow(
      Long id,
      String displayName,
      int distanceM,
      int durationSec,
      String startedAt,
      String endedAt,
      String createdAt,
      boolean hasImage,
      boolean hasMemo) {
    static WorkoutRow from(WorkoutSessionRepository.AdminWorkoutView workout) {
      return new WorkoutRow(
          workout.getId(),
          workout.getDisplayName(),
          workout.getDistanceM(),
          workout.getDurationSec(),
          IsoTime.format(workout.getStartedAt()),
          IsoTime.format(workout.getEndedAt()),
          IsoTime.format(workout.getCreatedAt()),
          workout.getImageUrl() != null && !workout.getImageUrl().isBlank(),
          workout.getMemo() != null && !workout.getMemo().isBlank());
    }
  }

  public record FeedbackRow(
      Long id,
      String userDisplayName,
      String type,
      String title,
      String content,
      List<String> imageUrls,
      String status,
      String pageUrl,
      String userAgent,
      String appVersion,
      String createdAt) {}

  private FeedbackRow toFeedbackRow(Feedback feedback) {
    List<String> imageUrls;
    try {
      imageUrls = objectMapper.readValue(
          feedback.getImageUrlsJson(), new TypeReference<List<String>>() {});
    } catch (Exception ignored) {
      imageUrls = List.of();
    }
    return new FeedbackRow(
        feedback.getId(),
        feedback.getUserDisplayName(),
        feedback.getType(),
        feedback.getTitle(),
        feedback.getContent(),
        imageUrls,
        feedback.getStatus(),
        feedback.getPageUrl(),
        feedback.getUserAgent(),
        feedback.getAppVersion(),
        IsoTime.format(feedback.getCreatedAt()));
  }
}
