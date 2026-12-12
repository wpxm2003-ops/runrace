alter table training_plan add column last_assessment_at timestamptz;

update training_plan plan
set last_assessment_at = coalesce(
    (select max(retest.created_at) from nsm_retest_log retest where retest.user_id = plan.user_id),
    plan.created_at);

alter table training_plan
  alter column last_assessment_at set default now(),
  alter column last_assessment_at set not null;

-- V36 gave existing two-session plans the three-session default. Keep the two outer days.
update training_plan
set sub_t_days = '1,5'
where weekly_band is null and sessions_per_week = 2 and sub_t_days = '1,3,5';

alter table training_plan add constraint training_plan_session_count_matches_days
  check (sessions_per_week = cardinality(string_to_array(sub_t_days, ',')));
