-- Fixes from going through all the Lock-In code before its first week. Run after injuries.sql. Safe to run again.

-- Whether one more player fits. It only looks at the new player's own spot, so a team that already has too many guards can still add a big.
create or replace function public.room_for(p_seven bigint[], p_player bigint) returns boolean language sql stable set search_path = public as $$
  select cardinality(p_seven) < 7 and (pos_group(position) is null
    or (select count(*) from players x where x.id = any(p_seven) and pos_group(x.position) = pos_group(p.position)) < 4) from players p where p.id = p_player $$;

-- A game that runs past midnight isn't over yet. It is once it's marked final, or 4 hours after tip-off if nobody marks it.
create or replace function public.spots_now(p_league uuid) returns table (team_id uuid, player_id bigint, "position" text, proj numeric, starting boolean, ir boolean,
  locked boolean, game_id bigint, fp numeric, ready boolean, playing boolean, togo int, next_at timestamptz, est numeric)
language sql stable set search_path = public as $$
  with w as (select monday(greatest(et_now()::date, starts_on)) wk from leagues where id = p_league),
  r as (
    select k.team_id, k.player_id, d.position, d.team, d.proj, k.ir, s.id stint, x.game_id locked, w.wk
    from w cross join roster_spots k join draft_pool d on d.id = k.player_id
    left join stints s on s.team_id = k.team_id and s.player_id = k.player_id and s.left_at is null
    left join locks x on x.team_id = k.team_id and x.player_id = k.player_id and x.week = w.wk
    where k.league_id = p_league and k.to_date is null
  ), g as (
    select distinct on (t.team, t.game_id) t.team, t.game_id, t.game_date, tip_at(t.starts_at, t.game_date) tip,
      exists (select 1 from game_stats y where y.game_id = t.game_id) and (exists (select 1 from final_games f where f.game_id = t.game_id)
        or (t.game_date < et_now()::date and tip_at(t.starts_at, t.game_date) < now() - interval '4 hours')) done
    from w join team_games t on t.game_date between w.wk and least(w.wk + 6, date '2027-03-14') left join live_games v on v.game_id = t.game_id
    where t.team in (select team from r) and coalesce(v.state, '') !~* 'postpone|cancel|abandon'
  ), c as (
    select g.team, count(*) filter (where tip > now())::int togo, min(tip) filter (where tip > now()) next_at,
      bool_or(tip <= now() and not done and tip > now() - interval '36 hours') busy
    from g group by 1
  ), b as (
    select r.*, y.game_id, y.fp, coalesce(c.togo, 0) togo, c.next_at, coalesce(c.busy, false) busy
    from r left join c on c.team = r.team
    left join stint_games y on y.league_id = p_league and y.stint = r.stint and y.week = r.wk and case when r.locked is null then y.latest else y.game_id = r.locked end
  )
  select team_id, player_id, position, proj, stint is not null, ir, locked is not null, game_id, fp,
    stint is not null and locked is null and game_id is not null and not busy, busy, togo, next_at,
    case when locked is not null then coalesce(fp, 0)
      when stint is null then ride_value(proj, togo)
      when busy then greatest(coalesce(fp, 0), ride_value(proj, togo + 1))
      else greatest(coalesce(fp, 0), ride_value(proj, togo)) end
  from b
$$;

-- As before, with room_for. A locked player always stays.
create or replace function public.manage_seven(p_team uuid, p_bold boolean) returns void
language plpgsql security definer set search_path = public as $$
declare r record; seven bigint[] := '{}';
begin
  for r in select s.* from teams t cross join lateral spots_now(t.league_id) s where t.id = p_team and s.team_id = p_team and not s.ir
      order by s.locked or (not p_bold and s.starting and (s.fp is not null or s.playing)) desc, s.est desc, s.starting desc, s.proj desc, s.player_id loop
    if r.locked or room_for(seven, r.player_id) then seven := seven || r.player_id; end if;
  end loop;
  perform put_seven(p_team, seven);
end $$;
create or replace function public.refill(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r record; seven bigint[] := seven_now(p_team);
begin
  if cardinality(seven) >= 7 then return; end if;
  for r in select s.* from teams t cross join lateral spots_now(t.league_id) s where t.id = p_team and s.team_id = p_team and not s.ir and not s.starting
      order by s.est desc, s.proj desc, s.player_id loop
    if room_for(seven, r.player_id) then seven := seven || r.player_id; end if;
  end loop;
  perform put_seven(p_team, seven);
end $$;
create or replace function public.swap_spot(p_league uuid, p_in bigint, p_out bigint, p_sure boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare mine uuid := my_lock_team(p_league); seven bigint[]; s record;
begin
  seven := seven_now(mine);
  if p_out is not null then
    if not p_out = any(seven) then raise exception '% isn''t starting', name_of(p_out); end if;
    if locked_now(mine, p_out) then raise exception '% is locked in until Monday', name_of(p_out); end if;
    select * into s from spots_now(p_league) x where x.team_id = mine and x.player_id = p_out;
    if not coalesce(p_sure, false) and (s.fp is not null or s.playing) then raise exception '% has already played this week, so benching them loses those points', name_of(p_out); end if;
    seven := array_remove(seven, p_out);
  end if;
  if p_in is not null then
    if p_in = any(seven) then raise exception '% is already starting', name_of(p_in); end if;
    if not owns_all(mine, array[p_in]) then raise exception '% is not on your team', name_of(p_in); end if;
    if exists (select 1 from roster_spots where team_id = mine and player_id = p_in and to_date is null and ir) then raise exception '% is on IR', name_of(p_in); end if;
    if not room_for(seven, p_in) then raise exception 'Start 3 guards, 3 forwards or centers, and 1 of any position'; end if;
    seven := seven || p_in;
  end if;
  perform put_seven(mine, seven);
end $$;

-- Positions get filled in after a draft, and a player with none fits anywhere, so a seven can end up with too many guards.
-- Bench only the extras, keeping locked players, then points, then the best of the rest, and fill the open spots.
create or replace function public.fix_seven(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r record; seven bigint[] := '{}';
begin
  if fits_seven(seven_now(p_team)) then return; end if;
  for r in select s.* from teams t cross join lateral spots_now(t.league_id) s where t.id = p_team and s.team_id = p_team and s.starting
      order by s.locked desc, s.fp is not null or s.playing desc, s.est desc, s.proj desc, s.player_id loop
    if r.locked or room_for(seven, r.player_id) then seven := seven || r.player_id; end if;
  end loop;
  perform put_seven(p_team, seven);
  perform refill(p_team);
end $$;
-- A robot that took over someone's team brings their IR player back once they're healthy, and drops its weakest player if it has to.
create or replace function public.robot_ir(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare back bigint; weak bigint;
begin
  select player_id into back from roster_spots where team_id = p_team and to_date is null and ir and missed_games(player_id) < 2;
  if back is null then return; end if;
  if roster_room(p_team) < 1 then
    select d.id into weak from roster_spots r join draft_pool d on d.id = r.player_id where r.team_id = p_team and r.to_date is null
      and not locked_now(p_team, d.id) and not exists (select 1 from stints s where s.team_id = p_team and s.player_id = d.id and s.left_at is null) order by d.proj, d.id limit 1;
    if weak is null then return; end if;
    perform leave_team(p_team, weak, true);
  end if;
  update roster_spots set ir = false where team_id = p_team and player_id = back and to_date is null;
end $$;
-- A robot needs 3 guards and 3 bigs to start seven. If positions filled in later leave it short, it trades its weakest extra for the best free player it needs.
create or replace function public.robot_balance(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare lg uuid; short text; weak bigint; best bigint;
begin
  select league_id into lg from teams where id = p_team;
  while moves_this_week(p_team) < 4 loop
    select x.grp into short from (values ('G'), ('B')) x(grp) where (select count(*) from roster_spots r join players p on p.id = r.player_id
      where r.team_id = p_team and r.to_date is null and not r.ir and coalesce(pos_group(p.position), x.grp) = x.grp) < 3 limit 1;
    exit when short is null;
    select s.player_id into weak from spots_now(lg) s where s.team_id = p_team and not s.ir and not s.locked and not (s.starting and (s.fp is not null or s.playing))
      and pos_group(s.position) <> short order by s.proj, s.player_id limit 1;
    select d.id into best from draft_pool d where pos_group(d.position) = short
      and d.id not in (select player_id from roster_spots where league_id = lg and to_date is null)
      and not exists (select 1 from on_claims o where o.league_id = lg and o.player_id = d.id) order by d.proj desc, d.id limit 1;
    exit when weak is null or best is null;
    perform take_player(lg, p_team, best, weak, 4);
  end loop;
end $$;
create or replace function public.lock_robots() returns void
language plpgsql security definer set search_path = public as $$
declare t record; wk date := monday(et_now()::date);
begin
  if et_now()::date > date '2027-03-14' then return; end if;
  -- Leagues that start next Monday too, so nobody opens the season with a seven that breaks the rules.
  for t in select x.id, x.league_id, x.is_bot from teams x join leagues l on l.id = x.league_id where l.lock_in and l.status = 'active' order by x.league_id, x.slot loop
    perform 1 from leagues where id = t.league_id for update;
    if t.is_bot then perform robot_ir(t.id), robot_balance(t.id); end if;
    perform fix_seven(t.id);
  end loop;
  for t in select x.id, x.is_bot, x.league_id from teams x join leagues l on l.id = x.league_id where l.lock_in and l.status = 'active' and l.starts_on <= et_now()::date order by x.league_id, x.slot loop
    perform 1 from leagues where id = t.league_id for update;
    if t.is_bot then
      insert into locks(team_id, week, player_id, game_id, locked_at) select t.id, wk, s.player_id, s.game_id, now() from spots_now(t.league_id) s
        where s.team_id = t.id and s.ready and s.togo > 0 and s.fp >= ride_value(s.proj, s.togo) on conflict do nothing;
      perform manage_seven(t.id, true);
    end if;
    perform lead_seven(t.id, wk);
  end loop;
end $$;

-- As before, but a player on IR isn't the one to swap out.
create or replace function public.bot_moves() returns int
language plpgsql security definer set search_path = public as $$
declare t record; weak record; best record; made int := 0;
begin
  if et_now()::date >= date '2027-03-14' then return 0; end if;
  perform settle_claims();
  for t in select tm.id, tm.league_id, l.lineup, l.lock_in from teams tm join leagues l on l.id = tm.league_id
      where tm.is_bot and l.status = 'active' and l.mode = 'season' order by tm.league_id, tm.slot loop
    perform 1 from leagues where id = t.league_id for update;
    if t.lock_in then perform robot_ir(t.id); end if;
    continue when moves_this_week(t.id) >= 1;
    select d.id, d.proj, pos_group(d.position) grp into weak from roster_spots r join draft_pool d on d.id = r.player_id
      where r.team_id = t.id and r.to_date is null and not r.ir and not (t.lock_in and (locked_now(t.id, d.id) or exists (select 1 from stints s where s.team_id = t.id and s.player_id = d.id and s.left_at is null and tipped_this_week(d.id, monday(et_now()::date)))))
      order by d.proj, d.id limit 1;
    select d.id, d.proj into best from draft_pool d
      where d.id not in (select player_id from roster_spots where league_id = t.league_id and to_date is null)
        and not exists (select 1 from on_claims o where o.league_id = t.league_id and o.player_id = d.id)
        and (not t.lineup or weak.grp is null or pos_group(d.position) = weak.grp)
      order by d.proj desc, d.id limit 1;
    if best.proj >= weak.proj + 3 then
      if t.lock_in then perform take_player(t.league_id, t.id, best.id, weak.id, 1); else perform swap_player(t.league_id, t.id, best.id, weak.id); end if;
      made := made + 1;
    end if;
  end loop;
  return made;
end $$;

create or replace function public.bot_accepts(p_team uuid, p_gain bigint[], p_lose bigint[]) returns boolean
language sql stable security definer set search_path = public as $$
  with size as (select case when l.lock_in then 7 else 5 end n from teams t join leagues l on l.id = t.league_id where t.id = p_team),
  now_on as (select player_id from roster_spots where team_id = p_team and to_date is null),
  d as (select id, proj, id in (select player_id from now_on) mine,
      id = any(p_gain) gain, id = any(p_lose) lose
    from draft_pool where id = any(p_gain) or id in (select player_id from now_on))
  -- In a Lock-In league, a starter's points leave with them, so a robot keeps anyone who has played this week.
  select not exists (select 1 from teams t join leagues l on l.id = t.league_id and l.lock_in cross join lateral spots_now(l.id) s
      where t.id = p_team and s.team_id = p_team and s.player_id = any(p_lose) and s.starting and (s.fp is not null or s.playing))
    and (select sum(proj) from d where gain) >= (select sum(proj) from d where lose)
    and (select sum(proj) from (select proj from d where not lose order by proj desc limit (select n from size)) a)
     >= (select sum(proj) from (select proj from d where mine order by proj desc limit (select n from size)) b)
$$;

create or replace function public.settle_claims(p_league uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare r record; c record; won boolean;
begin
  for r in select x.league_id, x.add_id from claims x where x.status = 'pending' and (p_league is null or x.league_id = p_league)
        and not exists (select 1 from on_claims o where o.league_id = x.league_id and o.player_id = x.add_id)
      group by 1, 2 order by 1, min(x.created_at), 2 loop   -- leagues in the same order as the robots, so the two never block each other
    perform 1 from leagues where id = r.league_id for update;
    won := false;
    for c in select x.*, t.user_id, l.name league from claims x join teams t on t.id = x.team_id join leagues l on l.id = x.league_id
        where x.league_id = r.league_id and x.add_id = r.add_id and x.status = 'pending' order by t.claimed_at nulls first, t.slot desc loop
      if won then
        update claims set status = 'lost', closed_at = now(), note = 'Another team was ahead of you' where id = c.id;
        continue;
      end if;
      begin
        if et_now()::date >= date '2027-03-14' then raise exception 'The season is over'; end if;
        perform take_player(c.league_id, c.team_id, c.add_id, c.drop_id, 4);
        update claims set status = 'won', closed_at = now() where id = c.id;
        update teams set claimed_at = now() where id = c.team_id;
        won := true;
        perform remind(c.user_id, 'lineup', 'claim:' || c.id, 'You got ' || name_of(c.add_id), 'Your claim went through in ' || c.league || '.', 'squad/' || c.league_id, c.league_id);
      exception when raise_exception then
        update claims set status = 'void', closed_at = now(), note = sqlerrm where id = c.id;
      end;
    end loop;
  end loop;
end $$;

revoke execute on function public.room_for, public.fix_seven, public.robot_ir, public.robot_balance from public, anon, authenticated;

-- Repair the teams that are off right now.
do $$ declare t record; begin
  for t in select x.id, x.is_bot from teams x join leagues l on l.id = x.league_id where l.lock_in and l.status = 'active' order by x.league_id, x.slot loop
    if t.is_bot then perform robot_balance(t.id); end if;
    perform fix_seven(t.id); end loop;
end $$;
