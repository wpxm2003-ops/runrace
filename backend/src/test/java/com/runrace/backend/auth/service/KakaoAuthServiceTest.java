package com.runrace.backend.auth.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.google.firebase.FirebaseApp;
import com.google.firebase.auth.FirebaseAuth;
import com.runrace.backend.auth.service.KakaoPendingSignupStore.PendingKakaoSignup;
import com.runrace.backend.auth.service.UserProvisioningService.LoginIdentity;
import com.runrace.backend.common.ApiException;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.MockedStatic;
import org.springframework.test.util.ReflectionTestUtils;
import tools.jackson.databind.ObjectMapper;

/**
 * 카카오 "새 계정으로 시작" — 인가 코드는 한 번만 쓸 수 있어 보류 가입 토큰으로 잇는다.
 * (카카오 HTTP 교환 자체는 외부 의존이라 여기서는 다루지 않는다.)
 */
class KakaoAuthServiceTest {

  private final UserProvisioningService provisioning = mock(UserProvisioningService.class);
  private final KakaoPendingSignupStore store = new KakaoPendingSignupStore();
  private final KakaoAuthService service =
      new KakaoAuthService(provisioning, store, new ObjectMapper());

  interface Body {
    void run() throws Exception;
  }

  /** Firebase Admin 초기화·커스텀 토큰 발급만 가짜로 바꿔 끼운다. */
  private void withFirebase(Body body) throws Exception {
    ReflectionTestUtils.setField(service, "restApiKey", "test-key");
    FirebaseAuth firebaseAuth = mock(FirebaseAuth.class);
    when(firebaseAuth.createCustomToken(anyString())).thenAnswer(inv -> "custom-" + inv.getArgument(0));
    try (MockedStatic<FirebaseApp> apps = mockStatic(FirebaseApp.class);
         MockedStatic<FirebaseAuth> auths = mockStatic(FirebaseAuth.class)) {
      apps.when(FirebaseApp::getApps).thenReturn(List.of(mock(FirebaseApp.class)));
      auths.when(FirebaseAuth::getInstance).thenReturn(firebaseAuth);
      body.run();
    }
  }

  @Test
  void pendingTokenCreatesANewKakaoAccountWithTheFlag() throws Exception {
    withFirebase(() -> {
      String token = store.issue(new PendingKakaoSignup("kakao:42", "runner@example.com", "러너"));

      String customToken = service.createPendingAccount(token);

      assertEquals("custom-kakao:42", customToken);
      ArgumentCaptor<LoginIdentity> login = ArgumentCaptor.forClass(LoginIdentity.class);
      verify(provisioning).upsert(login.capture(), any());
      assertEquals("kakao:42", login.getValue().firebaseUid());
      assertEquals("runner@example.com", login.getValue().email());
      assertEquals("kakao", login.getValue().provider());
      assertEquals(true, login.getValue().emailVerified());
      assertEquals(true, login.getValue().createNewAccount());
    });
  }

  @Test
  void pendingTokenCannotBeReused() throws Exception {
    withFirebase(() -> {
      String token = store.issue(new PendingKakaoSignup("kakao:42", "runner@example.com", "러너"));
      service.createPendingAccount(token);

      ApiException ex = assertThrows(ApiException.class, () -> service.createPendingAccount(token));

      assertEquals("pending_signup_invalid", ex.code());
    });
  }

  @Test
  void forgedTokenCreatesNothing() throws Exception {
    withFirebase(() -> {
      ApiException ex = assertThrows(ApiException.class,
          () -> service.createPendingAccount("A".repeat(43)));

      assertEquals("pending_signup_invalid", ex.code());
      verify(provisioning, never()).upsert(any(), any());
    });
  }

  /** "원래 방법으로 로그인" — 버린 토큰으로는 새 계정을 만들 수 없다. */
  @Test
  void discardedTokenCreatesNothing() throws Exception {
    withFirebase(() -> {
      String token = store.issue(new PendingKakaoSignup("kakao:42", "runner@example.com", "러너"));
      service.discardPendingAccount(token);

      assertThrows(ApiException.class, () -> service.createPendingAccount(token));
      verify(provisioning, never()).upsert(any(), any());
    });
  }

  /** 설정이 깨져 있으면 토큰을 소모하지 않는다 — 고친 뒤 같은 토큰으로 이어갈 수 있다. */
  @Test
  void misconfigurationDoesNotBurnTheToken() throws Exception {
    String token = store.issue(new PendingKakaoSignup("kakao:42", null, null));

    ApiException ex = assertThrows(ApiException.class, () -> service.createPendingAccount(token));
    assertEquals("kakao_not_configured", ex.code());

    withFirebase(() -> assertEquals("custom-kakao:42", service.createPendingAccount(token)));
  }
}
