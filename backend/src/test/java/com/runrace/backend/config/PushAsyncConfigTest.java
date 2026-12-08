package com.runrace.backend.config;

import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

/** 푸시 전용 실행기의 정책 — 포화 시 버림, MDC 전달·정리, 종료 시 대기열 소진. */
class PushAsyncConfigTest {

  private ThreadPoolTaskExecutor executor;

  @AfterEach
  void shutdown() {
    MDC.clear();
    if (executor != null) executor.shutdown();
  }

  private ThreadPoolTaskExecutor start(int poolSize, int queueCapacity) {
    executor = PushAsyncConfig.newPushExecutor(poolSize, queueCapacity);
    executor.initialize();
    return executor;
  }

  @Test
  void productionSettings() {
    ThreadPoolTaskExecutor bean = new PushAsyncConfig().pushExecutor(null);

    assertEquals("push-", bean.getThreadNamePrefix());
    assertEquals(PushAsyncConfig.POOL_SIZE, bean.getCorePoolSize());
    assertEquals(PushAsyncConfig.POOL_SIZE, bean.getMaxPoolSize());
    assertEquals(PushAsyncConfig.QUEUE_CAPACITY, bean.getQueueCapacity());
  }

  /** 대기열까지 차면 버린다 — 제출한 쪽(커밋 후 콜백 = 요청 스레드)에 예외도, 대기도 없다. */
  @Test
  void saturatedExecutorDropsWithoutThrowingOrBlocking() throws Exception {
    start(1, 1);
    CountDownLatch release = new CountDownLatch(1);
    AtomicInteger ran = new AtomicInteger();
    Runnable blocking = () -> {
      waitFor(release);
      ran.incrementAndGet();
    };

    executor.execute(blocking);   // 실행 중
    executor.execute(blocking);   // 대기열
    long before = System.nanoTime();
    assertDoesNotThrow(() -> executor.execute(ran::incrementAndGet)); // 버림
    assertTrue(System.nanoTime() - before < TimeUnit.SECONDS.toNanos(1), "제출이 막히면 안 된다");

    PushAsyncConfig.DropAndLog policy =
        (PushAsyncConfig.DropAndLog) executor.getThreadPoolExecutor().getRejectedExecutionHandler();
    assertEquals(1, policy.droppedCount());
    release.countDown();
    await().atMost(Duration.ofSeconds(5)).until(() -> ran.get() == 2);
  }

  /** 요청 ID(MDC)가 작업 스레드로 넘어가고, 끝나면 비워져 다음 작업에 새지 않는다. */
  @Test
  void mdcIsPropagatedAndClearedAfterTheTask() {
    start(1, 10);
    AtomicReference<String> first = new AtomicReference<>();
    AtomicReference<String> second = new AtomicReference<>("unset");

    MDC.put("requestId", "req-42");
    executor.execute(() -> first.set(MDC.get("requestId")));
    MDC.clear();
    executor.execute(() -> second.set(MDC.get("requestId"))); // 같은 스레드(풀 1개) 재사용

    await().atMost(Duration.ofSeconds(5)).until(() -> !"unset".equals(second.get()));
    assertEquals("req-42", first.get());
    assertNull(second.get());
  }

  /** 종료 때 대기 중인 푸시까지 마저 보낸다(waitForTasksToCompleteOnShutdown). */
  @Test
  void queuedTasksCompleteOnShutdown() {
    start(1, 10);
    AtomicInteger done = new AtomicInteger();
    for (int i = 0; i < 5; i++) {
      executor.execute(() -> {
        sleep(30);
        done.incrementAndGet();
      });
    }

    executor.destroy();

    assertEquals(5, done.get());
    executor = null;
  }

  private static void waitFor(CountDownLatch latch) {
    try {
      latch.await(5, TimeUnit.SECONDS);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    }
  }

  private static void sleep(long millis) {
    try {
      Thread.sleep(millis);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    }
  }
}
