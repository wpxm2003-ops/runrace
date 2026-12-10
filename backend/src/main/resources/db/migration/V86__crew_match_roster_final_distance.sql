alter table crew_match_roster add column final_distance_m bigint;

comment on column crew_match_roster.final_distance_m is
  '대항전 종료 시 확정한 개인 거리(m). 기존 종료 결과에는 값이 없을 수 있다.';
