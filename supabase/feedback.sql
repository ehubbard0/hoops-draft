-- Feedback: a private note to whoever runs Heave, and one question after someone's first week. Run after manager.sql.
-- Only the functions here touch the table. Deleting an account deletes its feedback.
create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('note','week')),
  again boolean,                                        -- 'week' only: would they play again next week? Null means they skipped it
  words text check (char_length(words) <= 1000),
  pages text[] not null default '{}',                   -- the last few pages they opened, newest first
  phone boolean,
  done boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists feedback_week on public.feedback (user_id) where kind = 'week';
create index if not exists feedback_user on public.feedback (user_id, created_at);
alter table public.feedback enable row level security;
revoke all on public.feedback from anon, authenticated;

create or replace function public.send_feedback(p_words text, p_pages text[] default '{}', p_phone boolean default null) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v text := left(trim(coalesce(p_words, '')), 1000);
begin
  if me is null then raise exception 'Sign in first'; end if;
  if v = '' then raise exception 'Write something first'; end if;
  perform pg_advisory_xact_lock(hashtext('feedback'), hashtext(me::text)); -- so two at once can't slip past the limit
  if (select count(*) from feedback where user_id = me and kind = 'note' and created_at > now() - interval '1 day') >= 10 then
    raise exception 'That''s a lot of feedback for one day, and we have it all. Try again tomorrow.';
  end if;
  insert into feedback(user_id, kind, words, pages, phone) values (me, 'note', v,
    coalesce((select array_agg(x order by n) from unnest(p_pages) with ordinality u(x, n) where n <= 4 and x ~ '^[a-z0-9/-]{1,100}$'), '{}'), p_phone);
end $$;

-- Ask once, in the two weeks after someone's first week of a season league ends.
create or replace function public.week_question() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and not is_admin()
    and not exists (select from feedback where user_id = auth.uid() and kind = 'week')
    and exists (select from teams t join leagues l on l.id = t.league_id
      where t.user_id = auth.uid() and l.status = 'active' and l.mode = 'season' and et_now()::date - l.starts_on between 7 and 20) $$;

-- The answer is saved on the first tap. Anything they write after that is added to it.
create or replace function public.answer_week(p_again boolean, p_words text default null) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v text := nullif(left(trim(coalesce(p_words, '')), 1000), '');
begin
  if me is null then raise exception 'Sign in first'; end if;
  if week_question() then
    insert into feedback(user_id, kind, again, words) values (me, 'week', p_again, v) on conflict do nothing;
  elsif v is not null then
    update feedback set words = v where user_id = me and kind = 'week' and words is null;
  end if;
end $$;

-- For the manager. Yes or no with nothing written only shows up in the totals.
create or replace function public.feedback_count() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from feedback where is_admin() and not done and words is not null $$;

create or replace function public.manager_feedback(p_done boolean default false) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only for Heave admins'; end if;
  return (
    with rows as (
      select f.id, f.kind, f.again, f.words, f.pages, f.phone, f.created_at, p.username
      from feedback f join profiles p on p.id = f.user_id where f.done = p_done and f.words is not null order by f.created_at desc, f.id desc limit 200
    )
    select json_build_object(
      'new', (select count(*) from feedback where not done and words is not null), 'done', (select count(*) from feedback where done and words is not null),
      'yes', (select count(*) from feedback where again), 'no', (select count(*) from feedback where not again),
      'leagues', (select coalesce(json_object_agg(l.id, l.name), '{}') from leagues l where l.id::text in (select substring(x from '[0-9a-f]{8}-[0-9a-f-]{27}') from rows, unnest(pages) x)),
      'rows', (select coalesce(json_agg(r order by r.created_at desc, r.id desc), '[]') from rows r)));
end $$;

create or replace function public.settle_feedback(p_id bigint, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only for Heave admins'; end if;
  update feedback set done = p_done where id = p_id;
end $$;

revoke execute on function public.send_feedback, public.week_question, public.answer_week, public.feedback_count, public.manager_feedback, public.settle_feedback from public, anon, authenticated;
grant execute on function public.send_feedback, public.week_question, public.answer_week, public.feedback_count, public.manager_feedback, public.settle_feedback to authenticated;
