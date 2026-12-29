-- Safety for strangers: rude names are refused, people can report a name or unfair play, and admins settle reports.
-- Run after public.sql. The word list isn't in this public repository; see "Safety" in the README.

-- kind 'part' matches inside a longer word, 'word' only a whole word, 'phrase' across spaces.
create table if not exists public.blocked_words (word text primary key, kind text not null default 'word' check (kind in ('part','word','phrase')));
create table if not exists public.admins (user_id uuid primary key references auth.users(id) on delete cascade);
create table if not exists public.suspended (user_id uuid primary key references auth.users(id) on delete cascade, at timestamptz not null default now());
create table if not exists public.reports (
  id bigint generated always as identity primary key,
  reporter uuid references auth.users(id) on delete set null,
  league_id uuid references public.leagues(id) on delete cascade,
  team_id uuid references public.teams(id) on delete cascade,  -- null when the league's own name is reported
  about uuid references auth.users(id) on delete set null,     -- whoever chose the name
  said text not null,                                          -- the name when it was reported
  reason text not null check (reason in ('name','unfair','other')),
  note text check (char_length(note) <= 300),
  hidden boolean not null default false,                       -- the name was replaced while waiting for an admin
  status text not null default 'open' check (status in ('open','kept','removed')),
  created_at timestamptz not null default now(), closed_at timestamptz
);
create unique index if not exists reports_once on public.reports (reporter, league_id, coalesce(team_id, league_id), reason) where status = 'open';
create index if not exists reports_about on public.reports (about) where status = 'removed';
create index if not exists reports_team on public.reports (team_id);
create index if not exists reports_league on public.reports (league_id);
alter table public.blocked_words enable row level security;
alter table public.admins enable row level security;
alter table public.suspended enable row level security;
alter table public.reports enable row level security;
revoke all on public.blocked_words, public.admins, public.suspended, public.reports from anon, authenticated;

-- Is this name fine to show to strangers? Sees through capitals, accents, sh1t-style spelling, s p a c e s and streeetching.
create or replace function public.name_ok(p_name text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  t text := translate(lower(left(coalesce(p_name, ''), 200)), 'àáâãäåèéêëìíîïòóôõöùúûüçñýÿ', 'aaaaaaeeeeiiiiooooouuuucnyy');
  raw text; w text; run text := ''; words text[] := '{}'; line text;
begin
  if t ~ '(https?:|www\.|\.(com|net|org|gg|io|xyz|app)\M)' then return false; end if;
  foreach raw in array regexp_split_to_array(t, '[^a-z0-9@$!|*]+') loop
    raw := regexp_replace(raw, '[!|*]+$', '');
    -- numbers only stand for letters inside a word, so "Team 455" is fine
    if raw ~ '[a-z]' then w := regexp_replace(translate(raw, '013457@$!|', 'oieastasii'), '[^a-z]', '', 'g'); else w := ''; end if;
    if char_length(w) = 1 then run := run || w; continue; end if;
    if char_length(run) > 2 then words := words || run; end if;
    run := '';
    if w <> '' then words := words || w; end if;
  end loop;
  if char_length(run) > 2 then words := words || run; end if;
  -- "fuuuck" is checked as both "fuck" and "fuuck"
  words := words || array(select regexp_replace(x, '(.)\1{2,}', '\1', 'g') from unnest(words) x) || array(select regexp_replace(x, '(.)\1{2,}', '\1\1', 'g') from unnest(words) x);
  line := ' ' || array_to_string(words, ' ') || ' ';
  return not exists (select from blocked_words b where case b.kind
    when 'word' then b.word = any(words)
    when 'phrase' then position(' ' || b.word || ' ' in line) > 0
    else exists (select from unnest(words) x where position(b.word in x) > 0) end);
end $$;

-- Names only strangers' eyes would trust, such as "Heave Support".
create or replace function public.official_name(p_name text) returns boolean language sql immutable set search_path = public as $$
  select regexp_replace(lower(coalesce(p_name, '')), '[^a-z]', '', 'g') ~ '^(the)?(official)?(heave|heavehoops)?(admin|administrator|mod|moderator|support|staff|team|official)?$'
    and regexp_replace(lower(coalesce(p_name, '')), '[^a-z]', '', 'g') ~ '(heave|admin|moderator|support|staff|official)'
$$;

create or replace function public.check_name() returns trigger
language plpgsql security definer set search_path = public as $$
declare who uuid; picked text; fine boolean;
begin
  if tg_table_name = 'profiles' then
    if tg_op = 'UPDATE' and new.username is not distinct from old.username then return new; end if;
    fine := name_ok(new.username) and not official_name(new.username);
    if fine then return new; end if;
    -- a refused name must not stop someone from signing up
    if tg_op = 'INSERT' then new.username := 'player'; return new; end if;
  elsif tg_table_name = 'teams' then
    if tg_op = 'UPDATE' and new.name is not distinct from old.name and new.emblem is not distinct from old.emblem then return new; end if;
    who := new.user_id; picked := new.name;
    fine := name_ok(new.name) and name_ok(new.emblem) and not (who is not null and official_name(new.name));
  else
    if tg_op = 'UPDATE' and new.name is not distinct from old.name then return new; end if;
    who := new.owner; picked := new.name;
    fine := name_ok(new.name) and not (who is not null and official_name(new.name));
  end if;
  -- a name an admin took away stays away from that person
  if fine and who is not null and picked is not null then
    fine := not exists (select from reports r where r.about = who and r.status = 'removed' and r.reason = 'name' and lower(trim(r.said)) = lower(trim(picked)));
  end if;
  if not fine then raise exception 'That name isn''t allowed on Heave. Try a different one.'; end if;
  return new;
end $$;
create or replace trigger check_name before insert or update of username on public.profiles for each row execute function public.check_name();
create or replace trigger check_name before insert or update of name, emblem on public.teams for each row execute function public.check_name();
create or replace trigger check_name before insert or update of name on public.leagues for each row execute function public.check_name();

-- Suspended people keep playing with friends, but not with strangers.
create or replace function public.check_suspended() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.user_id is not null and exists (select from suspended where user_id = new.user_id)
     and exists (select from leagues where id = new.league_id and (is_public or (listed and owner is distinct from new.user_id))) then
    raise exception 'You can''t join public leagues because of earlier reports';
  end if;
  return new;
end $$;
create or replace trigger check_suspended before insert on public.teams for each row execute function public.check_suspended();

create or replace function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select from admins where user_id = auth.uid()) $$;

-- Swap a reported name for a plain one.
create or replace function public.replace_name(p_league uuid, p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_team is not null then update teams set name = 'Team ' || (slot + 1), emblem = null where id = p_team;
  else update leagues set name = 'League ' || upper(left(replace(id::text, '-', ''), 5)) where id = p_league; end if;
end $$;

create or replace function public.send_report(p_league uuid, p_team uuid, p_reason text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); l leagues; t teams; target uuid; words text;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into l from leagues where id = p_league for update;
  if not found then raise exception 'That league is gone'; end if;
  if p_team is not null then
    select * into t from teams where id = p_team and league_id = p_league;
    if not found then raise exception 'That team is gone'; end if;
    if t.user_id is null then raise exception 'That team is a robot'; end if;
    target := t.user_id; words := t.name;
  else
    if l.is_public then raise exception 'Heave names public leagues'; end if;
    target := l.owner; words := l.name;
  end if;
  if target = me then raise exception 'You can''t report yourself'; end if;
  if (select count(*) from reports where reporter = me and created_at > now() - interval '1 day') >= 10 then
    raise exception 'That''s a lot of reports for one day. Try again tomorrow.';
  end if;
  insert into reports(reporter, league_id, team_id, about, said, reason, note)
    values (me, p_league, p_team, target, words, p_reason, nullif(left(trim(p_note), 300), ''))
    on conflict do nothing;
  -- three different people hide a name right away; an admin can bring it back
  if p_reason = 'name' and (select count(distinct reporter) from reports
      where status = 'open' and reason = 'name' and not hidden and said = words and league_id = p_league and team_id is not distinct from p_team) >= 3 then
    update reports set hidden = true where status = 'open' and reason = 'name' and said = words and league_id = p_league and team_id is not distinct from p_team;
    perform replace_name(p_league, p_team);
  end if;
end $$;

-- Open reports for admins, one line for each name. Never says who reported.
create or replace function public.open_reports() returns table (id bigint, league_id uuid, team_id uuid, league text, said text, now_named text, reason text, people int, notes text[], hidden boolean, removed_before int, is_suspended boolean, since timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only for Heave admins'; end if;
  return query select min(r.id), r.league_id, r.team_id, min(l.name), r.said, min(coalesce(t.name, l.name)), r.reason, count(distinct r.reporter)::int,
      array_remove(array_agg(r.note order by r.id), null), bool_or(r.hidden),
      (select count(distinct (x.league_id, x.team_id, x.said))::int from reports x where x.about = r.about and x.status = 'removed'),
      exists (select from suspended s where s.user_id = r.about), min(r.created_at)
    from reports r join leagues l on l.id = r.league_id left join teams t on t.id = r.team_id
    where r.status = 'open' group by r.league_id, r.team_id, r.said, r.reason, r.about
    order by count(distinct r.reporter) desc, min(r.created_at) limit 100;
end $$;

-- 'keep' closes the report, 'remove' takes the name away, 'suspend' also keeps the person out of public leagues.
create or replace function public.settle_report(p_id bigint, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare r reports;
begin
  if not is_admin() then raise exception 'Only for Heave admins'; end if;
  if p_action not in ('keep','remove','suspend') then raise exception 'Unknown choice'; end if;
  select * into r from reports where id = p_id and status = 'open';
  if not found then raise exception 'That report is already settled'; end if;
  update reports set status = case p_action when 'keep' then 'kept' else 'removed' end, closed_at = now()
    where status = 'open' and league_id = r.league_id and team_id is not distinct from r.team_id and said = r.said and reason = r.reason;
  if p_action = 'keep' then
    -- give a hidden name back, unless they already chose another
    if r.hidden and r.team_id is not null then update teams set name = r.said where id = r.team_id and user_id = r.about and name = 'Team ' || (slot + 1);
    elsif r.hidden then update leagues set name = r.said where id = r.league_id and name = 'League ' || upper(left(replace(id::text, '-', ''), 5)); end if;
    return;
  end if;
  if r.reason = 'name' and coalesce((select name from teams where id = r.team_id and user_id = r.about), (select name from leagues where id = r.league_id and r.team_id is null)) = r.said then
    perform replace_name(r.league_id, r.team_id);
  end if;
  if p_action = 'suspend' and r.about is not null then insert into suspended(user_id) values (r.about) on conflict do nothing; end if;
end $$;

revoke execute on function public.name_ok, public.official_name, public.check_name, public.check_suspended, public.replace_name, public.is_admin,
  public.send_report, public.open_reports, public.settle_report from public, anon, authenticated;
grant execute on function public.name_ok to anon, authenticated;   -- the sign up form asks before creating an account
grant execute on function public.is_admin, public.send_report, public.open_reports, public.settle_report to authenticated;
