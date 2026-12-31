-- Make the live feed's daily calls last. Run after lock-in.sql. Replaces live_due and live_done from live-feed.sql.

-- A small plan (100 calls a day or fewer) only follows the games people are watching. Turns itself off when a bigger plan shows up.
alter table public.live_runs add column small boolean not null default true;

-- The starters in every matchup with a real person in it, on a day. Mirrors matchups() in docs/app.js; once the playoffs start, every team in the league.
create function public.live_watched(p_day date) returns setof bigint language sql stable security definer set search_path = public as $$
  with l as (
    select *, (p_day - starts_on) / 7 w, (date '2027-03-14' - starts_on) / 7 + 1 total from leagues x
    where status = 'active' and coalesce(starts_on, p_day) <= p_day and exists (select 1 from teams t where t.league_id = x.id and not t.is_bot)
  ), t as (
    select t.id, t.league_id, not t.is_bot person, row_number() over (partition by t.league_id order by t.slot)::int - 1 i, count(*) over (partition by t.league_id)::int n from teams t join l on l.id = t.league_id
  ), r as (
    -- n is even, with an empty seat added if it has to be. The first team stays put and the others go around.
    select t.id, t.league_id, t.person, n + n % 2 n, case when i = 0 then 0 else 1 + (((i - 1 - l.w % (n + n % 2 - 1)) % (n + n % 2 - 1)) + (n + n % 2 - 1)) % (n + n % 2 - 1) end seat,
      l.mode = 'season' and l.w < l.total - case when not l.lineup or l.total < 2 then 0 when n >= 4 and l.total >= 3 then 2 else 1 end regular
    from t join l on l.id = t.league_id where n > 1
  ), seen as (
    select a.id, a.league_id from r a where a.person or not a.regular or exists (select 1 from r b where b.league_id = a.league_id and b.person and b.seat = a.n - 1 - a.seat)
  )
  select k.player_id from seen join l on l.id = seen.league_id join roster_spots k on k.team_id = seen.id and k.to_date is null
  where case when l.mode <> 'season' or not l.lineup then true
    when l.lock_in then exists (select 1 from stints x where x.team_id = seen.id and x.player_id = k.player_id and x.left_at is null)
      and not exists (select 1 from locks x where x.team_id = seen.id and x.player_id = k.player_id and x.week = monday(p_day))
    else k.player_id = any(five_on(seen.id, p_day)) end
$$;
revoke execute on function public.live_watched(date) from public, anon, authenticated;

-- Games to follow that aren't over yet, from the start time until 4 hours later. Any game with an owned player, or on a small plan, only the watched ones.
-- Leagues that haven't started don't count.
create or replace function public.live_due(p_ahead interval default '0') returns table(game_id bigint, starts_at timestamptz)
language sql stable security definer set search_path = public as $$
  with g as (
    select g.* from team_games g
    where g.starts_at between now() - interval '4 hours' and now() + p_ahead
      and not exists (select 1 from final_games f where f.game_id = g.game_id)
      and not exists (select 1 from live_games v where v.game_id = g.game_id and v.state ~* 'postpone|cancel|abandon')
  ), watched as materialized (
    select d.game_date, p.team from (select distinct game_date from g) d, live_watched(d.game_date) x join players p on p.id = x where (select small from live_runs)
  )
  select g.game_id, min(g.starts_at) from g where case when (select small from live_runs) then exists (select 1 from watched x where x.game_date = g.game_date and x.team = g.team)
    else exists (select 1 from players p join roster_spots s on s.player_id = p.id and s.to_date is null
      join leagues l on l.id = s.league_id and l.status = 'active' and coalesce(l.starts_on, g.game_date) <= g.game_date where p.team = g.team) end
  group by 1
$$;

-- After each run: spread the calls we have left over the games until the feed's count starts over, at midnight UTC (7 PM Eastern in winter).
-- Once a minute at best. When the calls are gone, look again every half hour in case the plan got bigger, and right after the count starts over.
create or replace function public.live_done(p_left int) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare need numeric; again timestamptz; known int := p_left;
  fresh timestamptz := (date_trunc('day', now() at time zone 'utc') + interval '1 day') at time zone 'utc';
begin
  -- A refused call doesn't say how many are left, so go by the last count if it's from today.
  -- The first answer after the count starts over shows how big the plan is.
  update live_runs set small = p_left <= 100 where p_left > 100 or ran_at < fresh - interval '1 day' and p_left is not null;
  if known is null then select calls_left into known from live_runs where ran_at >= fresh - interval '1 day'; end if;
  with d as (select greatest(starts_at, now()) a, least(greatest(starts_at + interval '135 minutes', now() + interval '5 minutes'), fresh) b, starts_at from live_due(fresh - now())),
  -- The scoreboard comes 100 games at a time.
  board as (select greatest(1, ceil(count(distinct game_id) / 100.0)) pages from team_games where game_date = (now() at time zone 'America/New_York' - interval '5 hours')::date)
  -- One call per game each time, plus the scoreboard.
  select coalesce((select sum(extract(epoch from b - a) / 60) from d), 0)
    + (select count(*) from generate_series(now(), fresh, interval '1 minute') t where exists (select 1 from d where t between a and b)) * (select pages from board)
    into need;
  again := least(fresh + interval '10 seconds', now() - interval '10 seconds' + make_interval(mins => case
    when known <= 3 then 30
    when p_left is null then 5
    else least(greatest(ceil(need / (known - 3)), 1), 1440)::int end));
  update live_runs set ran_at = now(), calls_left = known, next_at = again where one;
  return again;
end $$;

-- True when a game we follow is on, no scores have come in for 10 minutes, and that isn't just the wait between updates:
-- the last try failed, the calls are nearly gone, an update is late, or it's been half an hour. The site shows a note.
create function public.live_behind() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from live_due() where starts_at < now() - interval '10 minutes')
    and coalesce((select last < now() - interval '10 minutes' and (last < now() - interval '30 minutes' or last < r.ran_at - interval '2 minutes' or r.calls_left <= 3 or now() > r.next_at + interval '3 minutes')
      from live_runs r, (select coalesce(max(checked_at), '-infinity') last from live_games) v), false)
$$;
revoke execute on function public.live_behind() from public;
grant execute on function public.live_behind() to anon, authenticated, service_role;
