package com.runrace.backend.push.service;

import static org.junit.jupiter.api.Assertions.assertEquals;

import com.runrace.backend.common.DistanceUnit;
import org.junit.jupiter.api.Test;

class PushDistanceTest {

  @Test void 방금_달린_거리는_소수_1자리_반올림이고_끝자리_0을_남긴다() {
    assertEquals("5.0", PushDistance.tenths(5_000).number(DistanceUnit.KM));
    assertEquals("5.1", PushDistance.tenths(5_050).number(DistanceUnit.KM));
    assertEquals("3.1", PushDistance.tenths(5_000).number(DistanceUnit.MI));
    assertEquals("26.2", PushDistance.tenths(42_195).number(DistanceUnit.MI));
  }

  @Test void 신발_누적은_정수로() {
    assertEquals("500", PushDistance.whole(500_000).number(DistanceUnit.KM));
    assertEquals("311", PushDistance.whole(500_000).number(DistanceUnit.MI));
  }

  @Test void 남은_거리는_0_1_단위로_올림하고_끝자리_0은_뺀다() {
    assertEquals("6.8", PushDistance.tenthsUp(6_750).number(DistanceUnit.KM));
    assertEquals("7", PushDistance.tenthsUp(7_000).number(DistanceUnit.KM));
    assertEquals("0.1", PushDistance.tenthsUp(1).number(DistanceUnit.KM));
    assertEquals("12.5", PushDistance.tenthsUp(12_450).number(DistanceUnit.KM));
    // 1,609m = 0.9998mi → 올림하면 1
    assertEquals("1", PushDistance.tenthsUp(1_609).number(DistanceUnit.MI));
    assertEquals("4.2", PushDistance.tenthsUp(6_750).number(DistanceUnit.MI));
  }

  @Test void 단위_코드_해석() {
    assertEquals(DistanceUnit.MI, DistanceUnit.parse("mi"));
    assertEquals(null, DistanceUnit.parse("miles"));
    assertEquals(DistanceUnit.KM, DistanceUnit.orDefault(null));
    assertEquals(DistanceUnit.KM, DistanceUnit.orDefault("x"));
  }
}
