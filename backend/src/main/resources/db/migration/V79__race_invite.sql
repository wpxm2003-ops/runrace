-- 대결 초대(데려온 사람) 기록.
--
-- 레이스 공유 링크에 보낸 사람(users.id)을 붙여(?inv=<id>) 보내고, 그 링크로 들어온 사람이
-- 가입하면 클라이언트가 가입 직후 한 번 POST /api/me/invite로 알린다. 서버는 가입 24시간 안의
-- 계정에만, 계정당 한 번 저장한다(기존 회원 소급 없음, 덮어쓰기 없음). 가입 경로 자체는
-- users.signup_*(V77)에 source=invite, campaign=race:<id>로 따로 남는다.
--
-- 보상·포인트는 없다. 초대받은 사람 기준 한 행이라(기본 키) 두 번째 초대자는 남지 않고,
-- 자기 자신은 초대자가 될 수 없다(검사 제약). 두 계정의 관계 정보라 둘 중 한 명이 탈퇴하면
-- 그 행을 지운다(가입 경로 집계는 users.signup_*로 남는다).
create table race_invite (
  invitee_id uuid primary key references users(id) on delete cascade,
  inviter_id uuid not null references users(id) on delete cascade,
  challenge_id bigint references challenge(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint race_invite_not_self check (invitee_id <> inviter_id)
);

-- 내가 데려온 친구 수(마이 페이지)와 관리자 집계가 초대자 기준으로 읽는다.
create index idx_race_invite_inviter on race_invite (inviter_id);

comment on table race_invite is '대결 초대 성사 기록. 초대받아 가입한 사람당 1행(보상 없음)';
comment on column race_invite.invitee_id is '링크로 들어와 가입한 사람';
comment on column race_invite.inviter_id is '링크를 보낸 사람(초대자). invitee와 같을 수 없다';
comment on column race_invite.challenge_id is '초대 링크의 레이스. 레이스가 지워지면 null';
comment on column race_invite.created_at is '초대를 기록한 서버 시각';
