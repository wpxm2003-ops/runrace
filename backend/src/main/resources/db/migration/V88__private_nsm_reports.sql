-- Only links explicitly created by the owner exist in this table.
create table nsm_report_share (
  retest_id bigint primary key references nsm_retest_log(id) on delete cascade,
  token_digest bytea not null unique check (octet_length(token_digest) = 32),
  pace_change_sec integer not null,
  vdot_change_tenths integer not null
);

-- Withdrawals before this migration left NSM training data on anonymized accounts.
delete from nsm_session_log log using users u where log.user_id = u.id and u.withdrawn_at is not null;
delete from nsm_retest_log log using users u where log.user_id = u.id and u.withdrawn_at is not null;
delete from training_plan plan using users u where plan.user_id = u.id and u.withdrawn_at is not null;
