-- 로그인 이메일 병합 조회(UserProvisioningService·KakaoAuthService → AppUserRepository.findMergeTarget*)용.
-- 유니크가 아니다: 미검증 이메일(예: 카카오 is_email_verified=false)로 가입하면 병합 없이 새 행이 생겨
-- 같은 이메일 행이 여럿일 수 있고, 조회는 그중 가장 먼저 가입한 활성 계정을 고른다.
-- 조회가 lower(email)이 아닌 email = ? 그대로라 표현식 인덱스가 아니라 컬럼 인덱스다.
-- 탈퇴 계정은 email을 null로 지우므로 null 행은 색인하지 않는다(email = ? 조건이 not null을 함의해 쓰인다).
create index if not exists idx_users_email on users (email) where email is not null;
