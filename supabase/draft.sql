-- Draft room. Run after bots.sql.
create view public.draft_pool with (security_invoker = true) as
select p.id, p.name, p.team, p.position, p.jersey, p.ppg, p.fp_avg, p.in_tournament, j.proj
from players p join player_projections j on j.player_id = p.id;
grant select on public.draft_pool to anon, authenticated;

-- Autopick now takes the highest projection, the same order the draft room shows.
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
  if p_player is null then
    select id into chosen from draft_pool
      where (l.mode = 'season' or in_tournament)
        and id not in (select player_id from picks where league_id = p_league)
      order by proj desc, fp_avg desc, id limit 1;
  else
    select id into chosen from players
      where id = p_player and (l.mode = 'season' or in_tournament)
        and id not in (select player_id from picks where league_id = p_league);
  end if;
  if chosen is null then raise exception 'That player is not available'; end if;
  perform record_pick(p_league, t.id, chosen);
  perform run_bots(p_league);
end $$;
