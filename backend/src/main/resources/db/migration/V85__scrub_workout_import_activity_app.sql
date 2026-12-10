-- The source app is only needed on the workout for import deduplication.
-- Remove legacy copies from activity history, including withdrawn accounts.
update user_activity_history
set metadata = metadata - 'externalApp'
where action_type = 'WORKOUT_IMPORTED'
  and jsonb_exists(metadata, 'externalApp');
