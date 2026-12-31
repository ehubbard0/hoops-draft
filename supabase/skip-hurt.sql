-- Lock-In leagues: nobody plans on hurt players. Run after lock-in-fixes.sql and injuries.sql.
-- Anyone marked Out, or Inactive (missed their team's last two games), is expected to add nothing more this week.
-- My team's advice, Fill my starters, captains and robots all go by that number. A person can still start them by hand.
create or replace function public.sitting_out() returns setof bigint language sql stable security definer set search_path = public as $$
  select player_id from injuries_now where status = 'out' union select player_id from inactive $$;
revoke execute on function public.sitting_out from public;
grant execute on function public.sitting_out to anon, authenticated, service_role;

-- As in lock-in-fixes.sql, except a hurt player's `est` is only the score they already have.
create or replace function public.spots_now(p_league uuid) returns table (team_id uuid, player_id bigint, "position" text, proj numeric, starting boolean, ir boolean,
  locked boolean, game_id bigint, fp numeric, ready boolean, playing boolean, togo int, next_at timestamptz, est numeric)
language sql stable set search_path = public as $$
  with w as (select monday(greatest(et_now()::date, starts_on)) wk from leagues where id = p_league),
  r as (
    select k.team_id, k.player_id, d.position, d.team, d.proj, k.ir, s.id stint, x.game_id locked, w.wk, d.id in (select sitting_out()) hurt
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
      when hurt then coalesce(fp, 0)
      when stint is null then ride_value(proj, togo)
      when busy then greatest(coalesce(fp, 0), ride_value(proj, togo + 1))
      else greatest(coalesce(fp, 0), ride_value(proj, togo)) end
  from b
$$;

-- As in lock-in-fixes.sql, except Lock-In robots don't pick up anyone who's hurt.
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
    select d.id into best from draft_pool d where pos_group(d.position) = short and d.id not in (select sitting_out())
      and d.id not in (select player_id from roster_spots where league_id = lg and to_date is null)
      and not exists (select 1 from on_claims o where o.league_id = lg and o.player_id = d.id) order by d.proj desc, d.id limit 1;
    exit when weak is null or best is null;
    perform take_player(lg, p_team, best, weak, 4);
  end loop;
end $$;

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
        and not (t.lock_in and d.id in (select sitting_out()))
        and (not t.lineup or weak.grp is null or pos_group(d.position) = weak.grp)
      order by d.proj desc, d.id limit 1;
    if best.proj >= weak.proj + 3 then
      if t.lock_in then perform take_player(t.league_id, t.id, best.id, weak.id, 1); else perform swap_player(t.league_id, t.id, best.id, weak.id); end if;
      made := made + 1;
    end if;
  end loop;
  return made;
end $$;

-- As in lock-in-fixes.sql, except in Lock-In leagues a hurt player is worth nothing to a robot that's offered one.
-- Its own hurt players still cost full price, so nobody gets an injured star for a bench player.
create or replace function public.bot_accepts(p_team uuid, p_gain bigint[], p_lose bigint[]) returns boolean
language sql stable security definer set search_path = public as $$
  with size as (select case when l.lock_in then 7 else 5 end n from teams t join leagues l on l.id = t.league_id where t.id = p_team),
  now_on as (select player_id from roster_spots where team_id = p_team and to_date is null),
  d as (select id, proj, case when (select n from size) = 7 and id in (select sitting_out()) then 0 else proj end worth, id in (select player_id from now_on) mine,
      id = any(p_gain) gain, id = any(p_lose) lose
    from draft_pool where id = any(p_gain) or id in (select player_id from now_on))
  -- In a Lock-In league, a starter's points leave with them, so a robot keeps anyone who has played this week.
  select not exists (select 1 from teams t join leagues l on l.id = t.league_id and l.lock_in cross join lateral spots_now(l.id) s
      where t.id = p_team and s.team_id = p_team and s.player_id = any(p_lose) and s.starting and (s.fp is not null or s.playing))
    and (select sum(worth) from d where gain) >= (select sum(proj) from d where lose)
    and (select sum(worth) from (select worth from d where not lose order by worth desc limit (select n from size)) a)
     >= (select sum(worth) from (select worth from d where mine order by worth desc limit (select n from size)) b)
$$;
