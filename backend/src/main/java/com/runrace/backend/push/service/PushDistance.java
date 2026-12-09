package com.runrace.backend.push.service;

import com.runrace.backend.common.DistanceUnit;
import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * 푸시 문구 자리표시자에 넣는 거리. 숫자와 단위는 {@link PushService}가 받는 사람의 거리 단위(km/mi)와
 * 언어로 렌더한다(push.distance.km / push.distance.mi) — 보내는 쪽은 미터만 넘긴다.
 */
public record PushDistance(long meters, int scale, RoundingMode rounding, boolean stripZeros) {

  /** 소수 1자리 반올림("5.0") — 방금 달린 거리. */
  public static PushDistance tenths(long meters) {
    return new PushDistance(meters, 1, RoundingMode.HALF_UP, false);
  }

  /** 정수 반올림("512") — 신발 누적 거리. */
  public static PushDistance whole(long meters) {
    return new PushDistance(meters, 0, RoundingMode.HALF_UP, false);
  }

  /**
   * 소수 1자리 올림, 끝자리 0 제거("6.8", "7") — 남은 거리. 올려야 "이만큼 뛰면 채운다"가 거짓이 되지 않는다.
   */
  public static PushDistance tenthsUp(long meters) {
    return new PushDistance(meters, 1, RoundingMode.CEILING, true);
  }

  /** 이 단위로 환산한 숫자 문자열(단위 표기 없음). */
  public String number(DistanceUnit unit) {
    BigDecimal value = BigDecimal.valueOf(meters).divide(unit.metersPerUnit(), scale, rounding);
    if (stripZeros) value = value.stripTrailingZeros();
    return value.toPlainString();
  }
}
