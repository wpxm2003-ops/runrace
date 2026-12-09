package com.runrace.backend.notification;

import com.runrace.backend.config.PushAsyncConfig;
import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import org.springframework.scheduling.annotation.Async;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * 커밋 후 푸시 리스너 — {@code @Async(PushAsyncConfig.PUSH_EXECUTOR)}와
 * {@code @TransactionalEventListener(phase = AFTER_COMMIT)}를 한 번에 붙인다.
 *
 * <p>둘을 따로 붙이면 한쪽만 빠뜨리기 쉽다. {@code @Async}가 빠지면 요청 스레드가 FCM을 기다리고,
 * 실행기 이름이 빠지면 Boot 기본 실행기로 가 버리는 정책({@link PushAsyncConfig})을 벗어난다.
 * 스프링은 두 애너테이션을 메타 애너테이션으로도 찾는다(병합 애너테이션 조회) — 실제로 커밋 뒤
 * {@code push-} 스레드에서 도는지는 PushListenerAsyncTest가 확인한다.
 *
 * <p>유실되면 안 되는 정리 작업(S3 이미지 삭제 등)에는 쓰지 않는다 — 포화 시 버려지는 실행기라서다.
 * 그런 리스너는 {@code @TransactionalEventListener}만 붙여 커밋 직후 요청 스레드에서 동기로 둔다.
 */
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
@Documented
@Async(PushAsyncConfig.PUSH_EXECUTOR)
@TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
public @interface AsyncPushListener {}
