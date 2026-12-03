package com.runrace.backend.acquisition.dto;

import java.util.List;

/**
 * 관리자 대시보드 가입 경로 표. 가입 경로 수집(V77 배포) 뒤 가입자만 센다(탈퇴 회원 포함,
 * 운영자 제외).
 *
 * @param referenceTime 집계 시각(ISO-8601). "7일이 지났는지"를 이 시각으로 판정한다
 * @param totalSignups 표에 든 가입자 수 합계
 * @param rows 경로별 행, 가입자가 많은 순
 */
public record SignupSourceMetricsResponse(
    String referenceTime, long totalSignups, List<Row> rows) {

  /**
   * 경로 하나. 경로를 정하는 순서는 출처(source) → 바깥 referrer 도메인 → 직접 유입이다.
   *
   * <ul>
   *   <li>kind=source — 링크에 출처가 붙어 있었다(UTM 또는 앱 내부 링크). source·medium은 그 값
   *   <li>kind=referral — 출처는 없고 바깥 사이트에서 넘어왔다. source는 그 도메인, medium은 null
   *   <li>kind=direct — 출처도 referrer도 없었다(주소창·북마크·앱 바로 열기)
   *   <li>kind=unreported — 클라이언트가 경로를 보고하지 않았다(전송 실패, 기능 전 클라이언트 등)
   * </ul>
   *
   * @param signups 가입자 수
   * @param firstWorkout7d 가입 후 7일(7×24시간) 안에 첫 운동을 시작한 가입자 수. 아직 7일이 안 지난
   *     가입자도 이미 달렸으면 센다
   * @param eligible 가입 후 7일이 지나 판정이 끝난 가입자 수(비율의 분모)
   * @param firstWorkout7dEligible 판정이 끝난 가입자 중 7일 안에 첫 운동을 한 수(비율의 분자)
   */
  public record Row(
      String kind,
      String source,
      String medium,
      long signups,
      long firstWorkout7d,
      long eligible,
      long firstWorkout7dEligible) {}
}
