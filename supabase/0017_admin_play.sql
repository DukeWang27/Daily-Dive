-- Admins can play any Ascent day: past, today or upcoming, as many times as they like.
-- Unranked: the day comes with its masks and is scored in the browser, like a practice climb, and nothing is stored, so
-- rankings, statistics and streaks never change. Everyone else is refused (private.require_admin), so future puzzles
-- stay hidden from players. Safe to run twice.
create or replace function public.admin_ascent_day(p_day int) returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return (select jsonb_build_object('day', d.day, 'puzzle', d.public, 'solutions', d.solutions,
      'masks', (select jsonb_object_agg(key, jsonb_build_array(answer_id, name, mask)) from public.ascent_names where day = d.day))
    from public.ascent_days d where d.day = p_day);
end $$;
-- Every scheduled day for the admin list, with where each one stands.
create or replace function public.admin_ascent_days() returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'category', d.public->>'category',
      'state', case when d.day < private.ascent_oldest_open_day() then 'past' when d.day <= private.ascent_latest_day() then 'today' else 'upcoming' end) order by d.day)
    from public.ascent_days d), '[]'::jsonb);
end $$;
revoke all on function public.admin_ascent_day(int), public.admin_ascent_days() from public, anon;
grant execute on function public.admin_ascent_day(int), public.admin_ascent_days() to authenticated;
