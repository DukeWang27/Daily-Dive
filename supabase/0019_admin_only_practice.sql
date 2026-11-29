-- Replaying puzzles is for admins only. Practice climbs (past days with their masks, replayable) now require an admin,
-- like admin runs of any day. Players play each expedition once; past days' solutions stay visible after the day ends
-- through ascent_reveal. Safe to run twice.
create or replace function public.ascent_practice(p_day int) returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return (select case when count(*) = 0 then null else jsonb_build_object('day', p_day,
    'puzzle', (array_agg(d.public order by d.stage))[1],
    'masks', (select jsonb_object_agg(key, jsonb_build_array(answer_id, name, mask)) from public.ascent_names where day = p_day and stage = 1),
    'solutions', (array_agg(d.solutions order by d.stage))[1],
    'stages', jsonb_agg(jsonb_build_object('stage', d.stage, 'puzzle', d.public, 'solutions', d.solutions,
      'masks', (select jsonb_object_agg(key, jsonb_build_array(answer_id, name, mask)) from public.ascent_names n where n.day = d.day and n.stage = d.stage)) order by d.stage)) end
    from public.ascent_days d where d.day = p_day and p_day < private.ascent_oldest_open_day());
end $$;
create or replace function public.ascent_practice_days() returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'category', category, 'stages', stages) order by day desc), '[]'::jsonb)
    from (select day, string_agg(public->>'category', ' · ' order by stage) category, count(*) stages from public.ascent_days where day < private.ascent_oldest_open_day() group by day) x);
end $$;
revoke all on function public.ascent_practice(int), public.ascent_practice_days() from public, anon;
grant execute on function public.ascent_practice(int), public.ascent_practice_days() to authenticated;
