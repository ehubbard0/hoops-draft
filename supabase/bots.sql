-- Robot opponents. Run after profiles.sql.
alter table public.teams alter column user_id drop not null;
alter table public.teams add column is_bot boolean not null default false,
  add constraint bot_has_no_user check (is_bot = (user_id is null));

-- Projected fantasy points per game: 60% season average, 40% last five games.
-- Halved for anyone with no game in the three weeks before the latest one loaded.
create view public.player_projections with (security_invoker = true) as
with g as (
  select player_id, fp, game_date,
    row_number() over (partition by player_id order by game_date desc, game_id desc) r
  from game_stats
), s as (
  select player_id, count(*) n, avg(fp) season, avg(fp) filter (where r <= 5) recent, max(game_date) last_game
  from g group by player_id
)
select p.id player_id, round(case
    when s.n >= 3 then (0.6 * s.season + 0.4 * s.recent)
      * case when s.last_game < (select max(game_date) from game_stats) - 21 then 0.5 else 1 end
    else p.fp_avg end, 2) proj
from players p left join s on s.player_id = p.id;
grant select on public.player_projections to anon, authenticated;

-- Record a pick for the team on the clock. Internal only.
create function public.record_pick(p_league uuid, p_team uuid, p_player bigint) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; n int; today date;
begin
  select * into l from leagues where id = p_league;
  select count(*) into n from teams where league_id = p_league;
  insert into picks values (p_league, l.pick_number, p_team, p_player);
  today := (now() at time zone 'America/New_York')::date;
  update leagues set pick_number = pick_number + 1,
    status = case when pick_number + 1 >= n * roster_size then 'active' else 'drafting' end,
    starts_on = case when pick_number + 1 < n * roster_size then null
      when mode = 'season' then (date_trunc('week', today) + interval '7 days')::date
      else greatest(date '2027-03-16', today + 1) end
    where id = p_league;
end $$;

create function public.team_on_clock(p_league uuid) returns public.teams
language sql stable security definer set search_path = public as $$
  select t.* from leagues l
  cross join lateral (select count(*)::int n from teams where league_id = l.id) c
  join teams t on t.league_id = l.id and t.slot =
    case when (l.pick_number / c.n) % 2 = 0 then l.pick_number % c.n else c.n - 1 - l.pick_number % c.n end
  where l.id = p_league and l.status = 'drafting'
$$;

-- Robots draft the highest projection left, one after another, until a person is up.
create function public.run_bots(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t teams; l leagues; chosen bigint; ranked bigint[];
begin
  select * into l from leagues where id = p_league;
  loop
    t := team_on_clock(p_league);
    exit when t.id is null or not t.is_bot;
    -- Rank once per run; a draft never takes more than 96 players.
    if ranked is null then
      ranked := array(select p.id from players p join player_projections j on j.player_id = p.id
        where (l.mode = 'season' or p.in_tournament)
          and p.id not in (select player_id from picks where league_id = p_league)
        order by j.proj desc, p.fp_avg desc, p.id limit 100);
    end if;
    select x into chosen from unnest(ranked) with ordinality u(x, o)
      where x not in (select player_id from picks where league_id = p_league) order by o limit 1;
    exit when chosen is null;
    perform record_pick(p_league, t.id, chosen);
  end loop;
end $$;

create or replace function public.make_pick(p_league uuid, p_player bigint default null) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; t teams; chosen bigint;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'drafting' then raise exception 'No draft in progress'; end if;
  t := team_on_clock(p_league);
  if auth.uid() is null or (auth.uid() is distinct from t.user_id and auth.uid() <> l.owner) then
    raise exception 'It is not your turn'; end if;
  if p_player is not null and auth.uid() is distinct from t.user_id then
    raise exception 'The commissioner can only autopick for others'; end if;
  select id into chosen from players
    where (p_player is null or id = p_player)
      and (l.mode = 'season' or in_tournament)
      and id not in (select player_id from picks where league_id = p_league)
    order by fp_avg desc, id limit 1;
  if chosen is null then raise exception 'That player is not available'; end if;
  perform record_pick(p_league, t.id, chosen);
  perform run_bots(p_league);
end $$;

create or replace function public.start_draft(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; n int; pool int;
begin
  select * into l from leagues where id = p_league for update;
  if l.owner is distinct from auth.uid() then raise exception 'Only the commissioner can start the draft'; end if;
  if l.status <> 'open' then raise exception 'Draft already started'; end if;
  select count(*) into n from teams where league_id = p_league;
  if n < 2 then raise exception 'Need at least 2 teams'; end if;
  select count(*) into pool from players where l.mode = 'season' or in_tournament;
  if pool < n * l.roster_size then raise exception 'Player pool is not loaded yet (March Madness opens after Selection Sunday)'; end if;
  update leagues set status = 'drafting' where id = p_league;
  perform run_bots(p_league);
end $$;

-- Commissioner adds robots to open spots (null = fill them all).
create function public.add_bots(p_league uuid, p_count int default null) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; n int; names text[] := array['Rim Reaper','Glass Cleaner','Bracket Byte','Dime Machine',
  'Full Court Circuit','Zone Defense','Bank Shot Unit','Heat Check','Fast Break AI','Box Out Bot','Iron Paint','Deep Range'];
begin
  select * into l from leagues where id = p_league for update;
  if l.owner is distinct from auth.uid() then raise exception 'Only the commissioner can add robots'; end if;
  if l.status <> 'open' then raise exception 'Draft already started'; end if;
  select count(*) into n from teams where league_id = p_league;
  for i in n .. least(l.max_teams, n + greatest(coalesce(p_count, l.max_teams), 0)) - 1 loop
    insert into teams(league_id, user_id, name, slot, is_bot) values (p_league, null,
      (select x from unnest(names) x where x not in (select name from teams where league_id = p_league) limit 1), i, true);
  end loop;
end $$;

create function public.remove_bots(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; r record; i int := 0;
begin
  select * into l from leagues where id = p_league for update;
  if l.owner is distinct from auth.uid() then raise exception 'Only the commissioner can remove robots'; end if;
  if l.status <> 'open' then raise exception 'Draft already started'; end if;
  delete from teams where league_id = p_league and is_bot;
  for r in select id from teams where league_id = p_league order by slot loop
    update teams set slot = i where id = r.id;
    i := i + 1;
  end loop;
end $$;

revoke execute on function public.record_pick, public.team_on_clock, public.run_bots from public, anon, authenticated;
revoke execute on function public.add_bots, public.remove_bots from public, anon;
grant execute on function public.add_bots, public.remove_bots to authenticated;
