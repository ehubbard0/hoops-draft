-- League chat, and the Monday recap that lands in it. Run after reminders.sql.
-- Only people in a league can read or write its chat. Leagues that strangers can join only get ready-made lines.

-- 'mild' words are starred out in chat instead of refused. Names still refuse them all.
alter table public.blocked_words add column if not exists mild boolean not null default false;
-- The check from safety.sql, now shared by names and chat. p_mild_too = false looks past the mild ones.
create or replace function public.words_ok(p_text text, p_mild_too boolean) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  t text := translate(lower(coalesce(p_text, '')), 'àáâãäåèéêëìíîïòóôõöùúûüçñýÿ', 'aaaaaaeeeeiiiiooooouuuucnyy');
  raw text; w text; run text := ''; words text[] := '{}'; line text;
begin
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
  -- stretched letters are checked both singled and doubled
  words := words || array(select regexp_replace(x, '(.)\1{2,}', '\1', 'g') from unnest(words) x) || array(select regexp_replace(x, '(.)\1{2,}', '\1\1', 'g') from unnest(words) x);
  line := ' ' || array_to_string(words, ' ') || ' ';
  return not exists (select from blocked_words b where (p_mild_too or not b.mild) and case b.kind
    when 'word' then b.word = any(words)
    when 'phrase' then position(' ' || b.word || ' ' in line) > 0
    else exists (select from unnest(words) x where position(b.word in x) > 0) end);
end $$;
create or replace function public.name_ok(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select lower(left(coalesce(p_name, ''), 200)) !~ '(https?:|www\.|\.(com|net|org|gg|io|xyz|app)\M)' and words_ok(left(p_name, 200), true)
$$;
-- What a message looks like once it's safe to post, or null if it can't be.
create or replace function public.chat_clean(p_text text) returns text
language plpgsql stable security definer set search_path = public as $$
declare v text;
begin
  if not words_ok(p_text, false) then return null; end if;
  if words_ok(p_text, true) then return p_text; end if;
  select string_agg(case when words_ok(x, true) then x else left(x, 1) || '***' || substring(x from '[.,!?;:]*$') end, ' ' order by n) into v from regexp_split_to_table(p_text, '\s+') with ordinality y(x, n);
  return case when words_ok(v, true) then v end;
end $$;

create table public.messages (
  id bigint generated always as identity primary key,
  league_id uuid not null references public.leagues(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,   -- null for Heave's own recap posts
  body text not null check (char_length(body) between 1 and 400),
  week int,                                                    -- the week a recap is about
  hidden boolean not null default false,                       -- three people reported it; waiting for an admin
  at timestamptz not null default now()
);
create index on public.messages (league_id, id);
create index on public.messages (user_id, at);
create unique index messages_one_recap on public.messages (league_id, week) where week is not null;
create table public.chat_reads (user_id uuid references auth.users(id) on delete cascade, league_id uuid references public.leagues(id) on delete cascade, seen bigint not null, primary key (user_id, league_id));
create index on public.chat_reads (league_id);
create table public.chat_blocks (user_id uuid references auth.users(id) on delete cascade, blocked uuid references auth.users(id) on delete cascade, primary key (user_id, blocked));
create index on public.chat_blocks (blocked);
create table public.muted (user_id uuid primary key references auth.users(id) on delete cascade, at timestamptz not null default now());
create table public.message_reports (
  id bigint generated always as identity primary key,
  message_id bigint references public.messages(id) on delete set null,
  league_id uuid references public.leagues(id) on delete cascade,
  reporter uuid references auth.users(id) on delete set null, about uuid references auth.users(id) on delete cascade,
  said text not null, note text check (char_length(note) <= 300),
  status text not null default 'open' check (status in ('open','kept','removed')), created_at timestamptz not null default now()
);
create unique index message_reports_once on public.message_reports (reporter, message_id);
create index on public.message_reports (message_id); create index on public.message_reports (about); create index on public.message_reports (league_id);
do $$ declare t text; begin
  foreach t in array array['messages', 'chat_reads', 'chat_blocks', 'muted', 'message_reports'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

create function public.in_league(p_league uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select from teams where league_id = p_league and user_id = auth.uid()) $$;
-- The ready-made lines, for leagues where strangers play together.
create function public.chat_lines() returns text[] language sql immutable set search_path = public as $$
  select array['Good luck!', 'Nice pick!', 'Great week!', 'That was close', 'What a night', 'Ouch', 'Nice trade!', 'Anyone want to trade?', 'Check my trade offer', 'See you next week', 'Good game', 'Congrats!'] $$;

-- The latest messages. Reading them marks them read. p_have is the stamp from last time, so an open page costs little when nothing changed.
create function public.chat(p_league uuid, p_have text default null) returns jsonb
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
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'team', team, 'mine', user_id is not distinct from me, 'body', body, 'week', week, 'at', at) order by id), '[]'), max(id) into v, top from seen;
  if top is not null then
    insert into chat_reads values (me, p_league, top) on conflict (user_id, league_id) do update set seen = excluded.seen where chat_reads.seen < excluded.seen;
  end if;
  v := jsonb_build_object('messages', v, 'lines', chat_lines(), 'strangers', l.is_public or l.listed, 'boss', l.owner = me and not l.is_public,
    'muted', exists (select from muted where user_id = me), 'hiding', (select count(*) from chat_blocks b join teams t on t.user_id = b.blocked and t.league_id = p_league where b.user_id = me));
  v_stamp := md5(v::text);
  if v_stamp = p_have then return jsonb_build_object('stamp', v_stamp, 'same', true); end if;
  return v || jsonb_build_object('stamp', v_stamp);
end $$;

create function public.send_message(p_league uuid, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); l leagues; v text := trim(regexp_replace(coalesce(p_body, ''), '\s+', ' ', 'g'));
begin
  if me is null or not in_league(p_league) then raise exception 'Only people in this league can chat'; end if;
  select * into l from leagues where id = p_league;
  if v = '' then raise exception 'Type a message first'; end if;
  if char_length(v) > 300 then raise exception 'Keep it under 300 characters'; end if;
  if not v = any(chat_lines()) then
    if l.is_public or l.listed then raise exception 'Strangers can join this league, so pick one of the ready-made lines'; end if;
    if exists (select from muted where user_id = me) then raise exception 'You can only use the ready-made lines, because of earlier reports'; end if;
    if v ~* '(https?:|www\.|[a-z0-9]\.(com|net|org|gg|io|xyz|app|co|me|tv|ly|link|site|shop)\M)' then raise exception 'Chat can''t have links'; end if;
    v := chat_clean(v);
    if v is null then raise exception 'That message isn''t allowed on Heave'; end if;
  end if;
  -- one at a time for each person, so the limit can't be raced
  perform pg_advisory_xact_lock(hashtext('chat:' || me));
  if (select count(*) from messages where user_id = me and at > now() - interval '10 seconds') >= 5
     or (select count(*) from messages where user_id = me and at > now() - interval '10 minutes') >= 60 then raise exception 'Slow down a little, then try again'; end if;
  insert into messages(league_id, user_id, body) values (p_league, me, v);
end $$;

-- Your own message, or any message if you run a friends' league.
create function public.delete_message(p_id bigint) returns void language plpgsql security definer set search_path = public as $$
begin
  delete from messages m using leagues l where m.id = p_id and l.id = m.league_id and m.user_id is not null
    and in_league(m.league_id) and (m.user_id = auth.uid() or (l.owner = auth.uid() and not l.is_public));
  if not found then raise exception 'You can''t delete that message'; end if;
end $$;
create function public.report_message(p_id bigint, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); m messages;
begin
  select * into m from messages where id = p_id for update;
  if not found or me is null or not in_league(m.league_id) then raise exception 'That message is gone'; end if;
  if m.user_id is null or m.user_id = me then raise exception 'You can''t report that message'; end if;
  if (select count(*) from message_reports where reporter = me and created_at > now() - interval '1 day') >= 20 then raise exception 'That''s a lot of reports for one day. Try again tomorrow.'; end if;
  insert into message_reports(message_id, league_id, reporter, about, said, note) values (p_id, m.league_id, me, m.user_id, m.body, nullif(left(trim(p_note), 300), '')) on conflict do nothing;
  if (select count(distinct reporter) from message_reports where message_id = p_id and status = 'open') >= 3 then update messages set hidden = true where id = p_id; end if;
end $$;
-- Stop seeing someone's messages, everywhere. They aren't told.
create function public.hide_person(p_message bigint) returns void language plpgsql security definer set search_path = public as $$
declare who uuid;
begin
  select user_id into who from messages where id = p_message and in_league(league_id);
  if who is null or who = auth.uid() then raise exception 'You can''t hide that person'; end if;
  insert into chat_blocks values (auth.uid(), who) on conflict do nothing;
end $$;
create function public.unhide_people(p_league uuid) returns void language sql security definer set search_path = public as $$
  delete from chat_blocks b using teams t where b.user_id = auth.uid() and t.user_id = b.blocked and t.league_id = p_league $$;
create function public.chat_unread() returns table (league_id uuid, n int) language sql stable security definer set search_path = public as $$
  select t.league_id, count(*)::int from teams t join messages m on m.league_id = t.league_id
    left join chat_reads r on r.user_id = t.user_id and r.league_id = t.league_id
  where t.user_id = auth.uid() and m.id > coalesce(r.seen, 0) and m.user_id is distinct from t.user_id and not m.hidden
    and not exists (select from chat_blocks b where b.user_id = t.user_id and b.blocked = m.user_id) group by 1 $$;

-- For admins: one line for each reported message. Never says who reported.
create function public.open_chat_reports() returns table (id bigint, league text, team text, said text, people int, notes text[], hidden boolean, removed_before int, is_muted boolean, since timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only for Heave admins'; end if;
  return query select min(r.id), min(l.name), min(t.name), r.said, count(distinct r.reporter)::int, array_remove(array_agg(r.note order by r.id), null), coalesce(bool_or(m.hidden), false),
      (select count(*)::int from message_reports x where x.about = r.about and x.status = 'removed'), exists (select from muted u where u.user_id = r.about), min(r.created_at)
    from message_reports r join leagues l on l.id = r.league_id left join messages m on m.id = r.message_id left join teams t on t.league_id = r.league_id and t.user_id = r.about
    where r.status = 'open' group by coalesce(r.message_id, -r.id), r.said, r.about order by count(distinct r.reporter) desc, min(r.created_at) limit 100;
end $$;
-- 'keep' puts it back, 'remove' deletes it, 'mute' also limits the person to the ready-made lines.
create function public.settle_chat_report(p_id bigint, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare r message_reports;
begin
  if not is_admin() then raise exception 'Only for Heave admins'; end if;
  if p_action not in ('keep','remove','mute') then raise exception 'Unknown choice'; end if;
  select * into r from message_reports where id = p_id and status = 'open';
  if not found then raise exception 'That report is already settled'; end if;
  update message_reports set status = case p_action when 'keep' then 'kept' else 'removed' end where status = 'open' and (id = p_id or message_id = r.message_id);
  if p_action = 'keep' then update messages set hidden = false where id = r.message_id; return; end if;
  delete from messages where id = r.message_id;
  if p_action = 'mute' and r.about is not null then insert into muted(user_id) values (r.about) on conflict do nothing; end if;
end $$;

-- Reminders: a new message, once until you've read the chat, and the Monday recap.
alter table public.push_prefs add column chat boolean not null default true;
alter table public.reminders drop constraint reminders_kind_check, add constraint reminders_kind_check check (kind in ('draft','lineup','trades','chat','hello'));
create or replace function public.wants(p_user uuid, p_kind text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select from push_subs where user_id = p_user) and coalesce((select case p_kind when 'draft' then draft when 'lineup' then lineup when 'trades' then trades when 'chat' then chat end from push_prefs where user_id = p_user), true)
$$;
create or replace function public.my_reminders() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('key', (select public from push_keys), 'devices', (select coalesce(jsonb_agg(md5(endpoint)), '[]') from push_subs where user_id = auth.uid()),
    'draft', coalesce(p.draft, true), 'lineup', coalesce(p.lineup, true), 'trades', coalesce(p.trades, true), 'chat', coalesce(p.chat, true))
  from (select 1) x left join push_prefs p on p.user_id = auth.uid()
$$;
create or replace function public.set_reminder(p_kind text, p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_kind not in ('draft','lineup','trades','chat') or p_on is null then raise exception 'Unknown reminder'; end if;
  insert into push_prefs(user_id) values (auth.uid()) on conflict do nothing;
  update push_prefs set draft = case when p_kind = 'draft' then p_on else draft end, lineup = case when p_kind = 'lineup' then p_on else lineup end,
    trades = case when p_kind = 'trades' then p_on else trades end, chat = case when p_kind = 'chat' then p_on else chat end where user_id = auth.uid();
end $$;
create function public.message_sent() returns trigger language plpgsql security definer set search_path = public as $$
declare day date := et_now()::date + case when et_now()::time > time '23:00' then 1 else 0 end; due timestamptz;
begin
  -- a short wait, so nobody is buzzed about a message they're looking at; overnight ones wait until 8 AM
  due := case when et_now()::time between time '08:00' and time '23:00' then now() + interval '30 seconds' else (day + time '08:00') at time zone 'America/New_York' end;
  if new.week is not null then
    perform remind(t.user_id, 'chat', 'recap:' || new.league_id || ':' || new.week, new.body || ' is in', 'See who won and who starred in ' || l.name || '.', 'recap/' || new.league_id || '/' || new.week, new.league_id, due)
      from teams t join leagues l on l.id = t.league_id where t.league_id = new.league_id and t.user_id is not null;
  else
    perform remind(t.user_id, 'chat', 'chat:' || new.league_id || ':' || coalesce((select seen from chat_reads r where r.user_id = t.user_id and r.league_id = new.league_id), 0),
        'New in ' || l.name, coalesce((select name || ': ' from teams f where f.league_id = new.league_id and f.user_id = new.user_id), '') || left(new.body, 140), 'chat/' || new.league_id, new.league_id, due)
      from teams t join leagues l on l.id = t.league_id where t.league_id = new.league_id and t.user_id is not null and t.user_id <> new.user_id
        and not exists (select from chat_blocks b where b.user_id = t.user_id and b.blocked = new.user_id);
  end if;
  return null;
end $$;
create trigger message_sent after insert on public.messages for each row execute function public.message_sent();
-- As in reminders.sql, and forget a chat reminder once the chat has been read.
create or replace function public.reminders_claim(p_key text) returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if not exists (select from push_keys where key = p_key) then return null; end if;
  delete from reminders r where (r.sent_at < now() - interval '30 days') or (r.sent_at is null and (
    r.due_at < now() - interval '3 hours' or (r.pick is not null and not exists (select from leagues l where l.id = r.league_id and l.status = 'drafting' and l.pick_number = r.pick))
    or (r.kind = 'trades' and r.due_at <= now() and not exists (select from trades x join teams t on t.id = x.to_team where x.league_id = r.league_id and t.user_id = r.user_id and x.status = 'pending'))
    or (r.ref like 'chat:%' and r.due_at <= now() and (exists (select from chat_reads c where c.user_id = r.user_id and c.league_id = r.league_id and c.seen > split_part(r.ref, ':', 3)::bigint)
      or not exists (select from messages m where m.league_id = r.league_id and m.id > split_part(r.ref, ':', 3)::bigint and not m.hidden and m.user_id is distinct from r.user_id)))));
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

-- Monday at 10 AM Eastern, after the morning's second look at the scores: a recap post for each season league that finished a week.
create function public.post_recaps() returns int language plpgsql security definer set search_path = public as $$
declare n int; today date := et_now()::date;
begin
  if extract(isodow from today) <> 1 or et_now()::time < time '10:00' then return 0; end if;
  insert into messages(league_id, body, week)
    select id, 'Week ' || (w + 1) || ' recap', w from (select l.id, l.starts_on, (today - l.starts_on) / 7 - 1 w from leagues l where l.status = 'active' and l.mode = 'season') x
    where w >= 0 and starts_on + 7 * w <= date '2027-03-14' and exists (select from teams t where t.league_id = x.id and t.user_id is not null)
    on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.words_ok, public.chat_clean, public.in_league, public.chat_lines, public.chat, public.send_message, public.delete_message, public.report_message, public.hide_person, public.unhide_people,
  public.chat_unread, public.open_chat_reports, public.settle_chat_report, public.message_sent, public.post_recaps from public, anon, authenticated;
grant execute on function public.chat, public.send_message, public.delete_message, public.report_message, public.hide_person, public.unhide_people, public.chat_unread, public.open_chat_reports, public.settle_chat_report to authenticated;

select cron.schedule('recaps', '5 14-16 * * 1', 'select public.post_recaps()');
