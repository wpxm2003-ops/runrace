package com.runrace.backend.observability.service;

import java.util.function.IntUnaryOperator;

/**
 * 보존 기간 정리 스케줄러들이 함께 쓰는 배치 삭제 루프. 한 문장에 {@value #BATCH_SIZE}건까지만 지워
 * 긴 락을 피하고, 한 회차에 {@value #MAX_BATCHES}배치까지만 돈다 — 밀린 양이 많아도 남은 것은 다음
 * 회차에 이어서 지운다.
 */
public final class BatchedPurge {
  /** 한 문장당 삭제 상한. */
  public static final int BATCH_SIZE = 1_000;
  /** 한 회차 배치 상한. */
  public static final int MAX_BATCHES = 50;

  private BatchedPurge() {}

  /**
   * @param deleteBatch 최대 {@code limit}건을 지우고 지운 건수를 돌려주는 삭제 한 번
   * @return 이번 회차에 지운 총 건수
   */
  public static int run(IntUnaryOperator deleteBatch) {
    int total = 0;
    for (int batch = 0; batch < MAX_BATCHES; batch++) {
      int deleted = deleteBatch.applyAsInt(BATCH_SIZE);
      total += deleted;
      if (deleted < BATCH_SIZE) break;
    }
    return total;
  }
}
