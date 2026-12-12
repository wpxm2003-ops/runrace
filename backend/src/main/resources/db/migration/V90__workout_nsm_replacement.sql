-- Preserve the original GPS workout's validation inputs for delayed NSM log requests.
create table workout_nsm_replacement (
  original_workout_id bigint primary key,
  replacement_workout_id bigint not null references workout_session(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  ended_at timestamptz not null,
  duration_sec integer not null
);

create index idx_workout_nsm_replacement_target
  on workout_nsm_replacement (replacement_workout_id);
create index idx_workout_nsm_replacement_user
  on workout_nsm_replacement (user_id);
