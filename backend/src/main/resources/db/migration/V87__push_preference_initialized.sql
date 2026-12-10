-- 푸시 수신 설정을 사용자가 이미 정했는지. false인 동안에만 첫 기기 토큰 등록 때 푸시를 자동으로 켠다
-- (DeviceTokenService.upsert → AppUserRepository.initializePushPreference). 한 번 정해지면 재로그인으로
-- 토큰이 다시 등록돼도 사용자가 끈 설정을 되돌리지 않는다.
alter table users
  add column push_preference_initialized boolean not null default false;

-- 기존 사용자는 실제로 정한 흔적이 있을 때만 true로 채운다 — 푸시가 켜져 있거나, 토큰이 등록된 적이 있거나
-- (예전 코드가 첫 토큰 때 켰으니 지금 꺼져 있다면 사용자가 끈 것), 켜고 끈 이력이 있는 경우.
-- 안드로이드 1.0.9~1.0.12의 R8 버그로 토큰을 한 번도 등록하지 못한 사용자는 false로 남겨,
-- 1.1.0에서 처음 토큰이 등록될 때 푸시가 켜지게 한다.
update users u
   set push_preference_initialized = true
 where u.push_enabled = true
    or exists (select 1 from device_token d where d.user_id = u.id)
    or exists (select 1 from user_activity_history h
                where h.actor_user_id = u.id
                  and h.action_type in ('PUSH_ENABLED', 'PUSH_DISABLED'));
