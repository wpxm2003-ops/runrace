package com.runrace.backend.common;

import java.math.BigDecimal;

/** 사용자 거리 단위(users.distance_unit). 앱의 km/mi 설정과 같은 값이다. */
public enum DistanceUnit {
  KM("km", new BigDecimal("1000")),
  MI("mi", new BigDecimal("1609.344"));

  private final String code;
  private final BigDecimal metersPerUnit;

  DistanceUnit(String code, BigDecimal metersPerUnit) {
    this.code = code;
    this.metersPerUnit = metersPerUnit;
  }

  public String code() {
    return code;
  }

  public BigDecimal metersPerUnit() {
    return metersPerUnit;
  }

  /** "km"/"mi" → 단위. 그 밖의 값(null 포함)은 null. */
  public static DistanceUnit parse(String code) {
    if (code == null) return null;
    for (DistanceUnit unit : values()) {
      if (unit.code.equals(code)) return unit;
    }
    return null;
  }

  /** 저장값 → 단위. 미설정·알 수 없는 값은 km. */
  public static DistanceUnit orDefault(String code) {
    DistanceUnit unit = parse(code);
    return unit != null ? unit : KM;
  }
}
