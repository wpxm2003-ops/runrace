-- 가입 경로(유입 출처) 기록.
--
-- 웹 첫 방문 주소의 utm_source·utm_medium·utm_campaign과 바깥 referrer 도메인을 클라이언트가
-- 보관했다가, 가입 직후 한 번 POST /api/me/acquisition으로 보낸다. 서버는 가입 24시간 안의
-- 계정에 한 번만 저장한다(기존 가입자 소급 없음, 덮어쓰기 없음).
--
-- 출처 값은 UTM 링크 전용이 아니다. 앱 안에서 만든 링크로 온 사용자도 같은 칸을 쓴다
-- (예: source=invite, campaign=race:<id>). 데려온 사람 같은 별도 정보는 그 기능이 따로 둔다.
--
-- 개인을 식별하는 값은 저장하지 않는다: referrer는 전체 주소가 아니라 도메인만(검색어·경로 제외),
-- IP·기기 정보·광고 ID는 받지 않는다. 탈퇴 익명화 뒤에도 남는다(집계용, 개인 식별 불가).
alter table users
  add column signup_source varchar(100),
  add column signup_medium varchar(100),
  add column signup_campaign varchar(150),
  add column signup_referrer_domain varchar(255),
  add column signup_source_recorded_at timestamptz;

-- 이 기능 배포 뒤에 가입했는지. 기존 행은 false, 이후 INSERT는 기본값 true가 된다
-- (컬럼 추가 시 기본값으로 기존 행을 채운 다음 기본값만 바꾼다). /sb 가입 경로 표는 true인
-- 가입자만 세어, 기능 이전 가입자가 "경로 없음"으로 섞이지 않게 한다.
alter table users add column signup_source_tracked boolean not null default false;
alter table users alter column signup_source_tracked set default true;

comment on column users.signup_source is '가입 경로 출처(utm_source 또는 앱 내부 링크 출처, 소문자). 없으면 null';
comment on column users.signup_medium is '가입 경로 매체(utm_medium, 소문자). 없으면 null';
comment on column users.signup_campaign is '가입 경로 캠페인(utm_campaign 또는 앱 내부 링크 대상, 예: race:123). 없으면 null';
comment on column users.signup_referrer_domain is '첫 방문의 바깥 referrer 도메인(www. 제외, 소문자). 없으면 null';
comment on column users.signup_source_recorded_at is '클라이언트가 가입 경로를 보고한 서버 시각. 값이 있으면 다시 쓰지 않는다. 모든 칸이 null이면 직접 유입';
comment on column users.signup_source_tracked is '가입 경로 수집(V77) 이후 가입자인지. 이전 가입자는 false';
