-- 0016: Ascent, Deeple's daily climbing puzzle ("three picks, six holds"), and Deeple Studio's admin role.
-- Safe to run again. Adds new tables and functions only: nothing in the underwater game (Deeple Classic) changes.
--
-- How a day works:
--   - Puzzles live in ascent_puzzles, one row per saved version (never edited in place: history is kept).
--   - Scheduling a puzzle for a day copies its answer bank into ascent_names (every name a player may commit, with the
--     six-bit mask of conditions that name meets) and pins that puzzle version to the day. Once the day has begun
--     anywhere, its schedule and names are frozen: scores are never changed after people have played.
--   - The game gets the day's public puzzle (category, rule, conditions, the names it can recognise) from
--     ascent_day(), with no masks: which conditions an answer meets is only known by committing it (ascent_pick).
--   - Each pick is stored as it is made and can't be changed; the expedition ends after three picks or the summit.
--   - Statistics (ascent_stats) are computed from real finished expeditions only.
-- Ascent days are numbered from their own launch date (game_config 'ascent_launch'), in the same way as Classic.

create schema if not exists private;

-- ---------- Admins (Deeple Studio) ----------
create table if not exists private.admins (user_id uuid primary key references auth.users (id) on delete cascade, added_at timestamptz not null default now());
create or replace function private.is_admin() returns boolean language sql stable security definer set search_path = public, private as
  $$ select auth.uid() is not null and exists (select 1 from private.admins where user_id = auth.uid()) $$;
create or replace function private.require_admin() returns uuid language plpgsql stable security definer set search_path = public, private as $$
begin
  if not private.is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  return auth.uid();
end $$;
create table if not exists private.audit_log (
  id bigint generated always as identity primary key, at timestamptz not null default now(), who uuid, action text not null,
  target text, detail jsonb not null default '{}'::jsonb
);
create or replace function private.audit(p_action text, p_target text, p_detail jsonb) returns void language sql security definer set search_path = public, private as
  $$ insert into private.audit_log (who, action, target, detail) values (auth.uid(), p_action, p_target, coalesce(p_detail, '{}'::jsonb)) $$;
create or replace function public.studio_whoami() returns jsonb language sql stable security definer set search_path = public, private as
  $$ select jsonb_build_object('admin', private.is_admin()) $$;
grant execute on function public.studio_whoami() to authenticated;

-- ---------- Ascent days ----------
insert into public.game_config values ('ascent_launch', '2026-12-01') on conflict (key) do nothing;
create or replace function private.ascent_launch_ts() returns timestamptz language sql stable set search_path = public as
  $$ select ((select value from public.game_config where key = 'ascent_launch')::date)::timestamp at time zone 'UTC' $$;
-- The newest Ascent day open anywhere (UTC+14 starts first), and the oldest still open (UTC-12 ends last).
create or replace function private.ascent_latest_day() returns int language sql stable set search_path = public, private as
  $$ select floor(extract(epoch from (now() + interval '14 hours' - private.ascent_launch_ts())) / 86400)::int + 1 $$;
create or replace function private.ascent_oldest_open_day() returns int language sql stable set search_path = public, private as
  $$ select floor(extract(epoch from (now() - interval '12 hours' - private.ascent_launch_ts())) / 86400)::int + 1 $$;

create table if not exists public.ascent_puzzles (
  id text not null check (id ~ '^[a-z0-9-]{1,40}$'),
  version int not null,
  data jsonb not null,                                  -- the whole puzzle: category, rule, six conditions, answer bank
  note text not null default '',
  saved_by uuid, saved_at timestamptz not null default now(),
  archived boolean not null default false,
  primary key (id, version)
);
create table if not exists public.ascent_days (
  day int primary key check (day >= 1),
  puzzle_id text not null, version int not null,
  public jsonb not null,                                -- what the game is sent: no masks, no facts
  solutions jsonb not null default '[]'::jsonb,         -- verified perfect and near-perfect combinations, for the reveal
  scheduled_by uuid, scheduled_at timestamptz not null default now(),
  foreign key (puzzle_id, version) references public.ascent_puzzles (id, version)
);
create table if not exists public.ascent_names (
  day int not null references public.ascent_days (day) on delete cascade,
  key text not null,                                    -- normalised name form (private.norm)
  answer_id int not null, name text not null, mask smallint not null check (mask between 0 and 63),
  canon boolean not null default false,                 -- the answer's main name (one per answer), used in reveals
  primary key (day, key)
);
alter table public.ascent_names add column if not exists canon boolean not null default false;
create table if not exists public.ascent_picks (
  day int not null, player text not null check (char_length(player) between 6 and 64), user_id uuid,
  slot smallint not null check (slot between 1 and 3),
  answer_id int not null, name text not null, mask smallint not null, gain int not null,
  created_at timestamptz not null default now(),
  primary key (day, player, slot)
);
create table if not exists public.ascent_results (
  id bigint generated always as identity primary key,
  day int not null, player text not null, user_id uuid references public.profiles (id) on delete set null,
  holds smallint not null check (holds between 0 and 6), altitude int not null, picks_used smallint not null,
  gains int[] not null, masks smallint[] not null, names text[] not null,
  summit boolean not null, created_at timestamptz not null default now(),
  unique (day, player)
);
create unique index if not exists ascent_results_user_day on public.ascent_results (day, user_id) where user_id is not null;
create table if not exists public.ascent_disputes (
  id bigint generated always as identity primary key, day int, player text not null, text text not null check (char_length(text) <= 80),
  kind text not null default 'missing' check (kind in ('missing', 'wrong', 'other')), note text check (char_length(note) <= 280),
  status text not null default 'open' check (status in ('open', 'accepted', 'rejected')), created_at timestamptz not null default now()
);
alter table public.ascent_puzzles enable row level security;
alter table public.ascent_days enable row level security;
alter table public.ascent_names enable row level security;
alter table public.ascent_picks enable row level security;
alter table public.ascent_results enable row level security;
alter table public.ascent_disputes enable row level security;
revoke all on public.ascent_puzzles, public.ascent_days, public.ascent_names, public.ascent_picks, public.ascent_disputes from anon, authenticated;
revoke all on public.ascent_results from anon, authenticated;
grant select on public.ascent_results to authenticated;
drop policy if exists "own ascent results" on public.ascent_results;
create policy "own ascent results" on public.ascent_results for select to authenticated using (user_id = auth.uid());

-- The player key: a signed-in player is their account; a guest is the random id their browser made.
create or replace function private.ascent_player(p_player text) returns text language sql stable security definer set search_path = public as
  $$ select coalesce(auth.uid()::text, case when p_player ~ '^[a-zA-Z0-9-]{6,64}$' then 'g:' || p_player end) $$;

-- ---------- Playing ----------
-- Today's puzzle as the game sees it: no masks or facts. Only for a day that has begun somewhere.
create or replace function public.ascent_day(p_day int) returns jsonb language sql stable security definer set search_path = public, private as $$
  select jsonb_build_object('day', d.day, 'puzzle', d.public, 'latest', private.ascent_latest_day())
  from public.ascent_days d where d.day = p_day and p_day <= private.ascent_latest_day()
$$;
-- Where this player is in a day: their picks so far (an interrupted expedition carries on from here).
create or replace function public.ascent_progress(p_day int, p_player text) returns jsonb language sql stable security definer set search_path = public, private as $$
  select jsonb_build_object('picks', coalesce((select jsonb_agg(jsonb_build_object('slot', slot, 'answer_id', answer_id, 'name', name, 'mask', mask, 'gain', gain) order by slot)
    from public.ascent_picks where day = p_day and player = private.ascent_player(p_player)), '[]'::jsonb),
    'done', exists (select 1 from public.ascent_results where day = p_day and player = private.ascent_player(p_player)))
$$;
-- Commit a pick. The name must be one of the day's names (the game only sends recognised names); it is stored at once,
-- can't be changed, and only then are its conditions revealed. Three picks, or the summit, finish the expedition.
create or replace function public.ascent_pick(p_day int, p_player text, p_slot int, p_name text) returns jsonb language plpgsql security definer set search_path = public, private as $$
declare v_player text := private.ascent_player(p_player); n public.ascent_names; held int := 0; fresh int; done int; r record; v_res public.ascent_results;
begin
  if v_player is null then raise exception 'bad_player'; end if;
  if p_day is null or p_day > private.ascent_latest_day() or not exists (select 1 from public.ascent_days where day = p_day) then raise exception 'no_such_day'; end if;
  if exists (select 1 from public.ascent_results where day = p_day and player = v_player) then raise exception 'already_finished'; end if;
  select count(*) into done from public.ascent_picks where day = p_day and player = v_player;
  if p_slot <> done + 1 or p_slot > 3 then raise exception 'wrong_slot'; end if;
  select * into n from public.ascent_names where day = p_day and key = private.norm(p_name);
  if n.key is null then raise exception 'unknown_name'; end if;
  if exists (select 1 from public.ascent_picks where day = p_day and player = v_player and answer_id = n.answer_id) then raise exception 'already_picked'; end if;
  select coalesce(bit_or(mask), 0) into held from public.ascent_picks where day = p_day and player = v_player;
  fresh := n.mask & ~held;
  insert into public.ascent_picks (day, player, user_id, slot, answer_id, name, mask, gain)
    values (p_day, v_player, auth.uid(), p_slot, n.answer_id, n.name, n.mask, private.ascent_bits(fresh) * 1000);
  held := held | n.mask;
  if p_slot = 3 or held = 63 then
    insert into public.ascent_results (day, player, user_id, holds, altitude, picks_used, gains, masks, names, summit)
    select p_day, v_player, auth.uid(), private.ascent_bits(held), private.ascent_bits(held) * 1000, count(*), array_agg(gain order by slot), array_agg(mask order by slot), array_agg(name order by slot), held = 63
    from public.ascent_picks where day = p_day and player = v_player
    on conflict do nothing returning * into v_res;
  end if;
  return jsonb_build_object('slot', p_slot, 'answer_id', n.answer_id, 'name', n.name, 'mask', n.mask, 'fresh', fresh, 'gain', private.ascent_bits(fresh) * 1000,
    'held', held, 'done', p_slot = 3 or held = 63);
end $$;
create or replace function private.ascent_bits(m int) returns int language sql immutable as
  $$ select (m & 1) + (m >> 1 & 1) + (m >> 2 & 1) + (m >> 3 & 1) + (m >> 4 & 1) + (m >> 5 & 1) $$;

-- A name the guide doesn't know yet: kept for an editor (Deeple Studio), costs the player nothing.
create or replace function public.ascent_dispute(p_day int, p_player text, p_text text, p_kind text default 'missing', p_note text default null) returns void language plpgsql security definer set search_path = public, private as $$
declare v text := private.ascent_player(p_player);
begin
  if v is null or char_length(coalesce(p_text, '')) not between 1 and 80 then return; end if;
  if (select count(*) from public.ascent_disputes where player = v and created_at > now() - interval '1 day') >= 30 then return; end if;
  insert into public.ascent_disputes (day, player, text, kind, note) values (p_day, v, p_text, case when p_kind in ('missing', 'wrong', 'other') then p_kind else 'other' end, left(p_note, 280));
end $$;

-- ---------- After the expedition ----------
-- The community: a histogram of finished expeditions by holds (0-6), the average and median altitude, the share who
-- reached the summit, and where a given altitude stands. Real results only. Percentile: the share of players who
-- scored strictly less ("outperformed"), with the tied share given separately.
create or replace function public.ascent_stats(p_day int, p_altitude int default null) returns jsonb language sql stable security definer set search_path = public, private as $$
  with r as (select holds, altitude from public.ascent_results where day = p_day),
  h as (select g as holds, (select count(*) from r where r.holds = g) as n from generate_series(0, 6) g)
  select jsonb_build_object(
    'n', (select count(*) from r),
    'hist', (select jsonb_agg(n order by holds) from h),
    'mean', (select round(avg(altitude)) from r),
    'median', (select percentile_disc(0.5) within group (order by altitude) from r),
    'summit_pct', (select round(100.0 * count(*) filter (where holds = 6) / nullif(count(*), 0), 1) from r),
    'below_pct', case when p_altitude is null then null else (select round(100.0 * count(*) filter (where altitude < p_altitude) / nullif(count(*), 0), 1) from r) end,
    'tied_pct', case when p_altitude is null then null else (select round(100.0 * count(*) filter (where altitude = p_altitude) / nullif(count(*), 0), 1) from r) end)
$$;
-- The reveal: verified perfect solutions, and what real players picked. Only for someone who has finished this day,
-- or for a day that has ended everywhere.
create or replace function public.ascent_reveal(p_day int, p_player text) returns jsonb language plpgsql stable security definer set search_path = public, private as $$
declare v text := private.ascent_player(p_player);
begin
  if not (p_day < private.ascent_oldest_open_day() or exists (select 1 from public.ascent_results where day = p_day and player = v)) then raise exception 'finish_first'; end if;
  return jsonb_build_object(
    'solutions', (select solutions from public.ascent_days where day = p_day),
    'conditions', (select public->'conditions' from public.ascent_days where day = p_day),
    'answers', (select coalesce(jsonb_agg(jsonb_build_array(answer_id, name, mask) order by answer_id), '[]'::jsonb) from public.ascent_names where day = p_day and canon),
    'popular', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'mask', mask, 'n', n) order by n desc), '[]'::jsonb) from (select name, mask, count(*) n from public.ascent_picks where day = p_day group by name, mask order by count(*) desc limit 12) x),
    'combos', (select coalesce(jsonb_agg(jsonb_build_object('names', names, 'n', n) order by n desc), '[]'::jsonb) from (select names, count(*) n from public.ascent_results where day = p_day and summit group by names order by count(*) desc limit 5) x),
    'efficient', (select count(*) from public.ascent_results where day = p_day and summit and picks_used <= 2));
end $$;
-- Friends' expeditions for a day, once you have finished it yourself.
create or replace function public.ascent_friends(p_day int) returns jsonb language plpgsql stable security definer set search_path = public, private as $$
declare v uuid := private.me();
begin
  if not exists (select 1 from public.ascent_results where day = p_day and user_id = v) then raise exception 'finish_first'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('username', p.username, 'altitude', r.altitude, 'holds', r.holds, 'gains', r.gains, 'names', r.names, 'masks', r.masks, 'summit', r.summit) order by r.altitude desc)
    from public.ascent_results r join public.profiles p on p.id = r.user_id
    where r.day = p_day and r.user_id in (select case when a = v then b else a end from public.friendships where status = 'accepted' and (a = v or b = v))), '[]'::jsonb);
end $$;
-- The day's ranking among signed-in players (ties share a place; no time tiebreak).
create or replace function public.ascent_ranking(p_day int, p_scope text default 'global') returns jsonb language plpgsql stable security definer set search_path = public, private as $$
declare v uuid := auth.uid();
begin
  return coalesce((select jsonb_agg(x order by x.place, x.username) from (
    select p.username, r.altitude, r.holds, r.picks_used, rank() over (order by r.altitude desc) as place
    from public.ascent_results r join public.profiles p on p.id = r.user_id
    where r.day = p_day and (p_scope <> 'friends' or r.user_id = v or r.user_id in (select case when a = v then b else a end from public.friendships where status = 'accepted' and (a = v or b = v)))
    order by r.altitude desc limit 100) x), '[]'::jsonb);
end $$;
-- A signed-in player's own expeditions (for their statistics, streaks and achievements on any device).
create or replace function public.ascent_history() returns jsonb language sql stable security definer set search_path = public, private as $$
  select coalesce(jsonb_agg(jsonb_build_object('day', r.day, 'holds', r.holds, 'picks', r.picks_used, 'category', d.public->>'category') order by r.day desc), '[]'::jsonb)
  from public.ascent_results r left join public.ascent_days d on d.day = r.day where r.user_id = auth.uid() and auth.uid() is not null
$$;
-- Signing in after playing as a guest: the device's expedition for that day moves to the account (once).
create or replace function public.ascent_claim(p_player text) returns int language plpgsql security definer set search_path = public, private as $$
declare v uuid := private.me(); g text := 'g:' || p_player; moved int;
begin
  if p_player !~ '^[a-zA-Z0-9-]{6,64}$' then return 0; end if;
  update public.ascent_results r set user_id = v, player = v::text where r.player = g and not exists (select 1 from public.ascent_results x where x.day = r.day and x.user_id = v);
  get diagnostics moved = row_count;
  update public.ascent_picks p set user_id = v, player = v::text where p.player = g and not exists (select 1 from public.ascent_picks x where x.day = p.day and x.player = v::text);
  return moved;
end $$;
-- Practice: past days only (never a future one), with masks, scored in the browser and stored nowhere.
create or replace function public.ascent_practice(p_day int) returns jsonb language sql stable security definer set search_path = public, private as $$
  select jsonb_build_object('day', d.day, 'puzzle', d.public, 'masks', (select jsonb_object_agg(key, jsonb_build_array(answer_id, name, mask)) from public.ascent_names where day = d.day), 'solutions', d.solutions)
  from public.ascent_days d where d.day = p_day and p_day < private.ascent_oldest_open_day()
$$;
create or replace function public.ascent_practice_days() returns jsonb language sql stable security definer set search_path = public, private as $$
  select coalesce(jsonb_agg(jsonb_build_object('day', day, 'category', public->>'category') order by day desc), '[]'::jsonb) from public.ascent_days where day < private.ascent_oldest_open_day()
$$;

-- ---------- Deeple Studio (admins only; every change audited and versioned) ----------
create or replace function public.studio_ascent_save(p_id text, p_data jsonb, p_note text default '') returns int language plpgsql security definer set search_path = public, private as $$
declare who uuid := private.require_admin(); v int;
begin
  if p_id !~ '^[a-z0-9-]{1,40}$' then raise exception 'bad_id'; end if;
  if jsonb_array_length(coalesce(p_data->'conditions', '[]'::jsonb)) <> 6 then raise exception 'needs_six_conditions'; end if;
  if jsonb_typeof(p_data->'answers') <> 'array' or jsonb_array_length(p_data->'answers') < 1 then raise exception 'needs_answers'; end if;
  if pg_column_size(p_data) > 5000000 then raise exception 'too_big'; end if;
  select coalesce(max(version), 0) + 1 into v from public.ascent_puzzles where id = p_id;
  insert into public.ascent_puzzles (id, version, data, note, saved_by) values (p_id, v, p_data, left(coalesce(p_note, ''), 500), who);
  perform private.audit('ascent_save', p_id || ' v' || v, jsonb_build_object('note', p_note));
  return v;
end $$;
create or replace function public.studio_ascent_list() returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(x order by x.id) from (
    select p.id, max(p.version) as version, (array_agg(p.data->>'category' order by p.version desc))[1] as category, (array_agg(p.data->'conditions' order by p.version desc))[1] as conditions,
      (array_agg(p.saved_at order by p.version desc))[1] as saved_at, bool_or(p.archived) as archived,
      (select jsonb_agg(day order by day) from public.ascent_days d where d.puzzle_id = p.id) as days
    from public.ascent_puzzles p group by p.id) x), '[]'::jsonb);
end $$;
create or replace function public.studio_ascent_get(p_id text, p_version int default null) returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return (select jsonb_build_object('id', id, 'version', version, 'data', data, 'note', note, 'saved_at', saved_at,
      'versions', (select jsonb_agg(jsonb_build_object('version', version, 'note', note, 'saved_at', saved_at) order by version desc) from public.ascent_puzzles where id = p_id))
    from public.ascent_puzzles where id = p_id and version = coalesce(p_version, (select max(version) from public.ascent_puzzles where id = p_id)));
end $$;
-- Schedule a puzzle version for a day. The masks come from the editor (computed by ascent/rules.js, the same code the
-- game uses) and are checked here for shape; a day that has begun anywhere can't be changed.
create or replace function public.studio_ascent_schedule(p_day int, p_id text, p_version int, p_public jsonb, p_names jsonb, p_solutions jsonb) returns void language plpgsql security definer set search_path = public, private as $$
declare who uuid := private.require_admin();
begin
  if p_day <= private.ascent_latest_day() then raise exception 'day_already_begun'; end if;
  if not exists (select 1 from public.ascent_puzzles where id = p_id and version = p_version) then raise exception 'no_such_puzzle'; end if;
  if jsonb_typeof(p_names) <> 'array' or jsonb_array_length(p_names) < 1 then raise exception 'needs_names'; end if;
  if jsonb_array_length(coalesce(p_public->'conditions', '[]'::jsonb)) <> 6 then raise exception 'needs_six_conditions'; end if;
  delete from public.ascent_days where day = p_day;
  insert into public.ascent_days (day, puzzle_id, version, public, solutions, scheduled_by) values (p_day, p_id, p_version, p_public, coalesce(p_solutions, '[]'::jsonb), who);
  insert into public.ascent_names (day, key, answer_id, name, mask, canon)
    select p_day, private.norm(x->>'name'), (x->>'answer_id')::int, x->>'name', (x->>'mask')::int, case jsonb_typeof(x->'canon') when 'boolean' then (x->>'canon')::boolean when 'string' then x->>'canon' = x->>'name' else false end from jsonb_array_elements(p_names) x
    where private.norm(x->>'name') <> '' and (x->>'mask')::int between 0 and 63
    on conflict (day, key) do nothing;
  perform private.audit('ascent_schedule', 'day ' || p_day, jsonb_build_object('puzzle', p_id, 'version', p_version));
end $$;
create or replace function public.studio_ascent_unschedule(p_day int) returns void language plpgsql security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  if p_day <= private.ascent_latest_day() then raise exception 'day_already_begun'; end if;
  delete from public.ascent_days where day = p_day;
  perform private.audit('ascent_unschedule', 'day ' || p_day, '{}'::jsonb);
end $$;
create or replace function public.studio_ascent_archive(p_id text, p_archived boolean) returns void language plpgsql security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  update public.ascent_puzzles set archived = p_archived where id = p_id;
  perform private.audit(case when p_archived then 'ascent_archive' else 'ascent_unarchive' end, p_id, '{}'::jsonb);
end $$;
create or replace function public.studio_ascent_schedule_list() returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return jsonb_build_object('latest', private.ascent_latest_day(), 'launch', (select value from public.game_config where key = 'ascent_launch'),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'puzzle', d.puzzle_id, 'version', d.version, 'category', d.public->>'category',
      'players', (select count(*) from public.ascent_results r where r.day = d.day), 'summit_pct', (select round(100.0 * count(*) filter (where summit) / nullif(count(*), 0)) from public.ascent_results r where r.day = d.day)) order by d.day) from public.ascent_days d), '[]'::jsonb));
end $$;
create or replace function public.studio_ascent_disputes(p_status text default 'open') returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'day', day, 'text', text, 'kind', kind, 'note', note, 'status', status, 'at', created_at) order by created_at desc)
    from (select * from public.ascent_disputes where status = p_status order by created_at desc limit 300) x), '[]'::jsonb);
end $$;
create or replace function public.studio_dispute_set(p_id bigint, p_status text) returns void language plpgsql security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  update public.ascent_disputes set status = p_status where id = p_id and p_status in ('open', 'accepted', 'rejected');
  perform private.audit('dispute', p_id::text, jsonb_build_object('status', p_status));
end $$;
create or replace function public.studio_audit(p_limit int default 100) returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('at', a.at, 'who', coalesce(p.username, a.who::text), 'action', a.action, 'target', a.target, 'detail', a.detail) order by a.at desc)
    from (select * from private.audit_log order by at desc limit least(p_limit, 500)) a left join public.profiles p on p.id = a.who), '[]'::jsonb);
end $$;
create or replace function public.studio_ascent_metrics() returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('day', day, 'players', n, 'mean_holds', mh, 'summit_pct', sp, 'hist', hist) order by day desc) from (
    select day, count(*) n, round(avg(holds), 2) mh, round(100.0 * count(*) filter (where summit) / count(*), 1) sp,
      (select jsonb_agg((select count(*) from public.ascent_results y where y.day = x.day and y.holds = g) order by g) from generate_series(0, 6) g) hist
    from public.ascent_results x group by day) s), '[]'::jsonb);
end $$;

-- ---------- Deeple Studio: Classic (future days only; derived tables rebuilt on the server) ----------
create table if not exists private.classic_history (id bigint generated always as identity primary key, day int not null, payload jsonb not null, saved_at timestamptz not null default now(), saved_by uuid);
-- Play analytics for Ascent (anonymous device ids from log_event, build 'ascent'); real events only, nothing estimated.
create or replace function public.studio_ascent_events(p_days int default 30) returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return (with e as (select * from public.tester_events where build = 'ascent' and created_at > now() - make_interval(days => least(greatest(p_days, 1), 365))),
    firsts as (select tester, min(day) d from e where kind = 'start' group by tester),
    played as (select distinct tester, day from e where kind = 'finish')
  select jsonb_build_object(
    'by_kind', (select coalesce(jsonb_object_agg(kind, n), '{}'::jsonb) from (select kind, count(*) n from e group by kind) k),
    'devices', (select count(distinct tester) from e),
    'first_game_completion_pct', (select round(100.0 * count(*) filter (where exists (select 1 from played p where p.tester = f.tester and p.day = f.d)) / nullif(count(*), 0), 1) from firsts f),
    'daily_completion_pct', (select round(100.0 * count(distinct (tester, day)) filter (where kind = 'finish') / nullif(count(distinct (tester, day)) filter (where kind = 'start'), 0), 1) from e),
    'next_day_return_pct', (select round(100.0 * count(*) filter (where exists (select 1 from played q where q.tester = p.tester and q.day = p.day + 1)) / nullif(count(*), 0), 1) from played p where p.day < (select max(day) from played)),
    'seven_day_return_pct', (select round(100.0 * count(*) filter (where exists (select 1 from played q where q.tester = f.tester and q.day between f.d + 1 and f.d + 7)) / nullif(count(*), 0), 1) from firsts f where f.d <= (select max(day) from played) - 7),
    'unknown_per_pick', (select round(count(*) filter (where kind = 'unknown')::numeric / nullif(count(*) filter (where kind = 'pick'), 0), 2) from e),
    'abandon', (select count(*) from e where kind = 'abandon'),
    'shares', (select count(*) from e where kind = 'share'),
    'practice', (select count(*) from e where kind = 'practice'),
    'feedback', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'data', data, 'at', created_at) order by created_at desc), '[]'::jsonb) from (select * from e where kind = 'feedback' order by created_at desc limit 50) x)));
end $$;
create or replace function public.studio_classic_day(p_day int) returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return jsonb_build_object('day', p_day, 'latest', private.latest_day(), 'payload', (select payload from public.content_days where day = p_day),
    'history', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'saved_at', saved_at) order by id desc), '[]'::jsonb) from private.classic_history where day = p_day));
end $$;
-- Save a Classic day's five questions (the payload the game reads). The scoring tables the server checks answers
-- against (set_answers, set_keys) are rebuilt here from the same payload: names and other names normalised by
-- private.norm, depth from the share by the game's formula. The previous payload is kept for restoring.
create or replace function public.studio_classic_save(p_day int, p_payload jsonb) returns void language plpgsql security definer set search_path = public, private as $$
declare who uuid := private.require_admin(); q jsonb; rnd int := 0; a jsonb; nm text; old jsonb;
begin
  if p_day <= private.latest_day() then raise exception 'day_already_begun'; end if;
  if jsonb_array_length(coalesce(p_payload->'questions', '[]'::jsonb)) <> 5 then raise exception 'needs_five_questions'; end if;
  select payload into old from public.content_days where day = p_day;
  if old is not null then insert into private.classic_history (day, payload, saved_by) values (p_day, old, who); end if;
  insert into public.answer_sets values (p_day, (select jsonb_agg(jsonb_build_object('key', x->>'key', 'title', x->>'title') || case when x ? 'mode' then jsonb_build_object('mode', x->'mode') else '{}'::jsonb end) from jsonb_array_elements(p_payload->'questions') x))
    on conflict (set_id) do update set questions = excluded.questions;
  for q in select * from jsonb_array_elements(p_payload->'questions') loop
    rnd := rnd + 1;
    delete from public.set_answers where set_id = p_day and round = rnd; delete from public.set_keys where set_id = p_day and round = rnd;
    for a in select * from jsonb_array_elements(q->'answers') loop
      insert into public.set_answers (set_id, round, answer, share, depth, pv)
        values (p_day, rnd, a->>'a', (a->>'s')::double precision,
          least(299, greatest(case when (a->>'s')::double precision >= 0.1 then 0 else 1 end, case when (a->>'s')::double precision >= 0.1 then 0 else round(100 * log(0.1 / greatest((a->>'s')::double precision, 1e-9)))::int end)),
          coalesce((a->>'pv')::int = 1, false))
        on conflict do nothing;
      for nm in select a->>'a' union select jsonb_array_elements_text(coalesce(a->'al', '[]'::jsonb)) loop
        if private.norm(nm) <> '' then insert into public.set_keys (set_id, round, key, answer) values (p_day, rnd, private.norm(nm), a->>'a') on conflict do nothing; end if;
      end loop;
    end loop;
  end loop;
  insert into public.content_days (day, set_id, payload) values (p_day, p_day, p_payload) on conflict (day) do update set payload = excluded.payload, set_id = excluded.set_id;
  perform private.audit('classic_save', 'day ' || p_day, '{}'::jsonb);
end $$;
create or replace function public.studio_classic_restore(p_history bigint) returns void language plpgsql security definer set search_path = public, private as $$
declare h private.classic_history;
begin
  perform private.require_admin();
  select * into h from private.classic_history where id = p_history;
  if h.id is null then raise exception 'not_found'; end if;
  perform public.studio_classic_save(h.day, h.payload);
end $$;
create or replace function public.studio_classic_flags(p_limit int default 200) returns jsonb language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('day', day, 'round', round, 'text', text, 'kind', kind, 'players', n) order by n desc) from (
    select day, round, lower(text) text, kind, count(distinct player) n from public.flags where day >= private.latest_day() - 14 group by day, round, lower(text), kind order by count(distinct player) desc limit least(p_limit, 1000)) x), '[]'::jsonb);
end $$;

-- ---------- Permissions ----------
do $$ declare f text; begin
  foreach f in array array['ascent_day(int)', 'ascent_progress(int, text)', 'ascent_pick(int, text, int, text)', 'ascent_dispute(int, text, text, text, text)', 'ascent_stats(int, int)',
    'ascent_reveal(int, text)', 'ascent_practice(int)', 'ascent_practice_days()', 'ascent_ranking(int, text)'] loop
    execute format('revoke all on function public.%s from public', f); execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
  foreach f in array array['ascent_friends(int)', 'ascent_claim(text)', 'ascent_history()', 'studio_ascent_save(text, jsonb, text)', 'studio_ascent_list()', 'studio_ascent_get(text, int)',
    'studio_ascent_schedule(int, text, int, jsonb, jsonb, jsonb)', 'studio_ascent_unschedule(int)', 'studio_ascent_archive(text, boolean)', 'studio_ascent_schedule_list()',
    'studio_ascent_disputes(text)', 'studio_dispute_set(bigint, text)', 'studio_audit(int)', 'studio_ascent_metrics()', 'studio_ascent_events(int)', 'studio_classic_day(int)', 'studio_classic_save(int, jsonb)',
    'studio_classic_restore(bigint)', 'studio_classic_flags(int)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke all on function private.is_admin(), private.require_admin(), private.audit(text, text, jsonb), private.ascent_player(text) from public, anon, authenticated;

-- Analytics events for Ascent (0013's play events): new kinds.
alter table public.tester_events drop constraint if exists tester_events_kind_check;
alter table public.tester_events add constraint tester_events_kind_check check (kind in ('open', 'start', 'question', 'finish', 'feedback', 'survey', 'share', 'pick', 'unknown', 'practice', 'abandon', 'tutorial'));
create or replace function public.log_event(p_tester text, p_kind text, p_day int default null, p_round int default null,
  p_qkey text default null, p_data jsonb default '{}'::jsonb, p_build text default 'live')
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_tester is null or p_tester !~ '^[a-zA-Z0-9-]{6,64}$' or p_build is null or p_build !~ '^[a-z0-9-]{1,16}$'
     or p_kind not in ('open', 'start', 'question', 'finish', 'feedback', 'survey', 'share', 'pick', 'unknown', 'practice', 'abandon', 'tutorial')
     or pg_column_size(coalesce(p_data, '{}'::jsonb)) > 2000 or char_length(coalesce(p_qkey, '')) > 60 then return; end if;
  if (select count(*) from public.tester_events where tester = p_tester and created_at > now() - interval '1 hour') >= 300 then return; end if;
  if (select count(*) from public.tester_events where created_at > now() - interval '1 minute') >= 3000 then return; end if;
  insert into public.tester_events (tester, build, kind, day, round, qkey, data)
  values (p_tester, p_build, p_kind, case when p_day between 1 and 100000 then p_day end,
          case when p_round between 0 and 10 then p_round end, p_qkey, coalesce(p_data, '{}'::jsonb));
end $$;
