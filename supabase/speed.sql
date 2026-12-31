-- Faster projections. Run after owner.sql, and again if bots.sql is ever run again. It can be run more than once.
-- The answers are the same as before (see bots.sql for the rule). The old one worked out every player each time, even for one team's players.
-- This one looks up only the players asked for.
create or replace view public.player_projections with (security_invoker = true) as
select p.id player_id, round(case
    when s.n >= 3 then (0.6 * s.season + 0.4 * s.recent)
      * case when s.last_game < (select max(game_date) from game_stats) - 21 then 0.5 else 1 end
    else p.fp_avg end, 2) proj
from players p left join lateral (
  select count(*) n, avg(x.fp) season, avg(x.fp) filter (where x.r <= 5) recent, max(x.game_date) last_game
  from (select g.fp, g.game_date, row_number() over (order by g.game_date desc, g.game_id desc) r
    from game_stats g where g.player_id = p.id) x
) s on true;
