create sequence workout_exploration_revision;
alter table workout_session add column exploration_revision bigint not null default 0;

create table workout_exploration_projection (
  workout_id bigint not null references workout_session(id) on delete cascade,
  algorithm_version int not null,
  route_revision bigint not null,
  cells text[] not null,
  primary key (workout_id, algorithm_version)
);

create function revise_workout_exploration_route() returns trigger language plpgsql as $$
begin
  if old.path_json is distinct from new.path_json
      or old.imported_route_json is distinct from new.imported_route_json then
    new.exploration_revision := nextval('workout_exploration_revision');
    delete from workout_exploration_projection where workout_id = old.id;
  end if;
  return new;
end;
$$;

create trigger revise_workout_exploration_route
before update of path_json, imported_route_json on workout_session
for each row execute function revise_workout_exploration_route();

create function clear_withdrawn_workout_exploration() returns trigger language plpgsql as $$
begin
  update workout_session set imported_route_json = null
    where user_id = new.id and imported_route_json is not null;
  delete from workout_exploration_projection p using workout_session w
    where p.workout_id = w.id and w.user_id = new.id;
  return new;
end;
$$;

create trigger clear_withdrawn_workout_exploration
after update of withdrawn_at on users
for each row when (old.withdrawn_at is null and new.withdrawn_at is not null)
execute function clear_withdrawn_workout_exploration();
