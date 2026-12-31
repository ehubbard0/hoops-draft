-- Projections worked out once and kept, instead of redone for all 10,600 players on every page. Run after speed.sql and scout.sql,
-- and again if either is ever run again. It can be run more than once. The rule and the answers are the same as in speed.sql.
-- They catch up every 5 minutes, so the hourly scouting refresh reads fresh ones.
begin;
create materialized view if not exists public.kept_projections as
select p.id player_id, round(case
    when s.n >= 3 then (0.6 * s.season + 0.4 * s.recent)
      * case when s.last_game < (select max(game_date) from public.game_stats) - 21 then 0.5 else 1 end
    else p.fp_avg end, 2) proj
from public.players p left join lateral (
  select count(*) n, avg(x.fp) season, avg(x.fp) filter (where x.r <= 5) recent, max(x.game_date) last_game
  from (select g.fp, g.game_date, row_number() over (order by g.game_date desc, g.game_id desc) r
    from public.game_stats g where g.player_id = p.id) x
) s on true;
create unique index if not exists kept_projections_player on public.kept_projections(player_id);
revoke all on public.kept_projections from anon, authenticated;
grant select on public.kept_projections to anon, authenticated;

create or replace view public.player_projections with (security_invoker = true) as select player_id, proj from public.kept_projections;

create or replace function public.refresh_projections() returns void language sql security definer set search_path = public as $$
  refresh materialized view concurrently kept_projections $$;
revoke execute on function public.refresh_projections from public, anon, authenticated;
grant execute on function public.refresh_projections to service_role;
select cron.schedule('projections', '*/5 * * * *', 'select public.refresh_projections()');
commit;
analyze public.kept_projections;
