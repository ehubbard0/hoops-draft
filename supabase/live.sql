-- Scores during games. Run after takeover.sql, then deploy the live-scores function, then run live_schedule.sql.
-- ESPN's numbers for games and players, so its box scores land on the same rows the morning sync writes.
alter table public.players add column espn_id bigint;
create index on public.players (espn_id);
alter table public.team_games add column espn_id bigint, add column starts_at timestamptz;

-- Games we've seen start. The morning sync still has the last word on the stats.
create table public.live_games (
  game_id bigint primary key,
  state text not null check (state in ('pre', 'in', 'post')),
  detail text,                        -- like "8:12 - 2nd" or "Final"
  updated_at timestamptz not null default now()
);
alter table public.live_games enable row level security;
create policy read_all on public.live_games for select using (true);
revoke all on public.live_games from anon, authenticated;
grant select on public.live_games to anon, authenticated;

-- The password the timer uses to call the live-scores function, and when it last ran. Nobody can read this from the site.
create table public.live_runs (
  one boolean primary key default true check (one),
  key text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  ran_at timestamptz not null default '-infinity'
);
alter table public.live_runs enable row level security;
revoke all on public.live_runs from anon, authenticated, service_role;
insert into public.live_runs default values;

-- Games to look at right now: started, not finished, and with a player someone has.
create function public.live_due() returns table (game_id bigint, espn_id bigint) language sql stable set search_path = public as $$
  select distinct g.game_id, g.espn_id from team_games g
  where g.espn_id is not null
    and now() between coalesce(g.starts_at, (g.game_date + time '12:00') at time zone 'America/New_York')
      and coalesce(g.starts_at + interval '6 hours', (g.game_date + interval '30 hours') at time zone 'America/New_York')
    and not exists (select 1 from live_games x where x.game_id = g.game_id and x.state = 'post')
    and exists (select 1 from players p join roster_spots s on s.player_id = p.id and s.to_date is null
      join leagues l on l.id = s.league_id and l.status = 'active' where p.team = g.team)
$$;

-- Hands the function its games, at most once every 45 seconds however often it's called.
create function public.claim_live(p_key text) returns table (game_id bigint, espn_id bigint)
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from live_runs where key = p_key) then raise exception 'Wrong key'; end if;
  update live_runs set ran_at = now() where ran_at < now() - interval '45 seconds';
  if not found then return; end if;
  return query select * from live_due();
end $$;

-- Saves one game's box score. Each line is a player: {id, minutes, pts, reb, ast, stl, blk, tov, fgm, fga, tpm, tpa, ftm, fta}.
create function public.save_live(p_game bigint, p_state text, p_detail text, p_lines jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into live_games(game_id, state, detail) values (p_game, p_state, left(p_detail, 40))
    on conflict (game_id) do update set state = excluded.state, detail = excluded.detail, updated_at = now();
  insert into game_stats(game_id, player_id, game_date, ncaa, opponent, site, minutes, pts, reb, ast, stl, blk, tov, fgm, fga, tpm, tpa, ftm, fta)
  select p_game, p.id, g.game_date,
    g.game_date > date '2027-03-14' and 2 = (select count(*) from tourney_teams t where t.team in (g.team, g.opponent)),
    g.opponent, g.site, x.minutes, x.pts, x.reb, x.ast, x.stl, x.blk, x.tov, x.fgm, x.fga, x.tpm, x.tpa, x.ftm, x.fta
  from jsonb_to_recordset(p_lines) x(id bigint, minutes int, pts int, reb int, ast int, stl int, blk int, tov int, fgm int, fga int, tpm int, tpa int, ftm int, fta int)
  join players p on p.espn_id = x.id
  join team_games g on g.game_id = p_game and g.team = p.team
  on conflict (game_id, player_id) do update set minutes = excluded.minutes, pts = excluded.pts, reb = excluded.reb, ast = excluded.ast,
    stl = excluded.stl, blk = excluded.blk, tov = excluded.tov, fgm = excluded.fgm, fga = excluded.fga, tpm = excluded.tpm, tpa = excluded.tpa, ftm = excluded.ftm, fta = excluded.fta;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.live_due(), public.claim_live(text), public.save_live(bigint, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.claim_live(text), public.save_live(bigint, text, text, jsonb) to service_role;

-- What the site shows next to a player: tonight's tip-off, the clock, or that the game is over.
create view public.today_games with (security_invoker = true) as
select g.team, g.opponent, g.site, g.game_date, g.starts_at, coalesce(x.state, 'pre') state, x.detail
from team_games g left join live_games x on x.game_id = g.game_id
where g.game_date = et_now()::date or x.state = 'in';
grant select on public.today_games to anon, authenticated;

-- A half-finished game would drag down a player's projection, so it waits until the game is over.
create or replace view public.player_projections with (security_invoker = true) as
with g as (
  select player_id, fp, game_date,
    row_number() over (partition by player_id order by game_date desc, game_id desc) r
  from game_stats where game_id not in (select game_id from live_games where state = 'in')
), s as (
  select player_id, count(*) n, avg(fp) season, avg(fp) filter (where r <= 5) recent, max(game_date) last_game
  from g group by player_id
)
select p.id player_id, round(case
    when s.n >= 3 then (0.6 * s.season + 0.4 * s.recent)
      * case when s.last_game < (select max(game_date) from game_stats) - 21 then 0.5 else 1 end
    else p.fp_avg end, 2) proj
from players p left join s on s.player_id = p.id;
