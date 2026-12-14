create table personal_run_challenge (
  user_id uuid primary key references users(id) on delete cascade,
  restarted_on date not null
);

create table personal_run_badge_view (
  user_id uuid references users(id) on delete cascade,
  badge varchar(32) not null,
  primary key (user_id, badge)
);

create table user_weekly_goal_history (
  user_id uuid references users(id) on delete cascade,
  week_start date not null,
  goal_type varchar(16) not null check (goal_type in ('DISTANCE', 'RUNS')),
  target_value int not null check (target_value > 0),
  primary key (user_id, week_start)
);

-- Only the latest known target is recoverable for existing accounts.
insert into user_weekly_goal_history (user_id, week_start, goal_type, target_value)
select g.user_id,
       date_trunc('week', g.updated_at at time zone coalesce(z.name, 'Asia/Seoul'))::date,
       g.goal_type, g.target_value
from user_weekly_goal g
join users u on u.id = g.user_id and u.withdrawn_at is null
left join pg_timezone_names z on z.name = u.time_zone;

create table personal_run_plan (
  user_id uuid primary key references users(id) on delete cascade,
  revision uuid not null,
  scheduled_at timestamptz,
  local_date date,
  local_time time,
  time_zone varchar(80),
  reminder_requested boolean not null,
  claimed_at timestamptz,
  cancelled boolean not null default false,
  check (
    (cancelled and scheduled_at is null and local_date is null and local_time is null
      and time_zone is null and not reminder_requested and claimed_at is null)
    or
    (not cancelled and scheduled_at is not null and local_date is not null and local_time is not null
      and time_zone is not null)
  )
);

create index idx_personal_run_plan_due on personal_run_plan (scheduled_at, user_id)
  where reminder_requested and claimed_at is null;

-- Apply the privacy rules even while an older server version is running after a rollback.
create function sync_personal_running_consent() returns trigger language plpgsql as $$
begin
  if new.withdrawn_at is not null and old.withdrawn_at is null then
    delete from personal_run_plan where user_id = new.id;
    delete from personal_run_badge_view where user_id = new.id;
    delete from personal_run_challenge where user_id = new.id;
    delete from user_weekly_goal_history where user_id = new.id;
  elsif old.push_enabled and not new.push_enabled then
    update personal_run_plan set reminder_requested = false where user_id = new.id and reminder_requested;
  end if;
  return new;
end;
$$;

create trigger sync_personal_running_consent
  after update of withdrawn_at, push_enabled on users
  for each row execute function sync_personal_running_consent();
