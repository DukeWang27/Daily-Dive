-- 0015: rejoining a race is the player's choice. The game no longer drops a returning player straight back into the
-- race this device was last in; it asks first, and needs to know whether that race is still going, without joining.
-- Safe to run again. No data changes.
create or replace function public.race_peek(p_code text) returns jsonb language plpgsql security definer set search_path = public, private as $$
declare v uuid := private.me(); r public.races;
begin
  select * into r from public.races where code = upper(btrim(coalesce(p_code, '')));
  if r.id is null or not exists (select 1 from public.race_players where race_id = r.id and user_id = v and left_at is null) then return null; end if;
  perform private.race_tick(r.id);
  select * into r from public.races where id = r.id;
  return jsonb_build_object('code', r.code, 'status', r.status, 'kind', r.kind);
end $$;
-- Leaving a race by its code (from the rejoin offer, without entering it first).
create or replace function public.race_leave_code(p_code text) returns void language plpgsql security definer set search_path = public, private as $$
declare r public.races;
begin
  select * into r from public.races where code = upper(btrim(coalesce(p_code, '')));
  if r.id is null then return; end if;
  perform public.race_leave(r.id);
end $$;
revoke all on function public.race_peek(text), public.race_leave_code(text) from public, anon;
grant execute on function public.race_peek(text), public.race_leave_code(text) to authenticated;
