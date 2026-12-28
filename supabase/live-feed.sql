-- Live stats during games, from Highlightly. Run after live.sql, then deploy functions/live-scores with
-- the HIGHLIGHTLY_KEY secret set, and run live-timer.sql.

-- The password the database uses to call the live-scores function, and what it knows about our plan.
-- Nobody can read this from the site.
create table public.live_runs (
  one boolean primary key default true check (one),
  key text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  ran_at timestamptz not null default '-infinity',
  next_at timestamptz not null default '-infinity',
  calls_left int
);
alter table public.live_runs enable row level security;
revoke all on public.live_runs from anon, authenticated, service_role;
insert into public.live_runs default values;

-- Which team is which in the live feed. The function loads this once.
create table public.live_teams (team text primary key, feed_id bigint not null unique);
alter table public.live_teams enable row level security;
revoke all on public.live_teams from anon, authenticated;

-- Where each game stands right now. Clock is the seconds left in the period.
create table public.live_games (
  game_id bigint primary key,
  feed_id bigint not null,
  state text not null,
  period int, clock int,
  checked_at timestamptz not null default now()
);
alter table public.live_games enable row level security;
create policy read_all on public.live_games for select using (true);
revoke all on public.live_games from anon, authenticated;
grant select on public.live_games to anon, authenticated;

create function public.live_key_ok(p_key text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from live_runs where key = p_key)
$$;

create function public.plain_name(p text) returns text language sql immutable set search_path = public as $$
  select regexp_replace(lower(normalize(p, nfkd)), '[^a-z0-9]', '', 'g')
$$;

-- Games with a player someone owns that aren't over yet, from the start time until 4 hours later.
create function public.live_due(p_ahead interval default '0') returns table(game_id bigint, starts_at timestamptz)
language sql stable security definer set search_path = public as $$
  select g.game_id, min(g.starts_at) from team_games g
  where g.starts_at between now() - interval '4 hours' and now() + p_ahead
    and not exists (select 1 from final_games f where f.game_id = g.game_id)
    and not exists (select 1 from live_games v where v.game_id = g.game_id and v.state ~* 'postpone|cancel|abandon')
    and exists (select 1 from players p join roster_spots s on s.player_id = p.id and s.to_date is null
      join leagues l on l.id = s.league_id and l.status = 'active' where p.team = g.team)
  group by 1
$$;

-- Save the scoreboard. Gives back the live feed's ids for the games whose box scores we want.
create function public.live_matches(p_matches jsonb) returns bigint[]
language plpgsql security definer set search_path = public as $$
declare want bigint[];
begin
  with m as (
    select (x->>'id')::bigint feed_id, (x->>'date')::timestamptz at, x->'state' s,
      array[(x->'homeTeam'->>'id')::bigint, (x->'awayTeam'->>'id')::bigint] sides
    from jsonb_array_elements(p_matches) x
  )
  insert into live_games as v(game_id, feed_id, state, period, clock)
    select distinct on (d.game_id) d.game_id, m.feed_id, coalesce(m.s->>'description', ''), (m.s->>'period')::int, (m.s->>'clock')::numeric::int
    from live_due() d join team_games g using (game_id) join live_teams t on t.team = g.team
    join m on t.feed_id = any(m.sides) and m.at between d.starts_at - interval '6 hours' and d.starts_at + interval '6 hours'
    order by d.game_id, abs(extract(epoch from m.at - d.starts_at))
  on conflict (game_id) do update set feed_id = excluded.feed_id, state = excluded.state, period = excluded.period, clock = excluded.clock, checked_at = now();
  select array_agg(v.feed_id) into want from live_games v join live_due() d using (game_id)
    where v.checked_at = now() and v.period > 0;
  return coalesce(want, '{}');
end $$;

-- Save one game's box score. Returns how many players it matched.
create function public.live_box(p_feed bigint, p_box jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare v live_games; n int;
begin
  select * into v from live_games where feed_id = p_feed order by checked_at desc limit 1;
  if v.game_id is null or exists (select 1 from final_games where game_id = v.game_id) then return 0; end if;
  with line as (
    select t.team, b->'player'->>'name' name, b->'player'->>'jersey' jersey,
      (select jsonb_object_agg(s->>'name', round((s->>'value')::numeric)) from jsonb_array_elements(b->'statistics') s
        where s->>'value' ~ '^-?[0-9.]+$') s
    from jsonb_array_elements(p_box) x join live_teams t on t.feed_id = (x->'team'->>'id')::bigint, jsonb_array_elements(x->'boxScores') b
  ), who as (
    -- Same team and same name, or the same number and last name (Matt or Matthew).
    select distinct on (p.id) p.id, l.team, l.s from line l join players p on p.team = l.team
      and (plain_name(p.name) = plain_name(l.name)
        or (p.jersey = l.jersey and plain_name(split_part(p.name, ' ', 2)) = plain_name(split_part(l.name, ' ', 2))))
    where (l.s->>'Total Minutes Played')::int > 0
    order by p.id, plain_name(p.name) = plain_name(l.name) desc
  )
  insert into game_stats(game_id, player_id, game_date, opponent, site, ncaa, minutes, pts, reb, ast, stl, blk, tov, fgm, fga, tpm, tpa, ftm, fta)
    select g.game_id, w.id, g.game_date, g.opponent, g.site,
      -- The morning sync has the last word on which games are NCAA tournament games.
      (select count(*) from tourney_teams x where x.team in (g.team, g.opponent)) = 2 and g.game_date >= date '2027-03-16',
      coalesce((w.s->>'Total Minutes Played')::int, 0), coalesce((w.s->>'Total Points Scored')::int, 0), coalesce((w.s->>'Total Rebounds')::int, 0),
      coalesce((w.s->>'Total Assists')::int, 0), coalesce((w.s->>'Total Steals')::int, 0), coalesce((w.s->>'Total Blocks')::int, 0),
      coalesce((w.s->>'Total Turnovers')::int, 0), coalesce((w.s->>'Successful Field Goals')::int, 0), coalesce((w.s->>'Total Field Goals')::int, 0),
      coalesce((w.s->>'Successful 3PT Field Goals')::int, 0), coalesce((w.s->>'Total 3PT Field Goals')::int, 0), coalesce((w.s->>'Successful Free Throws')::int, 0),
      coalesce((w.s->>'Total Free Throws')::int, 0)
    from who w join team_games g on g.game_id = v.game_id and g.team = w.team
  on conflict (game_id, player_id) do update set
    minutes = excluded.minutes, pts = excluded.pts, reb = excluded.reb, ast = excluded.ast, stl = excluded.stl, blk = excluded.blk, tov = excluded.tov, fgm = excluded.fgm, fga = excluded.fga, tpm = excluded.tpm, tpa = excluded.tpa, ftm = excluded.ftm, fta = excluded.fta;
  get diagnostics n = row_count;
  -- If almost nobody matched, leave the game for the Scores action instead of calling it done.
  if v.state ~* '^finished' and n >= 5 then insert into final_games(game_id) values (v.game_id) on conflict do nothing; end if;
  return n;
end $$;

-- Match our teams to the feed's list by school name. The three that are spelled differently are set by hand.
create function public.live_load_teams(p_teams jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into live_teams(team, feed_id)
    select distinct on (f.id) c.team, f.id from (
      select (x->>'id')::bigint id, plain_name(left(x->>'displayName', length(x->>'displayName') - length(x->>'name'))) school
      from jsonb_array_elements(p_teams) x
      union all values (12734, plain_name('New Orleans')), (13311, plain_name('St. Thomas-Minnesota')), (12330, plain_name('San José State'))
    ) f join team_colors c on plain_name(c.team) = f.school
    order by f.id
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- After each run: spread the calls we have left over the rest of the next day's games. Once a minute at best, every half hour at worst.
create function public.live_done(p_left int) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare need numeric; again timestamptz;
begin
  with d as (select greatest(starts_at, now()) a, starts_at + interval '135 minutes' b from live_due('18 hours'))
  -- One call per game each time, plus one for the scoreboard.
  select coalesce(sum(greatest(extract(epoch from b - a) / 60, 5)), 0)
    + (select count(*) from generate_series(now(), now() + interval '21 hours', interval '1 minute') t where exists (select 1 from d where t between a and b))
    into need from d;
  again := now() + make_interval(mins => case when p_left is null then 5 when p_left <= 3 then 30 else least(greatest(ceil(need / (p_left - 3)), 1), 30)::int end) - interval '10 seconds';
  update live_runs set ran_at = now(), calls_left = p_left, next_at = again where one;
  return again;
end $$;

do $$ declare f text; begin
  foreach f in array array['live_key_ok(text)','live_due(interval)','live_matches(jsonb)','live_box(bigint,jsonb)','live_load_teams(jsonb)','live_done(int)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

create or replace view public.today_games with (security_invoker = true) as
select g.team, g.opponent, g.site, g.starts_at, f.game_id is not null final, v.state, v.period, v.clock, v.checked_at
from team_games g left join final_games f on f.game_id = g.game_id left join live_games v on v.game_id = g.game_id
where g.game_date = et_now()::date or (f.game_id is null and now() between g.starts_at and g.starts_at + interval '4 hours');
