-- One set of season rules: Lock-In. Takes out the two older ones (a five for each day with 10 starts a week, and best 5 of the week).
-- Run after game-plan.sql, once the site and scripts/sync_stats.py from the same change are live. Safe to run again.
-- It stops if a league still plays by the old rules, so nobody's league breaks by surprise.
do $$ begin
  if exists (select from public.leagues where mode = 'season' and not lock_in) then raise exception 'A league still uses the old rules. Delete it first'; end if;
end $$;
alter table public.leagues drop constraint if exists season_is_lock_in;
alter table public.leagues add constraint season_is_lock_in check (lock_in = (mode = 'season') and lineup = lock_in);

-- The rest is as it was, without the parts for older leagues.

create or replace view public.day_scores with (security_invoker = true) as
  select l.id league_id, k.team_id, k.player_id, g.game_id, g.game_date, monday(g.game_date) week, league_fp(l.scoring, g.*) fp, s.stint is not null started, coalesce(k.player_id = c.player_id, false) captain,
    coalesce(s.holds and case when x.game_id is null then s.latest else x.game_id = g.game_id end, false) counts, coalesce(x.game_id = g.game_id, false) locked
  from leagues l join roster_spots k on k.league_id = l.id
  join game_stats g on g.player_id = k.player_id and g.game_date >= greatest(l.starts_on, k.from_date) and (k.to_date is null or g.game_date < k.to_date) and g.game_date <= l.ends_on
  left join stint_games s on s.league_id = l.id and s.team_id = k.team_id and s.player_id = k.player_id and s.game_id = g.game_id
  left join locks x on x.team_id = k.team_id and x.player_id = k.player_id and x.week = monday(g.game_date)
  left join lateral (select player_id from captains where team_id = k.team_id and week <= g.game_date order by week desc limit 1) c on true
  where l.status = 'active' and l.mode = 'season';

-- Takeover adds up a weekend, and seasons add up the games that count.
create or replace view public.player_week_scores with (security_invoker = true) as
  select l.id league_id, k.team_id, k.player_id, weekend_of(g.game_date) week, sum(g.fp) points, count(*) games
  from leagues l join roster_spots k on k.league_id = l.id
  join game_stats g on g.player_id = k.player_id and g.game_date >= greatest(l.starts_on, k.from_date) and (k.to_date is null or g.game_date < k.to_date) and g.ncaa
  where l.status = 'active' and l.mode = 'takeover' group by l.id, k.team_id, k.player_id, weekend_of(g.game_date)
  union all
  select league_id, team_id, player_id, week, coalesce(sum(fp) filter (where counts), 0), count(*) filter (where counts) from day_scores group by league_id, team_id, player_id, week;

create or replace view public.team_week_scores with (security_invoker = true) as
  select p.league_id, p.team_id, p.week, sum(p.points) points
  from player_week_scores p join leagues l on l.id = p.league_id and l.mode = 'takeover' join lineups u on u.team_id = p.team_id and u.week = p.week
  where p.player_id = any(u.starters) group by p.league_id, p.team_id, p.week
  union all
  select league_id, team_id, week, coalesce(sum(fp * case when captain then 1.5 else 1 end) filter (where counts), 0) from day_scores group by league_id, team_id, week;

create or replace view public.earned_cards with (security_invoker = true) as
  select distinct on (x.league_id, x.team_id, x.player_id, x.week) x.league_id, x.team_id, x.player_id, x.week, g.game_id, g.game_date, g.fp, g.pts, g.reb, g.ast, g.stl, g.blk, g.opponent, g.site
  from day_scores x join game_stats g on g.game_id = x.game_id and g.player_id = x.player_id where x.started and g.fp >= 40
  order by x.league_id, x.team_id, x.player_id, x.week, g.fp desc, g.game_date;

create or replace function public.first_lineups() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform manage_seven(id, true), lead_seven(id, new.starts_on) from teams where league_id = new.id;
  return null;
end $$;

create or replace function public.add_drop(p_league uuid, p_add bigint, p_drop bigint) returns void language plpgsql security definer set search_path = public as $$
declare l leagues; v_team uuid; free_at timestamptz;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'active' then raise exception 'Add/drop opens after the draft'; end if;
  if l.mode <> 'season' then raise exception 'The tourney pool has no add/drop'; end if;
  if et_now()::date >= l.ends_on then raise exception 'The season is over'; end if;
  select id into v_team from teams where league_id = p_league and user_id = auth.uid();
  if v_team is null then raise exception 'You do not have a team in this league'; end if;
  perform settle_claims(p_league);
  select until into free_at from on_claims where league_id = p_league and player_id = p_add;
  if free_at is not null then raise exception '% was just dropped, so put in a claim', name_of(p_add); end if;
  perform take_player(p_league, v_team, p_add, p_drop, adds_allowed(l));
end $$;

create or replace function public.complete_trade(p_trade bigint) returns void language plpgsql security definer set search_path = public as $$
declare t trades; l leagues; eff date;
begin
  update trades set status = 'accepted', closed_at = now() where id = p_trade and status = 'pending' returning * into t;
  if not found then raise exception 'That offer is no longer open'; end if;
  if not owns_all(t.from_team, t.give) or not owns_all(t.to_team, t.get) then
    raise exception 'A player in this trade has changed teams'; end if;
  select * into l from leagues where id = t.league_id;
  if exists (select 1 from roster_spots where league_id = t.league_id and to_date is null and ir and player_id = any(t.give || t.get)) then
    raise exception 'A player in this trade is on IR'; end if;
  eff := greatest(et_now()::date, l.starts_on);
  perform leave_team(t.from_team, x, false) from unnest(t.give) x;
  perform leave_team(t.to_team, x, false) from unnest(t.get) x;
  insert into roster_spots(league_id, team_id, player_id, from_date)
    select t.league_id, t.to_team, x, eff from unnest(t.give) x
    union all select t.league_id, t.from_team, x, eff from unnest(t.get) x;
  perform refill(t.from_team), refill(t.to_team);
end $$;

create or replace function public.fits_roster(p_league uuid, p_team uuid, p_position text) returns boolean language sql stable security definer set search_path = public as $$
  select l.mode <> 'season' or pos_group(p_position) is null or (select count(*) from picks k join players p on p.id = k.player_id
    where k.league_id = p_league and k.team_id = p_team and pos_group(p.position) = pos_group(p_position)) < l.roster_size - case pos_group(p_position) when 'G' then l.bigs else l.guards end
  from leagues l where l.id = p_league $$;

create or replace function public.bot_accepts(p_team uuid, p_gain bigint[], p_lose bigint[]) returns boolean language sql stable security definer set search_path = public as $$
  with size as (select starters(l) n, l.id league from teams t join leagues l on l.id = t.league_id where t.id = p_team),
  now_on as (select player_id from roster_spots where team_id = p_team and to_date is null),
  d as (select id, proj, case when id in (select sitting_out()) then 0 else proj end worth, id in (select player_id from now_on) mine,
      id = any(p_gain) gain, id = any(p_lose) lose
    from size cross join lateral league_pool(size.league) where id = any(p_gain) or id in (select player_id from now_on))
  -- A starter's points leave with them, so a robot keeps anyone who has played this week.
  select not exists (select 1 from teams t join leagues l on l.id = t.league_id cross join lateral spots_now(l.id) s
      where t.id = p_team and s.team_id = p_team and s.player_id = any(p_lose) and s.starting and (s.fp is not null or s.playing))
    and (select sum(worth) from d where gain) >= (select sum(proj) from d where lose)
    and (select sum(worth) from (select worth from d where not lose order by worth desc limit (select n from size)) a)
     >= (select sum(worth) from (select worth from d where mine order by worth desc limit (select n from size)) b) $$;

create or replace function public.bot_moves() returns integer language plpgsql security definer set search_path = public as $$
declare t record; weak record; best record; made int := 0;
begin
  if et_now()::date >= date '2027-03-14' then return 0; end if;
  perform settle_claims();
  for t in select tm.id, tm.league_id, league_scale(l.scoring) scale from teams tm join leagues l on l.id = tm.league_id
      where tm.is_bot and l.status = 'active' and l.mode = 'season' and l.ends_on > et_now()::date order by tm.league_id, tm.slot loop
    perform 1 from leagues where id = t.league_id for update;
    perform robot_ir(t.id);
    continue when moves_this_week(t.id) >= 1;
    select d.id, d.proj, pos_group(d.position) grp into weak from roster_spots r join league_pool(t.league_id) d on d.id = r.player_id
      where r.team_id = t.id and r.to_date is null and not r.ir and not (locked_now(t.id, d.id) or exists (select 1 from stints s where s.team_id = t.id and s.player_id = d.id and s.left_at is null and tipped_this_week(d.id, monday(et_now()::date))))
      order by d.proj, d.id limit 1;
    select d.id, d.proj into best from league_pool(t.league_id) d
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

create or replace function public.live_watched(p_day date) returns SETOF bigint language sql stable security definer set search_path = public as $$
  with l as (
    select *, (p_day - starts_on) / 7 w, (ends_on - starts_on) / 7 + 1 total from leagues x
    where status = 'active' and coalesce(starts_on, p_day) <= p_day and (mode <> 'season' or p_day <= ends_on) and exists (select 1 from teams t where t.league_id = x.id and not t.is_bot)
  ), t as (
    select t.id, t.league_id, not t.is_bot person, row_number() over (partition by t.league_id order by t.slot)::int - 1 i, count(*) over (partition by t.league_id)::int n from teams t join l on l.id = t.league_id
  ), r as (
    -- n is even, with an empty seat added if it has to be. The first team stays put and the others go around.
    select t.id, t.league_id, t.person, n + n % 2 n, case when i = 0 then 0 else 1 + (((i - 1 - l.w % (n + n % 2 - 1)) % (n + n % 2 - 1)) + (n + n % 2 - 1)) % (n + n % 2 - 1) end seat,
      l.mode = 'season' and l.w < l.total - case when l.total < 2 then 0 when n >= 4 and l.total >= 3 and l.playoff_teams = 4 then 2 else 1 end regular
    from t join l on l.id = t.league_id where n > 1
  ), seen as (
    select a.id, a.league_id from r a where a.person or not a.regular or exists (select 1 from r b where b.league_id = a.league_id and b.person and b.seat = a.n - 1 - a.seat)
  )
  select k.player_id from seen join l on l.id = seen.league_id join roster_spots k on k.team_id = seen.id and k.to_date is null
  where case when l.mode <> 'season' then true
    else exists (select 1 from stints x where x.team_id = seen.id and x.player_id = k.player_id and x.left_at is null)
      and not exists (select 1 from locks x where x.team_id = seen.id and x.player_id = k.player_id and x.week = monday(p_day)) end $$;

create or replace function public.starters_on(p_user uuid, p_day date) returns TABLE(league_id uuid, team_id uuid, player_id bigint) language sql stable security definer set search_path = public as $$
  select l.id, t.id, s.player_id from teams t join leagues l on l.id = t.league_id join stints s on s.team_id = t.id and s.left_at is null
    where t.user_id = p_user and l.status = 'active' and l.mode = 'season' and p_day between l.starts_on and l.ends_on
$$;

create or replace function public.starts_played(p_user uuid, p_day date) returns TABLE(league_id uuid, team_id uuid, player_id bigint, game_id bigint, fp numeric, card boolean) language sql stable security definer set search_path = public as $$
  select l.id, t.id, g.player_id, g.game_id, g.fp, not exists (select from game_stats b where b.player_id = g.player_id and b.game_date between monday(p_day) and p_day and b.game_id <> g.game_id and b.fp >= g.fp
      and exists (select from day_scores d where d.team_id = t.id and d.game_id = b.game_id and d.player_id = b.player_id and d.started))
  from teams t join leagues l on l.id = t.league_id join roster_spots k on k.team_id = t.id
    join game_stats g on g.player_id = k.player_id and g.game_date = p_day and g.game_date >= greatest(l.starts_on, k.from_date) and (k.to_date is null or g.game_date < k.to_date)
  where t.user_id = p_user and l.status = 'active' and l.mode = 'season' and p_day <= l.ends_on
    and exists (select from day_scores d where d.team_id = t.id and d.game_id = g.game_id and d.player_id = g.player_id and d.started) $$;

create or replace function public.reminders_tick() returns void language plpgsql security definer set search_path = public as $$
declare r record; awake boolean := et_now()::time between time '08:00' and time '23:00';
begin
  -- 15 minutes before a draft with a set time
  for r in select t.user_id, l.id, l.name, l.drafts_at from leagues l join teams t on t.league_id = l.id
      where l.status = 'open' and t.user_id is not null and l.drafts_at between now() and now() + interval '15 minutes' loop
    perform remind(r.user_id, 'draft', 'soon:' || r.id, 'Your draft starts at ' || eastern_time(r.drafts_at), r.name || '. Come in a few minutes early.', 'league-' || r.id, r.id);
  end loop;
  -- Your turn in a slow draft, if you haven't picked after 2 minutes
  if awake then
    for r in select (team_on_clock(l.id)).user_id, l.id, l.name, l.pick_number from leagues l where l.status = 'drafting' and coalesce(l.pick_seconds, 86400) >= 600 loop
      perform remind(r.user_id, 'draft', 'pick:' || r.id || ':' || r.pick_number, 'You''re up', 'It''s your pick in ' || r.name || '.', 'league-' || r.id, r.id, now() + interval '2 minutes', r.pick_number);
    end loop;
  end if;
  if exists (select from reminders where sent_at is null and due_at <= now()) or exists (select from push_keys where public is null) then perform send_reminders(); end if;
end $$;

-- Only the older leagues used these. Takeover still keeps its fives in `lineups`.
drop trigger if exists no_daily on public.lineups;
drop function if exists public.no_daily(), public.lock_lineups(), public.fill_week(uuid, date), public.set_day(uuid, date, bigint[]), public.set_lineup(uuid, bigint[], bigint), public.plan_week(uuid, date), public.open_spots(uuid),
  public.carry_lineup(uuid, date), public.best_lineup(uuid, date, bigint[]), public.carry_captain(uuid, date), public.five_on(uuid, date), public.on_team(uuid, date), public.fits_five(bigint[]), public.lineup_week(date), public.swap_player(uuid, uuid, bigint, bigint);
-- Pages opened before this change still ask for it, so it answers with nothing. Drop it once nothing calls it.
create or replace function public.day_check() returns setof uuid language sql stable set search_path = public as $$ select null::uuid where false $$;
