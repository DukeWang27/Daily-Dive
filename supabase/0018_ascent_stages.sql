-- Ascent expeditions in stages: a day can have up to three puzzles climbed in order on the same mountain
-- (Base Camp, High Camp, Summit). Each stage has three picks and six holds; a stage ends after three picks or when all
-- six holds are secured, then the next stage opens. Picks are numbered 1-9 across the day (stage s uses picks 3s-2..3s).
-- On a one-stage day a hold is worth 1,000 m (6,000 m in all, as before); on a multi-stage day 500 m (9,000 m for three).
-- Days already scheduled keep working unchanged as one-stage days. Safe to run twice.

-- ---------- Tables ----------
alter table public.ascent_days add column if not exists stage smallint not null default 1;
alter table public.ascent_names add column if not exists stage smallint not null default 1;
do $$ begin
  if exists (select 1 from pg_constraint where conname = 'ascent_names_day_fkey') then alter table public.ascent_names drop constraint ascent_names_day_fkey; end if;
  if exists (select 1 from pg_constraint where conname = 'ascent_names_pkey') then alter table public.ascent_names drop constraint ascent_names_pkey; end if;
  if exists (select 1 from pg_constraint where conname = 'ascent_days_pkey' and pg_get_constraintdef(oid) not like '%stage%') then
    alter table public.ascent_days drop constraint ascent_days_pkey; alter table public.ascent_days add primary key (day, stage); end if;
  if not exists (select 1 from pg_constraint where conname = 'ascent_names_pkey') then alter table public.ascent_names add primary key (day, stage, key); end if;
  if not exists (select 1 from pg_constraint where conname = 'ascent_names_stage_fkey') then
    alter table public.ascent_names add constraint ascent_names_stage_fkey foreign key (day, stage) references public.ascent_days (day, stage) on delete cascade; end if;
  if not exists (select 1 from pg_constraint where conname = 'ascent_days_stage_check') then alter table public.ascent_days add constraint ascent_days_stage_check check (stage between 1 and 3); end if;
end $$;
alter table public.ascent_picks drop constraint if exists ascent_picks_slot_check;
alter table public.ascent_picks add constraint ascent_picks_slot_check check (slot between 1 and 9);
alter table public.ascent_results drop constraint if exists ascent_results_holds_check;
alter table public.ascent_results add constraint ascent_results_holds_check check (holds between 0 and 18);
alter table public.ascent_results add column if not exists stages smallint not null default 1;

-- ---------- Helpers ----------
create or replace function private.ascent_stages(p_day int) returns int language sql stable set search_path = public as
  $$ select coalesce(max(stage), 0)::int from public.ascent_days where day = p_day $$;
create or replace function private.ascent_per_hold(p_day int) returns int language sql stable set search_path = public, private as
  $$ select case when private.ascent_stages(p_day) > 1 then 500 else 1000 end $$;
-- The next pick this player may make on this day (1-9), or null when the expedition is over.
create or replace function private.ascent_next_slot(p_day int, p_player text) returns int language plpgsql stable set search_path = public, private as $$
declare s int; n int; h int; total int := private.ascent_stages(p_day);
begin
  for s in 1..total loop
    select count(*), coalesce(bit_or(mask), 0) into n, h from public.ascent_picks where day = p_day and player = p_player and (slot - 1) / 3 + 1 = s;
    if n < 3 and h <> 63 then return (s - 1) * 3 + n + 1; end if;
  end loop;
  return null;
end $$;

-- ---------- Playing ----------
create or replace function public.ascent_day(p_day int) returns jsonb language sql stable security definer set search_path = public, private as $$
  select case when count(*) = 0 then null else jsonb_build_object('day', p_day, 'latest', private.ascent_latest_day(),
    'puzzle', (array_agg(d.public order by d.stage))[1],
    'stages', jsonb_agg(jsonb_build_object('stage', d.stage, 'puzzle', d.public) order by d.stage)) end
  from public.ascent_days d where d.day = p_day and p_day <= private.ascent_latest_day()
$$;
create or replace function public.ascent_progress(p_day int, p_player text) returns jsonb language sql stable security definer set search_path = public, private as $$
  select jsonb_build_object('picks', coalesce((select jsonb_agg(jsonb_build_object('slot', slot, 'answer_id', answer_id, 'name', name, 'mask', mask, 'gain', gain) order by slot)
    from public.ascent_picks where day = p_day and player = private.ascent_player(p_player)), '[]'::jsonb),
    'done', exists (select 1 from public.ascent_results where day = p_day and player = private.ascent_player(p_player)),
    'next', private.ascent_next_slot(p_day, private.ascent_player(p_player)))
$$;
create or replace function public.ascent_pick(p_day int, p_player text, p_slot int, p_name text) returns jsonb language plpgsql security definer set search_path = public, private as $$
declare v_player text := private.ascent_player(p_player); n public.ascent_names; held int := 0; fresh int; st int; nxt int; per int; allheld int; v_res public.ascent_results; total int;
begin
  if v_player is null then raise exception 'bad_player'; end if;
  if p_day is null or p_day > private.ascent_latest_day() or not exists (select 1 from public.ascent_days where day = p_day) then raise exception 'no_such_day'; end if;
  if exists (select 1 from public.ascent_results where day = p_day and player = v_player) then raise exception 'already_finished'; end if;
  nxt := private.ascent_next_slot(p_day, v_player);
  if nxt is null or p_slot <> nxt then raise exception 'wrong_slot'; end if;
  st := (p_slot - 1) / 3 + 1; per := private.ascent_per_hold(p_day); total := private.ascent_stages(p_day);
  select * into n from public.ascent_names where day = p_day and stage = st and key = private.norm(p_name);
  if n.key is null then raise exception 'unknown_name'; end if;
  if exists (select 1 from public.ascent_picks p where p.day = p_day and p.player = v_player and (p.slot - 1) / 3 + 1 = st and p.answer_id = n.answer_id) then raise exception 'already_picked'; end if;
  select coalesce(bit_or(mask), 0) into held from public.ascent_picks where day = p_day and player = v_player and (slot - 1) / 3 + 1 = st;
  fresh := n.mask & ~held;
  insert into public.ascent_picks (day, player, user_id, slot, answer_id, name, mask, gain)
    values (p_day, v_player, auth.uid(), p_slot, n.answer_id, n.name, n.mask, private.ascent_bits(fresh) * per);
  held := held | n.mask;
  nxt := private.ascent_next_slot(p_day, v_player);
  if nxt is null then
    select coalesce(sum(private.ascent_bits(m)), 0) into allheld from (select bit_or(mask) m from public.ascent_picks where day = p_day and player = v_player group by (slot - 1) / 3) x;
    insert into public.ascent_results (day, player, user_id, holds, altitude, picks_used, gains, masks, names, summit, stages)
    select p_day, v_player, auth.uid(), allheld, allheld * per, count(*), array_agg(gain order by slot), array_agg(mask order by slot), array_agg(name order by slot), allheld = 6 * total, total
    from public.ascent_picks where day = p_day and player = v_player
    on conflict do nothing returning * into v_res;
  end if;
  return jsonb_build_object('slot', p_slot, 'stage', st, 'answer_id', n.answer_id, 'name', n.name, 'mask', n.mask, 'fresh', fresh, 'gain', private.ascent_bits(fresh) * per,
    'held', held, 'stage_done', held = 63 or p_slot % 3 = 0, 'next', nxt, 'done', nxt is null);
end $$;

-- ---------- After the expedition ----------
create or replace function public.ascent_stats(p_day int, p_altitude int default null) returns jsonb language sql stable security definer set search_path = public, private as $$
  with r as (select holds, altitude from public.ascent_results where day = p_day),
  h as (select g as holds, (select count(*) from r where r.holds = g) as n from generate_series(0, 6 * greatest(private.ascent_stages(p_day), 1)) g)
  select jsonb_build_object(
    'n', (select count(*) from r), 'per_hold', private.ascent_per_hold(p_day),
    'hist', (select jsonb_agg(n order by holds) from h),
    'mean', (select round(avg(altitude)) from r),
    'median', (select percentile_disc(0.5) within group (order by altitude) from r),
    'summit_pct', (select round(100.0 * count(*) filter (where holds = 6 * private.ascent_stages(p_day)) / nullif(count(*), 0), 1) from r),
    'below_pct', case when p_altitude is null then null else (select round(100.0 * count(*) filter (where altitude < p_altitude) / nullif(count(*), 0), 1) from r) end,
    'tied_pct', case when p_altitude is null then null else (select round(100.0 * count(*) filter (where altitude = p_altitude) / nullif(count(*), 0), 1) from r) end)
$$;
create or replace function public.ascent_reveal(p_day int, p_player text) returns jsonb language plpgsql stable security definer set search_path = public, private as $$
declare v text := private.ascent_player(p_player);
begin
  if not (p_day < private.ascent_oldest_open_day() or exists (select 1 from public.ascent_results where day = p_day and player = v)) then raise exception 'finish_first'; end if;
  return jsonb_build_object(
    'solutions', (select solutions from public.ascent_days where day = p_day and stage = 1),
    'conditions', (select public->'conditions' from public.ascent_days where day = p_day and stage = 1),
    'answers', (select coalesce(jsonb_agg(jsonb_build_array(answer_id, name, mask) order by answer_id), '[]'::jsonb) from public.ascent_names where day = p_day and stage = 1 and canon),
    'stages', (select jsonb_agg(jsonb_build_object('stage', d.stage, 'solutions', d.solutions,
        'answers', (select coalesce(jsonb_agg(jsonb_build_array(answer_id, name, mask) order by answer_id), '[]'::jsonb) from public.ascent_names n where n.day = d.day and n.stage = d.stage and canon)) order by d.stage)
      from public.ascent_days d where d.day = p_day),
    'popular', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'mask', mask, 'n', n) order by n desc), '[]'::jsonb) from (select name, mask, count(*) n from public.ascent_picks where day = p_day group by name, mask order by count(*) desc limit 12) x),
    'combos', (select coalesce(jsonb_agg(jsonb_build_object('names', names, 'n', n) order by n desc), '[]'::jsonb) from (select names, count(*) n from public.ascent_results where day = p_day and summit group by names order by count(*) desc limit 5) x),
    'efficient', (select count(*) from public.ascent_results where day = p_day and summit and picks_used < 3 * stages));
end $$;
create or replace function public.ascent_practice(p_day int) returns jsonb language sql stable security definer set search_path = public, private as $$
  select case when count(*) = 0 then null else jsonb_build_object('day', p_day,
    'puzzle', (array_agg(d.public order by d.stage))[1],
    'masks', (select jsonb_object_agg(key, jsonb_build_array(answer_id, name, mask)) from public.ascent_names where day = p_day and stage = 1),
    'solutions', (array_agg(d.solutions order by d.stage))[1],
    'stages', jsonb_agg(jsonb_build_object('stage', d.stage, 'puzzle', d.public, 'solutions', d.solutions,
      'masks', (select jsonb_object_agg(key, jsonb_build_array(answer_id, name, mask)) from public.ascent_names n where n.day = d.day and n.stage = d.stage)) order by d.stage)) end
  from public.ascent_days d where d.day = p_day and p_day < private.ascent_oldest_open_day()
$$;
create or replace function public.ascent_practice_days() returns jsonb language sql stable security definer set search_path = public, private as $$
  select coalesce(jsonb_agg(jsonb_build_object('day', day, 'category', category, 'stages', stages) order by day desc), '[]'::jsonb)
  from (select day, string_agg(public->>'category', ' · ' order by stage) category, count(*) stages from public.ascent_days where day < private.ascent_oldest_open_day() group by day) x
$$;
create or replace function public.admin_ascent_day(p_day int) returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return (select case when count(*) = 0 then null else jsonb_build_object('day', p_day,
    'puzzle', (array_agg(d.public order by d.stage))[1],
    'masks', (select jsonb_object_agg(key, jsonb_build_array(answer_id, name, mask)) from public.ascent_names where day = p_day and stage = 1),
    'solutions', (array_agg(d.solutions order by d.stage))[1],
    'stages', jsonb_agg(jsonb_build_object('stage', d.stage, 'puzzle', d.public, 'solutions', d.solutions,
      'masks', (select jsonb_object_agg(key, jsonb_build_array(answer_id, name, mask)) from public.ascent_names n where n.day = d.day and n.stage = d.stage)) order by d.stage)) end
    from public.ascent_days d where d.day = p_day);
end $$;
create or replace function public.admin_ascent_days() returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('day', day, 'category', category, 'stages', stages,
      'state', case when day < private.ascent_oldest_open_day() then 'past' when day <= private.ascent_latest_day() then 'today' else 'upcoming' end) order by day)
    from (select day, string_agg(public->>'category', ' · ' order by stage) category, count(*) stages from public.ascent_days group by day) x), '[]'::jsonb);
end $$;

-- ---------- Studio ----------
create or replace function public.studio_ascent_schedule_stage(p_day int, p_stage int, p_id text, p_version int, p_public jsonb, p_names jsonb, p_solutions jsonb) returns void language plpgsql security definer set search_path = public, private as $$
declare who uuid := private.require_admin();
begin
  if p_day <= private.ascent_latest_day() then raise exception 'day_already_begun'; end if;
  if p_stage not between 1 and 3 then raise exception 'bad_stage'; end if;
  if not exists (select 1 from public.ascent_puzzles where id = p_id and version = p_version) then raise exception 'no_such_puzzle'; end if;
  if jsonb_typeof(p_names) <> 'array' or jsonb_array_length(p_names) < 1 then raise exception 'needs_names'; end if;
  if jsonb_array_length(coalesce(p_public->'conditions', '[]'::jsonb)) <> 6 then raise exception 'needs_six_conditions'; end if;
  delete from public.ascent_days where day = p_day and stage = p_stage;
  insert into public.ascent_days (day, stage, puzzle_id, version, public, solutions, scheduled_by) values (p_day, p_stage, p_id, p_version, p_public, coalesce(p_solutions, '[]'::jsonb), who);
  insert into public.ascent_names (day, stage, key, answer_id, name, mask, canon)
    select p_day, p_stage, private.norm(x->>'name'), (x->>'answer_id')::int, x->>'name', (x->>'mask')::int,
      case jsonb_typeof(x->'canon') when 'boolean' then (x->>'canon')::boolean when 'string' then x->>'canon' = x->>'name' else false end
    from jsonb_array_elements(p_names) x where private.norm(x->>'name') <> '' and (x->>'mask')::int between 0 and 63
    on conflict (day, stage, key) do nothing;
  perform private.audit('ascent_schedule', 'day ' || p_day || ' stage ' || p_stage, jsonb_build_object('puzzle', p_id, 'version', p_version));
end $$;
create or replace function public.studio_ascent_schedule(p_day int, p_id text, p_version int, p_public jsonb, p_names jsonb, p_solutions jsonb) returns void language sql security definer set search_path = public, private as
  $$ select public.studio_ascent_schedule_stage(p_day, 1, p_id, p_version, p_public, p_names, p_solutions) $$;
create or replace function public.studio_ascent_schedule_list() returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return jsonb_build_object('latest', private.ascent_latest_day(), 'launch', (select value from public.game_config where key = 'ascent_launch'),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'stage', d.stage, 'puzzle', d.puzzle_id, 'version', d.version, 'category', d.public->>'category',
      'players', (select count(*) from public.ascent_results r where r.day = d.day), 'summit_pct', (select round(100.0 * count(*) filter (where summit) / nullif(count(*), 0)) from public.ascent_results r where r.day = d.day)) order by d.day, d.stage) from public.ascent_days d), '[]'::jsonb));
end $$;

do $$ declare f text; begin
  foreach f in array array['ascent_day(int)', 'ascent_progress(int, text)', 'ascent_pick(int, text, int, text)', 'ascent_stats(int, int)', 'ascent_reveal(int, text)', 'ascent_practice(int)', 'ascent_practice_days()'] loop
    execute format('revoke all on function public.%s from public', f); execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
  foreach f in array array['admin_ascent_day(int)', 'admin_ascent_days()', 'studio_ascent_schedule_stage(int, int, text, int, jsonb, jsonb, jsonb)', 'studio_ascent_schedule(int, text, int, jsonb, jsonb, jsonb)', 'studio_ascent_schedule_list()'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke all on function private.ascent_stages(int), private.ascent_per_hold(int), private.ascent_next_slot(int, text) from public, anon, authenticated;

-- A signed-in player's own expeditions, with each day's altitude and its top (6,000 m, or 9,000 m for three stages).
create or replace function public.ascent_history() returns jsonb language sql stable security definer set search_path = public, private as $$
  select coalesce(jsonb_agg(jsonb_build_object('day', r.day, 'holds', r.holds, 'picks', r.picks_used, 'altitude', r.altitude,
      'max', case when r.stages > 1 then 3000 * r.stages else 6000 end,
      'category', (select string_agg(d.public->>'category', ' · ' order by d.stage) from public.ascent_days d where d.day = r.day)) order by r.day desc), '[]'::jsonb)
  from public.ascent_results r where r.user_id = auth.uid() and auth.uid() is not null
$$;
revoke all on function public.ascent_history() from public, anon;
grant execute on function public.ascent_history() to authenticated;
