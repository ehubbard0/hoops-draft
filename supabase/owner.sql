-- The owner page: daily totals of visits, and one function that adds everything up for admins.
-- Run after scout.sql. Nothing here says who visited: each row is only a number for one day.

create table public.site_counts (day date, kind text, name text, n int not null default 0, primary key (day, kind, name));
alter table public.site_counts enable row level security;
revoke all on public.site_counts from anon, authenticated;

-- One page view. The browser says if it's the first one there today (p_today) or ever (p_new), and the first signed in today (p_member).
create function public.count_visit(p_page text, p_today boolean default false, p_new boolean default false, p_member boolean default false, p_from text default '', p_on text default '') returns void
language sql volatile security definer set search_path = public as $$
  insert into site_counts as c (day, kind, name, n)
  select et_now()::date, kind, name, 1 from (values
    ('from', case when p_today then case when p_from in ('direct','invite','search','instagram','tiktok','x','facebook','reddit','youtube','discord','snapchat') then p_from else 'other' end end),
    ('member', case when p_member and auth.uid() is not null then 'all' end),
    ('new', case when p_today and p_new then 'all' end),
    ('on', case when p_today then case when p_on in ('app','phone') then p_on else 'computer' end end),
    ('view', case when p_page in ('home','season','takeover','practice','mock','start','signin','signup','help','privacy','fair-play','account','matchup','team','players','profile','table','trades','chat','recap') then p_page else 'other' end),
    ('visitor', case when p_today then 'all' end)
  ) v(kind, name) where name is not null and not is_admin() order by kind, name
  on conflict (day, kind, name) do update set n = c.n + 1 $$;

create function public.owner_stats(p_days int default 7) returns json
language plpgsql stable security definer set search_path = public as $$
declare today date := et_now()::date; d int := least(greatest(coalesce(p_days, 7), 7), 90); a date := today - d + 1; since date := (select min(day) from site_counts);
begin
  if not is_admin() then raise exception 'Only for Heave admins'; end if;
  return (
    with people as (
      select p.id, p.username, (u.created_at at time zone 'America/New_York')::date made, u.created_at, u.email_confirmed_at is not null confirmed, s.seen_on seen,
        coalesce(u.raw_app_meta_data->'providers', '[]') ways, (select count(*) from teams t where t.user_id = p.id and t.side_of is null) leagues
      from profiles p join auth.users u on u.id = p.id left join last_seen s on s.user_id = p.id
    ), sums as (
      select kind, sum(n) filter (where day >= a) now, sum(n) filter (where day < a) before from site_counts where day >= a - d group by 1
    ), names as (
      select kind, name, sum(n) n from site_counts where day >= a and kind in ('from', 'on', 'view') group by 1, 2
    )
    select json_build_object(
      'days', d, 'since', since, 'whole', coalesce(since <= a - d, false),
      'accounts', (select count(*) from people),
      'signups', (select count(*) from people where made >= a), 'signups_before', (select count(*) from people where made >= a - d and made < a),
      'visits', (select coalesce(json_object_agg(kind, json_build_array(coalesce(now, 0), coalesce(before, 0))), '{}') from sums),
      'daily', (select json_agg(json_build_object('day', g::date,
          'visitors', coalesce((select n from site_counts where day = g::date and kind = 'visitor'), 0),
          'views', coalesce((select sum(n) from site_counts where day = g::date and kind = 'view'), 0),
          'signups', (select count(*) from people where made = g::date)) order by g) from generate_series(a::timestamp, today, '1 day') g),
      'names', (select coalesce(json_agg(names order by n desc, name), '[]') from names),
      'active', json_build_array((select count(*) from people where seen = today), (select count(*) from people where seen > today - 7), (select count(*) from people where seen > today - 30)),
      'steps', json_build_object(
          'confirmed', (select count(*) from people where confirmed),
          'joined', (select count(*) from people where leagues > 0),
          'back', (select count(*) from people where seen > made),
          'reminders', (select count(distinct user_id) from push_subs)),
      'leagues', json_build_object(
          'running', (select count(*) from leagues where status = 'active'), 'waiting', (select count(*) from leagues where status in ('open', 'drafting')),
          'made', (select count(*) from leagues where (created_at at time zone 'America/New_York')::date >= a and not is_public),
          'teams', (select count(*) from teams where user_id is not null and side_of is null), 'robots', (select count(*) from teams where user_id is null and side_of is null),
          'chats', (select count(*) from messages where user_id is not null and (at at time zone 'America/New_York')::date >= a),
          'trades', (select count(*) from trades where status = 'accepted' and (closed_at at time zone 'America/New_York')::date >= a)),
      'newest', (select coalesce(json_agg(json_build_object('username', username, 'made', made, 'seen', seen, 'leagues', leagues, 'confirmed', confirmed, 'ways', ways) order by created_at desc), '[]')
          from (select * from people order by created_at desc limit 10) x)));
end $$;

revoke execute on function public.count_visit, public.owner_stats from public, anon, authenticated;
grant execute on function public.count_visit to anon, authenticated;
grant execute on function public.owner_stats to authenticated;
