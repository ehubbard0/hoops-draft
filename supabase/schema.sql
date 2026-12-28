-- Run once in the Supabase SQL Editor.
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (char_length(username) between 1 and 24)
);
create table public.players (
  id bigint primary key,
  name text not null,
  team text not null,
  position text default '',
  ppg numeric default 0, rpg numeric default 0, apg numeric default 0,
  fp_avg numeric not null default 0,
  in_tournament boolean not null default false
);
create table public.game_stats (
  game_id bigint,
  player_id bigint references public.players(id),
  game_date date not null,
  ncaa boolean not null default false,
  pts int default 0, reb int default 0, ast int default 0,
  stl int default 0, blk int default 0, tov int default 0,
  fp numeric generated always as (pts + 1.2*reb + 1.5*ast + 3*stl + 3*blk - tov) stored,
  primary key (game_id, player_id)
);
create index on public.game_stats (player_id, game_date);
create table public.leagues (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 3 and 40),
  mode text not null check (mode in ('season','madness')),
  owner uuid not null references public.profiles(id),
  max_teams int not null check (max_teams between 2 and 12),
  roster_size int not null default 8,
  status text not null default 'open' check (status in ('open','drafting','active')),
  pick_number int not null default 0,
  starts_on date,
  created_at timestamptz not null default now()
);
create table public.teams (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  user_id uuid not null references public.profiles(id),
  name text not null check (char_length(name) between 2 and 30),
  slot int not null,
  unique (league_id, user_id), unique (league_id, slot)
);
create table public.picks (
  league_id uuid references public.leagues(id) on delete cascade,
  pick_number int,
  team_id uuid not null references public.teams(id) on delete cascade,
  player_id bigint not null references public.players(id),
  primary key (league_id, pick_number),
  unique (league_id, player_id)
);

-- Everyone can read. Nobody writes directly; all changes go through the functions below.
do $$ declare t text; begin
  foreach t in array array['profiles','players','game_stats','leagues','teams','picks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy read_all on public.%I for select using (true)', t);
    execute format('revoke insert, update, delete, truncate on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to anon, authenticated', t);
  end loop;
end $$;

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id, username)
  values (new.id, left(coalesce(nullif(trim(new.raw_user_meta_data->>'username'),''), 'player'), 24));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.join_league(p_league uuid, p_team text) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; n int;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into l from leagues where id = p_league for update;
  if not found then raise exception 'League not found'; end if;
  if l.status <> 'open' then raise exception 'This league already started'; end if;
  if exists (select 1 from teams where league_id = p_league and user_id = auth.uid()) then
    raise exception 'You are already in this league'; end if;
  select count(*) into n from teams where league_id = p_league;
  if n >= l.max_teams then raise exception 'League is full'; end if;
  insert into teams(league_id, user_id, name, slot) values (p_league, auth.uid(), trim(p_team), n);
end $$;

create function public.create_league(p_name text, p_mode text, p_max int, p_team text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if (select count(*) from leagues where owner = auth.uid()) >= 5 then
    raise exception 'Limit of 5 leagues per person'; end if;
  insert into leagues(name, mode, owner, max_teams) values (trim(p_name), p_mode, auth.uid(), p_max) returning id into v;
  perform join_league(v, p_team);
  return v;
end $$;

create function public.start_draft(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; n int; pool int;
begin
  select * into l from leagues where id = p_league for update;
  if l.owner is distinct from auth.uid() then raise exception 'Only the commissioner can start the draft'; end if;
  if l.status <> 'open' then raise exception 'Draft already started'; end if;
  select count(*) into n from teams where league_id = p_league;
  if n < 2 then raise exception 'Need at least 2 teams'; end if;
  select count(*) into pool from players where l.mode = 'season' or in_tournament;
  if pool < n * l.roster_size then raise exception 'Player pool is not loaded yet (March Madness opens after Selection Sunday)'; end if;
  update leagues set status = 'drafting' where id = p_league;
end $$;

-- p_player null = autopick best available (commissioner or the team on the clock).
create function public.make_pick(p_league uuid, p_player bigint default null) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; n int; rnd int; idx int; t teams; chosen bigint; today date;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'drafting' then raise exception 'No draft in progress'; end if;
  select count(*) into n from teams where league_id = p_league;
  rnd := l.pick_number / n; idx := l.pick_number % n;
  select * into t from teams where league_id = p_league
    and slot = case when rnd % 2 = 0 then idx else n - 1 - idx end;
  if auth.uid() is null or (auth.uid() <> t.user_id and auth.uid() <> l.owner) then
    raise exception 'It is not your turn'; end if;
  if p_player is not null and auth.uid() <> t.user_id then
    raise exception 'The commissioner can only autopick for others'; end if;
  select id into chosen from players
    where (p_player is null or id = p_player)
      and (l.mode = 'season' or in_tournament)
      and id not in (select player_id from picks where league_id = p_league)
    order by fp_avg desc, id limit 1;
  if chosen is null then raise exception 'That player is not available'; end if;
  insert into picks values (p_league, l.pick_number, t.id, chosen);
  today := (now() at time zone 'America/New_York')::date;
  update leagues set pick_number = pick_number + 1,
    status = case when pick_number + 1 >= n * roster_size then 'active' else 'drafting' end,
    starts_on = case when pick_number + 1 < n * roster_size then null
      when mode = 'season' then (date_trunc('week', today) + interval '7 days')::date
      else greatest(date '2027-03-16', today + 1) end
    where id = p_league;
end $$;

revoke execute on function public.join_league, public.create_league, public.start_draft, public.make_pick from public, anon;
grant execute on function public.join_league, public.create_league, public.start_draft, public.make_pick to authenticated;

-- Season: best 5 of your 8 each Monday-Sunday week, through March 14.
-- March Madness: every NCAA tournament point from all 8 players.
create view public.team_week_scores with (security_invoker = true) as
with per_player as (
  select l.id league_id, l.mode, k.team_id, k.player_id,
    case when l.mode = 'season' then date_trunc('week', g.game_date)::date else l.starts_on end week,
    sum(g.fp) pts
  from leagues l
  join picks k on k.league_id = l.id
  join game_stats g on g.player_id = k.player_id and g.game_date >= l.starts_on
    and case when l.mode = 'season' then g.game_date <= date '2027-03-14' else g.ncaa end
  where l.status = 'active'
  group by 1,2,3,4,5
), ranked as (
  select *, row_number() over (partition by team_id, week order by pts desc) r from per_player
)
select league_id, team_id, week, sum(pts) points from ranked
where mode = 'madness' or r <= 5
group by 1,2,3;
grant select on public.team_week_scores to anon, authenticated;
