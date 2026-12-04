-- Health Connect(안드로이드 건강 허브)에서 가져온 러닝 기록.
--
-- 워치·삼성헬스·가민 커넥트 등이 Health Connect에 써 둔 러닝 세션을 사용자가 골라 가져온다.
-- 가져온 기록은 workout_type = 'IMPORTED'로 저장한다. 경로(path_json)가 없고 지난 운동을 나중에
-- 올리는 것이라, 실시간 GPS 기록만 전제로 한 기능(고스트 레이스·크루 대항전 채점)에서는 빠지고
-- 레이스 반영은 실내런과 같은 구성원 승인 절차를 거친다.
--
-- 같은 운동을 두 번 세지 않기 위한 1차 방어선은 (user_id, external_app, external_id) 부분 유니크
-- 인덱스다. 시간·거리가 겹치는 기존 기록과의 충돌 판정은 서버 코드(WorkoutImportService)가 한다.
alter table workout_session
  add column external_source varchar(20),
  add column external_app varchar(255),
  add column external_id varchar(255),
  add column imported_at timestamptz;

-- 출처 구분과 가져온 시각은 함께 있거나 함께 없다. 외부 앱·외부 ID도 짝으로 움직인다
-- (탈퇴 익명화가 둘을 함께 지운다). 외부 ID가 있으면 출처 구분도 반드시 있다.
-- IMPORTED 유형과 출처 구분은 서로를 함의한다.
alter table workout_session
  add constraint workout_session_external_source_pair
    check ((external_source is null) = (imported_at is null)),
  add constraint workout_session_external_key_pair
    check ((external_app is null) = (external_id is null)),
  add constraint workout_session_external_key_needs_source
    check (external_id is null or external_source is not null),
  add constraint workout_session_imported_type
    check ((workout_type = 'IMPORTED') = (external_source is not null));

create unique index uq_workout_session_user_external
  on workout_session (user_id, external_app, external_id)
  where external_id is not null;

comment on column workout_session.workout_type is '운동 종류(GPS/INDOOR/IMPORTED). IMPORTED는 외부 건강 허브에서 가져온 기록.';
comment on column workout_session.external_source is '가져온 출처 구분(HEALTH_CONNECT). 앱에서 직접 기록했으면 null.';
comment on column workout_session.external_app is '외부 기록을 만든 앱 패키지(예: com.sec.android.app.shealth). 탈퇴 시 null.';
comment on column workout_session.external_id is '외부 허브의 기록 ID(Health Connect record id). 중복 가져오기 차단 키. 탈퇴 시 null.';
comment on column workout_session.imported_at is '가져온 서버 시각. 앱에서 직접 기록했으면 null.';
