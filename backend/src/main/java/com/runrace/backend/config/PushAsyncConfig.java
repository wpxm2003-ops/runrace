package com.runrace.backend.config;

import jakarta.persistence.EntityManagerFactory;
import java.util.Map;
import java.util.concurrent.RejectedExecutionHandler;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.task.TaskDecorator;
import org.springframework.scheduling.annotation.EnableAsync;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

/**
 * 커밋 후 푸시 알림 리스너({@code notification/*Notifications})를 요청 스레드에서 떼어 내는 전용 실행기.
 *
 * <p>예전에는 {@code AFTER_COMMIT} 리스너가 요청 스레드에서 그대로 돌아, 수신자별 DB 조회와 FCM 호출이
 * 끝날 때까지 운동 저장 같은 응답이 늦어졌다. 리스너는
 * {@link com.runrace.backend.notification.AsyncPushListener @AsyncPushListener}(= {@code @Async(PUSH_EXECUTOR)}
 * + {@code @TransactionalEventListener(AFTER_COMMIT)})를 붙여 여기에 넘긴다 — 두 애너테이션을 따로 붙이지 않는다.
 * 이벤트는 커밋 전에 값(UUID·문자열·리스트)으로 다 꺼내 담은 record라 다른 스레드에서 읽어도 지연 로딩이
 * 없고, 리스너가 쓰는 조회·쓰기는 각자 자체 트랜잭션으로 돈다(요청의 트랜잭션·AuthContext에 기대지 않음).
 *
 * <ul>
 *   <li><b>크기</b>: 고정 {@value #POOL_SIZE}스레드 + 대기열 {@value #QUEUE_CAPACITY}건. 작업 단위는 이벤트
 *       하나(레이스 종료면 참가자 전원 발송까지)라 이 정도면 평시에는 대기열이 차지 않는다. 여러 스레드라
 *       이벤트 간 순서는 보장하지 않는다 — 리스너끼리 순서에 기대는 곳은 없다. 발송 이력으로 하루 한도를
 *       세는 리스너(WorkoutNotifications)는 원래도 동시 요청 사이에 check-then-act 틈이 있었고, 같은 사용자의
 *       연속 저장 사이로 그 틈이 조금 넓어졌다(드물게 한 통 더 갈 수 있음).
 *   <li><b>넘칠 때는 버리고 로그</b>: 대기열이 찬다는 건 FCM이 느리거나 막혔다는 뜻이다. CallerRuns로 요청
 *       스레드에서 대신 돌리면 바로 그때 요청 스레드가 FCM 타임아웃에 묶여, 떼어 낸 의미가 사라지고 장애가
 *       API 전체로 번진다. 푸시는 원래 best-effort(실패를 삼키고 기록만 함)라 유실을 택한다.
 *   <li><b>종료</b>: 대기 중인 푸시까지 마저 보낸다(최대 {@value #AWAIT_TERMINATION_SECONDS}초). 종료 중
 *       끝나는 요청이 넘긴 작업도 받는다. 작업이 JPA를 쓰므로 EntityManagerFactory보다 먼저 닫히게 한다.
 *   <li><b>MDC</b>: 요청 ID를 넘겨 받아 푸시 실패 로그에도 [req:…]가 찍힌다.
 * </ul>
 *
 * <p>application.yml의 {@code spring.task.execution.mode: force}는 이 빈이 생겨도 Boot 기본 실행기
 * (applicationTaskExecutor)를 유지하게 한다 — 이름 없는 {@code @Async}가 버리는 정책의 이 실행기로
 * 흘러들지 않게.
 */
@Configuration
@EnableAsync
public class PushAsyncConfig {
  private static final Logger log = LoggerFactory.getLogger(PushAsyncConfig.class);

  public static final String PUSH_EXECUTOR = "pushExecutor";
  static final int POOL_SIZE = 4;
  static final int QUEUE_CAPACITY = 1_000;
  static final int AWAIT_TERMINATION_SECONDS = 20;

  /**
   * @param entityManagerFactory 쓰지 않는다. 주입받는 것만으로 의존 관계가 등록돼, 종료 시 이 실행기가
   *     JPA보다 먼저 닫힌다 — 대기 중인 푸시를 마저 보내는 동안 리포지토리가 살아 있어야 한다.
   */
  @Bean(name = PUSH_EXECUTOR)
  public ThreadPoolTaskExecutor pushExecutor(EntityManagerFactory entityManagerFactory) {
    return newPushExecutor(POOL_SIZE, QUEUE_CAPACITY);
  }

  static ThreadPoolTaskExecutor newPushExecutor(int poolSize, int queueCapacity) {
    ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
    executor.setThreadNamePrefix("push-");
    executor.setCorePoolSize(poolSize);
    executor.setMaxPoolSize(poolSize);
    executor.setQueueCapacity(queueCapacity);
    executor.setRejectedExecutionHandler(new DropAndLog());
    executor.setTaskDecorator(new MdcTaskDecorator());
    executor.setWaitForTasksToCompleteOnShutdown(true);
    executor.setAwaitTerminationSeconds(AWAIT_TERMINATION_SECONDS);
    return executor;
  }

  /** 대기열이 차거나 종료된 뒤 들어온 푸시는 버린다 — 호출자(커밋 후 콜백)에 예외를 던지지 않는다. */
  static final class DropAndLog implements RejectedExecutionHandler {
    private final AtomicLong dropped = new AtomicLong();

    @Override
    public void rejectedExecution(Runnable task, ThreadPoolExecutor executor) {
      long total = dropped.incrementAndGet();
      log.warn("푸시 작업 버림 — 실행기 포화 또는 종료 중 (active={}, queued={}, 누적={})",
          executor.getActiveCount(), executor.getQueue().size(), total);
    }

    long droppedCount() {
      return dropped.get();
    }
  }

  /** 제출 시점의 MDC(요청 ID)를 작업 스레드로 옮기고, 끝나면 원래대로 비운다(풀 스레드 재사용). */
  static final class MdcTaskDecorator implements TaskDecorator {
    @Override
    public Runnable decorate(Runnable task) {
      Map<String, String> captured = MDC.getCopyOfContextMap();
      return () -> {
        Map<String, String> previous = MDC.getCopyOfContextMap();
        if (captured != null) {
          MDC.setContextMap(captured);
        } else {
          MDC.clear();
        }
        try {
          task.run();
        } finally {
          if (previous != null) {
            MDC.setContextMap(previous);
          } else {
            MDC.clear();
          }
        }
      };
    }
  }
}
