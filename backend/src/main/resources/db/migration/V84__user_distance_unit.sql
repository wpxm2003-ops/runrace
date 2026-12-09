-- 사용자 거리 단위(km/mi). 푸시 알림의 거리(라이벌·레이스 운동, 신발 교체, 주간 목표 잔여)를
-- 받는 사람 단위로 보내기 위해 쓴다. null = 앱이 아직 알려 주지 않음 → 푸시는 km로 보낸다.
alter table users
  add column distance_unit varchar(2);

alter table users
  add constraint ck_users_distance_unit check (distance_unit is null or distance_unit in ('km', 'mi'));
