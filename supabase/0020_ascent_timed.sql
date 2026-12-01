-- Ascent, timed: from day `timed_from` on, each camp is a race against the clock instead of three careful picks.
--   - Each stage (Base Camp, High Camp, Summit) gets 60 seconds. Seconds left when a stage ends carry over to the next.
--   - Any number of answers. An answer that meets at least one open hold takes every open hold it meets (combos still
--     pay); an answer that meets nothing open costs nothing and isn't stored.
--   - A stage ends when all six holds are taken, when its clock runs out, or when the player moves on early.
--   - The server keeps the clock (deadline per stage) and refuses answers after it, with a small allowance for the
--     network. Altitude is the score; seconds left at the end break ties in the rankings.
-- Earlier days keep the three-pick rules. Safe to run twice.

create table if not exists private.ascent_config (k text primary key, v int not null);
insert into private.ascent_config (k, v) values ('timed_from', 5), ('stage_ms', 60000), ('grace_ms', 2500) on conflict (k) do nothing;
create or replace function private.ascent_cfg(p_k text) returns int language sql stable set search_path = public, private as
  $$ select v from private.ascent_config where k = p_k $$;
create or replace function private.ascent_timed(p_day int) returns boolean language sql stable set search_path = public, private as
  $$ select p_day >= coalesce(private.ascent_cfg('timed_from'), 2147483647) $$;

-- Picks remember their stage (older picks: three per stage, by slot).
alter table public.ascent_picks add column if not exists stage smallint;
update public.ascent_picks set stage = (slot - 1) / 3 + 1 where stage is null;
alter table public.ascent_picks drop constraint if exists ascent_picks_slot_check;
alter table public.ascent_picks add constraint ascent_picks_slot_check check (slot between 1 and 18);
alter table public.ascent_results add column if not exists time_left_ms int;

-- One clock per player, day and stage.
create table if not exists public.ascent_clock (
  day int not null, player text not null, stage smallint not null check (stage between 1 and 3),
  started_at timestamptz not null default now(), deadline timestamptz not null, ended_at timestamptz, bank_ms int,
  primary key (day, player, stage));
alter table public.ascent_clock enable row level security;
revoke all on public.ascent_clock from anon, authenticated;

-- The stage being played (1-based), or null once every stage has ended.
create or replace function private.ascent_cur_stage(p_day int, p_player text) returns int language sql stable set search_path = public, private as $$
  select min(s)::int from generate_series(1, private.ascent_stages(p_day)) s
  where not exists (select 1 from public.ascent_clock c where c.day = p_day and c.player = p_player and c.stage = s and c.ended_at is not null)
$$;
-- Write the result once every stage has ended.
create or replace function private.ascent_finish(p_day int, p_player text) returns void language plpgsql set search_path = public, private as $$
declare per int := private.ascent_per_hold(p_day); total int := private.ascent_stages(p_day); allheld int; left_ms int;
begin
  if private.ascent_cur_stage(p_day, p_player) is not null then return; end if;
  select coalesce(sum(private.ascent_bits(m)), 0) into allheld from (select bit_or(mask) m from public.ascent_picks where day = p_day and player = p_player group by stage) x;
  select coalesce(bank_ms, 0) into left_ms from public.ascent_clock where day = p_day and player = p_player and stage = total;
  insert into public.ascent_results (day, player, user_id, holds, altitude, picks_used, gains, masks, names, summit, stages, time_left_ms)
  select p_day, p_player, coalesce(auth.uid(), (select user_id from public.ascent_picks where day = p_day and player = p_player and user_id is not null limit 1)),
    allheld, allheld * per, count(p.slot), coalesce(array_agg(p.gain order by p.slot) filter (where p.slot is not null), '{}'),
    coalesce(array_agg(p.mask order by p.slot) filter (where p.slot is not null), '{}'), coalesce(array_agg(p.name order by p.slot) filter (where p.slot is not null), '{}'),
    allheld = 6 * total, total, coalesce(left_ms, 0)
  from (select 1) one left join public.ascent_picks p on p.day = p_day and p.player = p_player
  on conflict do nothing;
end $$;
-- Close any stage whose clock has run out (players who closed the tab), then finish if that was the last.
create or replace function private.ascent_settle(p_day int, p_player text) returns void language plpgsql set search_path = public, private as $$
begin
  update public.ascent_clock set ended_at = deadline, bank_ms = 0
    where day = p_day and player = p_player and ended_at is null and now() > deadline + make_interval(secs => private.ascent_cfg('grace_ms') / 1000.0);
  if private.ascent_cur_stage(p_day, p_player) is null and not exists (select 1 from public.ascent_results where day = p_day and player = p_player) then perform private.ascent_finish(p_day, p_player); end if;
end $$;
create or replace function private.ascent_clock_json(p_day int, p_player text) returns jsonb language sql stable set search_path = public, private as $$
  select jsonb_build_object('stage', private.ascent_cur_stage(p_day, p_player), 'stage_ms', private.ascent_cfg('stage_ms'),
    'stages', coalesce((select jsonb_agg(jsonb_build_object('stage', stage, 'left_ms', case when ended_at is null then greatest(0, (extract(epoch from deadline - now()) * 1000)::int) else null end,
      'ended', ended_at is not null, 'bank_ms', bank_ms) order by stage) from public.ascent_clock where day = p_day and player = p_player), '[]'::jsonb))
$$;

-- ---------- Playing ----------
create or replace function public.ascent_day(p_day int) returns jsonb language sql stable security definer set search_path = public, private as $$
  select case when count(*) = 0 then null else jsonb_build_object('day', p_day, 'latest', private.ascent_latest_day(),
    'timed', private.ascent_timed(p_day), 'stage_ms', private.ascent_cfg('stage_ms'),
    'puzzle', (array_agg(d.public order by d.stage))[1],
    'stages', jsonb_agg(jsonb_build_object('stage', d.stage, 'puzzle', d.public) order by d.stage)) end
  from public.ascent_days d where d.day = p_day and p_day <= private.ascent_latest_day()
$$;
create or replace function public.ascent_progress(p_day int, p_player text) returns jsonb language plpgsql security definer set search_path = public, private as $$
declare v text := private.ascent_player(p_player);
begin
  if v is not null and private.ascent_timed(p_day) and p_day <= private.ascent_latest_day() then perform private.ascent_settle(p_day, v); end if;
  return jsonb_build_object('picks', coalesce((select jsonb_agg(jsonb_build_object('slot', slot, 'stage', stage, 'answer_id', answer_id, 'name', name, 'mask', mask, 'gain', gain) order by slot)
      from public.ascent_picks where day = p_day and player = v), '[]'::jsonb),
    'done', exists (select 1 from public.ascent_results where day = p_day and player = v),
    'next', case when private.ascent_timed(p_day) then null else private.ascent_next_slot(p_day, v) end,
    'clock', case when private.ascent_timed(p_day) then private.ascent_clock_json(p_day, v) end,
    'time_left_ms', (select time_left_ms from public.ascent_results where day = p_day and player = v));
end $$;

-- Start (or resume) the clock of the current stage. Seconds left from the stage before carry over.
create or replace function public.ascent_stage_start(p_day int, p_player text) returns jsonb language plpgsql security definer set search_path = public, private as $$
declare v text := private.ascent_player(p_player); s int; bank int;
begin
  if v is null then raise exception 'bad_player'; end if;
  if p_day is null or p_day > private.ascent_latest_day() or not exists (select 1 from public.ascent_days where day = p_day) then raise exception 'no_such_day'; end if;
  if not private.ascent_timed(p_day) then raise exception 'not_timed'; end if;
  perform private.ascent_settle(p_day, v);
  s := private.ascent_cur_stage(p_day, v);
  if s is not null and not exists (select 1 from public.ascent_clock where day = p_day and player = v and stage = s) then
    select coalesce(bank_ms, 0) into bank from public.ascent_clock where day = p_day and player = v and stage = s - 1;
    insert into public.ascent_clock (day, player, stage, deadline) values (p_day, v, s, now() + make_interval(secs => (private.ascent_cfg('stage_ms') + coalesce(bank, 0)) / 1000.0))
      on conflict do nothing;
  end if;
  return private.ascent_clock_json(p_day, v) || jsonb_build_object('done', exists (select 1 from public.ascent_results where day = p_day and player = v));
end $$;
-- Leave the current stage (time up on this device, or moving on early). Seconds left carry over.
create or replace function public.ascent_stage_end(p_day int, p_player text, p_stage int) returns jsonb language plpgsql security definer set search_path = public, private as $$
declare v text := private.ascent_player(p_player);
begin
  if v is null then raise exception 'bad_player'; end if;
  if not private.ascent_timed(p_day) then raise exception 'not_timed'; end if;
  update public.ascent_clock set ended_at = least(now(), deadline), bank_ms = greatest(0, (extract(epoch from deadline - now()) * 1000)::int)
    where day = p_day and player = v and stage = p_stage and ended_at is null;
  perform private.ascent_settle(p_day, v);
  perform private.ascent_finish(p_day, v);
  return private.ascent_clock_json(p_day, v) || jsonb_build_object('done', exists (select 1 from public.ascent_results where day = p_day and player = v));
end $$;

create or replace function private.ascent_pick_timed(p_day int, v_player text, p_stage int, p_name text) returns jsonb language plpgsql set search_path = public, private as $$
declare n public.ascent_names; held int; fresh int; per int := private.ascent_per_hold(p_day); s int; c public.ascent_clock; nslot int; stage_done boolean := false; fin boolean;
begin
  perform private.ascent_settle(p_day, v_player);
  if exists (select 1 from public.ascent_results where day = p_day and player = v_player) then raise exception 'already_finished'; end if;
  s := private.ascent_cur_stage(p_day, v_player);
  if s is null or p_stage <> s then raise exception 'wrong_stage'; end if;
  select * into c from public.ascent_clock where day = p_day and player = v_player and stage = s;
  if c.stage is null then raise exception 'not_started'; end if;
  if now() > c.deadline + make_interval(secs => private.ascent_cfg('grace_ms') / 1000.0) then raise exception 'time_up'; end if;
  select * into n from public.ascent_names where day = p_day and stage = s and key = private.norm(p_name);
  if n.key is null then raise exception 'unknown_name'; end if;
  if exists (select 1 from public.ascent_picks where day = p_day and player = v_player and stage = s and answer_id = n.answer_id) then raise exception 'already_picked'; end if;
  select coalesce(bit_or(mask), 0) into held from public.ascent_picks where day = p_day and player = v_player and stage = s;
  fresh := n.mask & ~held;
  if fresh <> 0 then
    select coalesce(max(slot), 0) + 1 into nslot from public.ascent_picks where day = p_day and player = v_player;
    insert into public.ascent_picks (day, player, user_id, slot, stage, answer_id, name, mask, gain)
      values (p_day, v_player, auth.uid(), nslot, s, n.answer_id, n.name, n.mask, private.ascent_bits(fresh) * per);
    held := held | n.mask;
    if held & 63 = 63 then
      stage_done := true;
      update public.ascent_clock set ended_at = least(now(), deadline), bank_ms = greatest(0, (extract(epoch from deadline - now()) * 1000)::int)
        where day = p_day and player = v_player and stage = s and ended_at is null;
      perform private.ascent_finish(p_day, v_player);
    end if;
  end if;
  fin := exists (select 1 from public.ascent_results where day = p_day and player = v_player);
  return jsonb_build_object('slot', nslot, 'stage', s, 'answer_id', n.answer_id, 'name', n.name, 'mask', n.mask, 'fresh', fresh,
    'gain', private.ascent_bits(fresh) * per, 'held', held, 'stored', fresh <> 0, 'stage_done', stage_done, 'done', fin,
    'clock', private.ascent_clock_json(p_day, v_player));
end $$;

-- Picks: the three-pick rules for earlier days, the timed rules from `timed_from` (then p_slot is the stage, 1-3).
create or replace function public.ascent_pick(p_day int, p_player text, p_slot int, p_name text) returns jsonb language plpgsql security definer set search_path = public, private as $$
declare v_player text := private.ascent_player(p_player); n public.ascent_names; held int := 0; fresh int; st int; nxt int; per int; allheld int; v_res public.ascent_results; total int;
begin
  if v_player is null then raise exception 'bad_player'; end if;
  if p_day is null or p_day > private.ascent_latest_day() or not exists (select 1 from public.ascent_days where day = p_day) then raise exception 'no_such_day'; end if;
  if private.ascent_timed(p_day) then return private.ascent_pick_timed(p_day, v_player, p_slot, p_name); end if;
  if exists (select 1 from public.ascent_results where day = p_day and player = v_player) then raise exception 'already_finished'; end if;
  nxt := private.ascent_next_slot(p_day, v_player);
  if nxt is null or p_slot <> nxt then raise exception 'wrong_slot'; end if;
  st := (p_slot - 1) / 3 + 1; per := private.ascent_per_hold(p_day); total := private.ascent_stages(p_day);
  select * into n from public.ascent_names where day = p_day and stage = st and key = private.norm(p_name);
  if n.key is null then raise exception 'unknown_name'; end if;
  if exists (select 1 from public.ascent_picks p where p.day = p_day and p.player = v_player and (p.slot - 1) / 3 + 1 = st and p.answer_id = n.answer_id) then raise exception 'already_picked'; end if;
  select coalesce(bit_or(mask), 0) into held from public.ascent_picks where day = p_day and player = v_player and (slot - 1) / 3 + 1 = st;
  fresh := n.mask & ~held;
  insert into public.ascent_picks (day, player, user_id, slot, stage, answer_id, name, mask, gain)
    values (p_day, v_player, auth.uid(), p_slot, st, n.answer_id, n.name, n.mask, private.ascent_bits(fresh) * per);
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

-- Rankings: altitude first, then seconds to spare.
create or replace function public.ascent_ranking(p_day int, p_scope text default 'global') returns jsonb language plpgsql stable security definer set search_path = public, private as $$
declare v uuid := auth.uid();
begin
  return coalesce((select jsonb_agg(x order by x.place, x.username) from (
    select p.username, r.altitude, r.holds, r.picks_used, r.time_left_ms, rank() over (order by r.altitude desc, coalesce(r.time_left_ms, 0) desc) as place
    from public.ascent_results r join public.profiles p on p.id = r.user_id
    where r.day = p_day and (p_scope <> 'friends' or r.user_id = v or r.user_id in (select case when a = v then b else a end from public.friendships where status = 'accepted' and (a = v or b = v)))
    order by r.altitude desc, coalesce(r.time_left_ms, 0) desc limit 100) x), '[]'::jsonb);
end $$;

-- Signing in after playing as a guest: the clock moves with the expedition.
create or replace function public.ascent_claim(p_player text) returns int language plpgsql security definer set search_path = public, private as $$
declare v uuid := private.me(); g text := 'g:' || p_player; moved int;
begin
  if p_player !~ '^[a-zA-Z0-9-]{6,64}$' then return 0; end if;
  update public.ascent_results r set user_id = v, player = v::text where r.player = g and not exists (select 1 from public.ascent_results x where x.day = r.day and x.user_id = v);
  get diagnostics moved = row_count;
  update public.ascent_picks p set user_id = v, player = v::text where p.player = g and not exists (select 1 from public.ascent_picks x where x.day = p.day and x.player = v::text);
  update public.ascent_clock c set player = v::text where c.player = g and not exists (select 1 from public.ascent_clock x where x.day = c.day and x.player = v::text);
  return moved;
end $$;

-- Admin runs say whether the day is timed (scored and timed in the browser).
create or replace function public.admin_ascent_day(p_day int) returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return (select case when count(*) = 0 then null else jsonb_build_object('day', p_day, 'timed', private.ascent_timed(p_day), 'stage_ms', private.ascent_cfg('stage_ms'),
    'puzzle', (array_agg(d.public order by d.stage))[1],
    'masks', (select jsonb_object_agg(key, jsonb_build_array(answer_id, name, mask)) from public.ascent_names where day = p_day and stage = 1),
    'solutions', (array_agg(d.solutions order by d.stage))[1],
    'stages', jsonb_agg(jsonb_build_object('stage', d.stage, 'puzzle', d.public, 'solutions', d.solutions,
      'masks', (select jsonb_object_agg(key, jsonb_build_array(answer_id, name, mask)) from public.ascent_names n where n.day = d.day and n.stage = d.stage)) order by d.stage)) end
    from public.ascent_days d where d.day = p_day);
end $$;

revoke all on function public.ascent_stage_start(int, text), public.ascent_stage_end(int, text, int) from public;
grant execute on function public.ascent_stage_start(int, text), public.ascent_stage_end(int, text, int) to anon, authenticated;
revoke all on function private.ascent_pick_timed(int, text, int, text), private.ascent_finish(int, text), private.ascent_settle(int, text) from public, anon, authenticated;
