-- 탈퇴한 계정의 로그인 uid(firebase_uid) 차단 기록.
-- 탈퇴하면 users.firebase_uid가 withdrawn:<id>로 바뀌어, 탈퇴 직전에 받은 Firebase ID 토큰이
-- 어느 행에도 걸리지 않고 "신규 가입"으로 빠질 수 있다. Firebase 계정 삭제가 실패하거나 커밋과 삭제
-- 사이 틈에도 빈 계정이 다시 생기지 않도록, 탈퇴 트랜잭션 안에서 uid와 탈퇴 시각만 남긴다.
-- 개인정보 최소화: 이메일·이름 없이 uid만. 보존 기간이 지나면 WithdrawnAuthUidRetentionScheduler가 지운다.
create table withdrawn_auth_uid (
  firebase_uid varchar(128) primary key,
  withdrawn_at timestamptz not null
);

create index idx_withdrawn_auth_uid_withdrawn_at on withdrawn_auth_uid (withdrawn_at);
