package com.runrace.backend.firstuse;

import com.runrace.backend.auth.AuthPrincipal;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
class FirstUseIngestion {
  static final long BUCKET_SECONDS = 5;
  private static final Duration PRE_SIGNUP = Duration.ofMinutes(30);
  private static final Duration QUEUE_LIFETIME = Duration.ofHours(24);
  private static final Duration ACCOUNT_WINDOW = Duration.ofDays(7);
  private static final int MAX_ACCOUNT_EVENTS = 120;
  private static final Duration RETENTION = Duration.ofDays(37);

  private final FirstUseStore store;
  private final FirstUseSettings settings;

  @Transactional(readOnly = true)
  public Boolean consent(AuthPrincipal principal) {
    return store.account(principal, false).map(FirstUseStore.Account::granted).orElse(null);
  }

  @Transactional
  public boolean changeConsent(AuthPrincipal principal, boolean granted, Instant startedAt, Instant now) {
    if (granted && !settings.collectingAt(now)) return false;
    var account = store.account(principal, true).orElse(null);
    if (account == null) return false;
    if (startedAt != null) {
      if (startedAt.isBefore(now.minus(PRE_SIGNUP))
          || account.joinedAt().isBefore(startedAt) || account.joinedAt().isAfter(now)) {
        return false;
      }
      if (account.granted() != null) return account.granted() == granted && (!granted || account.allowPreSignup());
    }
    store.saveConsent(principal.userId(), granted, granted && startedAt != null, now);
    return true;
  }

  @Transactional
  public void ingest(AuthPrincipal principal, List<FirstUseEvent> events, Instant now) {
    if (!settings.collectingAt(now)) return;
    var account = store.account(principal, true).orElse(null);
    if (account == null || !Boolean.TRUE.equals(account.granted())) return;
    if (now.isAfter(account.joinedAt().plus(ACCOUNT_WINDOW).plus(QUEUE_LIFETIME))) return;
    int left = MAX_ACCOUNT_EVENTS - store.eventCount(principal.userId());
    for (FirstUseEvent event : events) {
      if (left <= 0) break;
      if (eligible(event, account, now)) left -= store.insert(principal.userId(), event);
    }
  }

  private boolean eligible(FirstUseEvent event, FirstUseStore.Account account, Instant now) {
    Instant at = event.at();
    if (at.isBefore(settings.collectionFrom()) || at.isBefore(now.minus(QUEUE_LIFETIME))
        || at.isAfter(now) || !at.isBefore(account.joinedAt().plus(ACCOUNT_WINDOW))) return false;
    boolean beforeSignup = at.isBefore(bucket(account.joinedAt()));
    boolean beforeConsent = at.isBefore(bucket(account.changedAt()));
    if (!beforeSignup && !beforeConsent) return true;
    return account.allowPreSignup() && event.kind().canPrecedeSignup()
        && !at.isBefore(bucket(account.joinedAt().minus(PRE_SIGNUP)))
        && !account.changedAt().isAfter(account.joinedAt().plus(PRE_SIGNUP));
  }

  private static Instant bucket(Instant time) {
    return Instant.ofEpochSecond(Math.floorDiv(time.getEpochSecond(), BUCKET_SECONDS) * BUCKET_SECONDS);
  }

  @Scheduled(cron = "0 35 4 * * *", zone = "UTC")
  public void expire() {
    store.expire(Instant.now().minus(RETENTION));
  }
}
