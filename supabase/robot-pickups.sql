-- Quicker robot pickups, with the same choices. Run after retire-old.sql.
-- They used to check whether every player in the country had played this week, and ran past the 8 second limit. Now they check only the robot's own players,
-- and work out each league's projections once instead of twice for every robot.
create or replace function public.bot_moves() returns integer language plpgsql security definer set search_path = public as $$
declare t record; weak record; best record; made int := 0; pool draft_pool[]; loaded uuid;
begin
  if et_now()::date >= date '2027-03-14' then return 0; end if;
  perform settle_claims();
  for t in select tm.id, tm.league_id, league_scale(l.scoring) scale from teams tm join leagues l on l.id = tm.league_id
      where tm.is_bot and l.status = 'active' and l.mode = 'season' and l.ends_on > et_now()::date order by tm.league_id, tm.slot loop
    perform 1 from leagues where id = t.league_id for update;
    perform robot_ir(t.id);
    continue when moves_this_week(t.id) >= 1;
    if loaded is distinct from t.league_id then pool := array(select d from league_pool(t.league_id) d); loaded := t.league_id; end if;
    with mine as materialized (select r.player_id from roster_spots r where r.team_id = t.id and r.to_date is null and not r.ir
      and not (locked_now(t.id, r.player_id) or exists (select 1 from stints s where s.team_id = t.id and s.player_id = r.player_id and s.left_at is null and tipped_this_week(r.player_id, monday(et_now()::date)))))
    select d.id, d.proj, pos_group(d.position) grp into weak from mine join unnest(pool) d on d.id = mine.player_id order by d.proj, d.id limit 1;
    select d.id, d.proj into best from unnest(pool) d
      where d.id not in (select player_id from roster_spots where league_id = t.league_id and to_date is null)
        and not exists (select 1 from on_claims o where o.league_id = t.league_id and o.player_id = d.id)
        and d.id not in (select sitting_out())
        and (weak.grp is null or pos_group(d.position) = weak.grp)
      order by d.proj desc, d.id limit 1;
    if best.proj >= weak.proj + 3 * t.scale then
      perform take_player(t.league_id, t.id, best.id, weak.id, 1);
      made := made + 1;
    end if;
  end loop;
  return made;
end $$;

-- The same fix for the player a robot drops when someone comes off IR.
create or replace function public.robot_ir(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare back bigint; weak bigint; lg uuid := (select league_id from teams where id = p_team);
begin
  select player_id into back from roster_spots where team_id = p_team and to_date is null and ir and missed_games(player_id) < 2 limit 1;
  if back is null then return; end if;
  if roster_room(p_team) < 1 then
    with mine as materialized (select r.player_id from roster_spots r where r.team_id = p_team and r.to_date is null
      and not locked_now(p_team, r.player_id) and not exists (select 1 from stints s where s.team_id = p_team and s.player_id = r.player_id and s.left_at is null))
    select d.id into weak from mine join league_pool(lg) d on d.id = mine.player_id order by d.proj, d.id limit 1;
    if weak is null then return; end if;
    perform leave_team(p_team, weak, true);
  end if;
  update roster_spots set ir = false where team_id = p_team and player_id = back and to_date is null;
end $$;
