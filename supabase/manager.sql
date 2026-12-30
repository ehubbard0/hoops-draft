-- The manager view: what an admin sees instead of the game, and the rule that an admin never holds a team.
-- Run after owner.sql, job-timer.sql and collection.sql. Everything here refuses anyone who isn't in `admins`.

-- Admins run the site, so they can't join, start or take over a league. Teams an admin already has are left alone.
create function public.check_manager() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.user_id is not null and exists (select from admins where user_id = new.user_id) then
    raise exception 'This account manages Heave, so it can''t have a team. Use another account to play.';
  end if;
  return new;
end $$;
create trigger check_manager before insert or update of user_id on public.teams for each row execute function public.check_manager();

-- Games that should be over, have a player someone owns, and have no stats at all. Looks back three days.
create function public.missing_scores() returns table (game_id bigint, home text, away text, starts_at timestamptz)
language sql stable security definer set search_path = public as $$
  with owned as (
    select distinct p.team from roster_spots s join players p on p.id = s.player_id join leagues l on l.id = s.league_id
    where s.to_date is null and l.status = 'active'
  )
  select g.game_id, min(case when g.site = 'away' then g.opponent else g.team end), min(case when g.site = 'away' then g.team else g.opponent end), min(g.starts_at)
  from team_games g
  where g.game_date >= et_now()::date - 3 and g.starts_at < now() - interval '3 hours'
    and not exists (select from final_games f where f.game_id = g.game_id)
    and not exists (select from game_stats x where x.game_id = g.game_id)
    and not exists (select from live_games v where v.game_id = g.game_id and v.state ~* 'postpone|cancel|abandon')
  group by g.game_id having bool_or(g.team in (select team from owned))
  order by 4 $$;

-- How scores are coming in. Never includes the passwords kept in these tables.
create function public.manager_scores() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only for Heave admins'; end if;
  return json_build_object(
    'live', (select json_build_object('ran_at', nullif(ran_at, '-infinity'), 'next_at', nullif(next_at, '-infinity'), 'calls_left', calls_left) from live_runs),
    'due', (select count(*) from live_due()),
    'loaded_at', (select max(loaded_at) from final_games),
    'asked_at', (select asked_at from job_timer),
    'stats_to', (select max(game_date) from game_stats),
    'schedule_to', (select max(game_date) from team_games),
    'missing', (select coalesce(json_agg(m), '[]') from missing_scores() m),
    'games', (
      select coalesce(json_agg(g order by g.starts_at nulls last, g.game_id), '[]') from (
        select t.game_id, min(case when t.site = 'away' then t.opponent else t.team end) home, min(case when t.site = 'away' then t.team else t.opponent end) away,
          min(t.starts_at) starts_at, bool_or(f.game_id is not null) final, min(v.state) state, min(v.period) period, min(v.clock) clock, min(v.checked_at) checked_at, max(o.n) owned
        from team_games t left join final_games f on f.game_id = t.game_id left join live_games v on v.game_id = t.game_id
          join lateral (select count(distinct s.player_id)::int n from players p join roster_spots s on s.player_id = p.id and s.to_date is null
            join leagues l on l.id = s.league_id and l.status = 'active' where p.team in (t.team, t.opponent)) o on o.n > 0
        where t.game_date = et_now()::date group by t.game_id) g));
end $$;

-- Ask for final scores now instead of waiting for the next half hour. At most once every five minutes.
alter table public.job_timer add column asked_at timestamptz;
create function public.manager_get_scores() returns timestamptz
language plpgsql security definer set search_path = public as $$
declare v timestamptz;
begin
  if not is_admin() then raise exception 'Only for Heave admins'; end if;
  update job_timer set asked_at = now() where asked_at is null or asked_at < now() - interval '5 minutes' returning asked_at into v;
  if v is null then raise exception 'Scores were asked for in the last five minutes. Give them a moment.'; end if;
  perform start_job('finals');
  return v;
end $$;

-- Every league with who runs it and how many people are still around. Newest first, and leagues being played before finished ones.
create function public.manager_leagues() returns json
language plpgsql stable security definer set search_path = public as $$
declare today date := et_now()::date;
begin
  if not is_admin() then raise exception 'Only for Heave admins'; end if;
  return (select coalesce(json_agg(x order by x.created_at desc), '[]') from (
    select l.id, l.name, l.mode, l.status, l.lineup, l.lock_in, l.is_public, l.listed, l.max_teams, l.starts_on, l.drafts_at, l.created_at, l.pick_deadline, o.username owner,
      count(t.id)::int teams, count(t.user_id)::int people, count(t.id) filter (where s.seen_on >= today - 6)::int here,
      (select max(m.at) from messages m where m.league_id = l.id and m.user_id is not null) chat_at,
      (select count(*)::int from trades d where d.league_id = l.id and d.status = 'accepted') trades,
      (select count(*)::int from roster_spots r where r.league_id = l.id and r.added_at is not null) adds
    from leagues l left join profiles o on o.id = l.owner left join teams t on t.league_id = l.id and t.side_of is null left join last_seen s on s.user_id = t.user_id
    group by l.id, o.username order by l.created_at desc limit 500) x);
end $$;

-- The people in one league, by team.
create function public.manager_league(p_league uuid) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only for Heave admins'; end if;
  return (select coalesce(json_agg(json_build_object('team', t.id, 'username', p.username, 'seen', s.seen_on, 'auto', t.auto, 'runs', t.user_id = l.owner) order by t.slot), '[]')
    from teams t join leagues l on l.id = t.league_id join profiles p on p.id = t.user_id left join last_seen s on s.user_id = t.user_id where t.league_id = p_league);
end $$;

-- Everyone with an account. Usernames only, never emails.
create function public.manager_people(p_search text default '') returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only for Heave admins'; end if;
  return (select coalesce(json_agg(x order by x.seen desc nulls last, x.made desc), '[]') from (
    select p.id, p.username, (u.created_at at time zone 'America/New_York')::date made, u.email_confirmed_at is not null confirmed, s.seen_on seen,
      exists (select from admins a where a.user_id = p.id) manager, exists (select from suspended b where b.user_id = p.id) blocked,
      (select count(*)::int from reports r where r.about = p.id and r.status = 'removed') upheld,
      (select coalesce(json_agg(json_build_object('id', l.id, 'name', l.name, 'team', t.name) order by l.created_at desc), '[]') from teams t join leagues l on l.id = t.league_id where t.user_id = p.id) teams
    from profiles p join auth.users u on u.id = p.id left join last_seen s on s.user_id = p.id
    where position(lower(trim(coalesce(p_search, ''))) in lower(p.username)) > 0
    order by s.seen_on desc nulls last, u.created_at desc limit 200) x);
end $$;

-- Real players, by name or school. 'owned' shows only those on a team, and 'gaps' those missing a position.
create function public.manager_players(p_search text default '', p_show text default 'owned') returns json
language plpgsql stable security definer set search_path = public as $$
declare v text := lower(trim(coalesce(p_search, '')));
begin
  if not is_admin() then raise exception 'Only for Heave admins'; end if;
  return (
    with owned as (
      select s.player_id, count(*)::int n from roster_spots s join leagues l on l.id = s.league_id where s.to_date is null and l.status = 'active' group by 1
    ), found as (
      select p.id, p.name, p.team, p.position, p.jersey, p.fp_avg, coalesce(o.n, 0) owned
      from players p left join owned o on o.player_id = p.id
      where (position(v in lower(p.name)) > 0 or position(v in lower(p.team)) > 0)
        and case p_show when 'owned' then o.n is not null when 'gaps' then coalesce(p.position, '') in ('', 'NA') else true end
    )
    select json_build_object('total', (select count(*) from found), 'rows', (select coalesce(json_agg(x order by x.owned desc, x.fp_avg desc, x.id), '[]') from (
      select f.*, (select max(g.game_date) from game_stats g where g.player_id = f.id) last_game from (select * from found order by owned desc, fp_avg desc, id limit 50) f) x)));
end $$;

-- The front page: a few totals, and anything that needs a look.
create function public.manager_home() returns json
language plpgsql stable security definer set search_path = public as $$
declare today date := et_now()::date;
begin
  if not is_admin() then raise exception 'Only for Heave admins'; end if;
  return json_build_object(
    'accounts', (select count(*) from profiles), 'here', (select count(*) from last_seen where seen_on = today),
    'playing', (select count(*) from leagues where status = 'active'), 'waiting', (select count(*) from leagues where status in ('open', 'drafting')),
    'reports', (select count(*) from open_reports()) + (select count(*) from open_chat_reports()),
    'missing', (select count(*) from missing_scores()),
    'out_of_calls', coalesce((select calls_left <= 3 and ran_at > now() - interval '1 day' from live_runs), false),
    'gaps', (select count(distinct p.id) from players p join roster_spots s on s.player_id = p.id and s.to_date is null join leagues l on l.id = s.league_id and l.status = 'active'
      where coalesce(p.position, '') in ('', 'NA')),
    'stuck', (select count(*) from leagues where status = 'drafting' and pick_deadline < now() - interval '1 hour'),
    'stats_to', (select max(game_date) from game_stats), 'today', today);
end $$;

revoke execute on function public.check_manager, public.missing_scores, public.manager_scores, public.manager_get_scores, public.manager_leagues,
  public.manager_league, public.manager_people, public.manager_players, public.manager_home from public, anon, authenticated;
grant execute on function public.manager_scores, public.manager_get_scores, public.manager_leagues, public.manager_league, public.manager_people,
  public.manager_players, public.manager_home to authenticated;
