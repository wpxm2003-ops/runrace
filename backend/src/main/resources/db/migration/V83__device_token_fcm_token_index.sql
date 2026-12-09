-- 토큰 등록(DeviceTokenService.upsert)마다 같은 기기 토큰을 다른 계정에서 지우는
-- DeviceTokenRepository.deleteByFcmTokenAndOtherUser(fcm_token = ?)용. 앱 콜드 스타트마다 불리는데
-- V11에서 (user_id, platform, fcm_token) 유니크를 내린 뒤로 fcm_token 인덱스가 없어 전체 스캔이었다.
create index if not exists idx_device_token_fcm_token on device_token (fcm_token);
