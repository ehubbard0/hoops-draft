-- Reminders: draft soon, your pick, an open spot today and trade offers, sent to phones and computers that turned them on.
-- Run after safety.sql, then deploy functions/remind. The function makes its own signing keys the first time it runs.
create table public.push_subs (
  endpoint text primary key,           -- where this browser's reminders go
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null, auth text not null,
  created_at timestamptz not null default now()
);
create index on public.push_subs (user_id);
create table public.push_prefs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  draft boolean not null default true, lineup boolean not null default true, trades boolean not null default true
);
create table public.push_keys (one boolean primary key default true check (one), key text not null default md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text), public text, private jsonb);
insert into public.push_keys default values;
create table public.reminders (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('draft','lineup','trades','hello')),
  ref text not null,                   -- each thing is only announced once
  title text not null, body text not null, link text not null,
  league_id uuid references public.leagues(id) on delete cascade,
  pick int,                            -- only send if this pick is still waiting
  device text,                         -- just this browser
  due_at timestamptz not null default now(), sent_at timestamptz,
  unique (user_id, ref)
);
create index on public.reminders (due_at) where sent_at is null;
create index on public.reminders (league_id);
alter table public.push_subs enable row level security;
alter table public.push_prefs enable row level security;
alter table public.push_keys enable row level security;
alter table public.reminders enable row level security;
revoke all on public.push_subs, public.push_prefs, public.push_keys, public.reminders from anon, authenticated;

create function public.wants(p_user uuid, p_kind text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select from push_subs where user_id = p_user) and coalesce((select case p_kind when 'draft' then draft when 'lineup' then lineup when 'trades' then trades end from push_prefs where user_id = p_user), true)
$$;
create function public.remind(p_user uuid, p_kind text, p_ref text, p_title text, p_body text, p_link text, p_league uuid default null, p_due timestamptz default now(), p_pick int default null) returns void
language sql security definer set search_path = public as $$
  insert into reminders(user_id, kind, ref, title, body, link, league_id, due_at, pick)
    select p_user, p_kind, p_ref, p_title, p_body, p_link, p_league, p_due, p_pick where p_user is not null and wants(p_user, p_kind)
    on conflict (user_id, ref) do nothing
$$;
create function public.eastern_time(p timestamptz) returns text language sql stable set search_path = public as $$
  select to_char(p at time zone 'America/New_York', 'FMHH12:MI AM') || ' Eastern' $$;

-- Teams with a starter off today while someone who can take their spot plays, and starts still to use.
create function public.open_spots(p_user uuid) returns setof uuid language sql stable security definer set search_path = public as $$
  with mine as (
    select t.id, five_on(t.id, et_now()::date) five from teams t join leagues l on l.id = t.league_id
    where t.user_id = p_user and l.status = 'active' and l.mode = 'season' and l.lineup and et_now()::date between l.starts_on and date '2027-03-14'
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
create or replace function public.day_check() returns setof uuid language sql stable security definer set search_path = public as $$ select open_spots(auth.uid()) $$;

-- Ask the function to send whatever is due.
create function public.send_reminders() returns void language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := 'https://xqgdfaobgkbdhpdrboia.supabase.co/functions/v1/remind',
    headers := jsonb_build_object('x-remind-key', (select key from push_keys), 'content-type', 'application/json'),
    body := '{}'::jsonb, timeout_milliseconds := 30000);
end $$;

create function public.reminders_tick() returns void language plpgsql security definer set search_path = public as $$
declare r record; awake boolean := et_now()::time between time '08:00' and time '23:00';
begin
  -- 15 minutes before a public draft
  for r in select t.user_id, l.id, l.name, l.drafts_at from leagues l join teams t on t.league_id = l.id
      where l.is_public and l.status = 'open' and t.user_id is not null and l.drafts_at between now() and now() + interval '15 minutes' loop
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

-- One slip isn't leaving: the first missed pick is made for you with a reminder, and Heave only takes over after two in a row.
alter table public.teams add column missed int not null default 0;
create or replace function public.late_pick(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; t teams; chosen bigint;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'drafting' or l.pick_deadline is null or l.pick_deadline > clock_timestamp() then return; end if;
  t := team_on_clock(p_league);
  chosen := auto_choice(p_league, t.id);
  if chosen is null then return; end if;
  update teams set missed = missed + 1, auto = l.is_public and missed >= 1 where id = t.id;
  perform remind(t.user_id, 'draft', 'missed:' || t.id, 'You missed a pick', 'Heave picked for you in ' || l.name || '. Come back before your next turn.', 'league-' || l.id, l.id);
  perform record_pick(p_league, t.id, chosen);
  perform run_bots(p_league);
end $$;
create or replace function public.im_back(p_league uuid) returns void
language sql security definer set search_path = public as $$
  update teams set auto = false, missed = 0 where league_id = p_league and user_id = auth.uid() and (auto or missed > 0)
$$;
create function public.picked_again() returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- a pick made by its owner clears their misses
  update teams set missed = 0 where id = new.team_id and user_id = auth.uid() and missed > 0
    and exists (select from leagues where id = new.league_id and (pick_deadline is null or pick_deadline > clock_timestamp()));
  return null;
end $$;
create trigger clear_misses after insert on public.picks for each row execute function public.picked_again();

-- A friends' league starts drafting. The commissioner started it, so they already know.
create function public.draft_began() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform remind(t.user_id, 'draft', 'began:' || new.id, 'Your draft just started', new.name || '. Tap to join.', 'league-' || new.id, new.id)
    from teams t where t.league_id = new.id and t.user_id is not null and t.user_id is distinct from new.owner;
  return null;
end $$;
create trigger remind_draft_began after update of status on public.leagues for each row
  when (new.status = 'drafting' and old.status = 'open' and not new.is_public) execute function public.draft_began();

-- A trade offer. At most one reminder an hour from the same team, and none overnight.
create function public.trade_offered() returns trigger language plpgsql security definer set search_path = public as $$
declare day date := et_now()::date + case when et_now()::time > time '23:00' then 1 else 0 end;
begin
  perform remind(t.user_id, 'trades', 'trade:' || new.from_team || ':' || to_char(now(), 'YYYYMMDDHH24'), 'You got a trade offer', f.name || ' wants to trade in ' || l.name || '.', 'trades/' || l.id, l.id,
      case when et_now()::time between time '08:00' and time '23:00' then now() else (day + time '08:00') at time zone 'America/New_York' end)
    from teams t join teams f on f.id = new.from_team join leagues l on l.id = new.league_id where t.id = new.to_team;
  return null;
end $$;
create trigger remind_trade after insert on public.trades for each row when (new.status = 'pending') execute function public.trade_offered();

-- For the function: check its password, hand over what's due, and mark it sent so nothing goes out twice.
create function public.reminders_claim(p_key text) returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if not exists (select from push_keys where key = p_key) then return null; end if;
  delete from reminders r where (r.sent_at < now() - interval '30 days') or (r.sent_at is null and (
    r.due_at < now() - interval '3 hours' or (r.pick is not null and not exists (select from leagues l where l.id = r.league_id and l.status = 'drafting' and l.pick_number = r.pick))
    or (r.kind = 'trades' and r.due_at <= now() and not exists (select from trades x join teams t on t.id = x.to_team where x.league_id = r.league_id and t.user_id = r.user_id and x.status = 'pending'))));
  with out as (
    update reminders set sent_at = now() where id in (select id from reminders where sent_at is null and due_at <= now() order by due_at limit 500 for update skip locked)
      returning user_id, kind, ref, title, body, link, device
  )
  select jsonb_build_object('keys', (select jsonb_build_object('public', public, 'private', private) from push_keys),
    'send', coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth, 'kind', o.kind,
      'message', jsonb_build_object('title', o.title, 'body', o.body, 'link', o.link, 'tag', o.ref))) filter (where s.endpoint is not null), '[]')) into v
    from out o left join push_subs s on s.user_id = o.user_id and (o.device is null or o.device = s.endpoint);
  return v;
end $$;
create function public.push_save_keys(p_key text, p_public text, p_private jsonb) returns void language sql security definer set search_path = public as $$
  update push_keys set public = p_public, private = p_private where key = p_key and public is null $$;
create function public.push_gone(p_key text, p_endpoints text[]) returns void language sql security definer set search_path = public as $$
  delete from push_subs where endpoint = any(p_endpoints) and exists (select from push_keys where key = p_key) $$;

-- What the site shows on the Account page.
create function public.my_reminders() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('key', (select public from push_keys), 'devices', (select coalesce(jsonb_agg(md5(endpoint)), '[]') from push_subs where user_id = auth.uid()),
    'draft', coalesce(p.draft, true), 'lineup', coalesce(p.lineup, true), 'trades', coalesce(p.trades, true))
  from (select 1) x left join push_prefs p on p.user_id = auth.uid()
$$;
-- Only the browsers' own delivery services, so nobody can point reminders at some other server.
create function public.save_push(p_endpoint text, p_p256dh text, p_auth text) returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); fresh boolean;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if p_endpoint is null or length(p_endpoint) > 1000 or p_endpoint !~ '^https://(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)/'
     or coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{87}$' or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{22}$' then raise exception 'This browser can''t get reminders'; end if;
  fresh := not exists (select from push_subs where endpoint = p_endpoint and user_id = me);
  insert into push_subs(endpoint, user_id, p256dh, auth) values (p_endpoint, me, p_p256dh, p_auth)
    on conflict (endpoint) do update set user_id = me, p256dh = excluded.p256dh, auth = excluded.auth;
  delete from push_subs where user_id = me and endpoint in (select endpoint from push_subs where user_id = me order by created_at desc offset 10);
  if fresh and (select count(*) from reminders where user_id = me and kind = 'hello' and sent_at > now() - interval '1 day') < 5 then
    insert into reminders(user_id, kind, ref, title, body, link, device) values (me, 'hello', 'hello:' || gen_random_uuid(), 'Reminders are on', 'This is what they look like. See you at the draft.', 'account', p_endpoint);
    perform send_reminders();
  end if;
end $$;
-- Turn off one browser, or all of them.
create function public.drop_push(p_endpoint text default null) returns void language sql security definer set search_path = public as $$
  delete from push_subs where user_id = auth.uid() and (p_endpoint is null or endpoint = p_endpoint) $$;
create function public.set_reminder(p_kind text, p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_kind not in ('draft','lineup','trades') or p_on is null then raise exception 'Unknown reminder'; end if;
  insert into push_prefs(user_id) values (auth.uid()) on conflict do nothing;
  update push_prefs set draft = case when p_kind = 'draft' then p_on else draft end, lineup = case when p_kind = 'lineup' then p_on else lineup end,
    trades = case when p_kind = 'trades' then p_on else trades end where user_id = auth.uid();
end $$;

revoke execute on function public.wants, public.remind, public.eastern_time, public.open_spots, public.send_reminders, public.reminders_tick, public.draft_began, public.trade_offered, public.late_pick, public.picked_again,
  public.reminders_claim, public.push_save_keys, public.push_gone, public.my_reminders, public.save_push, public.drop_push, public.set_reminder from public, anon, authenticated;
grant execute on function public.my_reminders, public.save_push, public.drop_push, public.set_reminder to authenticated;
grant execute on function public.reminders_claim, public.push_save_keys, public.push_gone to service_role;

select cron.schedule('reminders', '* * * * *', 'select public.reminders_tick()');
