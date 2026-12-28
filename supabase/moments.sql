-- Big moments on the Matchup page, and people's reactions to them. Run after live-feed.sql.

-- A player's line each time it jumps. The page works out what changed since the one before.
create table public.moments (
  id bigint generated always as identity primary key,
  player_id bigint not null references public.players(id),
  game_id bigint not null,
  game_date date not null,
  at timestamptz not null default now(),
  fp numeric not null,
  pts int not null, reb int not null, ast int not null, stl int not null, blk int not null, tov int not null
);
create index on public.moments (player_id, game_date);
create table public.moment_reactions (
  moment_id bigint not null references public.moments(id) on delete cascade,
  league_id uuid not null references public.leagues(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  emoji text not null check (emoji in ('🔥', '😂', '😭', '👏')),
  primary key (moment_id, league_id, user_id)
);
create index on public.moment_reactions (league_id);
do $$ declare t text; begin
  foreach t in array array['moments', 'moment_reactions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy read_all on public.%I for select using (true)', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to anon, authenticated', t);
  end loop;
end $$;

-- One reaction per person. The same one again takes it back.
create function public.react(p_league uuid, p_moment bigint, p_emoji text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from teams where league_id = p_league and user_id = auth.uid()) then
    raise exception 'Only people in this league can react'; end if;
  if not exists (select 1 from moments m join roster_spots s on s.player_id = m.player_id and s.league_id = p_league where m.id = p_moment) then
    raise exception 'That moment is not from this league'; end if;
  delete from moment_reactions where moment_id = p_moment and league_id = p_league and user_id = auth.uid() and emoji = p_emoji;
  if found then return; end if;
  insert into moment_reactions values (p_moment, p_league, auth.uid(), p_emoji)
    on conflict (moment_id, league_id, user_id) do update set emoji = excluded.emoji;
end $$;
revoke execute on function public.react(uuid, bigint, text) from public, anon;
grant execute on function public.react(uuid, bigint, text) to authenticated;

-- Runs after each box score. A moment is 4 more fantasy points, or whatever is left (2 or more) at the final buzzer.
create function public.save_moments(p_game bigint) returns int
language plpgsql security definer set search_path = public as $$
declare n int; over boolean := exists (select 1 from final_games where game_id = p_game);
begin
  insert into moments(player_id, game_id, game_date, fp, pts, reb, ast, stl, blk, tov)
    select g.player_id, g.game_id, g.game_date, g.fp, g.pts, g.reb, g.ast, g.stl, g.blk, g.tov
    from game_stats g
    left join lateral (select m.fp from moments m where m.player_id = g.player_id and m.game_id = p_game order by m.id desc limit 1) last on true
    where g.game_id = p_game and g.fp - coalesce(last.fp, 0) >= case when over then 2 else 4 end
      and exists (select 1 from roster_spots s join leagues l on l.id = s.league_id and l.status = 'active'
        where s.player_id = g.player_id and s.to_date is null);
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.save_moments(bigint) from public, anon, authenticated;

-- The same as in live-feed.sql, plus the moments.
create or replace function public.live_box(p_feed bigint, p_box jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare v live_games; n int;
begin
  select * into v from live_games where feed_id = p_feed order by checked_at desc limit 1;
  if v.game_id is null or exists (select 1 from final_games where game_id = v.game_id) then return 0; end if;
  with line as (
    select t.team, b->'player'->>'name' name, b->'player'->>'jersey' jersey,
      (select jsonb_object_agg(s->>'name', round((s->>'value')::numeric)) from jsonb_array_elements(b->'statistics') s
        where s->>'value' ~ '^-?[0-9.]+$') s
    from jsonb_array_elements(p_box) x join live_teams t on t.feed_id = (x->'team'->>'id')::bigint, jsonb_array_elements(x->'boxScores') b
  ), who as (
    -- Same team and same name, or the same number and last name (Matt or Matthew).
    select distinct on (p.id) p.id, l.team, l.s from line l join players p on p.team = l.team
      and (plain_name(p.name) = plain_name(l.name)
        or (p.jersey = l.jersey and plain_name(split_part(p.name, ' ', 2)) = plain_name(split_part(l.name, ' ', 2))))
    where (l.s->>'Total Minutes Played')::int > 0
    order by p.id, plain_name(p.name) = plain_name(l.name) desc
  )
  insert into game_stats(game_id, player_id, game_date, opponent, site, ncaa, minutes, pts, reb, ast, stl, blk, tov, fgm, fga, tpm, tpa, ftm, fta)
    select g.game_id, w.id, g.game_date, g.opponent, g.site,
      -- The morning sync has the last word on which games are NCAA tournament games.
      (select count(*) from tourney_teams x where x.team in (g.team, g.opponent)) = 2 and g.game_date >= date '2027-03-16',
      coalesce((w.s->>'Total Minutes Played')::int, 0), coalesce((w.s->>'Total Points Scored')::int, 0), coalesce((w.s->>'Total Rebounds')::int, 0),
      coalesce((w.s->>'Total Assists')::int, 0), coalesce((w.s->>'Total Steals')::int, 0), coalesce((w.s->>'Total Blocks')::int, 0),
      coalesce((w.s->>'Total Turnovers')::int, 0), coalesce((w.s->>'Successful Field Goals')::int, 0), coalesce((w.s->>'Total Field Goals')::int, 0),
      coalesce((w.s->>'Successful 3PT Field Goals')::int, 0), coalesce((w.s->>'Total 3PT Field Goals')::int, 0), coalesce((w.s->>'Successful Free Throws')::int, 0),
      coalesce((w.s->>'Total Free Throws')::int, 0)
    from who w join team_games g on g.game_id = v.game_id and g.team = w.team
  on conflict (game_id, player_id) do update set
    minutes = excluded.minutes, pts = excluded.pts, reb = excluded.reb, ast = excluded.ast, stl = excluded.stl, blk = excluded.blk, tov = excluded.tov, fgm = excluded.fgm, fga = excluded.fga, tpm = excluded.tpm, tpa = excluded.tpa, ftm = excluded.ftm, fta = excluded.fta;
  get diagnostics n = row_count;
  -- If almost nobody matched, leave the game for the Scores action instead of calling it done.
  if v.state ~* '^finished' and n >= 5 then insert into final_games(game_id) values (v.game_id) on conflict do nothing; end if;
  perform save_moments(v.game_id);
  return n;
end $$;
