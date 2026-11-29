-- Removing Ascent and Deeple Studio from the database (undoes supabase/0016_ascent.sql).
-- You normally DON'T need this: rolling back the website (reverting the merge on main) is enough, because nothing in
-- Deeple Classic uses these tables or functions, and leaving them in place is harmless.
-- Run this only to remove Ascent completely. It DELETES every Ascent puzzle, schedule and player result, and the
-- Studio admin list, audit log and Classic edit history. Take a backup first.
-- Left in place on purpose (harmless, and Classic keeps working with them): log_event's wider list of event kinds,
-- and the 'ascent_launch' row in game_config.
begin;
drop function if exists public.ascent_day(int), public.ascent_progress(int, text), public.ascent_pick(int, text, int, text),
  public.ascent_dispute(int, text, text, text, text), public.ascent_stats(int, int), public.ascent_reveal(int, text),
  public.ascent_friends(int), public.ascent_ranking(int, text), public.ascent_history(), public.ascent_claim(text),
  public.ascent_practice(int), public.ascent_practice_days(),
  public.studio_whoami(), public.studio_ascent_save(text, jsonb, text), public.studio_ascent_list(), public.studio_ascent_get(text, int),
  public.studio_ascent_schedule(int, text, int, jsonb, jsonb, jsonb), public.studio_ascent_unschedule(int), public.studio_ascent_archive(text, boolean),
  public.studio_ascent_schedule_list(), public.studio_ascent_disputes(text), public.studio_dispute_set(bigint, text), public.studio_audit(int),
  public.studio_ascent_metrics(), public.studio_ascent_events(int), public.studio_classic_day(int), public.studio_classic_save(int, jsonb),
  public.studio_classic_restore(bigint), public.studio_classic_flags(int);
drop function if exists private.ascent_player(text), private.ascent_bits(int), private.ascent_latest_day(), private.ascent_oldest_open_day(),
  private.ascent_launch_ts(), private.audit(text, text, jsonb), private.require_admin(), private.is_admin();
drop table if exists public.ascent_disputes, public.ascent_results, public.ascent_picks, public.ascent_names, public.ascent_days, public.ascent_puzzles;
drop table if exists private.classic_history, private.audit_log, private.admins;
commit;
