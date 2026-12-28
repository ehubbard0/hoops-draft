-- Daily lineups for Starting Five leagues. Run after moments.sql.
-- A row in lineups now starts on any day, and stays in place until the team's next row.
-- The first 10 games a team's starters play each week count, so everyone gets the same number.
-- The captain is for the whole week and lives in its own table.
create table public.captains (
  team_id uuid references public.teams(id) on delete cascade,
  week date,                          -- the Monday it starts
  player_id bigint not null references public.players(id),
  primary key (team_id, week)
);
alter table public.captains enable row level security;
create policy read_started_or_own on public.captains for select using (
  week <= (public.et_now())::date
  or exists (select 1 from public.teams t where t.id = team_id and t.user_id = (select auth.uid())));
revoke all on public.captains from anon, authenticated;
grant select on public.captains to anon, authenticated;
insert into public.captains select u.team_id, u.week, u.captain from public.lineups u
  join public.teams t on t.id = u.team_id join public.leagues l on l.id = t.league_id
  where l.lineup and u.captain is not null;

create function public.monday(p_day date) returns date language sql immutable as $$ select date_trunc('week', p_day)::date $$;

-- Whether a player's day is locked: it's over, or their game has tipped off (noon Eastern if there's no time yet).
create function public.tipped(p_team text, p_day date) returns boolean language sql stable set search_path = public as $$
  select p_day < et_now()::date or exists (
    select 1 from team_games g left join live_games v on v.game_id = g.game_id
    where g.team = p_team and g.game_date = p_day and coalesce(v.state, '') !~* 'postpone|cancel|abandon'
      and coalesce(g.starts_at, (p_day + time '12:00') at time zone 'America/New_York') <= now())
$$;
-- The same for the whole week, which is when a captain locks.
create function public.tipped_this_week(p_player bigint, p_week date) returns boolean language sql stable set search_path = public as $$
  select exists (select 1 from players p join team_games g on g.team = p.team and g.game_date between p_week and p_week + 6
    where p.id = p_player and tipped(p.team, g.game_date))
$$;

-- Two guards, two forwards or centers, and one of any position.
create function public.fits_five(p_players bigint[]) returns boolean language sql stable set search_path = public as $$
  select count(*) <= 5 and count(*) filter (where pos_group(position) = 'G') <= 3 and count(*) filter (where pos_group(position) = 'B') <= 3
  from players where id = any(p_players)
$$;
create function public.on_team(p_team uuid, p_day date) returns setof bigint language sql stable set search_path = public as $$
  select player_id from roster_spots where team_id = p_team and from_date <= p_day and (to_date is null or to_date > p_day)
$$;
-- The five in place on a day, without anyone who has left.
create function public.five_on(p_team uuid, p_day date) returns bigint[] language sql stable set search_path = public as $$
  select coalesce(array_agg(x order by n), '{}') from (
    select starters from lineups where team_id = p_team and week <= p_day order by week desc limit 1) u, unnest(u.starters) with ordinality s(x, n)
  where x in (select on_team(p_team, p_day))
$$;

-- Every game played, whether that player was starting, and whether it counts.
create view public.day_scores with (security_invoker = true) as
select league_id, team_id, player_id, game_id, game_date, week, fp, started, captain, started and nth <= 10 counts from (
  select l.id league_id, k.team_id, k.player_id, g.game_id, g.game_date, date_trunc('week', g.game_date)::date week, g.fp,
    coalesce(k.player_id = any(u.starters), false) started, coalesce(k.player_id = c.player_id, false) captain,
    row_number() over (partition by l.id, k.team_id, date_trunc('week', g.game_date), coalesce(k.player_id = any(u.starters), false)
      order by g.game_date, t.starts_at, g.game_id, k.player_id) nth
  from leagues l
  join roster_spots k on k.league_id = l.id
  join players p on p.id = k.player_id
  join game_stats g on g.player_id = k.player_id
    and g.game_date >= greatest(l.starts_on, k.from_date) and (k.to_date is null or g.game_date < k.to_date) and g.game_date <= date '2027-03-14'
  left join team_games t on t.game_id = g.game_id and t.team = p.team
  left join lateral (select starters from lineups where team_id = k.team_id and week <= g.game_date order by week desc limit 1) u on true
  left join lateral (select player_id from captains where team_id = k.team_id and week <= g.game_date order by week desc limit 1) c on true
  where l.status = 'active' and l.mode = 'season' and l.lineup
) x;
grant select on public.day_scores to anon, authenticated;

create or replace view public.player_week_scores with (security_invoker = true) as
select l.id league_id, k.team_id, k.player_id,
  case l.mode when 'season' then date_trunc('week', g.game_date)::date when 'takeover' then weekend_of(g.game_date) else l.starts_on end week,
  sum(g.fp) points, count(*) games
from leagues l
join roster_spots k on k.league_id = l.id
join game_stats g on g.player_id = k.player_id
  and g.game_date >= greatest(l.starts_on, k.from_date) and (k.to_date is null or g.game_date < k.to_date)
  and case when l.mode = 'season' then g.game_date <= date '2027-03-14' else g.ncaa end
where l.status = 'active' and not l.lineup
group by 1,2,3,4
union all
select league_id, team_id, player_id, week, coalesce(sum(fp) filter (where counts), 0), count(*) filter (where counts)
from day_scores group by 1,2,3,4;

create or replace view public.team_week_scores with (security_invoker = true) as
select p.league_id, p.team_id, p.week, sum(p.points) points from (
  select s.*, row_number() over (partition by s.league_id, s.team_id, s.week order by s.points desc) r from player_week_scores s
) p join leagues l on l.id = p.league_id
left join lineups u on u.team_id = p.team_id and u.week = p.week
where not l.lineup and case when l.mode = 'takeover' then p.player_id = any(u.starters) else l.mode = 'madness' or p.r <= 5 end
group by 1,2,3
union all
select league_id, team_id, week, coalesce(sum(fp * case when captain then 1.5 else 1 end) filter (where counts), 0)
from day_scores group by 1,2,3;

-- Set the five for one day. Players whose game has tipped off stay where they are.
create function public.set_day(p_league uuid, p_day date, p_starters bigint[]) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; mine uuid; old bigint[]; stuck text;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'active' or not l.lineup then raise exception 'This league has no lineups to set'; end if;
  select id into mine from teams where league_id = p_league and user_id = auth.uid();
  if mine is null then raise exception 'You do not have a team in this league'; end if;
  if p_day is null or p_day < et_now()::date then raise exception 'That day is over'; end if;
  if p_day < l.starts_on or p_day > least(date '2027-03-14', et_now()::date + 20) then raise exception 'You can''t set that day yet'; end if;
  if p_starters is null or cardinality(p_starters) > 5 or (select count(distinct x) from unnest(p_starters) x) <> cardinality(p_starters) then
    raise exception 'Start up to 5 players'; end if;
  if exists (select 1 from unnest(p_starters) x where x is null or x not in (select on_team(mine, p_day))) then
    raise exception 'A player in this lineup is not on your team that day'; end if;
  if not fits_five(p_starters) then raise exception 'Start 2 guards, 2 forwards or centers, and 1 of any position'; end if;
  old := five_on(mine, p_day);
  select p.name into stuck from players p where p.id = any(old || p_starters)
    and not (p.id = any(old) and p.id = any(p_starters)) and tipped(p.team, p_day) limit 1;
  if stuck is not null then raise exception '%''s game has started, so they''re locked', stuck; end if;
  insert into lineups(team_id, week, starters) values (mine, p_day, p_starters)
    on conflict (team_id, week) do update set starters = excluded.starters;
end $$;

-- One captain a week. They lock when their first game of the week tips off.
create function public.set_captain(p_league uuid, p_day date, p_player bigint) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; mine uuid; wk date := monday(p_day); now_is bigint;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'active' or not l.lineup then raise exception 'This league has no captains'; end if;
  select id into mine from teams where league_id = p_league and user_id = auth.uid();
  if mine is null then raise exception 'You do not have a team in this league'; end if;
  if wk is null or wk < greatest(l.starts_on, monday(et_now()::date)) or wk > least(date '2027-03-14', et_now()::date + 20) then
    raise exception 'You can''t set that week'; end if;
  if not owns_all(mine, array[p_player]) then raise exception 'That player is not on your team'; end if;
  select player_id into now_is from captains where team_id = mine and week <= wk order by week desc limit 1;
  if now_is = p_player then return; end if;
  if owns_all(mine, array[now_is]) and tipped_this_week(now_is, wk) then raise exception 'Your captain has already played this week'; end if;
  if tipped_this_week(p_player, wk) then raise exception 'Pick a captain before their first game of the week'; end if;
  insert into captains values (mine, wk, p_player) on conflict (team_id, week) do update set player_id = excluded.player_id;
end $$;

-- Spend the starts a team has left this week on its best projected games, then fill the open spots.
create function public.plan_week(p_team uuid, p_from date) returns void
language plpgsql security definer set search_path = public as $$
declare d date; last date := least(monday(p_from) + 6, date '2027-03-14'); r record; five bigint[]; spare int;
begin
  select 10 - count(*) into spare from day_scores where team_id = p_team and week = monday(p_from) and game_date < p_from and counts;
  for d in select generate_series(p_from, last, interval '1 day')::date loop
    select coalesce(array_agg(p.id), '{}') into five from players p where p.id = any(five_on(p_team, d)) and tipped(p.team, d);
    spare := spare - cardinality(five);
    insert into lineups(team_id, week, starters) values (p_team, d, five)
      on conflict (team_id, week) do update set starters = excluded.starters;
  end loop;
  for r in select g.game_date, x.id from draft_pool x join (select distinct team, game_date from team_games where game_date between p_from and last) g on g.team = x.team
      where x.id in (select on_team(p_team, g.game_date)) and not tipped(x.team, g.game_date)
      order by x.proj desc, x.id, g.game_date loop
    exit when spare <= 0;
    update lineups set starters = starters || r.id where team_id = p_team and week = r.game_date and fits_five(starters || r.id);
    if found then spare := spare - 1; end if;
  end loop;
  -- Players with the day off keep the open spots warm.
  for d in select generate_series(p_from, last, interval '1 day')::date loop
    for r in select x.id from draft_pool x where x.id in (select on_team(p_team, d))
        and not exists (select 1 from team_games g where g.team = x.team and g.game_date = d) order by x.proj desc, x.id loop
      update lineups set starters = starters || r.id where team_id = p_team and week = d and not r.id = any(starters) and fits_five(starters || r.id);
    end loop;
  end loop;
end $$;

-- The "Fill my week" button.
create function public.fill_week(p_league uuid, p_day date) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; mine uuid; start date;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'active' or not l.lineup then raise exception 'This league has no lineups to set'; end if;
  select id into mine from teams where league_id = p_league and user_id = auth.uid();
  if mine is null then raise exception 'You do not have a team in this league'; end if;
  start := greatest(monday(p_day), et_now()::date, l.starts_on);
  if p_day is null or monday(p_day) <> monday(start) or start > least(date '2027-03-14', et_now()::date + 20) then raise exception 'You can''t set that week'; end if;
  perform plan_week(mine, start);
end $$;

-- A week's captain: the last one, or for robots and teams whose captain left, the best projection.
create function public.carry_captain(p_team uuid, p_week date) returns void
language plpgsql security definer set search_path = public as $$
declare old bigint; robot boolean;
begin
  select is_bot into robot from teams where id = p_team;
  select player_id into old from captains where team_id = p_team and week <= p_week order by week desc limit 1;
  if not robot and owns_all(p_team, array[old]) then return; end if;
  insert into captains select p_team, p_week, d.id from draft_pool d
    left join lateral (select count(*) n from team_games g where g.team = d.team and g.game_date between p_week and p_week + 6) c on true
    where d.id in (select on_team(p_team, greatest(p_week, et_now()::date))) and not tipped_this_week(d.id, p_week)
    order by d.proj * case when exists (select 1 from team_games where game_date between p_week and p_week + 6) then least(c.n, 2) else 1 end desc, d.proj desc, d.id limit 1
    on conflict (team_id, week) do update set player_id = excluded.player_id where not owns_all(p_team, array[captains.player_id]);
end $$;

-- Every morning: robots plan the rest of their week, and people's players who left are replaced.
create or replace function public.lock_lineups() returns void
language plpgsql security definer set search_path = public as $$
declare r record; x record; today date := et_now()::date; five bigint[]; had int;
begin
  if today > date '2027-03-14' then return; end if;
  for r in select t.id, t.is_bot from teams t join leagues l on l.id = t.league_id
      where l.status = 'active' and l.lineup and l.mode = 'season' and l.starts_on <= today order by t.id loop
    perform carry_captain(r.id, monday(today));
    if r.is_bot then perform plan_week(r.id, today); continue; end if;
    five := five_on(r.id, today);
    select cardinality(starters) into had from lineups where team_id = r.id and week <= today order by week desc limit 1;
    continue when had = cardinality(five);
    for x in select d.id from draft_pool d where d.id in (select on_team(r.id, today)) and not d.id = any(five) and not tipped(d.team, today)
        order by exists (select 1 from team_games g where g.team = d.team and g.game_date = today) desc, d.proj desc, d.id loop
      if fits_five(five || x.id) then five := five || x.id; end if;
    end loop;
    insert into lineups(team_id, week, starters) values (r.id, today, five) on conflict (team_id, week) do update set starters = excluded.starters;
  end loop;
end $$;

-- Everyone starts the season with a planned first week.
create or replace function public.first_lineups() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform plan_week(id, new.starts_on), carry_captain(id, new.starts_on) from teams where league_id = new.id;
  return null;
end $$;

-- My teams with a starter off today while someone who can take their spot plays, and starts still to use.
create function public.day_check() returns setof uuid language sql stable security definer set search_path = public as $$
  with mine as (
    select t.id, five_on(t.id, et_now()::date) five from teams t join leagues l on l.id = t.league_id
    where t.user_id = auth.uid() and l.status = 'active' and l.mode = 'season' and l.lineup and et_now()::date between l.starts_on and date '2027-03-14'
  ), who as (
    select m.id, m.five, p.id player, p.id = any(m.five) starts, tipped(p.team, et_now()::date) gone,
      exists (select 1 from team_games g where g.team = p.team and g.game_date = et_now()::date) plays
    from mine m, lateral on_team(m.id, et_now()::date) o(x) join players p on p.id = o.x
  )
  select m.id from mine m
  where (select count(*) from day_scores s where s.team_id = m.id and s.week = monday(et_now()::date) and s.game_date < et_now()::date and s.counts)
      + (select count(*) from who w where w.id = m.id and w.starts and w.plays) < 10
    and exists (select 1 from who b where b.id = m.id and not b.starts and b.plays and not b.gone and (
      fits_five(m.five || b.player) or exists (select 1 from who s where s.id = m.id and s.starts and not s.plays and fits_five(array_remove(m.five, s.player) || b.player))))
$$;

revoke execute on function public.set_day, public.set_captain, public.fill_week, public.day_check from public, anon;
grant execute on function public.set_day, public.set_captain, public.fill_week, public.day_check to authenticated;
revoke execute on function public.on_team, public.five_on, public.plan_week, public.carry_captain, public.tipped_this_week, public.fits_five from public, anon, authenticated;
-- The weekly version is retired.
revoke execute on function public.set_lineup from public, anon, authenticated;

-- What makes a player stand out: what they do best next to the top 400 players (means and spreads from
-- December 2026), and whether their last 3 games are well above or below their season.
create view public.player_looks with (security_invoker = true) as
select player_id,
  case when best[1]::numeric >= 0.6 then best[2] else 'All-around' end style,
  case when recent - fp >= 6 then 'Hot' when recent - fp <= -6 then 'Cold' end form
from (
  select a.*, (select array[x::text, k] from (values ('Scorer', (pts - 15.5) / 3.13), ('Rebounder', (reb - 5.5) / 2.04), ('Playmaker', (ast - 3.0) / 1.65),
    ('Ball hawk', (stl - 1.34) / 0.59), ('Shot blocker', (blk - 0.6) / 0.61)) v(k, x) order by x desc limit 1) best
  from (
    select player_id, count(*) n, avg(pts) pts, avg(reb) reb, avg(ast) ast, avg(stl) stl, avg(blk) blk, avg(fp) fp, avg(fp) filter (where nth <= 3) recent
    from (select g.*, row_number() over (partition by player_id order by game_date desc, game_id desc) nth from game_stats g where game_date < et_now()::date) g
    group by player_id
  ) a where n >= 5
) x;
grant select on public.player_looks to anon, authenticated;
