-- Takeover, the March game. Run after lineups.sql.
-- 8 teams draft 8 tournament players each and play three knockout weekends. The winner takes
-- the loser's players who are still in the tournament, and the loser joins the winner's side.
alter table public.leagues drop constraint leagues_mode_check,
  add constraint leagues_mode_check check (mode in ('season','madness','takeover'));

-- The team this one now plays for (null = still standing), and its place in line on that side.
alter table public.teams add column side_of uuid references public.teams(id) on delete set null,
  add column side_rank int;

-- Takeover lineups have no captain bonus.
alter table public.lineups alter column captain drop not null;

create table public.tourney_teams (
  team text primary key,
  seed int,
  out_on date                         -- the day they lost
);
-- Its own id, because a key of league + team would make "teams of a league" ambiguous to the API.
create table public.takeovers (
  id bigint generated always as identity primary key,
  league_id uuid not null references public.leagues(id) on delete cascade,
  week date not null,                 -- first day of the weekend
  winner uuid not null references public.teams(id) on delete cascade,
  loser uuid not null references public.teams(id) on delete cascade,
  winner_points numeric not null,
  loser_points numeric not null,
  players bigint[] not null,          -- who changed teams
  unique (league_id, week, loser)
);
-- A five that a helper would start.
create table public.suggestions (
  team_id uuid references public.teams(id) on delete cascade,
  week date,
  starters bigint[] not null,
  primary key (team_id, week)
);

-- The clock every Takeover rule uses.
create function public.et_now() returns timestamp language sql stable set search_path = public as $$
  select now() at time zone 'America/New_York'
$$;

create function public.weekends() returns table (n int, starts date, ends date) language sql immutable set search_path = public as $$
  values (1, date '2027-03-18', date '2027-03-21'), (2, date '2027-03-25', date '2027-03-28'), (3, date '2027-04-03', date '2027-04-05')
$$;

create function public.weekend_of(p_day date) returns date language sql immutable as $$
  select case when p_day <= date '2027-03-21' then date '2027-03-18' when p_day <= date '2027-03-28' then date '2027-03-25' else date '2027-04-03' end
$$;

-- The side I'm on in a league.
create function public.my_side(p_league uuid) returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(side_of, id) from teams where league_id = p_league and user_id = auth.uid()
$$;

-- Who sets a side's five: its own person, or the first person to join when a robot leads it.
create function public.side_captain(p_side uuid) returns uuid language sql stable security definer set search_path = public as $$
  select id from teams where (id = p_side or side_of = p_side) and not is_bot
    order by id = p_side desc, side_rank limit 1
$$;

do $$ declare t text; begin
  foreach t in array array['tourney_teams','takeovers','suggestions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to anon, authenticated', t);
  end loop;
end $$;
create policy read_all on public.tourney_teams for select using (true);
create policy read_all on public.takeovers for select using (true);
create policy read_my_side on public.suggestions for select using (
  exists (select 1 from public.teams t where t.id = team_id and coalesce(t.side_of, t.id) = public.my_side(t.league_id)));

-- Lineups stay private until the week starts, except to the people on that side.
drop policy read_started_or_own on public.lineups;
create policy read_started_or_own on public.lineups for select using (
  week <= (public.et_now())::date
  or exists (select 1 from public.teams t where t.id = team_id and t.side_of is null and t.id = public.my_side(t.league_id)));

-- A player is locked from noon Eastern on the day of their first game that weekend.
-- With no schedule loaded at all, everyone locks at noon on the first day.
create function public.is_locked(p_team text, p_week date) returns boolean language sql stable set search_path = public as $$
  select case when g.first is not null then et_now() >= g.first + time '12:00'
    else et_now() >= p_week + time '12:00' and g.total = 0 end
  from (select min(t.game_date) filter (where t.team = p_team) first, count(*) total
    from team_games t join weekends() w on w.starts = p_week
    where t.game_date between w.starts and w.ends) g
$$;

-- The five best projections among a side's players who are still in the tournament.
create function public.best_five(p_side uuid) returns bigint[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(id), '{}') from (
    select d.id from roster_spots s join draft_pool d on d.id = s.player_id
    join tourney_teams x on x.team = d.team and x.out_on is null
    where s.team_id = p_side and s.to_date is null
    order by d.proj desc, d.id limit 5) z
$$;

-- Everyone starts with their best five already in.
create function public.first_fives() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into lineups(team_id, week, starters) select id, new.starts_on, best_five(id) from teams where league_id = new.id;
  return null;
end $$;
-- Named to run after rosters_after_draft, since triggers fire in name order.
create trigger rosters_then_fives after update of status on public.leagues
  for each row when (new.status = 'active' and old.status <> 'active' and new.mode = 'takeover') execute function public.first_fives();

create function public.set_five(p_league uuid, p_starters bigint[]) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; mine uuid; side uuid; wk date; old bigint[];
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'active' or l.mode <> 'takeover' then raise exception 'This league has no five to set'; end if;
  select id into mine from teams where league_id = p_league and user_id = auth.uid();
  if mine is null then raise exception 'You do not have a team in this league'; end if;
  side := my_side(p_league);
  select week, starters into wk, old from lineups where team_id = side order by week desc limit 1;
  if et_now()::date > (select ends from weekends() where starts = wk) then raise exception 'This weekend is over. Scores are being counted'; end if;
  if coalesce(cardinality(p_starters), 0) not between 1 and 5 then raise exception 'Start up to 5 players'; end if;
  if not owns_all(side, p_starters) then raise exception 'A player in this five is not on your side'; end if;
  if side_captain(side) <> mine then
    insert into suggestions values (mine, wk, p_starters) on conflict (team_id, week) do update set starters = excluded.starters;
    return;
  end if;
  if exists (select 1 from players p where p.id = any(p_starters || old)
      and (p.id = any(p_starters)) <> (p.id = any(old)) and is_locked(p.team, wk)) then
    raise exception 'That player is locked for this weekend'; end if;
  update lineups set starters = p_starters where team_id = side and week = wk;
end $$;

-- Bracket order: 1 plays 8, 4 plays 5, 2 plays 7, 3 plays 6, by draft spot.
create function public.bracket_spot(p_slot int) returns int language sql immutable as $$
  select array_position(array[0,7,3,4,1,6,2,5], p_slot) - 1
$$;

-- Once a weekend is finished, move the players and set up the next one.
-- Run by the daily sync, and safe to run again.
create function public.run_takeovers() returns int
language plpgsql security definer set search_path = public as $$
declare l leagues; w record; nxt date; m record; won uuid; lost uuid; won_pts numeric; lost_pts numeric;
  taken bigint[]; behind int; made int := 0; today date := et_now()::date;
begin
  for l in select * from leagues where mode = 'takeover' and status = 'active' order by id for update loop
    loop
      select x.* into w from weekends() x where x.starts =
        (select max(week) from lineups u join teams t on t.id = u.team_id where t.league_id = l.id);
      exit when today <= w.ends or exists (select 1 from takeovers where league_id = l.id and week = w.starts);
      -- Wait until the losers are known, and give missing box scores two extra days.
      exit when (select count(*) from tourney_teams where out_on is null) <> (array[16,4,1])[w.n];
      exit when today < w.ends + 3 and exists (select 1 from team_games g join tourney_teams using (team)
        where g.game_date between w.starts and w.ends and not exists (select 1 from game_stats s where s.game_id = g.game_id));
      select starts into nxt from weekends() where n = w.n + 1;
      for m in
        with side as (
          select t.id, t.slot, bracket_spot(t.slot) / (2 ^ w.n)::int block,
            coalesce((select points from team_week_scores s where s.team_id = t.id and s.week = w.starts), 0) pts,
            coalesce((select sum(points) from player_week_scores s where s.team_id = t.id and s.week = w.starts), 0) everyone
          from teams t where t.league_id = l.id and t.side_of is null
        )
        -- A tie goes to the side whose whole roster scored more, then the earlier draft spot.
        select array_agg(id order by pts desc, everyone desc, slot) ids, array_agg(pts order by pts desc, everyone desc, slot) pts
          from side group by block having count(*) = 2
      loop
        won := m.ids[1]; lost := m.ids[2]; won_pts := m.pts[1]; lost_pts := m.pts[2];
        taken := '{}';
        if nxt is not null then
          taken := array(select s.player_id from roster_spots s join players p on p.id = s.player_id
            join tourney_teams x on x.team = p.team and x.out_on is null
            where s.team_id = lost and s.to_date is null order by s.id);
          update roster_spots set to_date = nxt where team_id = lost and to_date is null and player_id = any(taken);
          insert into roster_spots(league_id, team_id, player_id, from_date) select l.id, won, x, nxt from unnest(taken) x;
        end if;
        insert into takeovers(league_id, week, winner, loser, winner_points, loser_points, players)
          values (l.id, w.starts, won, lost, won_pts, lost_pts, taken);
        select coalesce(max(side_rank), 0) into behind from teams where side_of = won;
        update teams set side_rank = behind + 1 + case when id = lost then 0 else side_rank end, side_of = won
          where id = lost or side_of = lost;
        made := made + 1;
      end loop;
      exit when nxt is null;
      insert into lineups(team_id, week, starters)
        select id, nxt, best_five(id) from teams where league_id = l.id and side_of is null;
    end loop;
  end loop;
  return made;
end $$;

-- Drafts still going on the first morning finish themselves.
create function public.finish_drafts() returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; t teams; chosen bigint;
begin
  if et_now()::date < date '2027-03-18' then return; end if;
  for l in select * from leagues where mode = 'takeover' and status = 'drafting' order by id for update loop
    loop
      t := team_on_clock(l.id);
      exit when t.id is null;
      chosen := auto_choice(l.id, t.id);
      exit when chosen is null;
      perform record_pick(l.id, t.id, chosen);
    end loop;
  end loop;
end $$;

-- The bracket so far: [{"team": "...", "seed": 1, "out_on": null}, ...]. Teams that have lost can't be drafted.
create function public.load_bracket(p_teams jsonb) returns int
language plpgsql security definer set search_path = public as $$
begin
  insert into tourney_teams select x.team, x.seed, x.out_on
    from jsonb_to_recordset(p_teams) x(team text, seed int, out_on date)
    where exists (select 1 from players p where p.team = x.team)
    on conflict (team) do update set seed = coalesce(excluded.seed, tourney_teams.seed), out_on = excluded.out_on;
  update players p set in_tournament = not p.in_tournament
    where p.in_tournament <> exists (select 1 from tourney_teams t where t.team = p.team and t.out_on is null);
  return (select count(*) from tourney_teams);
end $$;

-- A Takeover weekend runs Thursday to Sunday, or Saturday to Monday for the last one.
create or replace view public.player_week_scores with (security_invoker = true) as
select league_id, team_id, player_id, week, sum(fp) points, count(*) games from (
  select l.id league_id, l.lineup, k.team_id, k.player_id, g.fp,
    case l.mode when 'season' then date_trunc('week', g.game_date)::date when 'takeover' then weekend_of(g.game_date) else l.starts_on end week,
    row_number() over (partition by l.id, k.team_id, k.player_id, date_trunc('week', g.game_date) order by g.fp desc) nth
  from leagues l
  join roster_spots k on k.league_id = l.id
  join game_stats g on g.player_id = k.player_id
    and g.game_date >= greatest(l.starts_on, k.from_date) and (k.to_date is null or g.game_date < k.to_date)
    and case when l.mode = 'season' then g.game_date <= date '2027-03-14' else g.ncaa end
  where l.status = 'active'
) x where not lineup or nth <= 2
group by 1,2,3,4;

create or replace view public.team_week_scores with (security_invoker = true) as
select p.league_id, p.team_id, p.week, sum(p.points * case when l.lineup and p.player_id = u.captain then 1.5 else 1 end) points from (
  select s.*, row_number() over (partition by team_id, week order by points desc) r from player_week_scores s
) p join leagues l on l.id = p.league_id
left join lineups u on u.team_id = p.team_id and u.week = p.week
where case when l.lineup or l.mode = 'takeover' then p.player_id = any(u.starters) else l.mode = 'madness' or p.r <= 5 end
group by 1,2,3;

create or replace function public.create_league(p_name text, p_mode text, p_max int, p_team text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_mode is null or p_mode not in ('season', 'takeover') then raise exception 'Pick a game'; end if;
  if (select count(*) from leagues where owner = auth.uid()) >= 5 then
    raise exception 'Limit of 5 leagues per person'; end if;
  insert into leagues(name, mode, owner, max_teams, lineup, roster_size)
    values (trim(p_name), p_mode, auth.uid(), case when p_mode = 'takeover' then 8 else p_max end,
      p_mode = 'season', case when p_mode = 'season' then 10 else 8 end) returning id into v;
  perform join_league(v, p_team);
  return v;
end $$;

create or replace function public.start_draft(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; n int; pool int;
begin
  select * into l from leagues where id = p_league for update;
  if l.owner is distinct from auth.uid() then raise exception 'Only the commissioner can start the draft'; end if;
  if l.status <> 'open' then raise exception 'Draft already started'; end if;
  if l.mode = 'takeover' then
    if et_now()::date >= date '2027-03-18' then raise exception 'The tournament has started, so it is too late to draft'; end if;
    if (select count(*) from tourney_teams) = 0 then raise exception 'The draft opens after the bracket comes out on March 14'; end if;
    perform add_bots(p_league);   -- it takes exactly 8 teams
  end if;
  select count(*) into n from teams where league_id = p_league;
  if n < 2 then raise exception 'Need at least 2 teams'; end if;
  select count(*) into pool from players where l.mode = 'season' or in_tournament;
  if pool < n * l.roster_size then raise exception 'The players are not loaded yet. Try again later'; end if;
  update leagues set status = 'drafting' where id = p_league;
  perform run_bots(p_league);
end $$;

create or replace function public.record_pick(p_league uuid, p_team uuid, p_player bigint) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; n int; today date;
begin
  select * into l from leagues where id = p_league;
  select count(*) into n from teams where league_id = p_league;
  insert into picks values (p_league, l.pick_number, p_team, p_player);
  today := (now() at time zone 'America/New_York')::date;
  update leagues set pick_number = pick_number + 1,
    status = case when pick_number + 1 >= n * roster_size then 'active' else 'drafting' end,
    starts_on = case when pick_number + 1 < n * roster_size then null
      when mode = 'season' then (date_trunc('week', today) + interval '7 days')::date
      when mode = 'takeover' then date '2027-03-18'
      else greatest(date '2027-03-16', today + 1) end
    where id = p_league;
end $$;

grant select on public.tourney_teams, public.takeovers to service_role;
revoke execute on function public.best_five, public.first_fives, public.run_takeovers, public.finish_drafts, public.load_bracket,
  public.record_pick from public, anon, authenticated;
grant execute on function public.run_takeovers, public.finish_drafts, public.load_bracket to service_role;
revoke execute on function public.set_five from public, anon;
grant execute on function public.set_five to authenticated;
