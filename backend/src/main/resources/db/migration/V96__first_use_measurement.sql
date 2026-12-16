create table first_use_consent (
  user_id uuid primary key references users(id) on delete cascade,
  granted boolean not null,
  changed_at timestamptz not null,
  allow_pre_signup boolean not null
);

create table first_use_event (
  user_id uuid not null references first_use_consent(user_id) on delete cascade,
  event_id uuid not null,
  kind varchar(40) not null,
  occurred_at timestamptz not null,
  primary key (user_id, event_id)
);

create index idx_first_use_event_expiry on first_use_event (occurred_at);

create function erase_first_use_on_withdrawal() returns trigger language plpgsql as $$
begin
  if new.withdrawn_at is not null and old.withdrawn_at is null then
    delete from first_use_consent where user_id = new.id;
  end if;
  return new;
end;
$$;

create trigger erase_first_use_on_withdrawal
  after update of withdrawn_at on users
  for each row execute function erase_first_use_on_withdrawal();
