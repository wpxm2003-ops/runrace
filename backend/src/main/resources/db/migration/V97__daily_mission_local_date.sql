-- Preserve the first accepted local date for legacy requests that omit the device wall clock.
alter table workout_session add column mission_local_date date;
