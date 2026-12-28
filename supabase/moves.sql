-- Add/drop and weekly player scores. Run after timer.sql.
-- Who was on which team, and when. A game counts when from_date <= game day < to_date.
create table public.roster_spots (
  id bigint generated always as identity primary key,
  league_id uuid not null references public.leagues(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  player_id bigint not null references public.players(id),
  from_date date not null,
  to_date date,
  added_at timestamptz,               -- null for drafted players
  dropped_id bigint references public.players(id)
);
create unique index on public.roster_spots (league_id, player_id) where to_date is null;
create index on public.roster_spots (league_id, team_id);
alter table public.roster_spots enable row level security;
create policy read_all on public.roster_spots for select using (true);
revoke insert, update, delete, truncate on public.roster_spots from anon, authenticated;
grant select on public.roster_spots to anon, authenticated;

create function public.fill_rosters() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into roster_spots(league_id, team_id, player_id, from_date)
  select league_id, team_id, player_id, new.starts_on from picks where league_id = new.id;
  return null;
end $$;
create trigger rosters_after_draft after update of status on public.leagues
  for each row when (new.status = 'active' and old.status <> 'active') execute function public.fill_rosters();
insert into public.roster_spots(league_id, team_id, player_id, from_date)
  select k.league_id, k.team_id, k.player_id, l.starts_on from public.picks k
  join public.leagues l on l.id = k.league_id where l.status = 'active';

create view public.player_week_scores with (security_invoker = true) as
select l.id league_id, k.team_id, k.player_id,
  case when l.mode = 'season' then date_trunc('week', g.game_date)::date else l.starts_on end week,
  sum(g.fp) points, count(*) games
from leagues l
join roster_spots k on k.league_id = l.id
join game_stats g on g.player_id = k.player_id
  and g.game_date >= greatest(l.starts_on, k.from_date) and (k.to_date is null or g.game_date < k.to_date)
  and case when l.mode = 'season' then g.game_date <= date '2027-03-14' else g.ncaa end
where l.status = 'active'
group by 1,2,3,4;
grant select on public.player_week_scores to anon, authenticated;

create or replace view public.team_week_scores with (security_invoker = true) as
select p.league_id, p.team_id, p.week, sum(p.points) points from (
  select s.*, row_number() over (partition by team_id, week order by points desc) r from player_week_scores s
) p join leagues l on l.id = p.league_id
where l.mode = 'madness' or p.r <= 5
group by 1,2,3;

-- Swap one player for a free agent. Takes effect the next day, so finished games can't be claimed.
create function public.swap_player(p_league uuid, p_team uuid, p_add bigint, p_drop bigint) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; eff date;
begin
  select * into l from leagues where id = p_league;
  if not exists (select 1 from players where id = p_add) then raise exception 'Player not found'; end if;
  if exists (select 1 from roster_spots where league_id = p_league and player_id = p_add and to_date is null) then
    raise exception 'That player is already on a team'; end if;
  eff := greatest((now() at time zone 'America/New_York')::date + 1, l.starts_on);
  update roster_spots set to_date = eff
    where league_id = p_league and team_id = p_team and player_id = p_drop and to_date is null;
  if not found then raise exception 'That player is not on your team'; end if;
  insert into roster_spots(league_id, team_id, player_id, from_date, added_at, dropped_id)
  values (p_league, p_team, p_add, eff, now(), p_drop);
end $$;

-- Moves a team has made since Monday (Eastern).
create function public.moves_this_week(p_team uuid) returns int
language sql stable set search_path = public as $$
  select count(*)::int from roster_spots where team_id = p_team
    and added_at >= date_trunc('week', now() at time zone 'America/New_York') at time zone 'America/New_York'
$$;

create function public.add_drop(p_league uuid, p_add bigint, p_drop bigint) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; v_team uuid;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'active' then raise exception 'Add/drop opens after the draft'; end if;
  if l.mode <> 'season' then raise exception 'The tourney pool has no add/drop'; end if;
  if (now() at time zone 'America/New_York')::date >= date '2027-03-14' then raise exception 'The season is over'; end if;
  select id into v_team from teams where league_id = p_league and user_id = auth.uid();
  if v_team is null then raise exception 'You do not have a team in this league'; end if;
  if moves_this_week(v_team) >= 2 then raise exception 'You have used both moves this week'; end if;
  perform swap_player(p_league, v_team, p_add, p_drop);
end $$;

-- Robots: at most one move a week, only for a clear upgrade. Run by the daily sync.
create function public.bot_moves() returns int
language plpgsql security definer set search_path = public as $$
declare t record; weak record; best record; made int := 0;
begin
  if (now() at time zone 'America/New_York')::date >= date '2027-03-14' then return 0; end if;
  for t in select tm.id, tm.league_id from teams tm join leagues l on l.id = tm.league_id
      where tm.is_bot and l.status = 'active' and l.mode = 'season' order by tm.league_id, tm.slot loop
    perform 1 from leagues where id = t.league_id for update;
    continue when moves_this_week(t.id) >= 1;
    select d.id, d.proj into weak from roster_spots r join draft_pool d on d.id = r.player_id
      where r.team_id = t.id and r.to_date is null order by d.proj, d.id limit 1;
    select d.id, d.proj into best from draft_pool d
      where d.id not in (select player_id from roster_spots where league_id = t.league_id and to_date is null)
      order by d.proj desc, d.id limit 1;
    if best.proj >= weak.proj + 3 then
      perform swap_player(t.league_id, t.id, best.id, weak.id);
      made := made + 1;
    end if;
  end loop;
  return made;
end $$;

revoke execute on function public.fill_rosters, public.swap_player, public.bot_moves from public, anon, authenticated;
revoke execute on function public.add_drop from public, anon;
grant execute on function public.add_drop to authenticated;
grant execute on function public.bot_moves to service_role;
grant execute on function public.moves_this_week to anon, authenticated;
