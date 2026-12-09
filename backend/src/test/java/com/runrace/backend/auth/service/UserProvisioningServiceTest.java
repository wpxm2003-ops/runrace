package com.runrace.backend.auth.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.runrace.backend.auth.repository.WithdrawnAuthUidRepository;
import com.runrace.backend.auth.service.UserProvisioningService.LoginIdentity;
import com.runrace.backend.common.ApiException;
import com.runrace.backend.user.domain.AppUser;
import com.runrace.backend.user.repository.AppUserRepository;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.dao.DataIntegrityViolationException;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class UserProvisioningServiceTest {

  @Mock AppUserRepository appUserRepository;
  @Mock UserInsertTx userInsertTx;
  @Mock WithdrawnAuthUidRepository withdrawnAuthUidRepository;

  @InjectMocks UserProvisioningService service;

  private final String firebaseUid = "firebase:abc";
  private static final Instant NOW = Instant.parse("2026-12-09T03:00:00Z");

  private AppUser existing(String email, String displayName, String provider) {
    return existing(firebaseUid, email, displayName, provider);
  }

  private static AppUser existing(String uid, String email, String displayName, String provider) {
    return AppUser.builder()
        .id(UUID.randomUUID())
        .firebaseUid(uid)
        .email(email)
        .displayName(displayName)
        .provider(provider)
        .nickname("기존닉")
        .createdAt(OffsetDateTime.now())
        .build();
  }

  private LoginIdentity login(String email, String name, String provider, boolean verified) {
    return new LoginIdentity(firebaseUid, email, name, provider, verified, NOW, false);
  }

  private LoginIdentity newAccountLogin(String email, String name, String provider) {
    return new LoginIdentity(firebaseUid, email, name, provider, true, NOW, true);
  }

  private void noRowForUid() {
    when(appUserRepository.findByFirebaseUidForUpdate(firebaseUid)).thenReturn(Optional.empty());
  }

  private void insertSucceeds() {
    when(appUserRepository.existsByNicknameAndWithdrawnAtIsNull(any())).thenReturn(false);
    when(userInsertTx.insert(any())).thenAnswer(inv -> inv.getArgument(0));
  }

  private void sameEmailAccounts(String email, AppUser... users) {
    when(appUserRepository.findActiveByEmailOldestFirst(eq(email), any())).thenReturn(List.of(users));
  }

  private AppUser insertedUser() {
    ArgumentCaptor<AppUser> captor = ArgumentCaptor.forClass(AppUser.class);
    verify(userInsertTx).insert(captor.capture());
    return captor.getValue();
  }

  // ── 기존 사용자 upsert ───────────────────────────────────────────

  @Nested class ExistingUser {
    @Test void 변경없으면_저장안하고_그대로반환() {
      AppUser user = existing("e@x.com", "철수", "google");
      when(appUserRepository.findByFirebaseUidForUpdate(firebaseUid)).thenReturn(Optional.of(user));

      AppUser result = service.upsert(login("e@x.com", "철수", "google", true), "ko");

      assertSame(user, result);
      verify(appUserRepository, never()).save(any());
    }

    @Test void 이메일과이름이변경되면_업데이트후저장() {
      AppUser user = existing("old@x.com", "Old", "google");
      when(appUserRepository.findByFirebaseUidForUpdate(firebaseUid)).thenReturn(Optional.of(user));
      when(appUserRepository.save(user)).thenReturn(user);

      service.upsert(login("new@x.com", "New", "google", true), "ko");

      assertEquals("new@x.com", user.getEmail());
      assertEquals("New", user.getDisplayName());
      verify(appUserRepository).save(user);
    }

    @Test void 이름이빈값으로들어오면_기존이름유지() {
      AppUser user = existing("old@x.com", "기존이름", "google");
      when(appUserRepository.findByFirebaseUidForUpdate(firebaseUid)).thenReturn(Optional.of(user));
      when(appUserRepository.save(user)).thenReturn(user);

      // 이메일은 바뀌어 저장은 발생하되, 이름은 blank라 기존값 유지돼야 한다.
      service.upsert(login("new@x.com", "   ", "google", true), "ko");

      assertEquals("기존이름", user.getDisplayName());
    }

    @Test void 이메일이null로들어오면_기존이메일유지() {
      AppUser user = existing("old@x.com", "이름", "google");
      when(appUserRepository.findByFirebaseUidForUpdate(firebaseUid)).thenReturn(Optional.of(user));
      when(appUserRepository.save(user)).thenReturn(user);

      // 카카오 커스텀 토큰처럼 이메일 클레임이 없고 미인증으로 오는 경우 — 지우지 않는다.
      service.upsert(login(null, "새이름", "custom", false), "ko");

      assertEquals("old@x.com", user.getEmail());
    }

    /** 같은 로그인인데 이번엔 이메일이 인증되지 않았다 — 저장된 이메일을 지운다. */
    @Test void 미인증이메일로_다시들어오면_저장된이메일을_지운다() {
      AppUser user = existing("kakao@x.com", "이름", "kakao");
      when(appUserRepository.findByFirebaseUidForUpdate(firebaseUid)).thenReturn(Optional.of(user));
      when(appUserRepository.save(user)).thenReturn(user);

      service.upsert(login("kakao@x.com", "이름", "kakao", false), "ko");

      assertNull(user.getEmail());
      verify(appUserRepository).save(user);
    }

    @Test void provider가custom으로들어오면_기존provider유지() {
      // 카카오 로그인은 Firebase 커스텀 토큰이라 sign_in_provider가 "custom"으로 넘어온다.
      AppUser user = existing("e@x.com", "이름", "kakao");
      when(appUserRepository.findByFirebaseUidForUpdate(firebaseUid)).thenReturn(Optional.of(user));
      when(appUserRepository.save(user)).thenReturn(user);

      service.upsert(login("e@x.com", "새이름", "custom", true), "ko");

      assertEquals("kakao", user.getProvider());
    }

    @Test void provider가실제값으로들어오면_교체() {
      AppUser user = existing("e@x.com", "이름", "google");
      when(appUserRepository.findByFirebaseUidForUpdate(firebaseUid)).thenReturn(Optional.of(user));
      when(appUserRepository.save(user)).thenReturn(user);

      service.upsert(login("e@x.com", "이름", "apple", true), "ko");

      assertEquals("apple", user.getProvider());
    }

    /** 이미 있는 계정은 같은 이메일 다른 방식 계정이 있어도 안내 없이 그대로 로그인된다(기존 병합 계정 포함). */
    @Test void 기존계정은_같은이메일조회도_차단확인도_하지않는다() {
      AppUser user = existing("e@x.com", "이름", "google");
      when(appUserRepository.findByFirebaseUidForUpdate(firebaseUid)).thenReturn(Optional.of(user));

      service.upsert(login("e@x.com", "이름", "google", true), "ko");

      verify(appUserRepository, never()).findActiveByEmailOldestFirst(any(), any());
      verify(withdrawnAuthUidRepository, never()).findWithdrawnAt(any());
    }
  }

  // ── 기존 행만 갱신(updateIfPresent) ─────────────────────────────

  @Nested class UpdateIfPresent {
    @Test void 기존uid면_갱신해서_반환() {
      AppUser user = existing("old@x.com", "Old", "google");
      when(appUserRepository.findByFirebaseUidForUpdate(firebaseUid)).thenReturn(Optional.of(user));
      when(appUserRepository.save(user)).thenReturn(user);

      Optional<AppUser> result = service.updateIfPresent(login("new@x.com", "New", "google", true));

      assertSame(user, result.orElseThrow());
      assertEquals("new@x.com", user.getEmail());
    }

    /** 행이 없으면 가입하지 않는다 — 호출 측이 토큰을 다시 검증한 뒤 upsert한다. */
    @Test void 기존uid없으면_아무것도만들지않고_empty() {
      noRowForUid();

      Optional<AppUser> result = service.updateIfPresent(login("e@x.com", "이름", "google", true));

      assertTrue(result.isEmpty());
      verify(appUserRepository, never()).findActiveByEmailOldestFirst(any(), any());
      verify(userInsertTx, never()).insert(any());
    }
  }

  // ── 같은 이메일, 다른 로그인 방식 — 합치지 않고 안내 ──────────────────

  @Nested class SameEmailOtherProvider {
    @Test void 인증된이메일로_다른방식계정있으면_409와_방식목록() {
      noRowForUid();
      AppUser google = existing("google-uid", "shared@x.com", "구글", "google.com");
      sameEmailAccounts("shared@x.com", google);

      AccountExistsOtherProviderException ex = assertThrows(
          AccountExistsOtherProviderException.class,
          () -> service.upsert(login("shared@x.com", "카카오", "kakao", true), "ko"));

      assertEquals(409, ex.status().value());
      assertEquals("account_exists_other_provider", ex.code());
      assertEquals(List.of("google"), ex.providers());
      // 기존 계정은 건드리지 않는다(예전에는 uid를 덮어써 합쳤다).
      assertEquals("google-uid", google.getFirebaseUid());
      verify(appUserRepository, never()).save(any());
      verify(userInsertTx, never()).insert(any());
    }

    @Test void 방식목록은_중복없이_가입순이고_들어온방식은_뺀다() {
      noRowForUid();
      sameEmailAccounts("shared@x.com",
          existing("kakao:1", "shared@x.com", null, "kakao"),
          existing("g1", "shared@x.com", null, "google.com"),
          existing("kakao:2", "shared@x.com", null, "kakao"),
          existing("x", "shared@x.com", null, "custom"));

      AccountExistsOtherProviderException ex = assertThrows(
          AccountExistsOtherProviderException.class,
          () -> service.upsert(login("shared@x.com", null, "apple.com", true), "ko"));

      assertEquals(List.of("kakao", "google"), ex.providers());
    }

    /** 같은 방식(예: 다른 카카오 계정)뿐이면 안내하지 않고 새 계정을 만든다. */
    @Test void 같은방식계정뿐이면_안내없이_새계정() {
      noRowForUid();
      sameEmailAccounts("shared@x.com", existing("kakao:1", "shared@x.com", null, "kakao"));
      insertSucceeds();

      service.upsert(login("shared@x.com", "카카오", "kakao", true), "ko");

      assertEquals("shared@x.com", insertedUser().getEmail());
    }

    @Test void 새계정플래그면_다른방식계정이있어도_새계정을만든다() {
      noRowForUid();
      sameEmailAccounts("shared@x.com", existing("google-uid", "shared@x.com", "구글", "google.com"));
      insertSucceeds();

      AppUser created = service.upsert(newAccountLogin("shared@x.com", "카카오", "kakao"), "ko");

      AppUser inserted = insertedUser();
      assertSame(inserted, created);
      assertEquals(firebaseUid, inserted.getFirebaseUid());
      assertEquals("shared@x.com", inserted.getEmail());
      assertEquals("kakao", inserted.getProvider());
    }

    /** 미인증 이메일은 안내 대상이 아니고 저장도 하지 않는다 — 남의 이메일일 수 있다. */
    @Test void 미인증이메일이면_안내없이_새계정이고_email은null() {
      noRowForUid();
      insertSucceeds();

      service.upsert(login("shared@x.com", "카카오", "kakao", false), "ko");

      assertNull(insertedUser().getEmail());
      verify(appUserRepository, never()).findActiveByEmailOldestFirst(any(), any());
    }

    @Test void 이메일없으면_새로생성() {
      noRowForUid();
      insertSucceeds();

      service.upsert(login(null, "새이름", "google", false), "ko");

      assertNull(insertedUser().getEmail());
      verify(appUserRepository, never()).findActiveByEmailOldestFirst(any(), any());
    }

    @Test void 같은이메일계정이없으면_인증된이메일로_새계정() {
      noRowForUid();
      sameEmailAccounts("solo@x.com");
      insertSucceeds();

      service.upsert(login("solo@x.com", "러너", "google.com", true), "en");

      AppUser inserted = insertedUser();
      assertEquals("solo@x.com", inserted.getEmail());
      assertEquals("en", inserted.getLangCd());
    }

    @Test void provider정규화() {
      assertEquals("google", UserProvisioningService.normalizeProvider("google.com"));
      assertEquals("kakao", UserProvisioningService.normalizeProvider("kakao"));
      assertNull(UserProvisioningService.normalizeProvider("custom"));
      assertNull(UserProvisioningService.normalizeProvider(" "));
      assertNull(UserProvisioningService.normalizeProvider(null));
    }
  }

  // ── 탈퇴한 uid 재생성 차단 ─────────────────────────────────────────

  @Nested class WithdrawnUid {
    private final OffsetDateTime withdrawnAt = OffsetDateTime.ofInstant(NOW, ZoneOffset.UTC);

    /** 탈퇴 직후 남은 토큰(탈퇴 전에 인증된 세션) — Firebase 계정 삭제가 실패했어도 재생성하지 않는다. */
    @Test void 탈퇴전에_인증된세션이면_재생성거부() {
      noRowForUid();
      when(withdrawnAuthUidRepository.findWithdrawnAt(firebaseUid)).thenReturn(Optional.of(withdrawnAt));
      LoginIdentity leftover = new LoginIdentity(
          firebaseUid, null, null, "google.com", false, NOW.minusSeconds(600), false);

      ApiException ex = assertThrows(ApiException.class, () -> service.upsert(leftover, "ko"));

      assertEquals("account_withdrawn", ex.code());
      assertEquals(401, ex.status().value());
      verify(userInsertTx, never()).insert(any());
    }

    @Test void 인증시각을모르면_차단기록이있을때_거부() {
      noRowForUid();
      when(withdrawnAuthUidRepository.findWithdrawnAt(firebaseUid)).thenReturn(Optional.of(withdrawnAt));
      LoginIdentity unknownTime = new LoginIdentity(
          firebaseUid, null, null, "google.com", false, null, true);

      assertThrows(ApiException.class, () -> service.upsert(unknownTime, "ko"));
      verify(userInsertTx, never()).insert(any());
    }

    /** 탈퇴 뒤 새로 로그인한 경우(같은 카카오 계정으로 재가입 등)는 막지 않는다. */
    @Test void 탈퇴뒤에_새로인증한로그인은_가입된다() {
      noRowForUid();
      when(withdrawnAuthUidRepository.findWithdrawnAt(firebaseUid)).thenReturn(Optional.of(withdrawnAt));
      insertSucceeds();
      LoginIdentity fresh = new LoginIdentity(
          firebaseUid, null, "다시", "kakao", false, NOW.plusSeconds(60), false);

      service.upsert(fresh, "ko");

      verify(userInsertTx).insert(any());
    }
  }

  // ── 신규 생성 시 닉네임 충돌/경쟁 처리 ────────────────────────────

  @Nested class NicknameCollision {
    private final LoginIdentity anonymousLogin =
        new LoginIdentity("firebase:abc", null, null, "google", false, NOW, false);

    @Test void 닉네임이미존재하면_다음후보로재시도() {
      noRowForUid();
      when(appUserRepository.existsByNicknameAndWithdrawnAtIsNull(any())).thenReturn(true, false);
      AppUser created = existing(null, null, "google");
      when(userInsertTx.insert(any())).thenReturn(created);

      AppUser result = service.upsert(anonymousLogin, "ko");

      assertSame(created, result);
      verify(appUserRepository, times(2)).existsByNicknameAndWithdrawnAtIsNull(anyString());
      verify(userInsertTx, times(1)).insert(any());
    }

    @Test void 동시가입으로_같은uid행이미있으면_그행회수() {
      when(appUserRepository.existsByNicknameAndWithdrawnAtIsNull(any())).thenReturn(false);
      when(userInsertTx.insert(any())).thenThrow(new DataIntegrityViolationException("dup"));
      AppUser racedRow = existing(null, null, "google");
      when(appUserRepository.findByFirebaseUidForUpdate(firebaseUid))
          .thenReturn(Optional.empty(), Optional.of(racedRow));

      AppUser result = service.upsert(anonymousLogin, "ko");

      assertSame(racedRow, result);
      verify(userInsertTx, times(1)).insert(any());
    }

    @Test void 동시가입이지만_같은uid없으면_닉네임재시도() {
      when(appUserRepository.existsByNicknameAndWithdrawnAtIsNull(any())).thenReturn(false);
      AppUser created = existing(null, null, "google");
      when(userInsertTx.insert(any()))
          .thenThrow(new DataIntegrityViolationException("dup"))
          .thenReturn(created);
      when(appUserRepository.findByFirebaseUidForUpdate(firebaseUid))
          .thenReturn(Optional.empty(), Optional.empty());

      AppUser result = service.upsert(anonymousLogin, "ko");

      assertSame(created, result);
      verify(userInsertTx, times(2)).insert(any());
    }

    @Test void 모든시도실패하면_nickname_unavailable() {
      noRowForUid();
      when(appUserRepository.existsByNicknameAndWithdrawnAtIsNull(any())).thenReturn(false);
      when(userInsertTx.insert(any())).thenThrow(new DataIntegrityViolationException("dup"));

      ApiException ex = assertThrows(ApiException.class, () -> service.upsert(anonymousLogin, "ko"));

      assertEquals("nickname_unavailable", ex.code());
      verify(userInsertTx, times(10)).insert(any());
    }
  }
}
