package com.runrace.backend.returnrun;

import com.runrace.backend.observability.service.ErrorLogService;
import com.runrace.backend.observability.service.SchedulerGuard;
import com.runrace.backend.push.service.PushService;
import com.runrace.backend.returnrun.PersonalRunRepository.Due;
import com.runrace.backend.user.repository.AppUserRepository;
import java.time.OffsetDateTime;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

@Component
@RequiredArgsConstructor
@Slf4j
public class PersonalRunReminder {
  public static final String TYPE = PushService.RUN_PLAN_TYPE;
  private final PersonalRunRepository repository;
  private final PersonalRunService plans;
  private final AppUserRepository users;
  private final PersonalRunTime time;
  private final TransactionTemplate transactions;
  private final ErrorLogService errors;
  private final PushService push;

  @Scheduled(cron = "${runrace.personal-running.reminder-cron:0 * * * * *}", zone = "UTC")
  public void tick() {
    OffsetDateTime now = time.now();
    for (Due due : repository.due(now, now.minusMinutes(15))) {
      SchedulerGuard.runIsolated(log, errors, TYPE, "Scheduled run reminder", null, () -> {
        // Commit before contacting FCM so an ambiguous result cannot cause a duplicate.
        if (Boolean.TRUE.equals(transactions.execute(tx -> repository.claimReminder(due, now)))) {
          transactions.executeWithoutResult(tx -> dispatch(due));
        }
      });
    }
  }

  private void dispatch(Due due) {
    if (!repository.lockActiveUser(due.userId())
        || !users.findPushEnabledById(due.userId()).orElse(false)) return;
    var plan = repository.plan(due.userId());
    OffsetDateTime now = time.now();
    if (plan == null || !plan.revision().equals(due.revision()) || !plan.reminderRequested()
        || plan.scheduledAt().isBefore(now.minusMinutes(15)) || plans.completed(due.userId(), plan, now)) return;
    push.sendLocalized(due.userId(), "personalRun.reminder.title", "personalRun.reminder.body",
        null, "/workout", TYPE);
  }
}
