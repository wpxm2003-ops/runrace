package com.runrace.backend.auth.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.runrace.backend.common.ApiException;
import com.runrace.backend.history.service.ActivityHistoryService;
import com.runrace.backend.history.domain.ActivityAction;
import com.runrace.backend.history.domain.ActivityTargetType;
import com.runrace.backend.upload.ImageUploadService;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import java.util.UUID;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.cache.CacheManager;

@ExtendWith(MockitoExtension.class)
class AccountServiceTest {

  @Mock AppUserRepository appUserRepository;
  @Mock CacheManager cacheManager;
  @Mock AccountWithdrawalTx accountWithdrawalTx;
  @Mock ImageUploadService imageUploadService;
  @Mock ActivityHistoryService activityHistoryService;

  @InjectMocks AccountService service;

  @Nested class UpdatePushEnabled {
    private final UUID userId = UUID.randomUUID();

    @Test void changedValueIsRecorded() {
      AppUser user = AppUser.builder().id(userId).pushEnabled(false).build();
      when(appUserRepository.getRequiredActiveForUpdate(userId)).thenReturn(user);

      service.updatePushEnabled(userId, true);

      verify(activityHistoryService).recordSelf(
          userId, ActivityAction.PUSH_ENABLED, ActivityTargetType.NOTIFICATION_SETTING, userId);
    }

    @Test void unchangedValueIsNotRecorded() {
      AppUser user = AppUser.builder().id(userId).pushEnabled(false).build();
      when(appUserRepository.getRequiredActiveForUpdate(userId)).thenReturn(user);

      service.updatePushEnabled(userId, false);

      verify(activityHistoryService, never()).recordSelf(any(), any(), any(), any());
    }
  }

  // ── updateNickname ───────────────────────────────────────────────────────

  @Nested class UpdateNickname {
    private final UUID userId = UUID.randomUUID();

    @Test void 닉네임_빈값이면_invalid_nickname() {
      ApiException ex = assertThrows(ApiException.class,
          () -> service.updateNickname(userId, "  "));
      assertEquals("invalid_nickname", ex.code());
    }

    @Test void 닉네임_21자_초과이면_invalid_nickname() {
      ApiException ex = assertThrows(ApiException.class,
          () -> service.updateNickname(userId, "a".repeat(21)));
      assertEquals("invalid_nickname", ex.code());
    }

    @Test void 다른_닉네임_이미_존재하면_nickname_taken() {
      AppUser user = AppUser.builder().id(userId).nickname("old").build();
      when(appUserRepository.getRequiredActiveForUpdate(userId)).thenReturn(user);
      when(appUserRepository.existsByNicknameAndWithdrawnAtIsNull("newname")).thenReturn(true);

      ApiException ex = assertThrows(ApiException.class,
          () -> service.updateNickname(userId, "newname"));
      assertEquals("nickname_taken", ex.code());
    }

    @Test void 자기_닉네임_그대로면_중복_체크_안함() {
      AppUser user = AppUser.builder().id(userId).nickname("same").build();
      when(appUserRepository.getRequiredActiveForUpdate(userId)).thenReturn(user);
      when(appUserRepository.saveAndFlush(user)).thenReturn(user);

      service.updateNickname(userId, "same");

      verify(appUserRepository, never()).existsByNicknameAndWithdrawnAtIsNull(any());
    }

    @Test void 새_닉네임_중복없으면_저장() {
      AppUser user = AppUser.builder().id(userId).nickname("old").build();
      when(appUserRepository.getRequiredActiveForUpdate(userId)).thenReturn(user);
      when(appUserRepository.existsByNicknameAndWithdrawnAtIsNull("newname")).thenReturn(false);
      when(appUserRepository.saveAndFlush(user)).thenReturn(user);

      service.updateNickname(userId, "newname");

      verify(appUserRepository).saveAndFlush(user);
    }
  }

  // ── updateLanguage ───────────────────────────────────────────────────────

  @Nested class UpdateLanguage {
    private final UUID userId = UUID.randomUUID();

    @Test void 지원하지_않는_언어코드이면_invalid_lang_cd() {
      ApiException ex = assertThrows(ApiException.class,
          () -> service.updateLanguage(userId, "xx"));
      assertEquals("invalid_lang_cd", ex.code());
    }

    @Test void null_언어코드이면_invalid_lang_cd() {
      ApiException ex = assertThrows(ApiException.class,
          () -> service.updateLanguage(userId, null));
      assertEquals("invalid_lang_cd", ex.code());
    }

    @Test void 지원하는_언어코드_ko는_통과() {
      AppUser user = AppUser.builder().id(userId).nickname("nick").build();
      when(appUserRepository.getRequiredActiveForUpdate(userId)).thenReturn(user);
      when(appUserRepository.save(user)).thenReturn(user);

      service.updateLanguage(userId, "ko");

      verify(appUserRepository).save(user);
    }

    @Test void 지원하는_언어코드_en은_통과() {
      AppUser user = AppUser.builder().id(userId).nickname("nick").build();
      when(appUserRepository.getRequiredActiveForUpdate(userId)).thenReturn(user);
      when(appUserRepository.save(user)).thenReturn(user);

      service.updateLanguage(userId, "en");

      verify(appUserRepository).save(user);
    }
  }

  @Nested class UpdatePreferences {
    private final UUID userId = UUID.randomUUID();

    @Test void validIanaTimeZoneIsSaved() {
      AppUser user = AppUser.builder().id(userId).build();
      when(appUserRepository.getRequiredActiveForUpdate(userId)).thenReturn(user);
      when(appUserRepository.save(user)).thenReturn(user);

      service.updatePreferences(userId, "en", "America/New_York", "mi");

      assertEquals("en", user.getLangCd());
      assertEquals("America/New_York", user.getTimeZone());
      assertEquals("mi", user.getDistanceUnit());
      verify(appUserRepository).save(user);
    }

    @Test void nullDistanceUnitKeepsTheSavedUnit() {
      AppUser user = AppUser.builder().id(userId).build();
      user.changeDistanceUnit("mi");
      when(appUserRepository.getRequiredActiveForUpdate(userId)).thenReturn(user);
      when(appUserRepository.save(user)).thenReturn(user);

      service.updatePreferences(userId, null, "Asia/Seoul", null);

      assertEquals("mi", user.getDistanceUnit());
    }

    @Test void invalidTimeZoneIsRejected() {
      ApiException ex = assertThrows(ApiException.class,
          () -> service.updatePreferences(userId, null, "Not/A_TimeZone", null));

      assertEquals("invalid_time_zone", ex.code());
      verify(appUserRepository, never()).getRequiredActiveForUpdate(any());
    }

    @Test void unknownDistanceUnitIsRejected() {
      ApiException ex = assertThrows(ApiException.class,
          () -> service.updatePreferences(userId, null, null, "miles"));

      assertEquals("invalid_distance_unit", ex.code());
      verify(appUserRepository, never()).getRequiredActiveForUpdate(any());
    }
  }

  /**
   * Firebase 계정 삭제가 실패해도 탈퇴는 성공으로 끝난다. 재생성 차단은 삭제가 아니라 탈퇴
   * 트랜잭션이 이미 남긴 uid 차단 기록에 기대므로(AccountWithdrawalTxTest·UserProvisioningServiceTest),
   * 여기서는 삭제 실패가 탈퇴를 되돌리거나 오류로 새지 않는지만 본다.
   */
  @Nested class DeleteAccount {
    @Test void firebase삭제가실패해도_탈퇴는끝나고_예외가새지않는다() throws Exception {
      UUID userId = UUID.randomUUID();
      when(accountWithdrawalTx.anonymize(userId))
          .thenReturn(new AccountWithdrawalTx.WithdrawalCleanup("google-uid", java.util.List.of()));
      com.google.firebase.auth.FirebaseAuth firebaseAuth =
          org.mockito.Mockito.mock(com.google.firebase.auth.FirebaseAuth.class);
      org.mockito.Mockito.doThrow(new IllegalStateException("firebase down"))
          .when(firebaseAuth).deleteUser("google-uid");
      try (org.mockito.MockedStatic<com.google.firebase.auth.FirebaseAuth> statics =
               org.mockito.Mockito.mockStatic(com.google.firebase.auth.FirebaseAuth.class)) {
        statics.when(com.google.firebase.auth.FirebaseAuth::getInstance).thenReturn(firebaseAuth);

        service.deleteAccount(userId);
      }

      verify(accountWithdrawalTx).anonymize(userId);
      verify(firebaseAuth).deleteUser("google-uid");
    }
  }
}
