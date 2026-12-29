-- Public leagues: anyone can join, and nobody runs them. Each night at 9 PM Eastern they draft, with robots in any empty spots.
-- Run after daily.sql and live-timer.sql.
alter table public.leagues alter column owner drop not null;   -- a public league has no commissioner
alter table public.leagues
  add column is_public boolean not null default false,
  add column listed boolean not null default false,            -- friends' leagues only show up to others if the commissioner says so
  add column drafts_at timestamptz,
  add constraint someone_runs_it check (is_public or owner is not null);
alter table public.teams add column auto boolean not null default false;  -- missed a pick, so Heave drafts for them until they're back
create sequence public.public_league_no;
revoke all on sequence public.public_league_no from anon, authenticated;

-- The next 9 PM draft, or null once it's too late in the season for a new league.
create function public.next_draft() returns timestamptz language sql stable set search_path = public as $$
  select case when d <= date '2027-02-21' then (d + time '21:00') at time zone 'America/New_York' end
  from (select et_now()::date + case when et_now()::time < time '21:00' then 0 else 1 end d) x
$$;

-- What the join button says: when, how many people are in, and my league if I already joined one.
create function public.public_next() returns table (at timestamptz, people int, mine uuid)
language sql stable security definer set search_path = public as $$
  select next_draft(),
    (select count(*)::int from teams t join leagues l on l.id = t.league_id where l.is_public and l.status = 'open' and t.user_id is not null),
    (select l.id from teams t join leagues l on l.id = t.league_id where l.is_public and l.status = 'open' and t.user_id = auth.uid() limit 1)
$$;

create function public.join_public(p_team text) returns uuid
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
    insert into leagues(name, mode, owner, max_teams, lineup, roster_size, is_public, drafts_at, pick_seconds)
      values ('Public League ' || nextval('public_league_no'), 'season', null, 8, true, 10, true, at, 60) returning id into v;
  end if;
  perform join_league(v, p_team);
  return v;
end $$;

-- Change your mind before the draft.
create function public.leave_league(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; r record; i int := 0;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'open' then raise exception 'You can only leave before the draft'; end if;
  if l.owner = auth.uid() then raise exception 'You run this league, so you can''t leave it'; end if;
  delete from teams where league_id = p_league and user_id = auth.uid();
  if not found then raise exception 'You are not in this league'; end if;
  for r in select id from teams where league_id = p_league order by slot loop
    update teams set slot = i where id = r.id;
    i := i + 1;
  end loop;
end $$;

-- The commissioner can let strangers find the league.
create function public.set_listed(p_league uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  update leagues set listed = coalesce(p_on, false) where id = p_league and owner = auth.uid();
  if not found then raise exception 'Only the commissioner can change that'; end if;
end $$;

-- Robots pick right away, and so does anyone Heave is covering for, from their own list first.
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
    -- Rank once per run; a draft never takes more than 120 players.
    if chosen is null and ranked is null then
      ranked := array(select p.id from players p join player_projections j on j.player_id = p.id
        where (l.mode = 'season' or p.in_tournament)
          and p.id not in (select player_id from picks where league_id = p_league)
        order by j.proj desc, p.fp_avg desc, p.id limit 250);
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

-- As before, but safe for a league with no commissioner.
create or replace function public.make_pick(p_league uuid, p_player bigint default null) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; t teams; chosen bigint;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'drafting' then raise exception 'No draft in progress'; end if;
  t := team_on_clock(p_league);
  if auth.uid() is null or (auth.uid() is distinct from t.user_id and auth.uid() is distinct from l.owner) then
    raise exception 'It is not your turn'; end if;
  if p_player is not null and auth.uid() is distinct from t.user_id then
    raise exception 'The commissioner can only autopick for others'; end if;
  if p_player is null then
    chosen := auto_choice(p_league, t.id);
  else
    select id into chosen from players
      where id = p_player and (l.mode = 'season' or in_tournament)
        and id not in (select player_id from picks where league_id = p_league);
  end if;
  if chosen is null then raise exception 'That player is not available'; end if;
  perform record_pick(p_league, t.id, chosen);
  perform run_bots(p_league);
end $$;

-- Time ran out. In a public league, someone who misses a pick gets picked for right away from then on, so nobody waits on an empty chair.
create function public.late_pick(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; t teams; chosen bigint;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'drafting' or l.pick_deadline is null or l.pick_deadline > clock_timestamp() then return; end if;
  t := team_on_clock(p_league);
  chosen := auto_choice(p_league, t.id);
  if chosen is null then return; end if;
  if l.is_public then update teams set auto = true where id = t.id; end if;
  perform record_pick(p_league, t.id, chosen);
  perform run_bots(p_league);
end $$;
create or replace function public.expire_pick(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from leagues where id = p_league and owner = auth.uid())
    or exists (select 1 from teams where league_id = p_league and user_id = auth.uid()) then perform late_pick(p_league); end if;
end $$;
create function public.im_back(p_league uuid) returns void
language sql security definer set search_path = public as $$
  update teams set auto = false where league_id = p_league and user_id = auth.uid() and auto
$$;

-- Every minute: start tonight's drafts, and keep them moving even when nobody is watching.
create function public.public_tick() returns void
language plpgsql security definer set search_path = public as $$
declare l leagues;
begin
  for l in select * from leagues where is_public and status = 'open' and drafts_at <= now() order by drafts_at for update skip locked loop
    begin
      if not exists (select 1 from teams where league_id = l.id and user_id is not null) then
        delete from leagues where id = l.id;   -- everyone left before it began
        continue;
      end if;
      perform add_bots(l.id);
      -- A fair draw for who picks first.
      update teams set slot = slot + 100 where league_id = l.id;
      update teams t set slot = x.n from (select id, (row_number() over (order by random()) - 1)::int n from teams where league_id = l.id) x where t.id = x.id;
      update leagues set status = 'drafting' where id = l.id;
      perform run_bots(l.id);
    exception when others then raise warning 'public league % did not start: %', l.id, sqlerrm;
    end;
  end loop;
  for l in select * from leagues where is_public and status = 'drafting' and pick_deadline <= clock_timestamp() loop
    begin perform late_pick(l.id);
    exception when others then raise warning 'public league % is stuck: %', l.id, sqlerrm;
    end;
  end loop;
end $$;

-- Who has been around lately. Only the database can read it.
create table public.last_seen (user_id uuid primary key references public.profiles(id) on delete cascade, seen_on date not null);
alter table public.last_seen enable row level security;
revoke all on public.last_seen from anon, authenticated;
create function public.seen() returns void language sql security definer set search_path = public as $$
  insert into last_seen select id, et_now()::date from profiles where id = auth.uid()
    on conflict (user_id) do update set seen_on = excluded.seen_on
$$;

-- In public leagues, a robot takes over for anyone who hasn't opened Heave in two weeks.
create function public.quiet_teams() returns int
language plpgsql security definer set search_path = public as $$
declare t record; n int := 0;
begin
  for t in select x.id from teams x join leagues l on l.id = x.league_id left join last_seen s on s.user_id = x.user_id
      where l.is_public and l.status = 'active' and x.user_id is not null
        and greatest(s.seen_on, (l.drafts_at at time zone 'America/New_York')::date) < et_now()::date - 14 loop
    update trades set status = 'void', closed_at = now() where status = 'pending' and t.id in (from_team, to_team);
    update teams set user_id = null, is_bot = true, auto = false where id = t.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Strangers can't hand each other players: both sides of a public trade have to be close in projected points.
create function public.fair_trade() returns trigger
language plpgsql security definer set search_path = public as $$
declare a numeric; b numeric;
begin
  if not exists (select 1 from leagues where id = new.league_id and is_public) then return new; end if;
  select sum(proj) into a from player_projections where player_id = any(new.give);
  select sum(proj) into b from player_projections where player_id = any(new.get);
  if least(a, b) < 0.75 * greatest(a, b) then
    raise exception 'That trade is too lopsided for a public league. Try players with closer projections'; end if;
  return new;
end $$;
create trigger fair_public_trades before insert on public.trades for each row execute function public.fair_trade();

revoke execute on function public.next_draft, public.run_bots, public.late_pick, public.public_tick, public.quiet_teams, public.fair_trade from public, anon, authenticated;
revoke execute on function public.join_public, public.leave_league, public.set_listed, public.make_pick, public.expire_pick, public.im_back, public.seen from public, anon;
grant execute on function public.join_public, public.leave_league, public.set_listed, public.make_pick, public.expire_pick, public.im_back, public.seen to authenticated;
revoke execute on function public.public_next from public;
grant execute on function public.public_next to anon, authenticated;

select cron.schedule('public-leagues', '* * * * *', 'select public.public_tick()');
select cron.schedule('quiet-teams', '0 10 * * *', 'select public.quiet_teams()');
