package com.runrace.backend.invite.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.runrace.backend.invite.controller.RaceInviteController;
import com.runrace.backend.auth.AuthPrincipal;
import com.runrace.backend.invite.repository.RaceInviteRepository;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class RaceInviteServiceTest {
  /** 2026-12-04 12:00 KST. */
  private static final Instant NOW = Instant.parse("2026-12-04T03:00:00Z");

  private final RaceInviteRepository repository = mock(RaceInviteRepository.class);
  private final RaceInviteService service = new RaceInviteService(repository);

  @Test
  void recordsOnlyForAccountsCreatedWithinTheLast24Hours() {
    UUID invitee = UUID.randomUUID();
    UUID inviter = UUID.randomUUID();
    when(repository.recordIfFirst(eq(invitee), eq(inviter), eq(42L), any(), any())).thenReturn(true);

    assertTrue(service.record(invitee, inviter.toString(), 42L, NOW));

    verify(repository).recordIfFirst(
        invitee,
        inviter,
        42L,
        OffsetDateTime.parse("2026-12-04T03:00:00Z"),
        OffsetDateTime.parse("2026-12-03T03:00:00Z"));
  }

  /** 자기 자신을 초대자로 보내면 DB까지 가지 않고 거른다(DB 검사 제약도 막는다). */
  @Test
  void rejectsSelfInvite() {
    UUID me = UUID.randomUUID();

    assertFalse(service.record(me, me.toString(), 42L, NOW));
    assertFalse(service.record(me, "  " + me.toString().toUpperCase() + " ", 42L, NOW));

    verifyNoInteractions(repository);
  }

  /** 두 번째 보고(재전송·다른 사람 링크)는 저장소가 처음 한 번만 받아 false가 그대로 나간다. */
  @Test
  void duplicateReportIsNotRecordedAgain() {
    UUID invitee = UUID.randomUUID();
    UUID first = UUID.randomUUID();
    UUID second = UUID.randomUUID();
    when(repository.recordIfFirst(eq(invitee), eq(first), any(), any(), any())).thenReturn(true);
    when(repository.recordIfFirst(eq(invitee), eq(second), any(), any(), any())).thenReturn(false);

    assertTrue(service.record(invitee, first.toString(), 1L, NOW));
    assertFalse(service.record(invitee, second.toString(), 1L, NOW));
  }

  @Test
  void rejectsMalformedInviter() {
    UUID invitee = UUID.randomUUID();

    assertFalse(service.record(invitee, null, 1L, NOW));
    assertFalse(service.record(invitee, "", 1L, NOW));
    assertFalse(service.record(invitee, "not-a-uuid", 1L, NOW));
    // UUID.fromString이 받아 주는 짧은 형식도 링크 값으로는 받지 않는다.
    assertFalse(service.record(invitee, "1-1-1-1-1", 1L, NOW));

    verifyNoInteractions(repository);
  }

  @Test
  void ignoresInvalidChallengeId() {
    UUID invitee = UUID.randomUUID();
    UUID inviter = UUID.randomUUID();
    when(repository.recordIfFirst(any(), any(), any(), any(), any())).thenReturn(true);

    assertTrue(service.record(invitee, inviter.toString(), -5L, NOW));

    verify(repository).recordIfFirst(eq(invitee), eq(inviter), eq(null), any(), any());
  }

  @Test
  void parseUuidAcceptsOnlyCanonicalForm() {
    UUID id = UUID.randomUUID();
    assertEquals(id, RaceInviteService.parseUuid(id.toString()));
    assertNull(RaceInviteService.parseUuid(id.toString() + "0"));
  }

  @Test
  void controllerTreatsMissingBodyAsNotRecorded() {
    RaceInviteController controller = new RaceInviteController(service);

    var response = controller.record(new AuthPrincipal(UUID.randomUUID(), "uid"), null);

    assertFalse(response.recorded());
    verifyNoInteractions(repository);
  }

  @Test
  void invitedCountComesFromInviterRows() {
    UUID inviter = UUID.randomUUID();
    when(repository.countByInviter(inviter)).thenReturn(3L);

    assertEquals(3L, service.invitedCount(inviter));
  }
}
