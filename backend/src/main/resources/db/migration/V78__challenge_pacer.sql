-- 페이서 봇 — 레이스에 붙는 가상 참가자 1명.
-- 사용자·참가자 행을 만들지 않고 레이스 행의 페이스 값 하나로만 표현한다. 진행 거리는 조회 시점에
-- 시작·종료 시각과 목표에서 계산한다(Pacer.java). 그래서 참가자 수·순위·우승자·전적·푸시·운영 지표
-- 어디에도 섞이지 않는다.
alter table challenge
  add column pacer_pace_sec int
    check (pacer_pace_sec is null or pacer_pace_sec between 180 and 900);

comment on column challenge.pacer_pace_sec is '페이서 봇 페이스(초/km). null이면 페이서 없음';
