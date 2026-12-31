-- Commissioner tools: the person running a friends' league can change its scoring, roster spots and schedule.
-- Run after live-pace.sql, lock-odds.sql, speed.sql and alerts.sql. Leagues that change nothing score and play exactly as before.
--   Scoring and roster spots lock when the draft starts, the schedule when Week 1 starts, and pickups, trades and the name never lock.
alter table public.leagues
  add column scoring numeric[] check (cardinality(scoring) = 7),        -- point, rebound, assist, steal, block, turnover, three; null = Heave scoring
  add column guards int not null default 3 check (guards between 1 and 5),
  add column bigs int not null default 3 check (bigs between 1 and 5),   -- forwards and centers
  add column flex int not null default 1 check (flex between 0 and 3),   -- any position
  add column ir_spots int not null default 1 check (ir_spots between 0 and 2),
  add column playoff_teams int not null default 4 check (playoff_teams in (2, 4)),
  add column ends_on date not null default '2027-03-14' check (ends_on in ('2027-03-07', '2027-03-14')),
  add column weekly_adds int not null default 4 check (weekly_adds between 0 and 10),
  add column next_adds int, add column next_adds_on date,                -- a new pickup limit waits for Monday
  add column trades_until date;                                          -- null = until the season ends
alter table public.moments add column tpm int not null default 0;

create function public.starters(l public.leagues) returns int language sql immutable as $$ select l.guards + l.bigs + l.flex $$;
create function public.adds_allowed(l public.leagues) returns int language sql stable as $$
  select case when l.next_adds_on <= public.et_now()::date then l.next_adds else l.weekly_adds end $$;
create function public.spots_words(p_league uuid) returns text language sql stable set search_path = public as $$
  select 'Start ' || guards || case guards when 1 then ' guard' else ' guards' end || case when flex > 0 then ', ' else ' and ' end || bigs || case bigs when 1 then ' forward or center' else ' forwards or centers' end
    || case when flex > 0 then ', and ' || flex || ' of any position' else '' end from leagues where id = p_league $$;

-- What a game is worth in a league. Heave's own points stay in game_stats.fp, and trading cards and big-game alerts always use those.
create function public.league_fp(p numeric[], g public.game_stats) returns numeric language sql immutable as $$
  select case when p is null then g.fp else round(p[1]*g.pts + p[2]*g.reb + p[3]*g.ast + p[4]*g.stl + p[5]*g.blk + p[6]*g.tov + p[7]*coalesce(g.tpm, 0), 2) end $$;
-- How big scores run next to Heave's, from a typical good player's game. docs/rules.js has the same sum.
create function public.league_scale(p numeric[]) returns numeric language sql immutable as $$
  select case when p is null then 1 else greatest(0.2, round((17.15*p[1] + 6.09*p[2] + 3.49*p[3] + 1.54*p[4] + 0.66*p[5] + 2.15*p[6] + 1.34*p[7]) / 34.14, 4)) end $$;
create function public.ride_value(p_proj numeric, p_left int, p_scale numeric) returns numeric language sql immutable set search_path = public as $$
  select round(ride_value(p_proj / p_scale, p_left) * p_scale, 1) $$;
-- As in speed.sql, in a league's own points.
create function public.league_form(p numeric[], p_player bigint, p_spare numeric) returns table (average numeric, proj numeric) language sql stable as $$
  select coalesce(round(s.season, 2), 0), round(case when s.n >= 3 then (0.6 * s.season + 0.4 * s.recent) * case when s.last_game < (select max(game_date) from public.game_stats) - 21 then 0.5 else 1 end
    else p_spare * public.league_scale(p) end, 2)
  from (select count(*) n, avg(x.fp) season, avg(x.fp) filter (where x.r <= 5) recent, max(x.game_date) last_game
    from (select public.league_fp(p, g) fp, g.game_date, row_number() over (order by g.game_date desc, g.game_id desc) r from public.game_stats g where g.player_id = p_player) x) s $$;
-- draft_pool and scouting, in a league's own points. The site filters and sorts these just like the originals.
create function public.league_pool(p_league uuid) returns setof public.draft_pool language sql stable as $$
  select d.* from public.draft_pool d where (select scoring from public.leagues where id = p_league) is null
  union all
  select d.id, d.name, d.team, d.position, d.jersey, d.ppg, f.average, d.in_tournament, f.proj
  from public.leagues l cross join public.players d cross join lateral public.league_form(l.scoring, d.id, d.fp_avg) f where l.id = p_league and l.scoring is not null $$;
-- Whether these starters fit, and whether one more does, by the league's own spots.
create function public.fits_seven(p_players bigint[], p_team uuid) returns boolean language sql stable set search_path = public as $$
  select (select count(*) <= starters(l) and count(*) filter (where pos_group(position) = 'G') <= l.guards + l.flex and count(*) filter (where pos_group(position) = 'B') <= l.bigs + l.flex
    from players where id = any(p_players)) from teams t join leagues l on l.id = t.league_id where t.id = p_team $$;
create function public.room_for(p_seven bigint[], p_player bigint, p_team uuid) returns boolean language sql stable set search_path = public as $$
  select cardinality(p_seven) < starters(l) and (pos_group(p.position) is null
    or (select count(*) from players x where x.id = any(p_seven) and pos_group(x.position) = pos_group(p.position)) < l.flex + case pos_group(p.position) when 'G' then l.guards else l.bigs end)
  from players p, teams t join leagues l on l.id = t.league_id where p.id = p_player and t.id = p_team $$;
create function public.league_scouting(p_league uuid) returns setof public.scouting language sql stable as $$
  select s.* from public.scouting s where (select scoring from public.leagues where id = p_league) is null
  union all
  select x.id, x.name, x.team, x.position, x.jersey, x.height, x.in_tournament, x.grp, x.p, x.style, x.form, x.games, x.last_on, x.missed,
    round(x.a, 1), round(x.a3, 1), round(x.a5, 1), x.hi, x.lo, x.mins, x.mins5, round(x.a5 - x.a, 1), x.role, x.pts, x.reb, x.ast, x.stl, x.blk, x.stocks, x.tov, x.tpm, x.fg_pct, x.tp_pct, x.ft_pct, x.shot,
    x.left_now, x.left_next, round(x.out_now * x.p / nullif(x.proj, 0), 1), round(x.out_next * x.p / nullif(x.proj, 0), 1), x.next_opp, x.next_site, x.next_on, x.next_ease, x.regular,
    case when x.regular then rank() over (partition by x.grp, x.regular order by x.p desc) end, x.mins_rank, x.better_pts, x.better_reb, x.better_ast, x.better_stocks, x.better_shot, x.better_mins
  from (select s.*, f.proj p, g.* from public.leagues l cross join public.scouting s join public.players y on y.id = s.id cross join lateral public.league_form(l.scoring, s.id, y.fp_avg) f
    left join lateral (select avg(z.v) a, avg(z.v) filter (where z.nth <= 3) a3, avg(z.v) filter (where z.nth <= 5) a5, max(z.v) hi, min(z.v) lo
      from (select public.league_fp(l.scoring, t) v, row_number() over (order by t.game_date desc, t.game_id desc) nth from public.game_stats t where t.player_id = s.id and t.game_date < public.et_now()::date) z) g on true
    where l.id = p_league and l.scoring is not null) x $$;

create or replace view public.stint_games with (security_invoker = true) as
 SELECT l.id AS league_id,
    s.team_id,
    s.player_id,
    s.id AS stint,
    g.game_id,
    g.game_date,
    monday(g.game_date) AS week,
    tip_at(t.starts_at, g.game_date) AS tip,
    league_fp(l.scoring, g.*) AS fp,
    ((s.left_at IS NULL) OR (s.left_at >= week_ends(monday(g.game_date)))) AS holds,
    (row_number() OVER (PARTITION BY l.id, s.team_id, s.id, (monday(g.game_date)) ORDER BY (tip_at(t.starts_at, g.game_date)) DESC, g.game_id DESC) = 1) AS latest
   FROM (((((leagues l
     JOIN teams m ON ((m.league_id = l.id)))
     JOIN stints s ON ((s.team_id = m.id)))
     JOIN players p ON ((p.id = s.player_id)))
     JOIN game_stats g ON (((g.player_id = s.player_id) AND ((g.game_date >= l.starts_on) AND (g.game_date <= l.ends_on)))))
     LEFT JOIN team_games t ON (((t.game_id = g.game_id) AND (t.team = p.team))))
  WHERE (l.lock_in AND (l.status = 'active'::text) AND (tip_at(t.starts_at, g.game_date) > s.came_at) AND ((s.left_at IS NULL) OR (tip_at(t.starts_at, g.game_date) < s.left_at)));
create or replace view public.day_scores with (security_invoker = true) as
 SELECT x.league_id,
    x.team_id,
    x.player_id,
    x.game_id,
    x.game_date,
    x.week,
    x.fp,
    x.started,
    x.captain,
    (x.started AND (x.nth <= 10)) AS counts,
    false AS locked
   FROM ( SELECT l.id AS league_id,
            k.team_id,
            k.player_id,
            g.game_id,
            g.game_date,
            (date_trunc('week'::text, (g.game_date)::timestamp with time zone))::date AS week,
            g.fp,
            COALESCE((k.player_id = ANY (u.starters)), false) AS started,
            COALESCE((k.player_id = c.player_id), false) AS captain,
            row_number() OVER (PARTITION BY l.id, k.team_id, (date_trunc('week'::text, (g.game_date)::timestamp with time zone)), COALESCE((k.player_id = ANY (u.starters)), false) ORDER BY g.game_date, t.starts_at, g.game_id, k.player_id) AS nth
           FROM ((((((leagues l
             JOIN roster_spots k ON ((k.league_id = l.id)))
             JOIN players p ON ((p.id = k.player_id)))
             JOIN game_stats g ON (((g.player_id = k.player_id) AND (g.game_date >= GREATEST(l.starts_on, k.from_date)) AND ((k.to_date IS NULL) OR (g.game_date < k.to_date)) AND (g.game_date <= '2027-03-14'::date))))
             LEFT JOIN team_games t ON (((t.game_id = g.game_id) AND (t.team = p.team))))
             LEFT JOIN LATERAL ( SELECT lineups.starters
                   FROM lineups
                  WHERE ((lineups.team_id = k.team_id) AND (lineups.week <= g.game_date))
                  ORDER BY lineups.week DESC
                 LIMIT 1) u ON (true))
             LEFT JOIN LATERAL ( SELECT captains.player_id
                   FROM captains
                  WHERE ((captains.team_id = k.team_id) AND (captains.week <= g.game_date))
                  ORDER BY captains.week DESC
                 LIMIT 1) c ON (true))
          WHERE ((l.status = 'active'::text) AND (l.mode = 'season'::text) AND l.lineup AND (NOT l.lock_in))) x
UNION ALL
 SELECT l.id AS league_id,
    k.team_id,
    k.player_id,
    g.game_id,
    g.game_date,
    monday(g.game_date) AS week,
    league_fp(l.scoring, g.*) AS fp,
    (s.stint IS NOT NULL) AS started,
    COALESCE((k.player_id = c.player_id), false) AS captain,
    COALESCE((s.holds AND
        CASE
            WHEN (x.game_id IS NULL) THEN s.latest
            ELSE (x.game_id = g.game_id)
        END), false) AS counts,
    COALESCE((x.game_id = g.game_id), false) AS locked
   FROM (((((leagues l
     JOIN roster_spots k ON ((k.league_id = l.id)))
     JOIN game_stats g ON (((g.player_id = k.player_id) AND (g.game_date >= GREATEST(l.starts_on, k.from_date)) AND ((k.to_date IS NULL) OR (g.game_date < k.to_date)) AND (g.game_date <= l.ends_on))))
     LEFT JOIN stint_games s ON (((s.league_id = l.id) AND (s.team_id = k.team_id) AND (s.player_id = k.player_id) AND (s.game_id = g.game_id))))
     LEFT JOIN locks x ON (((x.team_id = k.team_id) AND (x.player_id = k.player_id) AND (x.week = monday(g.game_date)))))
     LEFT JOIN LATERAL ( SELECT captains.player_id
           FROM captains
          WHERE ((captains.team_id = k.team_id) AND (captains.week <= g.game_date))
          ORDER BY captains.week DESC
         LIMIT 1) c ON (true))
  WHERE ((l.status = 'active'::text) AND (l.mode = 'season'::text) AND l.lock_in);
create or replace function public.spots_now(p_league uuid) returns TABLE(team_id uuid, player_id bigint, "position" text, proj numeric, starting boolean, ir boolean, locked boolean, game_id bigint, fp numeric, ready boolean, playing boolean, togo integer, next_at timestamp with time zone, est numeric)
language sql stable set search_path = public as $$
  with w as (select monday(greatest(et_now()::date, starts_on)) wk, ends_on, league_scale(scoring) scale from leagues where id = p_league),
  r as (
    select k.team_id, k.player_id, d.position, d.team, d.proj, k.ir, s.id stint, x.game_id locked, w.wk, w.scale, d.id in (select sitting_out()) hurt
    from w cross join roster_spots k join league_pool(p_league) d on d.id = k.player_id
    left join stints s on s.team_id = k.team_id and s.player_id = k.player_id and s.left_at is null
    left join locks x on x.team_id = k.team_id and x.player_id = k.player_id and x.week = w.wk
    where k.league_id = p_league and k.to_date is null
  ), g as (
    select distinct on (t.team, t.game_id) t.team, t.game_id, t.game_date, tip_at(t.starts_at, t.game_date) tip,
      exists (select 1 from game_stats y where y.game_id = t.game_id) and (exists (select 1 from final_games f where f.game_id = t.game_id)
        or (t.game_date < et_now()::date and tip_at(t.starts_at, t.game_date) < now() - interval '4 hours')) done
    from w join team_games t on t.game_date between w.wk and least(w.wk + 6, w.ends_on) left join live_games v on v.game_id = t.game_id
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
      when stint is null then ride_value(proj, togo, scale)
      when busy then greatest(coalesce(fp, 0), ride_value(proj, togo + 1, scale))
      else greatest(coalesce(fp, 0), ride_value(proj, togo, scale)) end
  from b
$$;
create or replace function public.manage_seven(p_team uuid, p_bold boolean) returns void
language plpgsql security definer set search_path = public as $$
declare r record; seven bigint[] := '{}';
begin
  for r in select s.* from teams t cross join lateral spots_now(t.league_id) s where t.id = p_team and s.team_id = p_team and not s.ir
      order by s.locked or (not p_bold and s.starting and (s.fp is not null or s.playing)) desc, s.est desc, s.starting desc, s.proj desc, s.player_id loop
    if r.locked or room_for(seven, r.player_id, p_team) then seven := seven || r.player_id; end if;
  end loop;
  perform put_seven(p_team, seven);
end $$;
create or replace function public.refill(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r record; seven bigint[] := seven_now(p_team);
begin
  if cardinality(seven) >= (select starters(l) from teams t join leagues l on l.id = t.league_id where t.id = p_team) then return; end if;
  for r in select s.* from teams t cross join lateral spots_now(t.league_id) s where t.id = p_team and s.team_id = p_team and not s.ir and not s.starting
      order by s.est desc, s.proj desc, s.player_id loop
    if room_for(seven, r.player_id, p_team) then seven := seven || r.player_id; end if;
  end loop;
  perform put_seven(p_team, seven);
end $$;
create or replace function public.swap_spot(p_league uuid, p_in bigint, p_out bigint, p_sure boolean DEFAULT false) returns void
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
    if not room_for(seven, p_in, mine) then raise exception '%', spots_words(p_league); end if;
    seven := seven || p_in;
  end if;
  perform put_seven(mine, seven);
end $$;
create or replace function public.fix_seven(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r record; seven bigint[] := '{}';
begin
  if fits_seven(seven_now(p_team), p_team) then return; end if;
  for r in select s.* from teams t cross join lateral spots_now(t.league_id) s where t.id = p_team and s.team_id = p_team and s.starting
      order by s.locked desc, s.fp is not null or s.playing desc, s.est desc, s.proj desc, s.player_id loop
    if r.locked or room_for(seven, r.player_id, p_team) then seven := seven || r.player_id; end if;
  end loop;
  perform put_seven(p_team, seven);
  perform refill(p_team);
end $$;
create or replace function public.robot_ir(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare back bigint; weak bigint;
begin
  select player_id into back from roster_spots where team_id = p_team and to_date is null and ir and missed_games(player_id) < 2 limit 1;
  if back is null then return; end if;
  if roster_room(p_team) < 1 then
    select d.id into weak from teams x join roster_spots r on r.team_id = x.id cross join lateral league_pool(x.league_id) d where x.id = p_team and d.id = r.player_id and r.team_id = p_team and r.to_date is null
      and not locked_now(p_team, d.id) and not exists (select 1 from stints s where s.team_id = p_team and s.player_id = d.id and s.left_at is null) order by d.proj, d.id limit 1;
    if weak is null then return; end if;
    perform leave_team(p_team, weak, true);
  end if;
  update roster_spots set ir = false where team_id = p_team and player_id = back and to_date is null;
end $$;
create or replace function public.robot_balance(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare lg uuid; l leagues; short text; weak bigint; best bigint;
begin
  select league_id into lg from teams where id = p_team;
  select * into l from leagues where id = lg;
  while moves_this_week(p_team) < adds_allowed(l) loop
    select x.grp into short from (values ('G'), ('B')) x(grp) where (select count(*) from roster_spots r join players p on p.id = r.player_id
      where r.team_id = p_team and r.to_date is null and not r.ir and coalesce(pos_group(p.position), x.grp) = x.grp) < case x.grp when 'G' then l.guards else l.bigs end limit 1;
    exit when short is null;
    select s.player_id into weak from spots_now(lg) s where s.team_id = p_team and not s.ir and not s.locked and not (s.starting and (s.fp is not null or s.playing))
      and pos_group(s.position) <> short order by s.proj, s.player_id limit 1;
    select d.id into best from league_pool(lg) d where pos_group(d.position) = short and d.id not in (select sitting_out())
      and d.id not in (select player_id from roster_spots where league_id = lg and to_date is null)
      and not exists (select 1 from on_claims o where o.league_id = lg and o.player_id = d.id) order by d.proj desc, d.id limit 1;
    exit when weak is null or best is null;
    perform take_player(lg, p_team, best, weak, adds_allowed(l));
  end loop;
end $$;
create or replace function public.lock_robots() returns void
language plpgsql security definer set search_path = public as $$
declare t record; wk date := monday(et_now()::date);
begin
  if et_now()::date > date '2027-03-14' then return; end if;
  -- Leagues that start next Monday too, so nobody opens the season with a seven that breaks the rules.
  for t in select x.id, x.league_id, x.is_bot from teams x join leagues l on l.id = x.league_id where l.lock_in and l.status = 'active' and l.ends_on >= et_now()::date order by x.league_id, x.slot loop
    perform 1 from leagues where id = t.league_id for update;
    if t.is_bot then perform robot_ir(t.id), robot_balance(t.id); end if;
    perform fix_seven(t.id);
  end loop;
  for t in select x.id, x.is_bot, x.league_id, league_scale(l.scoring) scale from teams x join leagues l on l.id = x.league_id where l.lock_in and l.status = 'active' and et_now()::date between l.starts_on and l.ends_on order by x.league_id, x.slot loop
    perform 1 from leagues where id = t.league_id for update;
    if t.is_bot then
      insert into locks(team_id, week, player_id, game_id, locked_at) select t.id, wk, s.player_id, s.game_id, now() from spots_now(t.league_id) s
        where s.team_id = t.id and s.ready and s.togo > 0 and s.fp >= ride_value(s.proj, s.togo, t.scale) on conflict do nothing;
      perform manage_seven(t.id, true);
    end if;
    perform lead_seven(t.id, wk);
  end loop;
end $$;
create or replace function public.add_drop(p_league uuid, p_add bigint, p_drop bigint) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; v_team uuid; free_at timestamptz;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'active' then raise exception 'Add/drop opens after the draft'; end if;
  if l.mode <> 'season' then raise exception 'The tourney pool has no add/drop'; end if;
  if et_now()::date >= l.ends_on then raise exception 'The season is over'; end if;
  select id into v_team from teams where league_id = p_league and user_id = auth.uid();
  if v_team is null then raise exception 'You do not have a team in this league'; end if;
  if l.lock_in then
    perform settle_claims(p_league);
    select until into free_at from on_claims where league_id = p_league and player_id = p_add;
    if free_at is not null then raise exception '% was just dropped, so put in a claim', name_of(p_add); end if;
    perform take_player(p_league, v_team, p_add, p_drop, adds_allowed(l));
    return;
  end if;
  if moves_this_week(v_team) >= 2 then raise exception 'You have used both moves this week'; end if;
  perform swap_player(p_league, v_team, p_add, p_drop);
end $$;
create or replace function public.claim_player(p_league uuid, p_add bigint, p_drop bigint DEFAULT NULL::bigint) returns void
language plpgsql security definer set search_path = public as $$
declare mine uuid := my_lock_team(p_league); most int := (select adds_allowed(l) from leagues l where id = p_league);
begin
  perform settle_claims(p_league);
  if not exists (select 1 from on_claims where league_id = p_league and player_id = p_add) then raise exception '% isn''t on claims, so you can add them now if they''re free', name_of(p_add); end if;
  if p_drop is null and roster_room(mine) < 1 then raise exception 'Your team is full, so pick someone to drop'; end if;
  if p_drop is not null and not owns_all(mine, array[p_drop]) then raise exception 'That player is not on your team'; end if;
  if moves_this_week(mine) >= most then raise exception 'You have used all % adds this week', most; end if;
  insert into claims(league_id, team_id, add_id, drop_id, created_at) values (p_league, mine, p_add, p_drop, now())
    on conflict (team_id, add_id) where status = 'pending' do update set drop_id = excluded.drop_id;
end $$;
create or replace function public.settle_claims(p_league uuid DEFAULT NULL::uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r record; c record; won boolean;
begin
  for r in select x.league_id, x.add_id from claims x where x.status = 'pending' and (p_league is null or x.league_id = p_league)
        and not exists (select 1 from on_claims o where o.league_id = x.league_id and o.player_id = x.add_id)
      group by 1, 2 order by 1, min(x.created_at), 2 loop   -- leagues in the same order as the robots, so the two never block each other
    perform 1 from leagues where id = r.league_id for update;
    won := false;
    for c in select x.*, t.user_id, l.name league, l.ends_on, adds_allowed(l) adds from claims x join teams t on t.id = x.team_id join leagues l on l.id = x.league_id
        where x.league_id = r.league_id and x.add_id = r.add_id and x.status = 'pending' order by t.claimed_at nulls first, t.slot desc loop
      if won then
        update claims set status = 'lost', closed_at = now(), note = 'Another team was ahead of you' where id = c.id;
        continue;
      end if;
      begin
        if et_now()::date >= c.ends_on then raise exception 'The season is over'; end if;
        perform take_player(c.league_id, c.team_id, c.add_id, c.drop_id, c.adds);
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
create or replace function public.move_ir(p_league uuid, p_player bigint, p_on boolean, p_drop bigint DEFAULT NULL::bigint) returns void
language plpgsql security definer set search_path = public as $$
declare mine uuid := my_lock_team(p_league);
begin
  if not owns_all(mine, array[p_player]) then raise exception 'That player is not on your team'; end if;
  if p_on then
    if locked_now(mine, p_player) then raise exception '% is locked in until Monday', name_of(p_player); end if;
    if (select count(*) from roster_spots where team_id = mine and to_date is null and ir) >= (select ir_spots from leagues where id = p_league) then raise exception 'You have no open IR spot'; end if;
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
create or replace function public.take_player(p_league uuid, p_team uuid, p_add bigint, p_drop bigint, p_limit integer) returns void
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
    select name_of(player_id) into back from roster_spots where team_id = p_team and to_date is null and ir and missed_games(player_id) < 2 limit 1;
    if back is not null then raise exception '% is playing again, so bring them off IR before you add anyone', back; end if;
    if roster_room(p_team) < 1 then raise exception 'Your team is full, so pick someone to drop'; end if;
    insert into roster_spots(league_id, team_id, player_id, from_date, added_at, dropped_id)
      values (p_league, p_team, p_add, greatest(et_now()::date, l.starts_on), now(), p_drop);
  end if;
  perform refill(p_team);
end $$;
create or replace function public.bot_accepts(p_team uuid, p_gain bigint[], p_lose bigint[]) returns boolean
language sql stable security definer set search_path = public as $$
  with size as (select case when l.lock_in then starters(l) else 5 end n, l.id league from teams t join leagues l on l.id = t.league_id where t.id = p_team),
  now_on as (select player_id from roster_spots where team_id = p_team and to_date is null),
  d as (select id, proj, case when (select n from size) = 7 and id in (select sitting_out()) then 0 else proj end worth, id in (select player_id from now_on) mine,
      id = any(p_gain) gain, id = any(p_lose) lose
    from size cross join lateral league_pool(size.league) where id = any(p_gain) or id in (select player_id from now_on))
  -- In a Lock-In league, a starter's points leave with them, so a robot keeps anyone who has played this week.
  select not exists (select 1 from teams t join leagues l on l.id = t.league_id and l.lock_in cross join lateral spots_now(l.id) s
      where t.id = p_team and s.team_id = p_team and s.player_id = any(p_lose) and s.starting and (s.fp is not null or s.playing))
    and (select sum(worth) from d where gain) >= (select sum(proj) from d where lose)
    and (select sum(worth) from (select worth from d where not lose order by worth desc limit (select n from size)) a)
     >= (select sum(worth) from (select worth from d where mine order by worth desc limit (select n from size)) b)
$$;
create or replace function public.bot_moves() returns integer
language plpgsql security definer set search_path = public as $$
declare t record; weak record; best record; made int := 0;
begin
  if et_now()::date >= date '2027-03-14' then return 0; end if;
  perform settle_claims();
  for t in select tm.id, tm.league_id, l.lineup, l.lock_in, league_scale(l.scoring) scale from teams tm join leagues l on l.id = tm.league_id
      where tm.is_bot and l.status = 'active' and l.mode = 'season' and l.ends_on > et_now()::date order by tm.league_id, tm.slot loop
    perform 1 from leagues where id = t.league_id for update;
    if t.lock_in then perform robot_ir(t.id); end if;
    continue when moves_this_week(t.id) >= 1;
    select d.id, d.proj, pos_group(d.position) grp into weak from roster_spots r join league_pool(t.league_id) d on d.id = r.player_id
      where r.team_id = t.id and r.to_date is null and not r.ir and not (t.lock_in and (locked_now(t.id, d.id) or exists (select 1 from stints s where s.team_id = t.id and s.player_id = d.id and s.left_at is null and tipped_this_week(d.id, monday(et_now()::date)))))
      order by d.proj, d.id limit 1;
    select d.id, d.proj into best from league_pool(t.league_id) d
      where d.id not in (select player_id from roster_spots where league_id = t.league_id and to_date is null)
        and not exists (select 1 from on_claims o where o.league_id = t.league_id and o.player_id = d.id)
        and not (t.lock_in and d.id in (select sitting_out()))
        and (not t.lineup or weak.grp is null or pos_group(d.position) = weak.grp)
      order by d.proj desc, d.id limit 1;
    if best.proj >= weak.proj + 3 * t.scale then
      if t.lock_in then perform take_player(t.league_id, t.id, best.id, weak.id, 1); else perform swap_player(t.league_id, t.id, best.id, weak.id); end if;
      made := made + 1;
    end if;
  end loop;
  return made;
end $$;
-- Drafting: automatic picks always leave room for the other position's starters.
create or replace function public.fits_roster(p_league uuid, p_team uuid, p_position text) returns boolean
language sql stable security definer set search_path = public as $$
  select not l.lineup or pos_group(p_position) is null or (select count(*) from picks k join players p on p.id = k.player_id
    where k.league_id = p_league and k.team_id = p_team and pos_group(p.position) = pos_group(p_position)) < case when l.lock_in then l.roster_size - case pos_group(p_position) when 'G' then l.bigs else l.guards end else 7 end
  from leagues l where l.id = p_league
$$;
create or replace function public.auto_choice(p_league uuid, p_team uuid) returns bigint
language sql stable security definer set search_path = public as $$
  with room as materialized (select g, fits_roster(p_league, p_team, g) ok from unnest(array['G','F']) g)
  select d.id from league_pool(p_league) d join leagues l on l.id = p_league
  left join draft_queues u on u.team_id = p_team
  where (l.mode = 'season' or d.in_tournament)
    and d.id not in (select player_id from picks where league_id = p_league)
  order by array_position(u.players, d.id) nulls last,
    coalesce((select ok from room where pos_group(g) = pos_group(d.position)), true) desc,
    d.proj desc, d.fp_avg desc, d.id limit 1
$$;
create or replace function public.run_bots(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t teams; l leagues; chosen bigint; ranked bigint[];
begin
  select * into l from leagues where id = p_league;
  loop
    t := team_on_clock(p_league);
    exit when t.id is null or not (t.is_bot or t.auto);
    chosen := null;
    if t.auto then
      select x into chosen from draft_queues u, unnest(u.players) with ordinality q(x, o) join players p on p.id = x
        where u.team_id = t.id and (l.mode = 'season' or p.in_tournament)
          and x not in (select player_id from picks where league_id = p_league) order by o limit 1;
    end if;
    -- Rank once per run; a draft never takes more than 180 players.
    if chosen is null and ranked is null then
      ranked := array(select p.id from league_pool(p_league) p
        where (l.mode = 'season' or p.in_tournament)
          and p.id not in (select player_id from picks where league_id = p_league)
        order by p.proj desc, p.fp_avg desc, p.id limit 250);
    end if;
    if chosen is null then
      select x into chosen from unnest(ranked) with ordinality u(x, o) join players p on p.id = x
        where x not in (select player_id from picks where league_id = p_league)
        order by fits_roster(p_league, t.id, p.position) desc, o limit 1;
    end if;
    exit when chosen is null;
    perform record_pick(p_league, t.id, chosen);
  end loop;
end $$;
create or replace function public.lock_needs(p_user uuid) returns TABLE(team_id uuid, kind text, player_id bigint, name text, game_id bigint, fp numeric, next_at timestamp with time zone)
language sql stable security definer set search_path = public as $$
  with s as (
    select x.*, league_scale(l.scoring) scale from teams t join leagues l on l.id = t.league_id cross join lateral spots_now(l.id) x
    where t.user_id = p_user and l.lock_in and l.status = 'active' and et_now()::date between l.starts_on and l.ends_on and x.team_id = t.id
  ), seven as (select s.team_id, coalesce(array_agg(s.player_id) filter (where starting), '{}') ids from s group by 1)
  select s.team_id, 'lock', s.player_id, name_of(s.player_id), s.game_id, s.fp, s.next_at from s where ready and togo > 0 and s.fp >= ride_value(proj, togo, scale)
  union all
  select * from (select distinct on (b.team_id) b.team_id, 'spot', b.player_id, name_of(b.player_id), null::bigint, null::numeric, b.next_at from s b join seven v on v.team_id = b.team_id
    where not b.starting and not b.ir and b.togo > 0 and (fits_seven(v.ids || b.player_id, b.team_id)
      or exists (select 1 from s d where d.team_id = b.team_id and d.starting and d.fp is null and d.togo = 0 and not d.playing and fits_seven(array_remove(v.ids, d.player_id) || b.player_id, b.team_id)))
    order by b.team_id, b.next_at) y
$$;
create or replace function public.my_lock_team(p_league uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare l leagues; mine uuid;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'active' or not l.lock_in then raise exception 'This isn''t a Lock-In league that''s playing'; end if;
  if et_now()::date > l.ends_on then raise exception 'The season is over'; end if;
  select id into mine from teams where league_id = p_league and user_id = auth.uid();
  if mine is null then raise exception 'You do not have a team in this league'; end if;
  return mine;
end $$;
create or replace function public.trade_window(p_league uuid) returns leagues
language plpgsql security definer set search_path = public as $$
declare l leagues;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'active' then raise exception 'Trades open after the draft'; end if;
  if l.mode <> 'season' then raise exception 'The tourney pool has no trades'; end if;
  if (now() at time zone 'America/New_York')::date >= l.ends_on then raise exception 'The season is over'; end if;
  if et_now()::date > l.trades_until then raise exception 'Trades closed on % in this league', to_char(l.trades_until, 'FMMonth FMDD'); end if;
  return l;
end $$;
create or replace function public.starts_played(p_user uuid, p_day date) returns TABLE(league_id uuid, team_id uuid, player_id bigint, game_id bigint, fp numeric, card boolean)
language sql stable security definer set search_path = public as $$
  select l.id, t.id, g.player_id, g.game_id, g.fp, not exists (select from game_stats b where b.player_id = g.player_id and b.game_date between monday(p_day) and p_day and b.game_id <> g.game_id and b.fp >= g.fp
      and (not l.lineup or exists (select from day_scores d where d.team_id = t.id and d.game_id = b.game_id and d.player_id = b.player_id and d.started)))
  from teams t join leagues l on l.id = t.league_id join roster_spots k on k.team_id = t.id
    join game_stats g on g.player_id = k.player_id and g.game_date = p_day and g.game_date >= greatest(l.starts_on, k.from_date) and (k.to_date is null or g.game_date < k.to_date)
  where t.user_id = p_user and l.status = 'active' and l.mode = 'season' and p_day <= l.ends_on
    and (not l.lineup or exists (select from day_scores d where d.team_id = t.id and d.game_id = g.game_id and d.player_id = g.player_id and d.started))
$$;
create or replace function public.starters_on(p_user uuid, p_day date) returns TABLE(league_id uuid, team_id uuid, player_id bigint)
language sql stable security definer set search_path = public as $$
  with mine as (select l.id league, t.id team, l.lock_in, l.lineup from teams t join leagues l on l.id = t.league_id
    where t.user_id = p_user and l.status = 'active' and l.mode = 'season' and p_day between l.starts_on and l.ends_on)
  select league, team, s.player_id from mine join stints s on s.team_id = team where lock_in and s.left_at is null
  union all select league, team, x from mine, unnest(five_on(team, p_day)) x where lineup and not lock_in
  union all select league, team, x from mine, on_team(team, p_day) x where not lineup
$$;
create or replace function public.morning_words(p_user uuid) returns TABLE(title text, body text, link text)
language plpgsql stable security definer set search_path = public as $$
declare today date := et_now()::date; teams_n int; one uuid; played int; total numeric; star text; high numeric; plays text; n int; m record; move text; spot uuid; go_to uuid;
begin
  select count(*), min(l.id::text)::uuid into teams_n, one from teams t join leagues l on l.id = t.league_id
    where t.user_id = p_user and l.status = 'active' and l.mode = 'season' and today between l.starts_on and l.ends_on + 1;
  if teams_n = 0 then return; end if;
  select count(*), sum(x.fp), (array_agg(name_of(x.player_id) order by x.fp desc, x.player_id))[1], max(x.fp) into played, total, star, high
    from (select distinct s.player_id, s.game_id, case when teams_n = 1 then league_fp(l.scoring, g) else s.fp end fp from starts_played(p_user, today - 1) s
      join leagues l on l.id = s.league_id join game_stats g on g.game_id = s.game_id and g.player_id = s.player_id) x;
  select count(*), string_agg(x.word, ', ' order by i) filter (where i <= 3) into n, plays from (
    select p.name || coalesce(' at ' || short_time(g.starts_at), '') word, row_number() over (order by g.starts_at nulls last, p.id) i
    from (select distinct s.player_id from starters_on(p_user, today) s) s join players p on p.id = s.player_id join team_games g on g.team = p.team and g.game_date = today
      left join live_games v on v.game_id = g.game_id where coalesce(v.state, '') !~* 'postpone|cancel|abandon') x;
  if n > 3 then plays := plays || ' and ' || n - 3 || ' more'; end if;
  -- the most urgent thing Lock-In would nudge about, or an open spot in an older league
  select k.*, l.id league, l.name league_name into m from lock_needs(p_user) k join teams t on t.id = k.team_id join leagues l on l.id = t.league_id
    where k.next_at > now() order by k.next_at, k.kind, k.player_id limit 1;
  if found then
    go_to := m.league;
    move := case m.kind when 'lock' then 'lock in ' || m.name || '''s ' || round(m.fp, 1)::float8 || ' before ' || short_time(m.next_at) || ' Eastern' else 'start ' || m.name || ', who''s on your bench' end
      || case when teams_n > 1 then ', in ' || m.league_name else '' end || '.';
  else
    select o into spot from open_spots(p_user) o order by o limit 1;
    if spot is not null then
      select l.id, 'you have room for one more starter today' || case when teams_n > 1 then ' in ' || l.name else '' end || '.' into go_to, move from teams t join leagues l on l.id = t.league_id where t.id = spot;
    end if;
  end if;
  if played = 0 and n = 0 and move is null then return; end if;
  return query select
    case when played > 1 and teams_n = 1 then 'Last night: ' || round(total, 1)::float8 || ' points' when played > 0 then 'Last night: ' || star || ' had ' || round(high, 1)::float8
      when n > 0 then case n when 1 then 'One of your starters plays today' else n || ' of your starters play today' end else 'One move to make today' end,
    concat_ws(' ', case when played > 1 and teams_n = 1 then star || ' led with ' || round(high, 1)::float8 || '.' when played > 1 then played || ' of your starters played.' end,
      'Your move: ' || move, case when n > 0 then 'Today (Eastern time): ' || plays || '.' end), -- the move first, because phones cut long ones short
    coalesce('squad/' || coalesce(go_to, case when teams_n = 1 then one end), 'home');
end $$;
create or replace function public.live_watched(p_day date) returns SETOF bigint
language sql stable security definer set search_path = public as $$
  with l as (
    select *, (p_day - starts_on) / 7 w, (ends_on - starts_on) / 7 + 1 total from leagues x
    where status = 'active' and coalesce(starts_on, p_day) <= p_day and (mode <> 'season' or p_day <= ends_on) and exists (select 1 from teams t where t.league_id = x.id and not t.is_bot)
  ), t as (
    select t.id, t.league_id, not t.is_bot person, row_number() over (partition by t.league_id order by t.slot)::int - 1 i, count(*) over (partition by t.league_id)::int n from teams t join l on l.id = t.league_id
  ), r as (
    -- n is even, with an empty seat added if it has to be. The first team stays put and the others go around.
    select t.id, t.league_id, t.person, n + n % 2 n, case when i = 0 then 0 else 1 + (((i - 1 - l.w % (n + n % 2 - 1)) % (n + n % 2 - 1)) + (n + n % 2 - 1)) % (n + n % 2 - 1) end seat,
      l.mode = 'season' and l.w < l.total - case when not l.lineup or l.total < 2 then 0 when n >= 4 and l.total >= 3 and l.playoff_teams = 4 then 2 else 1 end regular
    from t join l on l.id = t.league_id where n > 1
  ), seen as (
    select a.id, a.league_id from r a where a.person or not a.regular or exists (select 1 from r b where b.league_id = a.league_id and b.person and b.seat = a.n - 1 - a.seat)
  )
  select k.player_id from seen join l on l.id = seen.league_id join roster_spots k on k.team_id = seen.id and k.to_date is null
  where case when l.mode <> 'season' or not l.lineup then true
    when l.lock_in then exists (select 1 from stints x where x.team_id = seen.id and x.player_id = k.player_id and x.left_at is null)
      and not exists (select 1 from locks x where x.team_id = seen.id and x.player_id = k.player_id and x.week = monday(p_day))
    else k.player_id = any(five_on(seen.id, p_day)) end
$$;
create or replace function public.post_recaps() returns integer
language plpgsql security definer set search_path = public as $$
declare n int; today date := et_now()::date;
begin
  if extract(isodow from today) <> 1 or et_now()::time < time '10:00' then return 0; end if;
  insert into messages(league_id, body, week)
    select id, 'Week ' || (w + 1) || ' recap', w from (select l.id, l.starts_on, l.ends_on, (today - l.starts_on) / 7 - 1 w from leagues l where l.status = 'active' and l.mode = 'season') x
    where w >= 0 and starts_on + 7 * w <= ends_on and exists (select from teams t where t.league_id = x.id and t.user_id is not null)
    on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
create or replace function public.save_moments(p_game bigint) returns integer
language plpgsql security definer set search_path = public as $$
declare n int; over boolean := exists (select 1 from final_games where game_id = p_game);
begin
  insert into moments(player_id, game_id, game_date, fp, pts, reb, ast, stl, blk, tov, tpm)
    select g.player_id, g.game_id, g.game_date, g.fp, g.pts, g.reb, g.ast, g.stl, g.blk, g.tov, g.tpm
    from game_stats g
    left join lateral (select m.fp from moments m where m.player_id = g.player_id and m.game_id = p_game order by m.id desc limit 1) last on true
    where g.game_id = p_game and g.fp - coalesce(last.fp, 0) >= case when over then 2 else 4 end
      and exists (select 1 from roster_spots s join leagues l on l.id = s.league_id and l.status = 'active'
        where s.player_id = g.player_id and s.to_date is null);
  get diagnostics n = row_count;
  return n;
end $$;
-- As in bots.sql, for a draft that starts by itself.
create or replace function public.fill_robots(p_league uuid, p_count integer default null) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; n int; names text[] := array['Rim Reaper','Glass Cleaner','Bracket Byte','Dime Machine',
  'Full Court Circuit','Zone Defense','Bank Shot Unit','Heat Check','Fast Break AI','Box Out Bot','Iron Paint','Deep Range'];
begin
  select * into l from leagues where id = p_league for update;
  if l.status <> 'open' then raise exception 'Draft already started'; end if;
  select count(*) into n from teams where league_id = p_league;
  for i in n .. least(l.max_teams, n + greatest(coalesce(p_count, l.max_teams), 0)) - 1 loop
    insert into teams(league_id, user_id, name, slot, is_bot) values (p_league, null,
      (select x from unnest(names) x where x not in (select name from teams where league_id = p_league) limit 1), i, true);
  end loop;
end $$;
create or replace function public.add_bots(p_league uuid, p_count int default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from leagues where id = p_league and owner = auth.uid()) then raise exception 'Only the commissioner can add robots'; end if;
  perform fill_robots(p_league, p_count);
end $$;
-- Every minute: public drafts, and friends' drafts with a time set.
create or replace function public.public_tick() returns void
language plpgsql security definer set search_path = public as $$
declare l leagues;
begin
  for l in select * from leagues where mode = 'season' and status = 'open' and drafts_at <= now() order by drafts_at for update skip locked loop
    begin
      if not exists (select 1 from teams where league_id = l.id and user_id is not null) then
        delete from leagues where id = l.id;   -- everyone left before it began
        continue;
      end if;
      perform fill_robots(l.id);
      -- A fair draw for who picks first.
      update teams set slot = slot + 100 where league_id = l.id;
      update teams t set slot = x.n from (select id, (row_number() over (order by random()) - 1)::int n from teams where league_id = l.id) x where t.id = x.id;
      update leagues set status = 'drafting' where id = l.id;
      perform run_bots(l.id);
    exception when others then raise warning 'league % did not start: %', l.id, sqlerrm;
    end;
  end loop;
  for l in select * from leagues where drafts_at is not null and status = 'drafting' and pick_deadline <= clock_timestamp() loop
    begin perform late_pick(l.id);
    exception when others then raise warning 'league % is stuck: %', l.id, sqlerrm;
    end;
  end loop;
end $$;
create or replace function public.chat(p_league uuid, p_have text DEFAULT NULL::text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); l leagues; v jsonb; v_stamp text; top bigint;
begin
  if me is null or not in_league(p_league) then raise exception 'Only people in this league can see its chat'; end if;
  select * into l from leagues where id = p_league;
  with seen as (
    select m.*, t.id team from messages m left join teams t on t.league_id = m.league_id and t.user_id = m.user_id
    where m.league_id = p_league and not m.hidden and not exists (select from chat_blocks b where b.user_id = me and b.blocked = m.user_id)
    order by m.id desc limit 100
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'team', team, 'mine', user_id is not distinct from me, 'body', body, 'week', week, 'kind', kind, 'at', at) order by id), '[]'), max(id) into v, top from seen;
  if top is not null then
    insert into chat_reads values (me, p_league, top) on conflict (user_id, league_id) do update set seen = excluded.seen where chat_reads.seen < excluded.seen;
  end if;
  v := jsonb_build_object('messages', v, 'lines', chat_lines(), 'strangers', l.is_public or l.listed, 'boss', l.owner = me and not l.is_public,
    'muted', exists (select from muted where user_id = me), 'hiding', (select count(*) from chat_blocks b join teams t on t.user_id = b.blocked and t.league_id = p_league where b.user_id = me));
  v_stamp := md5(v::text);
  if v_stamp = p_have then return jsonb_build_object('stamp', v_stamp, 'same', true); end if;
  return v || jsonb_build_object('stamp', v_stamp);
end $$;
create or replace function public.reminders_tick() returns void
language plpgsql security definer set search_path = public as $$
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
  -- Room for one more today, about 90 minutes before the first bench player who hasn't started tips off
  if awake and extract(minute from now())::int % 10 = 0 then
    for r in select u.user_id, l.id league, l.name, t.id team, x.at from (select distinct user_id from push_subs) u
        cross join lateral open_spots(u.user_id) o(team) join teams t on t.id = o.team join leagues l on l.id = t.league_id
        cross join lateral (select min(coalesce(g.starts_at, (g.game_date + time '12:00') at time zone 'America/New_York')) at
          from on_team(t.id, et_now()::date) m(id) join players p on p.id = m.id join team_games g on g.team = p.team and g.game_date = et_now()::date
          where not p.id = any(five_on(t.id, et_now()::date)) and not tipped(p.team, et_now()::date)) x
        where wants(u.user_id, 'lineup') and x.at <= now() + interval '90 minutes' loop
      perform remind(r.user_id, 'lineup', 'spot:' || r.team || ':' || et_now()::date, 'You could start one more today', 'Someone on your bench in ' || r.name || ' plays at ' || eastern_time(r.at) || '.', 'squad/' || r.league, r.league);
    end loop;
  end if;
  if exists (select from reminders where sent_at is null and due_at <= now()) or exists (select from push_keys where public is null) then perform send_reminders(); end if;
end $$;

-- What the commissioner can do. Every change is posted in the league's chat, so nobody is surprised.
alter table public.messages add column kind text check (kind in ('rules')), drop constraint messages_body_check, add constraint messages_body_check check (char_length(body) between 1 and 900);
create function public.scoring_name(p numeric[]) returns text language sql immutable as $$
  select case when p is null then 'Heave scoring' when p = '{1,1,1,1,1,0,0}' then 'Simple' when p = '{1,1.2,1.5,3,3,-1,1}' then 'Long range' else 'its own numbers' end $$;
create function public.short_date(d date) returns text language sql immutable as $$ select to_char(d, 'FMMon FMDD') $$;
create function public.my_league(p_league uuid) returns public.leagues
language plpgsql security definer set search_path = public as $$
declare l leagues;
begin
  select * into l from leagues where id = p_league for update;
  if auth.uid() is null or l.owner is distinct from auth.uid() or l.is_public then raise exception 'Only the commissioner can change that'; end if;
  return l;
end $$;
create function public.tell_league(p_league uuid, p_lines text[]) returns void language sql security definer set search_path = public as $$
  insert into messages(league_id, body, kind) select p_league, left(array_to_string(p_lines, chr(10)), 900), 'rules' where cardinality(p_lines) > 0 $$;

-- Change any of: scoring, guards, bigs, flex, bench, ir, drafts_at, playoffs, ends_on, adds, trades_until, name. Anything left out stays as it is.
create function public.set_rules(p_league uuid, p_rules jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues := my_league(p_league); n leagues; said text[] := '{}'; today date := et_now()::date; monday_next date := monday(et_now()::date) + 7; k text; bench int; was int; boss text;
begin
  for k in select jsonb_object_keys(p_rules) loop
    if not k = any(array['scoring','guards','bigs','flex','bench','ir','drafts_at','playoffs','ends_on','adds','trades_until','name']) then raise exception 'Unknown rule %', k; end if;
    if k <> 'name' and not (l.mode = 'season' and l.lock_in) then raise exception 'This league keeps the rules it started with'; end if;
  end loop;
  n := l;
  if p_rules ?| array['scoring','guards','bigs','flex','bench','ir'] then
    if l.status <> 'open' then raise exception 'Scoring and roster spots locked when the draft started'; end if;
    if p_rules ? 'scoring' then
      n.scoring := case when jsonb_typeof(p_rules->'scoring') = 'array' then array(select round(x::numeric, 1) from jsonb_array_elements_text(p_rules->'scoring') x) end;
      if n.scoring = '{1,1.2,1.5,3,3,-1,0}' then n.scoring := null; end if;
      if n.scoring is not null then
        if cardinality(n.scoring) <> 7 or array_position(n.scoring, null) is not null then raise exception 'Set all seven numbers'; end if;
        if n.scoring[1] not between 0.5 and 5 then raise exception 'A point has to be worth 0.5 to 5'; end if;
        if exists (select from unnest(n.scoring[2:5]) x where x not between 0 and 10) or n.scoring[7] not between 0 and 10 then raise exception 'Rebounds, assists, steals, blocks and threes can be worth 0 to 10'; end if;
        if n.scoring[6] not between -5 and 0 then raise exception 'A turnover can cost 0 to 5'; end if;
      end if;
      if n.scoring is distinct from l.scoring then said := said || ('Scoring is now ' || scoring_name(n.scoring) || ', not ' || scoring_name(l.scoring)); end if;
    end if;
    was := l.roster_size - starters(l);
    n.guards := coalesce((p_rules->>'guards')::int, l.guards); n.bigs := coalesce((p_rules->>'bigs')::int, l.bigs); n.flex := coalesce((p_rules->>'flex')::int, l.flex);
    bench := coalesce((p_rules->>'bench')::int, was); n.ir_spots := coalesce((p_rules->>'ir')::int, l.ir_spots);
    if n.guards not between 1 and 5 or n.bigs not between 1 and 5 or n.flex not between 0 and 3 or starters(n) not between 5 and 9 then raise exception 'Teams can start 5 to 9 players, with at least 1 guard and 1 forward or center'; end if;
    if bench not between 2 and 6 then raise exception 'Teams can have 2 to 6 bench spots'; end if;
    if n.ir_spots not between 0 and 2 then raise exception 'Teams can have up to 2 IR spots'; end if;
    n.roster_size := starters(n) + bench;
    if (n.guards, n.bigs, n.flex) is distinct from (l.guards, l.bigs, l.flex) then
      said := said || ('Starters are now ' || n.guards || ' G, ' || n.bigs || ' F/C and ' || n.flex || ' any, not ' || l.guards || ', ' || l.bigs || ' and ' || l.flex); end if;
    if bench <> was then said := said || ('Bench spots are now ' || bench || ', not ' || was); end if;
    if n.ir_spots <> l.ir_spots then said := said || ('IR spots are now ' || n.ir_spots || ', not ' || l.ir_spots); end if;
  end if;
  if p_rules ? 'drafts_at' then
    if l.status <> 'open' then raise exception 'The draft already started'; end if;
    n.drafts_at := date_trunc('minute', (p_rules->>'drafts_at')::timestamptz);
    if n.drafts_at < now() + interval '5 minutes' then raise exception 'Pick a time at least 5 minutes from now'; end if;
    if n.drafts_at is distinct from l.drafts_at then
      said := said || case when n.drafts_at is null then 'The draft has no set time now' else 'The draft is ' || to_char(n.drafts_at at time zone 'America/New_York', 'FMDay, FMMon FMDD') || ' at ' || eastern_time(n.drafts_at) end; end if;
  end if;
  if p_rules ?| array['playoffs','ends_on'] then
    if l.starts_on <= today then raise exception 'The schedule locked when Week 1 started'; end if;
    n.playoff_teams := coalesce((p_rules->>'playoffs')::int, l.playoff_teams); n.ends_on := coalesce((p_rules->>'ends_on')::date, l.ends_on);
    if n.playoff_teams not in (2, 4) then raise exception 'Pick 2 or 4 playoff teams'; end if;
    if n.ends_on not in (date '2027-03-07', date '2027-03-14') then raise exception 'The season can end March 7 or March 14'; end if;
    if n.playoff_teams <> l.playoff_teams then said := said || ('The top ' || n.playoff_teams || ' make the playoffs now, not ' || l.playoff_teams); end if;
    if n.ends_on <> l.ends_on then said := said || ('The season now ends ' || short_date(n.ends_on) || ', not ' || short_date(l.ends_on)); end if;
  end if;
  if l.status = 'open' and n.drafts_at is not null and (n.drafts_at at time zone 'America/New_York')::date > n.ends_on - 21 then raise exception 'Draft by % so there''s time for a season', short_date(n.ends_on - 21); end if;
  if p_rules ? 'adds' then
    was := adds_allowed(l);
    if (p_rules->>'adds')::int is null or (p_rules->>'adds')::int not between 0 and 10 then raise exception 'Pick 0 to 10 adds a week'; end if;
    if l.starts_on <= today then -- the week being played keeps its limit
      n.weekly_adds := was; n.next_adds := (p_rules->>'adds')::int; n.next_adds_on := monday_next;
    else n.weekly_adds := (p_rules->>'adds')::int; n.next_adds := null; n.next_adds_on := null; end if;
    if (p_rules->>'adds')::int <> coalesce(l.next_adds, l.weekly_adds) then
      said := said || (case when l.starts_on <= today then 'From ' || short_date(monday_next) || ', teams get ' else 'Teams now get ' end || (p_rules->>'adds') || ' adds a week, not ' || was); end if;
  end if;
  if p_rules ? 'trades_until' then
    n.trades_until := (p_rules->>'trades_until')::date;
    if n.trades_until < today then raise exception 'Pick today or a later day'; end if;
    if n.trades_until >= l.ends_on then n.trades_until := null; end if;
    if n.trades_until is distinct from l.trades_until then said := said || case when n.trades_until is null then 'Trades stay open all season' else 'Trades now close after ' || short_date(n.trades_until) end; end if;
  end if;
  if p_rules ? 'name' then
    n.name := trim(p_rules->>'name');
    if char_length(coalesce(n.name, '')) not between 3 and 40 then raise exception 'League names are 3 to 40 characters'; end if;
    if n.name <> l.name then said := said || ('The league is now called ' || n.name); end if;
  end if;
  if cardinality(said) = 0 then return; end if;
  update leagues set scoring = n.scoring, guards = n.guards, bigs = n.bigs, flex = n.flex, roster_size = n.roster_size, ir_spots = n.ir_spots, drafts_at = n.drafts_at, playoff_teams = n.playoff_teams, ends_on = n.ends_on,
    weekly_adds = n.weekly_adds, next_adds = n.next_adds, next_adds_on = n.next_adds_on, trades_until = n.trades_until, name = n.name where id = l.id;
  select name into boss from teams where league_id = l.id and user_id = auth.uid();
  perform tell_league(l.id, array[coalesce(boss, 'The commissioner') || ' changed the league'] || said);
end $$;

-- Take someone out. Before the draft their spot opens up, and after it a robot plays the team, so nobody's matchup breaks.
create function public.remove_team(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; t teams; r record; i int := 0;
begin
  select * into t from teams where id = p_team;
  l := my_league(t.league_id);
  select * into t from teams where id = p_team;
  if t.user_id is null then raise exception 'That team is already a robot'; end if;
  if t.user_id = auth.uid() then raise exception 'You run this league. Hand it over to someone else first'; end if;
  if l.status = 'open' then
    delete from teams where id = t.id;
    for r in select id from teams where league_id = l.id order by slot loop update teams set slot = i where id = r.id; i := i + 1; end loop;
    perform tell_league(l.id, array[t.name || ' was removed from the league']);
  else
    update trades set status = 'void', closed_at = now() where status = 'pending' and t.id in (from_team, to_team);
    update teams set user_id = null, is_bot = true, auto = false where id = t.id;
    if l.status = 'drafting' then perform run_bots(l.id); end if;
    perform tell_league(l.id, array[t.name || ' was removed', 'A robot runs that team now']);
  end if;
end $$;
create function public.hand_over(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; t teams;
begin
  select * into t from teams where id = p_team;
  l := my_league(t.league_id);
  if t.user_id is null then raise exception 'A robot can''t run a league'; end if;
  if t.user_id = auth.uid() then return; end if;
  update leagues set owner = t.user_id where id = l.id;
  perform tell_league(l.id, array[t.name || ' runs the league now']);
end $$;

revoke execute on function public.fill_robots, public.my_league, public.tell_league, public.set_rules, public.remove_team, public.hand_over, public.league_form(numeric[], bigint, numeric), public.fits_seven(bigint[], uuid), public.room_for(bigint[], bigint, uuid) from public, anon, authenticated;
grant execute on function public.set_rules, public.remove_team, public.hand_over to authenticated;
-- The site asks for these as whoever is looking.
grant execute on function public.league_form(numeric[], bigint, numeric), public.league_pool, public.league_scouting, public.league_fp, public.league_scale to anon, authenticated;
