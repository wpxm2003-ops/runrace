package com.runrace.backend.auth.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.google.firebase.ErrorCode;
import com.google.firebase.auth.AuthErrorCode;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.FirebaseToken;
import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.auth.service.FirebaseUserService.NewAccountTokenCheck;
import com.runrace.backend.user.domain.AppUser;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InOrder;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

/**
 * Firebase 로그인 프로비저닝 — 탈퇴 직후 남은 ID 토큰이 빈 계정을 새로 만들지 못하게 하는 검증이
 * "신규 계정을 만들 때만" 붙는지 확인한다. 기존 사용자 경로에 네트워크 검증이 끼면 캐시 미스마다
 * Firebase 사용자 조회가 생긴다.
 */
@ExtendWith(MockitoExtension.class)
class FirebaseUserServiceTest {

  private static final String UID = "firebase-uid-1";

  @Mock UserProvisioningService userProvisioningService;
  @Mock NewAccountTokenCheck newAccountCheck;
  @InjectMocks FirebaseUserService service;

  private FirebaseToken token;

  @BeforeEach
  void token() {
    token = mock(FirebaseToken.class);
    when(token.getUid()).thenReturn(UID);
    when(token.getEmail()).thenReturn("runner@example.com");
    when(token.getName()).thenReturn("러너");
    when(token.getClaims()).thenReturn(
        Map.of("firebase", Map.of("sign_in_provider", "google.com")));
  }

  private static AppUser user() {
    return AppUser.builder()
        .id(UUID.randomUUID())
        .firebaseUid(UID)
        .nickname("닉")
        .createdAt(OffsetDateTime.now())
        .build();
  }

  @Test
  void existingUserSkipsTheRevocationCheck() throws Exception {
    AppUser existing = user();
    when(userProvisioningService.updateIfPresent(UID, "runner@example.com", "러너", "google.com"))
        .thenReturn(Optional.of(existing));

    AuthPrincipal principal = service.upsertAndCreatePrincipal(token, "ko", newAccountCheck);

    assertEquals(new AuthPrincipal(existing.getId(), UID), principal);
    verify(newAccountCheck, never()).verify();
    verify(userProvisioningService, never())
        .upsert(any(), any(), any(), any(), anyBoolean(), any());
  }

  /** 처음 보는 uid면 Firebase에 한 번 더 확인한 뒤에야 계정을 만든다(순서가 핵심). */
  @Test
  void newUidIsCheckedBeforeTheAccountIsCreated() throws Exception {
    when(token.isEmailVerified()).thenReturn(true);
    when(userProvisioningService.updateIfPresent(any(), any(), any(), any()))
        .thenReturn(Optional.empty());
    AppUser created = user();
    when(userProvisioningService.upsert(
        UID, "runner@example.com", "러너", "google.com", true, "en"))
        .thenReturn(created);

    AuthPrincipal principal = service.upsertAndCreatePrincipal(token, "en", newAccountCheck);

    assertEquals(new AuthPrincipal(created.getId(), UID), principal);
    InOrder order = inOrder(newAccountCheck, userProvisioningService);
    order.verify(newAccountCheck).verify();
    order.verify(userProvisioningService)
        .upsert(UID, "runner@example.com", "러너", "google.com", true, "en");
  }

  /** 탈퇴로 Firebase 계정이 지워졌으면(USER_NOT_FOUND) 계정을 만들지 않고 그대로 실패한다. */
  @Test
  void deletedFirebaseAccountDoesNotRecreateAUser() throws Exception {
    when(userProvisioningService.updateIfPresent(any(), any(), any(), any()))
        .thenReturn(Optional.empty());
    FirebaseAuthException deleted = new FirebaseAuthException(
        ErrorCode.NOT_FOUND, "no user record", null, null, AuthErrorCode.USER_NOT_FOUND);
    org.mockito.Mockito.doThrow(deleted).when(newAccountCheck).verify();

    FirebaseAuthException thrown = assertThrows(FirebaseAuthException.class,
        () -> service.upsertAndCreatePrincipal(token, "ko", newAccountCheck));

    assertSame(deleted, thrown);
    verify(userProvisioningService, never())
        .upsert(any(), any(), any(), any(), anyBoolean(), any());
  }

  @Test
  void revokedTokenDoesNotRecreateAUser() throws Exception {
    when(userProvisioningService.updateIfPresent(any(), any(), any(), any()))
        .thenReturn(Optional.empty());
    org.mockito.Mockito.doThrow(new FirebaseAuthException(
            ErrorCode.INVALID_ARGUMENT, "revoked", null, null, AuthErrorCode.REVOKED_ID_TOKEN))
        .when(newAccountCheck).verify();

    assertThrows(FirebaseAuthException.class,
        () -> service.upsertAndCreatePrincipal(token, "ko", newAccountCheck));

    verify(userProvisioningService, never())
        .upsert(any(), any(), any(), any(), anyBoolean(), any());
  }
}
