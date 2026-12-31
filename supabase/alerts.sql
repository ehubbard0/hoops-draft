-- Alerts about your own players: a big game as it happens, and a short update each morning. Run after injuries.sql, then deploy functions/remind.
-- They go out as reminders (see reminders.sql) with a switch each. Season leagues only; Takeover has no starters or cards.
alter table public.push_prefs add column big boolean not null default true, add column morning boolean not null default true;
alter table public.reminders drop constraint reminders_kind_check, add constraint reminders_kind_check check (kind in ('draft','lineup','trades','chat','hello','big','morning'));
create or replace function public.wants(p_user uuid, p_kind text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select from push_subs where user_id = p_user) and coalesce((select case p_kind when 'draft' then draft when 'lineup' then lineup when 'trades' then trades when 'chat' then chat
    when 'big' then big when 'morning' then morning end from push_prefs where user_id = p_user), true)
$$;
create or replace function public.my_reminders() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('key', (select public from push_keys), 'devices', (select coalesce(jsonb_agg(md5(endpoint)), '[]') from push_subs where user_id = auth.uid()),
    'draft', coalesce(p.draft, true), 'lineup', coalesce(p.lineup, true), 'trades', coalesce(p.trades, true), 'chat', coalesce(p.chat, true), 'big', coalesce(p.big, true), 'morning', coalesce(p.morning, true))
  from (select 1) x left join push_prefs p on p.user_id = auth.uid()
$$;
create or replace function public.set_reminder(p_kind text, p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_kind not in ('draft','lineup','trades','chat','big','morning') or p_on is null then raise exception 'Unknown reminder'; end if;
  insert into push_prefs(user_id) values (auth.uid()) on conflict do nothing;
  execute format('update push_prefs set %I = $1 where user_id = auth.uid()', p_kind) using p_on;
end $$;

-- Every reminder starts with an emoji for what it's about, taken from the first word of its ref.
create function public.reminder_emoji() returns trigger language plpgsql set search_path = public as $$
begin
  new.title := coalesce(case split_part(new.ref, ':', 1) when 'big' then '🔥' when 'morning' then '☀️' when 'lock' then '🔒' when 'spot' then '🪑' when 'claim' then '✅'
    when 'soon' then '⏰' when 'began' then '🏀' when 'pick' then '👉' when 'missed' then '😬' when 'trade' then '🤝' when 'chat' then '💬' when 'recap' then '🏆' when 'hello' then '👋' end || ' ', '') || new.title;
  return new;
end $$;
create trigger reminder_emoji before insert on public.reminders for each row execute function public.reminder_emoji();

-- "6 PM", or "Friday at 6 PM" when it isn't today.
create function public.short_time(p timestamptz) returns text language sql stable set search_path = public as $$
  select case when (p at time zone 'America/New_York')::date <> et_now()::date then to_char(p at time zone 'America/New_York', 'FMDay') || ' at ' else '' end
    || replace(to_char(p at time zone 'America/New_York', 'FMHH12:MI AM'), ':00', '') $$;
-- "29 points and 16 rebounds": points, then up to two more things they did plenty of.
create function public.stat_words(p_pts int, p_reb int, p_ast int, p_stl int, p_blk int) returns text language sql immutable set search_path = public as $$
  with w as (select row_number() over (order by k = 0 desc, worth desc) i, n || ' ' || one || case when n = 1 then '' else 's' end t
    from (values (0, p_pts, 'point', 0), (1, p_reb, 'rebound', p_reb * 1.2), (2, p_ast, 'assist', p_ast * 1.5), (3, p_stl, 'steal', p_stl * 3), (4, p_blk, 'block', p_blk * 3)) v(k, n, one, worth)
    where k = 0 or n >= case when k < 3 then 4 else 2 end)
  select case count(*) when 1 then max(t) when 2 then string_agg(t, ' and ' order by i) else max(t) filter (where i = 1) || ', ' || max(t) filter (where i = 2) || ' and ' || max(t) filter (where i = 3) end from w where i <= 3 $$;

-- Someone's starters on a day, one row for each team. Leagues without a lineup count the whole team.
create function public.starters_on(p_user uuid, p_day date) returns table (league_id uuid, team_id uuid, player_id bigint) language sql stable security definer set search_path = public as $$
  with mine as (select l.id league, t.id team, l.lock_in, l.lineup from teams t join leagues l on l.id = t.league_id
    where t.user_id = p_user and l.status = 'active' and l.mode = 'season' and p_day between l.starts_on and date '2027-03-14')
  select league, team, s.player_id from mine join stints s on s.team_id = team where lock_in and s.left_at is null
  union all select league, team, x from mine, unnest(five_on(team, p_day)) x where lineup and not lock_in
  union all select league, team, x from mine, on_team(team, p_day) x where not lineup
$$;
-- Someone's starters who played on a day: whoever was starting at tip-off, and whether it's their best card of the week for that team.
create function public.starts_played(p_user uuid, p_day date) returns table (league_id uuid, team_id uuid, player_id bigint, game_id bigint, fp numeric, card boolean) language sql stable security definer set search_path = public as $$
  select l.id, t.id, g.player_id, g.game_id, g.fp, not exists (select from game_stats b where b.player_id = g.player_id and b.game_date between monday(p_day) and p_day and b.game_id <> g.game_id and b.fp >= g.fp
      and (not l.lineup or exists (select from day_scores d where d.team_id = t.id and d.game_id = b.game_id and d.player_id = b.player_id and d.started)))
  from teams t join leagues l on l.id = t.league_id join roster_spots k on k.team_id = t.id
    join game_stats g on g.player_id = k.player_id and g.game_date = p_day and g.game_date >= greatest(l.starts_on, k.from_date) and (k.to_date is null or g.game_date < k.to_date)
  where t.user_id = p_user and l.status = 'active' and l.mode = 'season' and p_day <= date '2027-03-14'
    and (not l.lineup or exists (select from day_scores d where d.team_id = t.id and d.game_id = g.game_id and d.player_id = g.player_id and d.started))
$$;

-- A starter reaches 40 fantasy points, the lowest card (docs/levels.js). Once per player per game however many teams they're on, and three a day at most.
-- None overnight: those games are in the morning update.
create function public.big_games() returns void language plpgsql security definer set search_path = public as $$
declare r record; today date := et_now()::date; level int;
begin
  if et_now()::time not between time '08:00' and time '23:00' then return; end if;
  if not exists (select from game_stats where game_date = today and fp >= 40) then return; end if;
  for r in
    select u.user_id, s.*, p.name, g.pts, g.reb, g.ast, g.stl, g.blk, g.opponent, g.site, f.game_id is not null done
    from (select distinct user_id from push_subs) u
      cross join lateral (select distinct on (x.game_id, x.player_id) x.* from starts_played(u.user_id, today) x where x.fp >= 40 order by x.game_id, x.player_id, x.card desc, x.league_id) s
      join game_stats g on g.game_id = s.game_id and g.player_id = s.player_id join players p on p.id = s.player_id
      left join final_games f on f.game_id = s.game_id
    -- not news if it ended a while ago, like when someone has just turned these on
    where wants(u.user_id, 'big') and coalesce(f.loaded_at, now()) > now() - interval '45 minutes'
      and not exists (select from reminders m where m.user_id = u.user_id and m.ref = 'big:' || s.game_id || ':' || s.player_id)
    order by s.fp desc
  loop
    continue when (select count(*) from reminders where user_id = r.user_id and kind = 'big' and due_at >= today::timestamp at time zone 'America/New_York') >= 3;
    level := least(60, floor(r.fp / 5) * 5);
    perform remind(r.user_id, 'big', 'big:' || r.game_id || ':' || r.player_id,
      r.name || case when r.done then ' finished with ' || round(r.fp, 1)::float8 else ' just hit ' || level end,
      round(r.fp, 1)::float8 || ' fantasy points: ' || stat_words(r.pts, r.reb, r.ast, r.stl, r.blk) || case r.site when 'away' then ' at ' else ' vs ' end || r.opponent || '.'
        || case when r.card then ' You earned a' || case level when 40 then ' Silver card 🥈' when 45 then ' Gold card 🥇' when 50 then 'n Emerald card 💚' when 55 then ' Diamond card 💎' else ' Holo card 🌈' end else '' end,
      'squad/' || r.league_id, r.league_id);
  end loop;
end $$;

-- What to say to someone this morning: last night, who plays today, and one move. Nothing if there's nothing to say.
create function public.morning_words(p_user uuid) returns table (title text, body text, link text) language plpgsql stable security definer set search_path = public as $$
declare today date := et_now()::date; teams_n int; one uuid; played int; total numeric; star text; high numeric; plays text; n int; m record; move text; spot uuid; go_to uuid;
begin
  select count(*), min(l.id::text)::uuid into teams_n, one from teams t join leagues l on l.id = t.league_id
    where t.user_id = p_user and l.status = 'active' and l.mode = 'season' and today between l.starts_on and date '2027-03-15';
  if teams_n = 0 then return; end if;
  select count(*), sum(x.fp), (array_agg(name_of(x.player_id) order by x.fp desc, x.player_id))[1], max(x.fp) into played, total, star, high
    from (select distinct s.player_id, s.game_id, s.fp from starts_played(p_user, today - 1) s) x;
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
create function public.morning_updates() returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if et_now()::time not between time '09:00' and time '09:29' then return; end if;
  for r in select u.user_id, w.* from (select distinct user_id from push_subs) u cross join lateral morning_words(u.user_id) w
      where wants(u.user_id, 'morning') and not exists (select from reminders m where m.user_id = u.user_id and m.ref = 'morning:' || et_now()::date) loop
    perform remind(r.user_id, 'morning', 'morning:' || et_now()::date, r.title, r.body, r.link);
  end loop;
end $$;

revoke execute on function public.reminder_emoji, public.short_time, public.stat_words, public.starters_on, public.starts_played, public.big_games, public.morning_words, public.morning_updates from public, anon, authenticated;
-- reminders_tick sends whatever these add within a minute.
select cron.schedule('big-games', '* * * * *', 'select public.big_games()');
select cron.schedule('morning-updates', '*/10 13,14 * * *', 'select public.morning_updates()');
