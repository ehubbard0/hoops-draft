-- Scores soon after each game ends. Run after takeover.sql. The Scores workflow loads them.
alter table public.team_games add column starts_at timestamptz;

-- Games whose box scores are in. The morning sync still has the last word on the stats.
create table public.final_games (
  game_id bigint primary key,
  loaded_at timestamptz not null default now()
);
alter table public.final_games enable row level security;
create policy read_all on public.final_games for select using (true);
revoke all on public.final_games from anon, authenticated;
grant select on public.final_games to anon, authenticated;
grant select, insert, update, delete on public.final_games to service_role;

-- Games that should be over by now, have a player someone owns, and aren't loaded yet.
-- Checking here first saves a call to the stats feed when there's nothing to load.
create function public.finals_due() returns bigint[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct g.game_id), '{}') from team_games g
  where now() between g.starts_at + interval '100 minutes' and g.starts_at + interval '6 hours'
    and not exists (select 1 from final_games f where f.game_id = g.game_id)
    and exists (select 1 from players p join roster_spots s on s.player_id = p.id and s.to_date is null
      join leagues l on l.id = s.league_id and l.status = 'active' where p.team = g.team)
$$;
revoke execute on function public.finals_due() from public, anon, authenticated;
grant execute on function public.finals_due() to service_role;

-- What the site shows next to a player: tonight's tip-off, that they're playing now, or that the game is over.
create view public.today_games with (security_invoker = true) as
select g.team, g.opponent, g.site, g.starts_at, f.game_id is not null final
from team_games g left join final_games f on f.game_id = g.game_id
where g.game_date = et_now()::date or (f.game_id is null and now() between g.starts_at and g.starts_at + interval '4 hours');
grant select on public.today_games to anon, authenticated;
