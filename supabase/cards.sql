-- Player cards: what each player does best, the cards teams have earned, and the block characters. Run after lock-in.sql.

-- One signature stat for each player, with where it ranks in the country. Worked out once an hour.
-- Ranked players are at a Division I school, with 5 or more games, half of their team's games and 10 minutes a game.
create materialized view public.signatures as
with played as (
  select p.team, count(distinct g.game_date) n from game_stats g join players p on p.id = g.player_id where g.game_date < et_now()::date group by 1
), pool as (
  select s.* from scouting s join played using (team) where s.games >= 5 and s.games * 2 >= played.n and s.mins >= 10 and exists (select from team_colors c where c.team = s.team)
), r as (
  select p.id, p.team, k.stat, k.v, k.tag = p.style fits,
    rank() over (partition by k.stat order by k.v desc) place, rank() over (partition by p.team, k.stat order by k.v desc) spot
  from pool p, lateral (values ('pts', pts, 'Scorer'), ('reb', reb, 'Rebounder'), ('ast', ast, 'Playmaker'), ('stl', stl, 'Ball hawk'), ('blk', blk, 'Shot blocker'), ('tpm', tpm, '')) k(stat, v, tag)
  where k.v > 0
)
-- The stat that matches their style if they're top 100 in it, then their best top 100 stat, then one they lead their team in, then whatever ranks highest.
select distinct on (id) id player_id, stat, v value, place::int, place <= 100 ranked, spot = 1 leads
from r order by id, (place <= 100 and fits) desc, (place <= 100) desc, (spot = 1) desc, place, stat;
create unique index on public.signatures (player_id);
revoke all on public.signatures from public, anon, authenticated;
grant select on public.signatures to anon, authenticated;

create function public.refresh_signatures() returns void language sql security definer set search_path = public as $$
  refresh materialized view concurrently signatures;
$$;
revoke execute on function public.refresh_signatures from public, anon, authenticated;
-- A few minutes after scouting, which it reads.
select cron.schedule('signatures', '7 * * * *', 'select public.refresh_signatures()');

-- A team keeps a card for each week one of its starters had a 40 point game. The page turns the points into Silver, Gold, Emerald, Diamond or Holo.
-- Leagues without a lineup count everyone on the team.
create view public.earned_cards with (security_invoker = true) as
select distinct on (x.league_id, x.team_id, x.player_id, x.week) x.league_id, x.team_id, x.player_id, x.week,
  g.game_id, g.game_date, g.fp, g.pts, g.reb, g.ast, g.stl, g.blk, g.opponent, g.site
from (
  select league_id, team_id, player_id, game_id, week from day_scores where started
  union all
  select l.id, k.team_id, k.player_id, g.game_id, date_trunc('week', g.game_date)::date
  from leagues l join roster_spots k on k.league_id = l.id join game_stats g on g.player_id = k.player_id
    and g.game_date >= greatest(l.starts_on, k.from_date) and (k.to_date is null or g.game_date < k.to_date) and g.game_date <= date '2027-03-14'
  where l.status = 'active' and l.mode = 'season' and not l.lineup
) x join game_stats g on g.game_id = x.game_id and g.player_id = x.player_id
where g.fp >= 40
order by x.league_id, x.team_id, x.player_id, x.week, g.fp desc, g.game_date;
grant select on public.earned_cards to anon, authenticated;

-- How each block character looks. docs/blocks.js lists the hair cuts, beards and colors, and faces.sql fills this in. No photos are kept.
-- If a player or school complains, set hidden to true and the card goes back to the plain gray character.
create table public.faces (
  player_id bigint primary key references public.players(id) on delete cascade,
  skin smallint not null check (skin between 0 and 7), hair text not null, cut text not null, beard text not null default 'none', eyes text,
  smile boolean not null default false, band boolean not null default false, hidden boolean not null default false
);
alter table public.faces enable row level security;
create policy "Anyone can see faces" on public.faces for select using (not hidden);
revoke all on public.faces from anon, authenticated;
grant select on public.faces to anon, authenticated;
