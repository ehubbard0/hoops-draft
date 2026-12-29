-- Scouting: everything the Players page knows about each player, in one place. Run after chat.sql.
-- Worked out once an hour, so the page only has to look it up.

-- How players do against each school, next to their own averages. 1.08 means 8% more fantasy points than usual.
-- Three average games are mixed in, so a school with few games stays close to 1.
create materialized view public.matchups as
with g as (
  select s.game_id, s.opponent, s.fp, pos_group(p.position) grp, avg(s.fp) over w usual, count(*) over w n
  from game_stats s join players p on p.id = s.player_id where s.game_date < et_now()::date window w as (partition by s.player_id)
), v as (
  select opponent team, grp, count(distinct game_id) games, sum(fp) got, sum(usual) usual from g
  where n >= 5 and usual >= 5 and grp is not null and exists (select from team_colors c where c.team = opponent) group by 1, 2
), l as (select grp, sum(got) / sum(usual) norm, sum(usual) / sum(games) per from v group by 1)
select team, grp, round((got / norm + 3 * per) / (usual + 3 * per), 3) ease from v join l using (grp) where games >= 4;
create unique index on public.matchups (team, grp);

create materialized view public.scouting as
with g as (
  select s.*, row_number() over (partition by player_id order by game_date desc, game_id desc) nth from game_stats s where game_date < et_now()::date
), a as (
  select player_id, count(*) games, max(game_date) last_on, avg(fp) fp, avg(fp) filter (where nth <= 3) fp3, avg(fp) filter (where nth <= 5) fp5,
    max(fp) best, min(fp) worst, avg(minutes) mins, avg(minutes) filter (where nth <= 5) mins5,
    avg(pts) pts, avg(reb) reb, avg(ast) ast, avg(stl) stl, avg(blk) blk, avg(tov) tov, avg(tpm) tpm, avg(stl + blk) stocks,
    sum(fgm) fgm, sum(fga) fga, sum(tpm) tpms, sum(tpa) tpa, sum(ftm) ftm, sum(fta) fta
  from g group by player_id
), played as (select distinct p.team, g.game_date from g join players p on p.id = g.player_id),
-- Games their team has played since their last one.
out as (select a.player_id, count(*) missed from a join players p on p.id = a.player_id join played x on x.team = p.team and x.game_date > a.last_on group by 1),
-- The week a pickup could first play in, and the one after. A new player counts from the next day.
w as (select et_now()::date + 1 soon, monday(et_now()::date + 1) wk),
ahead as (
  select p.id player_id, t.*, m.ease, t.game_date < w.wk + 7 this_week, row_number() over (partition by p.id order by t.game_date, t.game_id) nth
  from w join team_games t on t.game_date between w.soon and least(w.wk + 13, date '2027-03-14') join players p on p.team = t.team
    left join lateral (select avg(ease) ease from matchups x where x.team = t.opponent and x.grp = coalesce(pos_group(p.position), x.grp)) m on true
), s as (
  select player_id, count(*) filter (where this_week) left_now, count(*) filter (where not this_week) left_next,
    sum(coalesce(ease, 1)) filter (where this_week) sum_now, sum(coalesce(ease, 1)) filter (where not this_week) sum_next,
    max(opponent) filter (where nth = 1) next_opp, max(site) filter (where nth = 1) next_site, max(game_date) filter (where nth = 1) next_on, round(max(ease) filter (where nth = 1), 3) next_ease
  from ahead group by player_id
), b as (
  select p.id, p.name, p.team, p.position, p.jersey, p.height, p.in_tournament, coalesce(pos_group(p.position), '') grp, j.proj, k.style, k.form,
    coalesce(a.games, 0)::int games, a.last_on, coalesce(o.missed, 0)::int missed,
    round(a.fp, 1) fp, round(a.fp3, 1) fp3, round(a.fp5, 1) fp5, a.best, a.worst, round(a.mins, 1) mins, round(a.mins5, 1) mins5,
    round(a.fp5 - a.fp, 1) heat, round(a.mins5 - a.mins, 1) role,
    round(a.pts, 1) pts, round(a.reb, 1) reb, round(a.ast, 1) ast, round(a.stl, 1) stl, round(a.blk, 1) blk, round(a.stocks, 1) stocks, round(a.tov, 1) tov, round(a.tpm, 1) tpm,
    round(100.0 * a.fgm / nullif(a.fga, 0), 1) fg_pct, round(100.0 * a.tpms / nullif(a.tpa, 0), 1) tp_pct, round(100.0 * a.ftm / nullif(a.fta, 0), 1) ft_pct,
    case when a.fga >= 3 * a.games then (a.fgm + 0.5 * a.tpms) / nullif(a.fga, 0) end shot,
    coalesce(s.left_now, 0)::int left_now, coalesce(s.left_next, 0)::int left_next, round(j.proj * coalesce(s.sum_now, 0), 1) out_now, round(j.proj * coalesce(s.sum_next, 0), 1) out_next,
    s.next_opp, s.next_site, s.next_on, s.next_ease, coalesce(a.games >= 3 and a.mins >= 10, false) regular
  from players p join player_projections j on j.player_id = p.id left join player_looks k on k.player_id = p.id left join a on a.player_id = p.id left join out o on o.player_id = p.id left join s on s.player_id = p.id
)
-- The better_ numbers are the share of regulars at the same position a player beats, from 0 to 100.
select b.*,
  case when regular then rank() over (partition by grp, regular order by proj desc) end spot_rank,
  case when regular then rank() over (partition by team, regular order by mins desc) end mins_rank,
  case when regular then round(100 * percent_rank() over (partition by grp, regular order by pts))::int end better_pts,
  case when regular then round(100 * percent_rank() over (partition by grp, regular order by reb))::int end better_reb,
  case when regular then round(100 * percent_rank() over (partition by grp, regular order by ast))::int end better_ast,
  case when regular then round(100 * percent_rank() over (partition by grp, regular order by stocks))::int end better_stocks,
  case when regular and shot is not null then round(100 * percent_rank() over (partition by grp, regular, shot is null order by shot))::int end better_shot,
  case when regular then round(100 * percent_rank() over (partition by grp, regular order by mins))::int end better_mins
from b;
create unique index on public.scouting (id);

revoke all on public.matchups, public.scouting from public, anon, authenticated;
grant select on public.matchups, public.scouting to anon, authenticated;

create function public.refresh_scouting() returns void language plpgsql security definer set search_path = public as $$
begin
  refresh materialized view concurrently matchups;
  refresh materialized view concurrently scouting;
end $$;
revoke execute on function public.refresh_scouting from public, anon, authenticated;
-- Just after the hour, so a new day starts right after midnight Eastern.
select cron.schedule('scouting', '2 * * * *', 'select public.refresh_scouting()');
