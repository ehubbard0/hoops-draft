-- Lock-In leagues: seven starters, and one game from each counts. Run after owner.sql and job-timer.sql.
-- New season leagues use it. Leagues already playing (lock_in = false) keep the rules they started with.
--   A starter's latest game counts, until their manager locks one in. A locked game can't be changed that week.
--   A game only counts if the player was a starter when it tipped off and is still one when the week ends.
alter table public.leagues add column lock_in boolean not null default false;   -- these leagues also have lineup = true
alter table public.roster_spots add column left_at timestamptz,                 -- when a player was dropped, which starts the claim day
  add column ir boolean not null default false;
alter table public.teams add column claimed_at timestamptz;                     -- the last claim they won; whoever has waited longest goes first

-- Each stretch a player spends as a starter.
create table public.stints (
  id bigint generated always as identity primary key,
  team_id uuid not null references public.teams(id) on delete cascade,
  player_id bigint not null references public.players(id),
  came_at timestamptz not null default now(),
  left_at timestamptz
);
create unique index on public.stints (team_id, player_id) where left_at is null;
create index on public.stints (team_id, player_id, came_at);
create table public.locks (
  team_id uuid references public.teams(id) on delete cascade,
  week date,
  player_id bigint not null references public.players(id),
  game_id bigint not null,
  locked_at timestamptz not null default now(),
  primary key (team_id, week, player_id)
);
create table public.claims (
  id bigint generated always as identity primary key,
  league_id uuid not null references public.leagues(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  add_id bigint not null references public.players(id),
  drop_id bigint references public.players(id),
  status text not null default 'pending' check (status in ('pending','won','lost','void','canceled')),
  note text,                          -- why it didn't go through
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create unique index on public.claims (team_id, add_id) where status = 'pending';
create index on public.claims (league_id, status);
do $$ declare t text; begin
  foreach t in array array['stints','locks','claims'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to anon, authenticated', t);
  end loop;
end $$;
create policy read_all on public.stints for select using (true);
create policy read_all on public.locks for select using (true);
create policy read_own on public.claims for select using (exists (select 1 from public.teams t where t.id = team_id and t.user_id = (select auth.uid())));

-- Noon Eastern if there's no tip-off time yet.
create function public.tip_at(p_starts timestamptz, p_day date) returns timestamptz language sql stable set search_path = public as $$
  select coalesce(p_starts, (p_day + time '12:00') at time zone 'America/New_York') $$;
create function public.week_ends(p_week date) returns timestamptz language sql stable set search_path = public as $$
  select (p_week + 7)::timestamp at time zone 'America/New_York' $$;
-- Three guards, three forwards or centers, and one of any position.
create function public.fits_seven(p_players bigint[]) returns boolean language sql stable set search_path = public as $$
  select count(*) <= 7 and count(*) filter (where pos_group(position) = 'G') <= 4 and count(*) filter (where pos_group(position) = 'B') <= 4
  from players where id = any(p_players) $$;
-- What a spot is worth with this many games to come, if you lock at the right time. More games, more chances at a big one.
-- A player's games swing by about 2.05 times the square root of their average. docs/lockin.js has the same sum.
create function public.ride_value(p_proj numeric, p_left int) returns numeric language sql immutable set search_path = public as $$
  select case when p_left > 0 then round(p_proj + (array[0, 0.4, 0.63, 0.79])[least(p_left, 4)] * 2.05 * sqrt(greatest(p_proj, 1)), 1) else 0 end $$;

-- Every game played by someone who was starting at tip-off.
-- `holds` means they were still a starter when the week ended (or are now), and `latest` is their last game of that stretch.
create view public.stint_games with (security_invoker = true) as
select l.id league_id, s.team_id, s.player_id, s.id stint, g.game_id, g.game_date, monday(g.game_date) week, tip_at(t.starts_at, g.game_date) tip, g.fp,
  s.left_at is null or s.left_at >= week_ends(monday(g.game_date)) holds,
  row_number() over (partition by l.id, s.team_id, s.id, monday(g.game_date) order by tip_at(t.starts_at, g.game_date) desc, g.game_id desc) = 1 latest
from leagues l
join teams m on m.league_id = l.id
join stints s on s.team_id = m.id
join players p on p.id = s.player_id
join game_stats g on g.player_id = s.player_id and g.game_date between l.starts_on and date '2027-03-14'
left join team_games t on t.game_id = g.game_id and t.team = p.team
where l.lock_in and l.status = 'active' and tip_at(t.starts_at, g.game_date) > s.came_at and (s.left_at is null or tip_at(t.starts_at, g.game_date) < s.left_at);
grant select on public.stint_games to anon, authenticated;

-- As in daily.sql, plus Lock-In leagues, where one game counts for each starter.
create or replace view public.day_scores with (security_invoker = true) as
select league_id, team_id, player_id, game_id, game_date, week, fp, started, captain, started and nth <= 10 counts, false locked from (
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
  where l.status = 'active' and l.mode = 'season' and l.lineup and not l.lock_in
) x
union all
select l.id, k.team_id, k.player_id, g.game_id, g.game_date, monday(g.game_date), g.fp, s.stint is not null, coalesce(k.player_id = c.player_id, false),
  coalesce(s.holds and case when x.game_id is null then s.latest else x.game_id = g.game_id end, false), coalesce(x.game_id = g.game_id, false)
from leagues l
join roster_spots k on k.league_id = l.id
join game_stats g on g.player_id = k.player_id
  and g.game_date >= greatest(l.starts_on, k.from_date) and (k.to_date is null or g.game_date < k.to_date) and g.game_date <= date '2027-03-14'
left join stint_games s on s.league_id = l.id and s.team_id = k.team_id and s.player_id = k.player_id and s.game_id = g.game_id
left join locks x on x.team_id = k.team_id and x.player_id = k.player_id and x.week = monday(g.game_date)
left join lateral (select player_id from captains where team_id = k.team_id and week <= g.game_date order by week desc limit 1) c on true
where l.status = 'active' and l.mode = 'season' and l.lock_in;

-- Where every player on every team in a league stands this week (or the first week, before it starts).
--   fp       the points their spot has now: the locked game, or their latest one
--   ready    that game is over and can be locked in
--   playing  a game has started and isn't settled yet
--   togo     games still to tip off this week, the first at next_at
--   est      what their spot should end up worth
create function public.spots_now(p_league uuid) returns table (team_id uuid, player_id bigint, "position" text, proj numeric, starting boolean, ir boolean,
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
      exists (select 1 from game_stats y where y.game_id = t.game_id) and (t.game_date < et_now()::date or exists (select 1 from final_games f where f.game_id = t.game_id)) done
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
grant execute on function public.spots_now to anon, authenticated;

-- Make these the starters. Everyone else sits, and anything they scored without a lock goes with them.
create function public.put_seven(p_team uuid, p_players bigint[]) returns void language sql security definer set search_path = public as $$
  update stints set left_at = now() where team_id = p_team and left_at is null and not player_id = any(p_players);
  insert into stints(team_id, player_id, came_at) select p_team, x, now() from unnest(p_players) x
    where not exists (select 1 from stints where team_id = p_team and player_id = x and left_at is null);
$$;
create function public.seven_now(p_team uuid) returns bigint[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(player_id order by id), '{}') from stints where team_id = p_team and left_at is null $$;

-- The best seven from here. Locked players always stay. Unless p_bold, so does anyone with points or a game going.
create function public.manage_seven(p_team uuid, p_bold boolean) returns void
language plpgsql security definer set search_path = public as $$
declare r record; seven bigint[] := '{}';
begin
  for r in select s.* from teams t cross join lateral spots_now(t.league_id) s where t.id = p_team and s.team_id = p_team and not s.ir
      order by s.locked or (not p_bold and s.starting and (s.fp is not null or s.playing)) desc, s.est desc, s.starting desc, s.proj desc, s.player_id loop
    if fits_seven(seven || r.player_id) then seven := seven || r.player_id; end if;
  end loop;
  perform put_seven(p_team, seven);
end $$;
-- Fill open spots without moving anyone, after a pickup or a trade.
create function public.refill(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r record; seven bigint[] := seven_now(p_team);
begin
  if cardinality(seven) = 7 then return; end if;
  for r in select s.* from teams t cross join lateral spots_now(t.league_id) s where t.id = p_team and s.team_id = p_team and not s.ir and not s.starting
      order by s.est desc, s.proj desc, s.player_id loop
    if fits_seven(seven || r.player_id) then seven := seven || r.player_id; end if;
  end loop;
  perform put_seven(p_team, seven);
end $$;

-- My team in a Lock-In league, with the league held still while something changes.
create function public.my_lock_team(p_league uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare l leagues; mine uuid;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'active' or not l.lock_in then raise exception 'This isn''t a Lock-In league that''s playing'; end if;
  if et_now()::date > date '2027-03-14' then raise exception 'The season is over'; end if;
  select id into mine from teams where league_id = p_league and user_id = auth.uid();
  if mine is null then raise exception 'You do not have a team in this league'; end if;
  return mine;
end $$;
create function public.locked_now(p_team uuid, p_player bigint) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from locks where team_id = p_team and player_id = p_player and week = monday(et_now()::date)) $$;
create function public.name_of(p_player bigint) returns text language sql stable security definer set search_path = public as $$ select name from players where id = p_player $$;

-- Start one player, sit another, or both. Benching someone with points needs p_sure, because those points are gone.
create function public.swap_spot(p_league uuid, p_in bigint, p_out bigint, p_sure boolean default false) returns void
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
    seven := seven || p_in;
  end if;
  if not fits_seven(seven) then raise exception 'Start 3 guards, 3 forwards or centers, and 1 of any position'; end if;
  perform put_seven(mine, seven);
end $$;

-- Lock in the game on screen. It has to be over, and their next one can't have started.
create function public.lock_score(p_league uuid, p_player bigint, p_game bigint) returns void
language plpgsql security definer set search_path = public as $$
declare mine uuid := my_lock_team(p_league); s record;
begin
  select * into s from spots_now(p_league) x where x.team_id = mine and x.player_id = p_player;
  if s.player_id is null then raise exception 'That player is not on your team'; end if;
  if s.locked then raise exception '% is already locked in', name_of(p_player); end if;
  if s.playing then raise exception '% has a game going, so wait until it''s over', name_of(p_player); end if;
  if not s.ready then raise exception '% has no game to lock in. They have to be starting when it tips off', name_of(p_player); end if;
  if s.game_id is distinct from p_game then raise exception '% has played again since then', name_of(p_player); end if;
  insert into locks(team_id, week, player_id, game_id, locked_at) values (mine, monday(et_now()::date), p_player, p_game, now());
end $$;

-- The "Fix my starters" button.
create function public.fill_seven(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
begin perform manage_seven(my_lock_team(p_league), false); end $$;

-- Rosters: 11 players, plus one on IR.
create function public.missed_games(p_player bigint) returns int language sql stable security definer set search_path = public as $$
  select count(distinct g.game_id)::int from players me join players p on p.team = me.team join game_stats g on g.player_id = p.id
  where me.id = p_player and g.game_date > coalesce((select max(game_date) from game_stats where player_id = p_player), '-infinity')
    and (g.game_date < et_now()::date or exists (select 1 from final_games f where f.game_id = g.game_id)) $$;
create function public.roster_room(p_team uuid) returns int language sql stable security definer set search_path = public as $$
  select l.roster_size - (select count(*) from roster_spots where team_id = p_team and to_date is null and not ir)::int from teams t join leagues l on l.id = t.league_id where t.id = p_team $$;

-- When a dropped player's claim day ends, or null if they're free to add.
create view public.on_claims with (security_invoker = true) as
select k.league_id, k.player_id, max(k.left_at) + interval '1 day' until from roster_spots k join leagues l on l.id = k.league_id and l.lock_in
where k.left_at > now() - interval '1 day' and not exists (select 1 from roster_spots o where o.league_id = k.league_id and o.player_id = k.player_id and o.to_date is null)
group by 1, 2;
grant select on public.on_claims to anon, authenticated;

create function public.leave_team(p_team uuid, p_player bigint, p_dropped boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if locked_now(p_team, p_player) then raise exception '% is locked in until Monday, so they can''t leave this week', name_of(p_player); end if;
  update roster_spots k set to_date = greatest(et_now()::date, k.from_date), left_at = case when p_dropped then now() end, ir = false
    where team_id = p_team and player_id = p_player and to_date is null;
  if not found then raise exception 'That player is not on this team'; end if;
  update stints set left_at = now() where team_id = p_team and player_id = p_player and left_at is null;
end $$;
-- Add a player, drop one, or both. It counts right away: a new player can start any game that hasn't tipped off.
create function public.take_player(p_league uuid, p_team uuid, p_add bigint, p_drop bigint, p_limit int) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; back text;
begin
  select * into l from leagues where id = p_league;
  if p_add is null and p_drop is null then raise exception 'Pick a player'; end if;
  if p_drop is not null then perform leave_team(p_team, p_drop, true); end if;
  if p_add is not null then
    if not exists (select 1 from players where id = p_add) then raise exception 'Player not found'; end if;
    if exists (select 1 from roster_spots where league_id = p_league and player_id = p_add and to_date is null) then raise exception '% is already on a team', name_of(p_add); end if;
    if moves_this_week(p_team) >= p_limit then raise exception 'You have used all % adds this week', p_limit; end if;
    select name_of(player_id) into back from roster_spots where team_id = p_team and to_date is null and ir and missed_games(player_id) < 2;
    if back is not null then raise exception '% is playing again, so bring them off IR before you add anyone', back; end if;
    if roster_room(p_team) < 1 then raise exception 'Your team is full, so pick someone to drop'; end if;
    insert into roster_spots(league_id, team_id, player_id, from_date, added_at, dropped_id)
      values (p_league, p_team, p_add, greatest(et_now()::date, l.starts_on), now(), p_drop);
  end if;
  perform refill(p_team);
end $$;

create or replace function public.add_drop(p_league uuid, p_add bigint, p_drop bigint) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; v_team uuid; free_at timestamptz;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'active' then raise exception 'Add/drop opens after the draft'; end if;
  if l.mode <> 'season' then raise exception 'The tourney pool has no add/drop'; end if;
  if et_now()::date >= date '2027-03-14' then raise exception 'The season is over'; end if;
  select id into v_team from teams where league_id = p_league and user_id = auth.uid();
  if v_team is null then raise exception 'You do not have a team in this league'; end if;
  if l.lock_in then
    perform settle_claims(p_league);
    select until into free_at from on_claims where league_id = p_league and player_id = p_add;
    if free_at is not null then raise exception '% was just dropped, so put in a claim', name_of(p_add); end if;
    perform take_player(p_league, v_team, p_add, p_drop, 4);
    return;
  end if;
  if moves_this_week(v_team) >= 2 then raise exception 'You have used both moves this week'; end if;
  perform swap_player(p_league, v_team, p_add, p_drop);
end $$;

-- Move a player to IR, or bring them back (dropping someone if the team is full).
create function public.move_ir(p_league uuid, p_player bigint, p_on boolean, p_drop bigint default null) returns void
language plpgsql security definer set search_path = public as $$
declare mine uuid := my_lock_team(p_league);
begin
  if not owns_all(mine, array[p_player]) then raise exception 'That player is not on your team'; end if;
  if p_on then
    if locked_now(mine, p_player) then raise exception '% is locked in until Monday', name_of(p_player); end if;
    if exists (select 1 from roster_spots where team_id = mine and to_date is null and ir) then raise exception 'Your IR spot is taken'; end if;
    if missed_games(p_player) < 2 then raise exception 'IR is for players who missed their team''s last two games'; end if;
    update stints set left_at = now() where team_id = mine and player_id = p_player and left_at is null;
    update roster_spots set ir = true where team_id = mine and player_id = p_player and to_date is null;
  else
    if p_drop is not distinct from p_player then raise exception 'Pick someone else to drop'; end if;
    if p_drop is not null then perform leave_team(mine, p_drop, true); end if;
    if roster_room(mine) < 1 then raise exception 'Your team is full, so pick someone to drop'; end if;
    update roster_spots set ir = false where team_id = mine and player_id = p_player and to_date is null;
  end if;
  perform refill(mine);
end $$;

-- Claims: a dropped player waits a day. Then they go to whichever team has waited longest since its last claim.
create function public.claim_player(p_league uuid, p_add bigint, p_drop bigint default null) returns void
language plpgsql security definer set search_path = public as $$
declare mine uuid := my_lock_team(p_league);
begin
  perform settle_claims(p_league);
  if not exists (select 1 from on_claims where league_id = p_league and player_id = p_add) then raise exception '% isn''t on claims, so you can add them now if they''re free', name_of(p_add); end if;
  if p_drop is null and roster_room(mine) < 1 then raise exception 'Your team is full, so pick someone to drop'; end if;
  if p_drop is not null and not owns_all(mine, array[p_drop]) then raise exception 'That player is not on your team'; end if;
  if moves_this_week(mine) >= 4 then raise exception 'You have used all 4 adds this week'; end if;
  insert into claims(league_id, team_id, add_id, drop_id, created_at) values (p_league, mine, p_add, p_drop, now())
    on conflict (team_id, add_id) where status = 'pending' do update set drop_id = excluded.drop_id;
end $$;
create function public.cancel_claim(p_claim bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  update claims c set status = 'canceled', closed_at = now() from teams t where c.id = p_claim and c.status = 'pending' and t.id = c.team_id and t.user_id = auth.uid();
  if not found then raise exception 'That claim is already settled'; end if;
end $$;
create function public.settle_claims(p_league uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare r record; c record; won boolean;
begin
  for r in select x.league_id, x.add_id from claims x where x.status = 'pending' and (p_league is null or x.league_id = p_league)
        and not exists (select 1 from on_claims o where o.league_id = x.league_id and o.player_id = x.add_id)
      group by 1, 2 order by min(x.created_at), 2 loop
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

-- Trades in Lock-In leagues count right away. Locked players and players on IR can't be in one.
create function public.check_lock_trade() returns trigger
language plpgsql security definer set search_path = public as $$
declare who bigint;
begin
  if not exists (select 1 from leagues where id = new.league_id and lock_in) then return new; end if;
  select x into who from unnest(new.give || new.get) x where locked_now(new.from_team, x) or locked_now(new.to_team, x) limit 1;
  if who is not null then raise exception '% is locked in until Monday, so they can''t be traded this week', name_of(who); end if;
  select player_id into who from roster_spots where league_id = new.league_id and to_date is null and ir and player_id = any(new.give || new.get) limit 1;
  if who is not null then raise exception '% is on IR. Bring them back before trading them', name_of(who); end if;
  return new;
end $$;
create trigger lock_in_trades before insert on public.trades for each row execute function public.check_lock_trade();
create or replace function public.complete_trade(p_trade bigint) returns void
language plpgsql security definer set search_path = public as $$
declare t trades; l leagues; eff date;
begin
  update trades set status = 'accepted', closed_at = now() where id = p_trade and status = 'pending' returning * into t;
  if not found then raise exception 'That offer is no longer open'; end if;
  if not owns_all(t.from_team, t.give) or not owns_all(t.to_team, t.get) then
    raise exception 'A player in this trade has changed teams'; end if;
  select * into l from leagues where id = t.league_id;
  if l.lock_in then
    if exists (select 1 from roster_spots where league_id = t.league_id and to_date is null and ir and player_id = any(t.give || t.get)) then
      raise exception 'A player in this trade is on IR'; end if;
    eff := greatest(et_now()::date, l.starts_on);
    perform leave_team(t.from_team, x, false) from unnest(t.give) x;
    perform leave_team(t.to_team, x, false) from unnest(t.get) x;
  else
    eff := greatest(et_now()::date + 1, l.starts_on);
    update roster_spots set to_date = eff where league_id = t.league_id and to_date is null and player_id = any(t.give || t.get);
  end if;
  insert into roster_spots(league_id, team_id, player_id, from_date)
    select t.league_id, t.to_team, x, eff from unnest(t.give) x
    union all select t.league_id, t.from_team, x, eff from unnest(t.get) x;
  if l.lock_in then perform refill(t.from_team), refill(t.to_team); end if;
end $$;
-- As in trades.sql, by the best seven in a Lock-In league.
create or replace function public.bot_accepts(p_team uuid, p_gain bigint[], p_lose bigint[]) returns boolean
language sql stable security definer set search_path = public as $$
  with size as (select case when l.lock_in then 7 else 5 end n from teams t join leagues l on l.id = t.league_id where t.id = p_team),
  now_on as (select player_id from roster_spots where team_id = p_team and to_date is null),
  d as (select id, proj, id in (select player_id from now_on) mine,
      id = any(p_gain) gain, id = any(p_lose) lose
    from draft_pool where id = any(p_gain) or id in (select player_id from now_on))
  select (select sum(proj) from d where gain) >= (select sum(proj) from d where lose)
    and (select sum(proj) from (select proj from d where not lose order by proj desc limit (select n from size)) a)
     >= (select sum(proj) from (select proj from d where mine order by proj desc limit (select n from size)) b)
$$;

-- Robots: lock a game that beats what's left, then start their best seven. Everyone whose captain left gets a new one.
create function public.lock_robots() returns void
language plpgsql security definer set search_path = public as $$
declare t record; wk date := monday(et_now()::date);
begin
  if et_now()::date > date '2027-03-14' then return; end if;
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
-- A captain for the week: a person keeps theirs, and a robot takes its best starter who hasn't played.
create function public.lead_seven(p_team uuid, p_week date) returns void
language plpgsql security definer set search_path = public as $$
declare old bigint; set_on date; robot boolean;
begin
  select is_bot into robot from teams where id = p_team;
  select player_id, week into old, set_on from captains where team_id = p_team and week <= p_week order by week desc limit 1;
  if owns_all(p_team, array[old]) and (not robot or set_on = p_week) then return; end if;
  insert into captains select p_team, p_week, s.player_id from teams t cross join lateral spots_now(t.league_id) s
    where t.id = p_team and s.team_id = p_team and s.starting and not tipped_this_week(s.player_id, p_week) order by s.est desc, s.proj desc, s.player_id limit 1
    on conflict (team_id, week) do update set player_id = excluded.player_id;
end $$;

-- As in daily.sql, for daily leagues only. Lock-In robots take their turn after.
create or replace function public.lock_lineups() returns void
language plpgsql security definer set search_path = public as $$
declare r record; x record; today date := et_now()::date; five bigint[]; had int;
begin
  if today > date '2027-03-14' then return; end if;
  for r in select t.id, t.is_bot from teams t join leagues l on l.id = t.league_id
      where l.status = 'active' and l.lineup and not l.lock_in and l.mode = 'season' and l.starts_on <= today order by t.id loop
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
  perform lock_robots();
end $$;
create or replace function public.first_lineups() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.lock_in then perform manage_seven(id, true), lead_seven(id, new.starts_on) from teams where league_id = new.id;
  else perform plan_week(id, new.starts_on), carry_captain(id, new.starts_on) from teams where league_id = new.id; end if;
  return null;
end $$;
-- The daily pages can't write to a Lock-In league.
create function public.no_daily() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from teams t join leagues l on l.id = t.league_id where t.id = new.team_id and l.lock_in) then raise exception 'This league has one set of starters for the week. Refresh the page'; end if;
  return new;
end $$;
create trigger no_daily before insert on public.lineups for each row execute function public.no_daily();

create or replace function public.bot_moves() returns int
language plpgsql security definer set search_path = public as $$
declare t record; weak record; best record; made int := 0;
begin
  if et_now()::date >= date '2027-03-14' then return 0; end if;
  perform settle_claims();
  for t in select tm.id, tm.league_id, l.lineup, l.lock_in from teams tm join leagues l on l.id = tm.league_id
      where tm.is_bot and l.status = 'active' and l.mode = 'season' order by tm.league_id, tm.slot loop
    perform 1 from leagues where id = t.league_id for update;
    continue when moves_this_week(t.id) >= 1;
    select d.id, d.proj, pos_group(d.position) grp into weak from roster_spots r join draft_pool d on d.id = r.player_id
      where r.team_id = t.id and r.to_date is null and not (t.lock_in and (locked_now(t.id, d.id) or exists (select 1 from stints s where s.team_id = t.id and s.player_id = d.id and s.left_at is null and tipped_this_week(d.id, monday(et_now()::date)))))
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

-- Drafting: automatic picks stop at 8 guards or 8 bigs out of 11, so the other spots can always be filled.
create or replace function public.fits_roster(p_league uuid, p_team uuid, p_position text) returns boolean
language sql stable security definer set search_path = public as $$
  select not l.lineup or pos_group(p_position) is null or (select count(*) from picks k join players p on p.id = k.player_id
    where k.league_id = p_league and k.team_id = p_team and pos_group(p.position) = pos_group(p_position)) < case when l.lock_in then 8 else 7 end
  from leagues l where l.id = p_league
$$;

-- What needs me: a score worth locking, or a spot with nothing coming while the bench could help.
create function public.lock_needs(p_user uuid) returns table (team_id uuid, kind text, player_id bigint, name text, game_id bigint, fp numeric, next_at timestamptz)
language sql stable security definer set search_path = public as $$
  with s as (
    select x.* from teams t join leagues l on l.id = t.league_id cross join lateral spots_now(l.id) x
    where t.user_id = p_user and l.lock_in and l.status = 'active' and et_now()::date between l.starts_on and date '2027-03-14' and x.team_id = t.id
  ), seven as (select s.team_id, coalesce(array_agg(s.player_id) filter (where starting), '{}') ids from s group by 1)
  select s.team_id, 'lock', s.player_id, name_of(s.player_id), s.game_id, s.fp, s.next_at from s where ready and togo > 0 and s.fp >= ride_value(proj, togo)
  union all
  select * from (select distinct on (b.team_id) b.team_id, 'spot', b.player_id, name_of(b.player_id), null::bigint, null::numeric, b.next_at from s b join seven v on v.team_id = b.team_id
    where not b.starting and not b.ir and b.togo > 0 and (fits_seven(v.ids || b.player_id)
      or exists (select 1 from s d where d.team_id = b.team_id and d.starting and d.fp is null and d.togo = 0 and not d.playing and fits_seven(array_remove(v.ids, d.player_id) || b.player_id)))
    order by b.team_id, b.next_at) y
$$;
create function public.lock_check() returns table (team_id uuid, kind text, player_id bigint, name text, game_id bigint, fp numeric, next_at timestamptz)
language sql stable security definer set search_path = public as $$ select * from lock_needs(auth.uid()) $$;

-- As in reminders.sql, for daily leagues only.
create or replace function public.open_spots(p_user uuid) returns setof uuid language sql stable security definer set search_path = public as $$
  with mine as (
    select t.id, five_on(t.id, et_now()::date) five from teams t join leagues l on l.id = t.league_id
    where t.user_id = p_user and l.status = 'active' and l.mode = 'season' and l.lineup and not l.lock_in and et_now()::date between l.starts_on and date '2027-03-14'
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
-- A nudge before it's too late: three hours for a score worth locking, 90 minutes for an open spot.
create function public.lock_reminders() returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if et_now()::time not between time '08:00' and time '23:00' then return; end if;
  for r in select u.user_id, n.*, l.id league, l.name league_name from (select distinct user_id from push_subs) u cross join lateral lock_needs(u.user_id) n
      join teams t on t.id = n.team_id join leagues l on l.id = t.league_id
      where wants(u.user_id, 'lineup') and n.next_at <= now() + case n.kind when 'lock' then interval '3 hours' else interval '90 minutes' end loop
    if r.kind = 'lock' then
      perform remind(r.user_id, 'lineup', 'lock:' || r.team_id || ':' || r.player_id || ':' || r.game_id, 'Lock in ' || r.name || '''s ' || to_char(r.fp, 'FM990.0') || '?',
        'Their next game starts at ' || eastern_time(r.next_at) || ', and then it''s too late.', 'squad/' || r.league, r.league);
    else
      perform remind(r.user_id, 'lineup', 'spot:' || r.team_id || ':' || et_now()::date, 'You have a spot to fill', r.name || ' is on your bench in ' || r.league_name || ' and plays at ' || eastern_time(r.next_at) || '.', 'squad/' || r.league, r.league);
    end if;
  end loop;
end $$;

-- New season leagues use Lock-In.
create or replace function public.create_league(p_name text, p_mode text, p_max int, p_team text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_mode is null or p_mode not in ('season', 'takeover') then raise exception 'Pick a game'; end if;
  if p_mode = 'season' and coalesce(p_max, 0) not between 4 and 12 then raise exception 'Leagues have 4 to 12 teams'; end if;
  if (select count(*) from leagues where owner = auth.uid()) >= 5 then
    raise exception 'Limit of 5 leagues per person'; end if;
  insert into leagues(name, mode, owner, max_teams, lineup, lock_in, roster_size)
    values (trim(p_name), p_mode, auth.uid(), case when p_mode = 'takeover' then 8 else p_max end,
      p_mode = 'season', p_mode = 'season', case when p_mode = 'season' then 11 else 8 end) returning id into v;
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
  if l.lock_in and n < 4 then raise exception 'You need at least 4 teams. Robots can fill the empty spots'; end if;
  select count(*) into pool from players where l.mode = 'season' or in_tournament;
  if pool < n * l.roster_size then raise exception 'The players are not loaded yet. Try again later'; end if;
  update leagues set status = 'drafting' where id = p_league;
  perform run_bots(p_league);
end $$;
create or replace function public.join_public(p_team text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid; at timestamptz := next_draft();
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if at is null then raise exception 'Public leagues are closed for this season'; end if;
  perform pg_advisory_xact_lock(hashtext('public-leagues'));   -- one at a time, so two people never open two half-empty leagues
  select l.id into v from teams t join leagues l on l.id = t.league_id where l.is_public and l.status = 'open' and t.user_id = auth.uid() limit 1;
  if v is not null then return v; end if;
  if (select count(*) from teams t join leagues l on l.id = t.league_id where l.is_public and t.user_id = auth.uid()) >= 3 then
    raise exception 'You can be in 3 public leagues at a time'; end if;
  select l.id into v from leagues l where l.is_public and l.status = 'open' and l.drafts_at = at
    and (select count(*) from teams where league_id = l.id) < l.max_teams order by l.created_at limit 1;
  if v is null then
    insert into leagues(name, mode, owner, max_teams, lineup, lock_in, roster_size, is_public, drafts_at, pick_seconds)
      values ('Public League ' || nextval('public_league_no'), 'season', null, 8, true, true, 11, true, at, 60) returning id into v;
  end if;
  perform join_league(v, p_team);
  return v;
end $$;

revoke execute on function public.put_seven, public.seven_now, public.manage_seven, public.refill, public.my_lock_team, public.locked_now, public.name_of, public.missed_games,
  public.roster_room, public.leave_team, public.take_player, public.settle_claims, public.check_lock_trade, public.complete_trade, public.bot_accepts, public.lock_robots, public.lead_seven,
  public.no_daily, public.lock_needs, public.open_spots, public.lock_reminders from public, anon, authenticated;
revoke execute on function public.swap_spot, public.lock_score, public.fill_seven, public.move_ir, public.claim_player, public.cancel_claim, public.lock_check from public, anon;
grant execute on function public.swap_spot, public.lock_score, public.fill_seven, public.move_ir, public.claim_player, public.cancel_claim, public.lock_check to authenticated;

select cron.schedule('claims', '*/5 * * * *', 'select public.settle_claims()');
select cron.schedule('lock-reminders', '*/10 * * * *', 'select public.lock_reminders()');
-- Morning, once last night's scores are in and before the first game.
select cron.schedule('lock-robots', '40 14 * * *', 'select public.lock_robots()');
