-- Starting Five: weekly lineups with a captain. Run after queue.sql.
-- Leagues made before this keep their old rules (lineup = false): 8 players, best 5 count.
alter table public.leagues add column lineup boolean not null default false;

-- Who plays when, loaded every morning.
create table public.team_games (
  game_id bigint,
  team text,
  opponent text,
  game_date date not null,
  site text,
  primary key (game_id, team)
);
create index on public.team_games (team, game_date);
alter table public.team_games enable row level security;
create policy read_all on public.team_games for select using (true);
revoke all on public.team_games from anon, authenticated;
grant select on public.team_games to anon, authenticated;
grant select, insert, update, delete on public.team_games to service_role;

create table public.lineups (
  team_id uuid references public.teams(id) on delete cascade,
  week date,                          -- the Monday it starts
  starters bigint[] not null,
  captain bigint not null,
  primary key (team_id, week)
);
alter table public.lineups enable row level security;
-- Everyone sees a lineup once its week starts. Until then it's private.
create policy read_started_or_own on public.lineups for select using (
  week <= (now() at time zone 'America/New_York')::date
  or exists (select 1 from public.teams t where t.id = team_id and t.user_id = (select auth.uid())));
revoke all on public.lineups from anon, authenticated;
grant select on public.lineups to anon, authenticated;

-- G = guard, B = forward or center, null = unknown, which fits any spot.
create function public.pos_group(p text) returns text language sql immutable set search_path = public as $$
  select case when p in ('G','PG','SG') then 'G' when p in ('F','SF','PF','C') then 'B' end
$$;

-- The first week whose lineup can still change: the next Monday, or the league's first week.
create function public.lineup_week(p_starts date) returns date language sql stable set search_path = public as $$
  select greatest(p_starts, (date_trunc('week', now() at time zone 'America/New_York') + interval '7 days')::date)
$$;

-- Two guards, two forwards or centers and one of any position is the same as
-- five players with no more than three guards and no more than three bigs.
create function public.best_lineup(p_team uuid, p_week date, p_keep bigint[] default '{}') returns bigint[]
language plpgsql stable security definer set search_path = public as $$
declare r record; five bigint[] := '{}'; g int := 0; b int := 0;
begin
  for r in
    select d.id, pos_group(d.position) grp from roster_spots s join draft_pool d on d.id = s.player_id
    left join lateral (select count(*) n from team_games where team = d.team and game_date between p_week and p_week + 6) c on true
    where s.team_id = p_team and s.to_date is null
    order by d.id = any(p_keep) desc,
      d.proj * case when exists (select 1 from team_games where game_date between p_week and p_week + 6)
        then least(c.n, 2) else 1 end desc, d.proj desc, d.id
  loop
    exit when cardinality(five) = 5;
    continue when (r.grp = 'G' and g = 3) or (r.grp = 'B' and b = 3);
    five := five || r.id;
    if r.grp = 'G' then g := g + 1; elsif r.grp = 'B' then b := b + 1; end if;
  end loop;
  return five;
end $$;

-- Give a team its lineup for a week it hasn't set: last week's, with anyone who left replaced.
create function public.carry_lineup(p_team uuid, p_week date) returns void
language plpgsql security definer set search_path = public as $$
declare old lineups; five bigint[]; robot boolean; lead bigint;
begin
  select is_bot into robot from teams where id = p_team;
  select * into old from lineups where team_id = p_team and week < p_week order by week desc limit 1;
  five := best_lineup(p_team, p_week, case when robot then '{}' else coalesce(old.starters, '{}') end);
  if cardinality(five) = 0 then return; end if;
  select x into lead from unnest(five) x join draft_pool d on d.id = x
    order by (not robot and x = old.captain) desc nulls last, d.proj desc, x limit 1;
  insert into lineups values (p_team, p_week, five, lead) on conflict do nothing;
end $$;

-- Fill in any week that has started. Run by the daily sync, and safe to run again.
create function public.lock_lineups() returns void
language plpgsql security definer set search_path = public as $$
declare r record; today date := (now() at time zone 'America/New_York')::date;
begin
  for r in select t.id, w::date week from teams t join leagues l on l.id = t.league_id
      cross join lateral generate_series(l.starts_on::timestamp, least(today, date '2027-03-14')::timestamp, interval '7 days') w
      where l.status = 'active' and l.lineup
        and not exists (select 1 from lineups x where x.team_id = t.id and x.week = w::date)
      order by t.id, w loop
    perform carry_lineup(r.id, r.week);
  end loop;
end $$;

-- Everyone starts the season with their best lineup already in.
create function public.first_lineups() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform carry_lineup(id, new.starts_on) from teams where league_id = new.id;
  return null;
end $$;
-- Named to run after rosters_after_draft, since triggers fire in name order.
create trigger rosters_then_lineups after update of status on public.leagues
  for each row when (new.status = 'active' and old.status <> 'active' and new.lineup) execute function public.first_lineups();

create function public.set_lineup(p_league uuid, p_starters bigint[], p_captain bigint) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; mine uuid; wk date;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'active' or not l.lineup then raise exception 'This league has no lineups to set'; end if;
  select id into mine from teams where league_id = p_league and user_id = auth.uid();
  if mine is null then raise exception 'You do not have a team in this league'; end if;
  wk := lineup_week(l.starts_on);
  if wk > date '2027-03-14' then raise exception 'The last week has started'; end if;
  if coalesce(cardinality(p_starters), 0) not between 1 and 5 then raise exception 'Start up to 5 players'; end if;
  if not owns_all(mine, p_starters) then raise exception 'A player in this lineup has left your team'; end if;
  if (select count(*) filter (where pos_group(position) = 'G') > 3 or count(*) filter (where pos_group(position) = 'B') > 3
      from players where id = any(p_starters)) then
    raise exception 'Start 2 guards, 2 forwards or centers, and 1 of any position'; end if;
  if p_captain is null or not p_captain = any(p_starters) then raise exception 'Your captain has to be a starter'; end if;
  insert into lineups values (mine, wk, p_starters, p_captain)
    on conflict (team_id, week) do update set starters = excluded.starters, captain = excluded.captain;
end $$;

-- In lineup leagues a player's week is their best 2 games.
create or replace view public.player_week_scores with (security_invoker = true) as
select league_id, team_id, player_id, week, sum(fp) points, count(*) games from (
  select l.id league_id, l.lineup, k.team_id, k.player_id, g.fp,
    case when l.mode = 'season' then date_trunc('week', g.game_date)::date else l.starts_on end week,
    row_number() over (partition by l.id, k.team_id, k.player_id, date_trunc('week', g.game_date) order by g.fp desc) nth
  from leagues l
  join roster_spots k on k.league_id = l.id
  join game_stats g on g.player_id = k.player_id
    and g.game_date >= greatest(l.starts_on, k.from_date) and (k.to_date is null or g.game_date < k.to_date)
    and case when l.mode = 'season' then g.game_date <= date '2027-03-14' else g.ncaa end
  where l.status = 'active'
) x where not lineup or nth <= 2
group by 1,2,3,4;

create or replace view public.team_week_scores with (security_invoker = true) as
select p.league_id, p.team_id, p.week, sum(p.points * case when l.lineup and p.player_id = u.captain then 1.5 else 1 end) points from (
  select s.*, row_number() over (partition by team_id, week order by points desc) r from player_week_scores s
) p join leagues l on l.id = p.league_id
left join lineups u on u.team_id = p.team_id and u.week = p.week
where case when l.lineup then p.player_id = any(u.starters) else l.mode = 'madness' or p.r <= 5 end
group by 1,2,3;

create or replace function public.create_league(p_name text, p_mode text, p_max int, p_team text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if (select count(*) from leagues where owner = auth.uid()) >= 5 then
    raise exception 'Limit of 5 leagues per person'; end if;
  insert into leagues(name, mode, owner, max_teams, lineup, roster_size)
    values (trim(p_name), p_mode, auth.uid(), p_max, p_mode = 'season', case when p_mode = 'season' then 10 else 8 end) returning id into v;
  perform join_league(v, p_team);
  return v;
end $$;

-- Can this pick still leave room for a full lineup? Automatic picks stop at 7 guards or 7 bigs.
create function public.fits_roster(p_league uuid, p_team uuid, p_position text) returns boolean
language sql stable security definer set search_path = public as $$
  select not l.lineup or pos_group(p_position) is null or (select count(*) from picks k join players p on p.id = k.player_id
    where k.league_id = p_league and k.team_id = p_team and pos_group(p.position) = pos_group(p_position)) < 7
  from leagues l where l.id = p_league
$$;

create or replace function public.auto_choice(p_league uuid, p_team uuid) returns bigint
language sql stable security definer set search_path = public as $$
  with room as materialized (select g, fits_roster(p_league, p_team, g) ok from unnest(array['G','F']) g)
  select d.id from draft_pool d join leagues l on l.id = p_league
  left join draft_queues u on u.team_id = p_team
  where (l.mode = 'season' or d.in_tournament)
    and d.id not in (select player_id from picks where league_id = p_league)
  order by array_position(u.players, d.id) nulls last,
    coalesce((select ok from room where pos_group(g) = pos_group(d.position)), true) desc,
    d.proj desc, d.fp_avg desc, d.id limit 1
$$;

create or replace function public.run_bots(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t teams; l leagues; chosen bigint; ranked bigint[];
begin
  select * into l from leagues where id = p_league;
  loop
    t := team_on_clock(p_league);
    exit when t.id is null or not t.is_bot;
    -- Rank once per run; a draft never takes more than 120 players.
    if ranked is null then
      ranked := array(select p.id from players p join player_projections j on j.player_id = p.id
        where (l.mode = 'season' or p.in_tournament)
          and p.id not in (select player_id from picks where league_id = p_league)
        order by j.proj desc, p.fp_avg desc, p.id limit 250);
    end if;
    select x into chosen from unnest(ranked) with ordinality u(x, o) join players p on p.id = x
      where x not in (select player_id from picks where league_id = p_league)
      order by fits_roster(p_league, t.id, p.position) desc, o limit 1;
    exit when chosen is null;
    perform record_pick(p_league, t.id, chosen);
  end loop;
end $$;

-- Robots swap like for like in lineup leagues, so they can always fill a lineup.
create or replace function public.bot_moves() returns int
language plpgsql security definer set search_path = public as $$
declare t record; weak record; best record; made int := 0;
begin
  if (now() at time zone 'America/New_York')::date >= date '2027-03-14' then return 0; end if;
  for t in select tm.id, tm.league_id, l.lineup from teams tm join leagues l on l.id = tm.league_id
      where tm.is_bot and l.status = 'active' and l.mode = 'season' order by tm.league_id, tm.slot loop
    perform 1 from leagues where id = t.league_id for update;
    continue when moves_this_week(t.id) >= 1;
    select d.id, d.proj, pos_group(d.position) grp into weak from roster_spots r join draft_pool d on d.id = r.player_id
      where r.team_id = t.id and r.to_date is null order by d.proj, d.id limit 1;
    select d.id, d.proj into best from draft_pool d
      where d.id not in (select player_id from roster_spots where league_id = t.league_id and to_date is null)
        and (not t.lineup or weak.grp is null or pos_group(d.position) = weak.grp)
      order by d.proj desc, d.id limit 1;
    if best.proj >= weak.proj + 3 then
      perform swap_player(t.league_id, t.id, best.id, weak.id);
      made := made + 1;
    end if;
  end loop;
  return made;
end $$;

revoke execute on function public.best_lineup, public.carry_lineup, public.lock_lineups, public.first_lineups, public.fits_roster,
  public.auto_choice, public.run_bots, public.bot_moves from public, anon, authenticated;
grant execute on function public.lock_lineups, public.bot_moves to service_role;
grant execute on function public.lineup_week, public.pos_group to anon, authenticated;
revoke execute on function public.set_lineup from public, anon;
grant execute on function public.set_lineup to authenticated;
