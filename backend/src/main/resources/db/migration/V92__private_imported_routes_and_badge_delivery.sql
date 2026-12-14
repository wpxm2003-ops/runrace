alter table workout_session add column imported_route_json jsonb;
alter table workout_session add constraint workout_imported_route_type
  check (imported_route_json is null or
    (workout_type = 'IMPORTED' and external_source = 'HEALTH_CONNECT'
      and jsonb_typeof(imported_route_json) = 'array'));

alter table personal_run_badge_view
  add column delivery_workout_id bigint references workout_session(id) on delete set null;
