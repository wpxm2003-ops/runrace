package com.runrace.backend.common;

import java.util.List;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;

/**
 * 관리자 집계에서 운영자 계정을 빼는 SQL 조각의 단일 출처. 재방문·가입 경로·대결 초대 집계가
 * 같은 기준을 쓴다. 쿼리는 사용자 테이블을 {@code u}로 별칭해야 한다.
 *
 * <p>탈퇴 익명화로 display_name이 null인 사용자는 반드시 포함해야 한다 — {@code NULL NOT IN (...)}은
 * true가 아니라 NULL이라 조건만 걸면 탈퇴 회원이 통째로 빠진다.
 */
public final class OperatorExclusion {
  public static final List<String> DASHBOARD_DISPLAY_NAMES = List.of("노광고", "방지훈", "배하영");

  private OperatorExclusion() {}

  /** 바인딩 이름. {@link #bind}가 같은 이름으로 값을 넣는다. */
  private static final String PARAM = "excludedNames";

  /** {@code " and (...)"} 조각. 제외할 이름이 없으면 빈 문자열. */
  public static String predicate(List<String> excludedNames) {
    if (isEmpty(excludedNames)) return "";
    return " and (u.display_name is null or u.display_name not in (:" + PARAM + "))";
  }

  /** {@link #predicate}가 참조하는 파라미터를 채운다. 같은 인스턴스를 돌려준다. */
  public static MapSqlParameterSource bind(
      MapSqlParameterSource params, List<String> excludedNames) {
    if (!isEmpty(excludedNames)) params.addValue(PARAM, excludedNames);
    return params;
  }

  private static boolean isEmpty(List<String> excludedNames) {
    return excludedNames == null || excludedNames.isEmpty();
  }
}
