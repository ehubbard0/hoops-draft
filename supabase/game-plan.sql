-- The weekly game plan (docs/plan.js): Monday's 9 AM update opens it. Run after commissioner.sql. Safe to run again.
-- As in commissioner.sql, apart from Mondays and the link.
create or replace function public.morning_words(p_user uuid) returns table (title text, body text, link text) language plpgsql stable security definer set search_path = public as $$
declare today date := et_now()::date; teams_n int; one uuid; played int; total numeric; star text; high numeric; plays text; n int; m record; move text; spot uuid; go_to uuid; plans int; plan_in uuid;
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
  -- Mondays open the week's game plan. With more than one, Home lists them.
  if extract(isodow from today) = 1 then
    select count(*), min(l.id::text)::uuid into plans, plan_in from teams t join leagues l on l.id = t.league_id
      where t.user_id = p_user and l.status = 'active' and l.mode = 'season' and l.lock_in and today between l.starts_on and l.ends_on;
    if plans > 0 then
      return query select case when plans = 1 then 'Your game plan for the week is ready' else 'Your game plans for the week are ready' end,
        concat_ws(' ', 'See who to start, your captain and any pickup worth making.',
          case when move is not null and not exists (select from leagues where id = go_to and lock_in) then 'Also, ' || move end,
          case when n > 0 then 'Today (Eastern time): ' || plays || '.' end),
        case when plans = 1 then 'plan/' || plan_in else 'home' end;
      return;
    end if;
  end if;
  if played = 0 and n = 0 and move is null then return; end if;
  return query select
    case when played > 1 and teams_n = 1 then 'Last night: ' || round(total, 1)::float8 || ' points' when played > 0 then 'Last night: ' || star || ' had ' || round(high, 1)::float8
      when n > 0 then case n when 1 then 'One of your starters plays today' else n || ' of your starters play today' end else 'One move to make today' end,
    concat_ws(' ', case when played > 1 and teams_n = 1 then star || ' led with ' || round(high, 1)::float8 || '.' when played > 1 then played || ' of your starters played.' end,
      'Your move: ' || move, case when n > 0 then 'Today (Eastern time): ' || plays || '.' end), -- the move first, because phones cut long ones short
    -- Lock-In leagues open the plan, which says what to do. The older ones have no plan, so they open My team.
    coalesce((select case when l.lock_in and today <= l.ends_on then 'plan/' else 'squad/' end || l.id from leagues l where l.id = coalesce(go_to, case when teams_n = 1 then one end)), 'home');
end $$;
revoke execute on function public.morning_words from public, anon, authenticated;

-- As in lock-in.sql, but these open the plan too. A nudge before it's too late: three hours for a score worth locking, 90 minutes for an open spot.
create or replace function public.lock_reminders() returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if et_now()::time not between time '08:00' and time '23:00' then return; end if;
  for r in select u.user_id, n.*, l.id league, l.name league_name from (select distinct user_id from push_subs) u cross join lateral lock_needs(u.user_id) n
      join teams t on t.id = n.team_id join leagues l on l.id = t.league_id
      where wants(u.user_id, 'lineup') and n.next_at <= now() + case n.kind when 'lock' then interval '3 hours' else interval '90 minutes' end loop
    if r.kind = 'lock' then
      perform remind(r.user_id, 'lineup', 'lock:' || r.team_id || ':' || r.player_id || ':' || r.game_id, 'Lock in ' || r.name || '''s ' || to_char(r.fp, 'FM990.0') || '?',
        'Their next game starts at ' || eastern_time(r.next_at) || ', and then it''s too late.', 'plan/' || r.league, r.league);
    else
      perform remind(r.user_id, 'lineup', 'spot:' || r.team_id || ':' || et_now()::date, 'You have a spot to fill', r.name || ' is on your bench in ' || r.league_name || ' and plays at ' || eastern_time(r.next_at) || '.', 'plan/' || r.league, r.league);
    end if;
  end loop;
end $$;
revoke execute on function public.lock_reminders from public, anon, authenticated;
