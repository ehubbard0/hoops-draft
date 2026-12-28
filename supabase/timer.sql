-- Pick clock. Run after draft.sql.
alter table public.leagues add column pick_seconds int check (pick_seconds between 15 and 86400),
  add column pick_deadline timestamptz;

-- Every pick, and the start of the draft, restarts the clock.
create function public.set_deadline() returns trigger language plpgsql set search_path = public as $$
begin
  new.pick_deadline := case when new.status = 'drafting' and new.pick_seconds is not null
    then clock_timestamp() + make_interval(secs => new.pick_seconds) end;
  return new;
end $$;
create trigger pick_clock before update of status, pick_number, pick_seconds on public.leagues
  for each row execute function public.set_deadline();

-- Commissioner sets the pace (null = no clock), before or during the draft.
create function public.set_pace(p_league uuid, p_seconds int default null) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues;
begin
  select * into l from leagues where id = p_league for update;
  if l.owner is distinct from auth.uid() then raise exception 'Only the commissioner can set the pace'; end if;
  if l.status = 'active' then raise exception 'The draft is over'; end if;
  update leagues set pick_seconds = p_seconds where id = p_league;
end $$;

-- Seconds left on the clock, by the database's time so phone clocks don't matter.
create function public.draft_clock(p_league uuid) returns numeric
language sql volatile set search_path = public as $$
  select greatest(extract(epoch from pick_deadline - clock_timestamp()), 0) from leagues where id = p_league
$$;

-- Anyone in the league can report an expired clock; it only acts once time is really up.
create function public.expire_pick(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; t teams; chosen bigint;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'drafting' or l.pick_deadline is null or l.pick_deadline > clock_timestamp() then return; end if;
  if l.owner is distinct from auth.uid()
    and not exists (select 1 from teams where league_id = p_league and user_id = auth.uid()) then return; end if;
  t := team_on_clock(p_league);
  select id into chosen from draft_pool
    where (l.mode = 'season' or in_tournament)
      and id not in (select player_id from picks where league_id = p_league)
    order by proj desc, fp_avg desc, id limit 1;
  if chosen is null then return; end if;
  perform record_pick(p_league, t.id, chosen);
  perform run_bots(p_league);
end $$;

revoke execute on function public.set_pace, public.expire_pick from public, anon;
grant execute on function public.set_pace, public.expire_pick to authenticated;
grant execute on function public.draft_clock to anon, authenticated;
