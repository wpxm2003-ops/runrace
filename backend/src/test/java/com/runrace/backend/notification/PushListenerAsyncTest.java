package com.runrace.backend.notification;

import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import com.runrace.backend.challenge.repository.ChallengeMemberRepository;
import com.runrace.backend.config.PushAsyncConfig;
import com.runrace.backend.event.NudgeEvents;
import com.runrace.backend.event.WorkoutEvents;
import com.runrace.backend.push.repository.SystemPushHistoryRepository;
import com.runrace.backend.push.service.PushService;
import com.runrace.backend.rival.repository.RivalRepository;
import com.runrace.backend.upload.ImageUploadService;
import com.runrace.backend.user.repository.AppUserRepository;
import jakarta.persistence.EntityManagerFactory;
import java.lang.reflect.Method;
import java.time.Duration;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.scheduling.annotation.Async;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 푸시 리스너가 실제 스프링 배선(@EnableAsync + @TransactionalEventListener)에서 커밋 뒤 전용 실행기로
 * 넘어가는지 본다. 리스너 단위 테스트는 메서드를 직접 부르므로 이 배선을 태우지 않는다.
 */
class PushListenerAsyncTest {

  /** 커밋·롤백 콜백만 도는 가짜 트랜잭션 관리자 — DB 없이 AFTER_COMMIT 단계를 재현한다. */
  static class NoOpTransactionManager extends AbstractPlatformTransactionManager {
    @Override
    protected Object doGetTransaction() {
      return new Object();
    }

    @Override
    protected void doBegin(Object transaction, TransactionDefinition definition) {}

    @Override
    protected void doCommit(DefaultTransactionStatus status) {}

    @Override
    protected void doRollback(DefaultTransactionStatus status) {}
  }

  @Configuration
  @EnableTransactionManagement
  static class TxSupport {
    @Bean
    PlatformTransactionManager transactionManager() {
      return new NoOpTransactionManager();
    }
  }

  /** 푸시 실행기가 종료 순서를 위해 주입받는 EntityManagerFactory 자리(쓰지는 않음). */
  @Configuration
  static class JpaStub {
    @Bean
    EntityManagerFactory entityManagerFactory() {
      return mock(EntityManagerFactory.class);
    }
  }

  private final PushService pushService = mock(PushService.class);
  private final ImageUploadService imageUploadService = mock(ImageUploadService.class);
  private AnnotationConfigApplicationContext context;
  private TransactionTemplate tx;

  @BeforeEach
  void start() {
    context = new AnnotationConfigApplicationContext();
    // JpaStub을 맨 뒤에 둔다 — 의존 관계가 없으면 실행기가 먼저 만들어져 JPA보다 나중에 닫힌다.
    context.register(TxSupport.class, PushAsyncConfig.class,
        NudgeNotifications.class, WorkoutNotifications.class, JpaStub.class);
    context.registerBean(PushService.class, () -> pushService);
    context.registerBean(ImageUploadService.class, () -> imageUploadService);
    context.registerBean(RivalRepository.class, () -> mock(RivalRepository.class));
    context.registerBean(ChallengeMemberRepository.class, () -> mock(ChallengeMemberRepository.class));
    context.registerBean(SystemPushHistoryRepository.class, () -> mock(SystemPushHistoryRepository.class));
    context.registerBean(AppUserRepository.class, () -> mock(AppUserRepository.class));
    context.refresh();
    tx = new TransactionTemplate(context.getBean(PlatformTransactionManager.class));
  }

  @AfterEach
  void stop() {
    MDC.clear();
    context.close();
  }

  /**
   * 커밋한 쪽은 푸시를 기다리지 않는다 — 푸시가 막혀 있어도 트랜잭션이 끝나고 돌아온다.
   * 푸시는 push- 스레드에서, 제출 시점의 요청 ID를 들고 돈다.
   */
  @Test
  void pushRunsAfterCommitOnThePushExecutorWithoutBlockingTheCommitter() throws Exception {
    CountDownLatch release = new CountDownLatch(1);
    AtomicReference<String> thread = new AtomicReference<>();
    AtomicReference<String> requestId = new AtomicReference<>();
    doAnswer(inv -> {
      thread.set(Thread.currentThread().getName());
      requestId.set(MDC.get("requestId"));
      release.await(5, TimeUnit.SECONDS);
      return null;
    }).when(pushService).sendLocalized(any(), any(), any(), any());

    MDC.put("requestId", "req-7");
    tx.executeWithoutResult(s -> context.publishEvent(
        new NudgeEvents.NudgeSent(UUID.randomUUID(), "보낸이", "nudge.title", "nudge.preset.1")));
    MDC.clear();

    // 여기까지 왔는데 푸시는 아직 release를 기다리는 중이다 = 요청 스레드가 FCM을 기다리지 않는다.
    await().atMost(Duration.ofSeconds(5)).until(() -> thread.get() != null);
    assertTrue(thread.get().startsWith("push-"), thread.get());
    assertFalse(Thread.currentThread().getName().startsWith("push-"));
    assertEquals("req-7", requestId.get());
    release.countDown();
  }

  /** 다른 클래스의 리스너도 같은 합성 애너테이션(@AsyncPushListener)으로 커밋 뒤 push- 스레드에서 돈다. */
  @Test
  void importApprovalPushAlsoRunsOnThePushExecutor() {
    AtomicReference<String> thread = new AtomicReference<>();
    doAnswer(inv -> {
      thread.set(Thread.currentThread().getName());
      return null;
    }).when(pushService).sendLocalized(any(), any(), any(), any(), any());

    tx.executeWithoutResult(s -> context.publishEvent(new WorkoutEvents.ImportApprovalsRequestedEvent(
        42L, UUID.randomUUID(), List.of(UUID.randomUUID()), "러너", 1)));

    await().atMost(Duration.ofSeconds(5)).until(() -> thread.get() != null);
    assertTrue(thread.get().startsWith("push-"), thread.get());
  }

  /** 롤백된 트랜잭션의 이벤트는 실행기에 넘어가지도 않는다(AFTER_COMMIT 유지). */
  @Test
  void rolledBackEventIsNeverSubmitted() {
    tx.executeWithoutResult(s -> {
      context.publishEvent(
          new NudgeEvents.NudgeSent(UUID.randomUUID(), "보낸이", "nudge.title", "nudge.preset.1"));
      s.setRollbackOnly();
    });

    ThreadPoolTaskExecutor executor =
        context.getBean(PushAsyncConfig.PUSH_EXECUTOR, ThreadPoolTaskExecutor.class);
    assertEquals(0, executor.getThreadPoolExecutor().getTaskCount());
    verify(pushService, never()).sendLocalized(any(), any(), any(), any());
  }

  /**
   * 종료 순서 — 대기 중인 푸시를 마저 보낸 뒤에야 JPA(EntityManagerFactory)가 닫힌다. 반대면 종료 직전
   * 커밋된 운동의 푸시가 닫힌 리포지토리를 만나 실패한다.
   */
  @Test
  void queuedPushesDrainBeforeJpaShutsDown() throws Exception {
    EntityManagerFactory entityManagerFactory = context.getBean(EntityManagerFactory.class);
    AtomicBoolean pushFinished = new AtomicBoolean();
    AtomicReference<Boolean> finishedWhenJpaClosed = new AtomicReference<>();
    doAnswer(inv -> {
      Thread.sleep(200);
      pushFinished.set(true);
      return null;
    }).when(pushService).sendLocalized(any(), any(), any(), any());
    doAnswer(inv -> {
      finishedWhenJpaClosed.set(pushFinished.get());
      return null;
    }).when(entityManagerFactory).close();

    tx.executeWithoutResult(s -> context.publishEvent(
        new NudgeEvents.NudgeSent(UUID.randomUUID(), "보낸이", "nudge.title", "nudge.preset.1")));
    context.close();

    assertEquals(Boolean.TRUE, finishedWhenJpaClosed.get(), "JPA가 닫힐 때 푸시가 끝나 있어야 한다");
  }

  /** 같은 클래스라도 S3 정리는 동기 그대로 — 커밋에서 돌아왔을 때 이미 호출 스레드에서 끝나 있다. */
  @Test
  void imageCleanupStaysSynchronousOnTheCommittingThread() {
    AtomicReference<String> thread = new AtomicReference<>();
    doAnswer(inv -> {
      thread.set(Thread.currentThread().getName());
      return null;
    }).when(imageUploadService).delete(any());

    tx.executeWithoutResult(s ->
        context.publishEvent(new WorkoutEvents.WorkoutImageDeletedEvent("https://cdn/x.jpg")));

    assertNotNull(thread.get(), "커밋에서 돌아왔을 때 이미 실행돼 있어야 한다");
    assertEquals(Thread.currentThread().getName(), thread.get());
  }

  /**
   * 커밋 후 리스너 목록의 기준 — 푸시는 전용 실행기(@Async), S3 정리는 동기. 새 리스너가 생기면
   * 어느 쪽인지 정해서 여기에 반영하라는 뜻으로 둔다(무심코 동기 푸시가 다시 생기지 않게).
   * 푸시 리스너는 {@link AsyncPushListener} 합성 애너테이션으로 붙이므로 스프링과 같은 방식(병합
   * 애너테이션 조회)으로 찾는다 — 메서드에 직접 붙은 것만 보면 합성 애너테이션을 놓친다.
   */
  @Test
  void everyAfterCommitPushListenerIsAsyncOnThePushExecutor() {
    Set<String> syncCleanup = Set.of("onPrizeImagesOrphaned", "onCrewImageReplaced", "onWorkoutImageDeleted");
    List<Class<?>> listeners = List.of(
        ChallengeNotifications.class, CrewMatchNotifications.class, CrewNotifications.class,
        NudgeNotifications.class, WorkoutNotifications.class);
    int checked = 0;
    for (Class<?> type : listeners) {
      for (Method method : type.getDeclaredMethods()) {
        if (!AnnotatedElementUtils.hasAnnotation(method, TransactionalEventListener.class)) continue;
        TransactionalEventListener listener =
            AnnotatedElementUtils.findMergedAnnotation(method, TransactionalEventListener.class);
        Async async = AnnotatedElementUtils.findMergedAnnotation(method, Async.class);
        String name = type.getSimpleName() + "." + method.getName();
        assertEquals(TransactionPhase.AFTER_COMMIT, listener.phase(), name);
        if (syncCleanup.contains(method.getName())) {
          assertNull(async, name + " 는 동기 정리 리스너다");
        } else {
          assertNotNull(async, name + " 는 푸시 리스너라 @AsyncPushListener여야 한다");
          assertEquals(PushAsyncConfig.PUSH_EXECUTOR, async.value(), name);
        }
        checked++;
      }
    }
    assertEquals(21, checked, "리스너 수가 바뀌었다 — 동기/비동기 기준을 확인하고 갱신할 것");
  }
}
